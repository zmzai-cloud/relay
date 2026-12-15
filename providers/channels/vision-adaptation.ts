import { createHash } from "node:crypto";

import { connectMongo } from "@/providers/database/mongodb/connection";
import { ChannelModel } from "@/providers/database/mongodb/models/channel";
import { safeUpstreamFetch } from "@/providers/network/safe-upstream-fetch";
import { availableTools } from "@/providers/mcp/settings";
import { callChargedMcpTool, McpToolUnavailableError, type ChargedMcpCall } from "@/providers/mcp/charged-call";
import { invoke as invokeMcpTool } from "@/providers/mcp/upstream";

/**
 * 网关层识图（2026-12-15）：文本模型（inputModalities 不含 image）收到
 * OpenAI image_url 多模态块时，先把图片转成文字再透传，避免文本上游收到
 * 无法处理的图片块。识别链（逐级回退）：
 *   1. MCP analyze_image（智谱官方 MCP）——按次计费走调用方（用户）钱包，
 *      管理后台 /admin/mcp 开启并配置单价后生效；仅接受公网 https 图片链接；
 *   2. GLM-OCR（运营者智谱账号，标准 API 按量计费，需 BIGMODEL_API_KEY 有余额）；
 *   3. glm-5.3-flash（glm-official 渠道的 Coding 套餐额度，支持 data URL）兜底；
 *   4. 全部失败则留「未能识别」占位符，请求照常透传。
 * 多模态模型不进本链，图片块原样透传（由调用方在 /api/v1/chat/completions 判断）。
 */

const VISION_CHANNEL_NAME = "glm-official";
const OCR_ENDPOINT = "https://open.bigmodel.cn/api/paas/v4/layout_parsing";
const OCR_MODEL = "glm-ocr";
const FALLBACK_MODEL = "glm-5.3-flash";
const DESCRIBE_PROMPT = "请详细客观地描述这张图片的全部内容：逐字转写图中所有文字与数字，说明图表结构与数据、界面元素、物体与场景。只描述确实可见的内容，不要猜测或补充图外信息。";
/** MCP analyze_image 单价缓存 5 分钟：与渠道凭据同节奏，避免每请求读策略。 */
const MCP_PRICE_TTL_MS = 5 * 60_000;
/** 单张图片识图总超时（建连超时另算，见 safeUpstreamFetch 的 connectTimeoutMs）。 */
const PER_IMAGE_TIMEOUT_MS = 30_000;
/** 单次请求最多识别的未缓存图片数：超出部分直接占位，防滥用。 */
const MAX_UNCACHED_PER_REQUEST = 16;
/** 成功描述缓存 30 分钟：多轮对话反复携带同一张图只识别一次。 */
const CACHE_TTL_MS = 30 * 60_000;
/** 识别失败短缓存 60 秒：识图链整体故障时不逐请求重试放大故障。 */
const FAILURE_CACHE_TTL_MS = 60_000;
const CACHE_MAX_ENTRIES = 512;
/** 渠道凭据缓存 5 分钟：避免每个请求都查一次渠道集合。 */
const CHANNEL_TTL_MS = 5 * 60_000;

export type VisionMessage = { role: string; content: unknown };

/** 计费主体：谁触发识图，MCP 按次扣谁的钱包。 */
export interface VisionBillingSubject {
  userId: string;
  callerKind: "session" | "apikey" | "sandbox_key" | "agent_service";
  callerId: string;
  signal: AbortSignal;
}

interface ChannelCredentials { baseUrl: string; apiKey: string }
let channelCache: { value: ChannelCredentials | null; at: number } | null = null;
let mcpPriceCache: { priceMicros: number; at: number } | null = null;
const descriptionCache = new Map<string, { text: string | null; expires: number }>();

/** 仅供测试重置内部缓存。 */
export function resetVisionAdaptationForTest(): void {
  channelCache = null;
  mcpPriceCache = null;
  descriptionCache.clear();
}

interface ImageBlock { type: "image_url"; image_url?: { url?: unknown } }

function asImageBlock(block: unknown): ImageBlock | null {
  if (!block || typeof block !== "object" || Array.isArray(block)) return null;
  return (block as { type?: unknown }).type === "image_url" ? (block as ImageBlock) : null;
}

function imageUrl(block: ImageBlock): string | null {
  const url = block.image_url?.url;
  return typeof url === "string" && url.length > 0 ? url : null;
}

/** MCP analyze_image 仅接受公网 https 链接（catalog 的 url schema 约束）；
 *  data URL 等本地编码图片直接跳过 MCP，走智谱账号识别链。 */
function isPublicHttpsUrl(url: string): boolean {
  if (!url.startsWith("https://")) return false;
  try {
    const parsed = new URL(url);
    return !parsed.username && !parsed.password && parsed.hostname.includes(".") && !/^(localhost|0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(parsed.hostname);
  } catch {
    return false;
  }
}

/** 读取 analyze_image 当前单价（策略未开放时为 null，跳过 MCP 链）。 */
async function mcpAnalyzeImagePrice(): Promise<number | null> {
  if (mcpPriceCache && Date.now() - mcpPriceCache.at < MCP_PRICE_TTL_MS) return mcpPriceCache.priceMicros;
  let priceMicros: number | null = null;
  try {
    await connectMongo();
    const tools = await availableTools();
    const found = tools.find(tool => tool.name === "analyze_image");
    if (found) priceMicros = found.priceMicros;
  } catch (error) {
    console.error("读取识图 MCP 策略失败", error);
  }
  mcpPriceCache = { priceMicros: priceMicros ?? 0, at: Date.now() };
  return priceMicros;
}

/** 消息里是否携带 image_url 块（决定是否需要走识图链）。 */
export function messagesHaveImageBlocks(messages: readonly VisionMessage[]): boolean {
  return messages.some((message) => Array.isArray(message.content) && message.content.some((block) => asImageBlock(block) !== null));
}

async function visionChannel(): Promise<ChannelCredentials | null> {
  if (channelCache && Date.now() - channelCache.at < CHANNEL_TTL_MS) return channelCache.value;
  let value: ChannelCredentials | null = null;
  try {
    await connectMongo();
    const channel = await ChannelModel.findOne({ name: VISION_CHANNEL_NAME, enabled: true }).select("+apiKey").lean();
    if (channel?.baseUrl && channel.apiKey) value = { baseUrl: String(channel.baseUrl).replace(/\/$/, ""), apiKey: String(channel.apiKey) };
  } catch (error) {
    console.error("读取识图渠道凭据失败", error);
  }
  channelCache = { value, at: Date.now() };
  return value;
}

/** GLM-OCR 走标准 API（按量计费）：优先 BIGMODEL_API_KEY（与联网搜索同一把），
 *  未配置时退用 glm-official 渠道 Key（Coding 套餐 Key 在标准 API 上会 1113，
 *  识图链自然落到 Flash 兜底——账号充值按量余额后 GLM-OCR 自动接管）。 */
function ocrApiKey(channel: ChannelCredentials): string {
  return process.env.BIGMODEL_API_KEY?.trim() || channel.apiKey;
}

/** 兼容 layout_parsing 与 chat/completions 两种返回形态，取正文文本。 */
function extractVisionText(body: unknown): string | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  const chatChoice = Array.isArray(record.choices) ? record.choices[0] : undefined;
  const chatContent = chatChoice && typeof chatChoice === "object" && !Array.isArray(chatChoice)
    ? (chatChoice as { message?: { content?: unknown } }).message?.content
    : undefined;
  const data = record.data && typeof record.data === "object" && !Array.isArray(record.data) ? record.data as Record<string, unknown> : undefined;
  for (const candidate of [chatContent, data?.content, data?.text, record.content, record.text]) {
    if (typeof candidate === "string" && candidate.trim().length > 0) return candidate.trim();
  }
  return null;
}

async function postJson(url: string, apiKey: string, body: unknown, connectTimeoutMs: number): Promise<unknown | null> {
  try {
    const response = await safeUpstreamFetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      connectTimeoutMs,
      signal: AbortSignal.timeout(PER_IMAGE_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    return await response.json().catch(() => null);
  } catch {
    return null;
  }
}

function ocrRecognize(imageUrlValue: string, apiKey: string): Promise<string | null> {
  return postJson(OCR_ENDPOINT, apiKey, { model: OCR_MODEL, file: imageUrlValue }, 15_000).then(extractVisionText);
}

function flashDescribe(imageUrlValue: string, channel: ChannelCredentials): Promise<string | null> {
  return postJson(`${channel.baseUrl}/chat/completions`, channel.apiKey, {
    model: FALLBACK_MODEL,
    messages: [{
      role: "user",
      content: [
        { type: "image_url", image_url: { url: imageUrlValue } },
        { type: "text", text: DESCRIBE_PROMPT },
      ],
    }],
    max_tokens: 2048,
    stream: false,
    thinking: { type: "disabled" },
  }, 20_000).then(extractVisionText);
}

/** 识图链：MCP analyze_image（用户钱包）→ GLM-OCR → glm-5.3-flash → null。 */
async function recognize(imageUrlValue: string, channel: ChannelCredentials, subject: VisionBillingSubject | null): Promise<string | null> {
  if (subject && isPublicHttpsUrl(imageUrlValue)) {
    const priceMicros = await mcpAnalyzeImagePrice();
    if (priceMicros !== null && priceMicros > 0) {
      try {
        const result: ChargedMcpCall = await callChargedMcpTool("analyze_image", { image_source: imageUrlValue, prompt: DESCRIBE_PROMPT }, priceMicros, {
          userId: subject.userId, callerKind: subject.callerKind, callerId: subject.callerId,
          upstreamModel: "glm/analyze_image", signal: subject.signal,
        }, invokeMcpTool);
        if (result.text.trim().length > 0) return result.text.trim();
      } catch (error) {
        // 预留失败（余额不足）、MCP 不可用或上游失败：降级到运营者识别链，
        // 不阻塞用户请求——错误仅在用量账本留痕（charged-call 已处理）。
        if (!(error instanceof McpToolUnavailableError)) console.error("MCP 识图失败，回退智谱账号识别链", error instanceof Error ? error.message : error);
      }
    }
  }
  return await ocrRecognize(imageUrlValue, ocrApiKey(channel)) ?? await flashDescribe(imageUrlValue, channel);
}

function cacheKey(imageUrlValue: string): string {
  return createHash("sha256").update(imageUrlValue).digest("hex");
}

function cachedDescription(imageUrlValue: string): { text: string | null } | undefined {
  const key = cacheKey(imageUrlValue);
  const hit = descriptionCache.get(key);
  if (!hit) return undefined;
  if (hit.expires <= Date.now()) {
    descriptionCache.delete(key);
    return undefined;
  }
  // LRU：命中后刷新插入顺序
  descriptionCache.delete(key);
  descriptionCache.set(key, hit);
  return hit;
}

function rememberDescription(imageUrlValue: string, text: string | null): void {
  const key = cacheKey(imageUrlValue);
  descriptionCache.delete(key);
  descriptionCache.set(key, { text, expires: Date.now() + (text === null ? FAILURE_CACHE_TTL_MS : CACHE_TTL_MS) });
  while (descriptionCache.size > CACHE_MAX_ENTRIES) {
    const oldest = descriptionCache.keys().next().value;
    if (oldest === undefined) break;
    descriptionCache.delete(oldest);
  }
}

/**
 * 把消息中的 image_url 块替换为文字描述（保留其余内容与顺序）。
 * 泛型保证调用方（completions 路由的 zod 类型）原样拿回同型消息数组。
 * subject 提供时（v1 路由的所有调用方都有计费身份）MCP analyze_image
 * 优先按次扣 subject（用户）钱包；未提供时跳过 MCP 直接走运营者识别链。
 * 描述结果：undefined = 超出单次识图上限（未调用）；null = 识图链失败。
 */
export async function adaptImagesForTextModel<T extends VisionMessage>(messages: T[], subject?: VisionBillingSubject): Promise<T[]> {
  if (!messagesHaveImageBlocks(messages)) return messages;
  // 收集出现顺序去重后的图片 URL；同图多次出现只识别一次
  const orderedUrls: string[] = [];
  const seen = new Set<string>();
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue;
    for (const block of message.content) {
      const image = asImageBlock(block);
      const url = image ? imageUrl(image) : null;
      if (url && !seen.has(url)) { seen.add(url); orderedUrls.push(url); }
    }
  }
  // 缓存命中的直接取；未命中的受单次上限约束，超限部分不调用识图
  const uncached: string[] = [];
  const resolved = new Map<string, string | null | undefined>();
  for (const url of orderedUrls) {
    const cached = cachedDescription(url);
    if (cached) { resolved.set(url, cached.text); continue; }
    if (uncached.length >= MAX_UNCACHED_PER_REQUEST) { resolved.set(url, undefined); continue; }
    uncached.push(url);
  }
  if (uncached.length) {
    const [channel, mcpPrice] = await Promise.all([visionChannel(), subject ? mcpAnalyzeImagePrice() : null]);
    // MCP 单价未配置（未开放）时也把 subject 置空：recognize 内再查一次没意义
    const activeSubject = mcpPrice !== null ? subject ?? null : null;
    const descriptions = channel
      ? await Promise.all(uncached.map(url => recognize(url, channel, activeSubject)))
      : uncached.map(() => null);
    for (const [index, url] of uncached.entries()) {
      const text = descriptions[index] ?? null;
      rememberDescription(url, text);
      resolved.set(url, text);
    }
  }
  // 按出现顺序重写消息：image_url 块 → 文字块
  let sequence = 0;
  return messages.map((message) => {
    if (!Array.isArray(message.content)) return message;
    const nextContent = message.content.map((block) => {
      const image = asImageBlock(block);
      if (!image) return block;
      sequence += 1;
      const url = imageUrl(image);
      const description = url ? resolved.get(url) : null;
      const text = description === undefined
        ? "（图片未识别：超出单次识图数量上限）"
        : description === null
        ? "（图片未能识别：识图服务暂不可用，请说明此限制，不要猜测图中内容）"
        : description;
      return { type: "text", text: `[图片 ${sequence} 内容] ${text}` };
    });
    return { ...message, content: nextContent };
  });
}
