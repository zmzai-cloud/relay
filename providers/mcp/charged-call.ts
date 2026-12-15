import { randomUUID } from "node:crypto";

import { connectMongo } from "@/providers/database/mongodb/connection";
import { UsageModel } from "@/providers/database/mongodb/models/usage";
import {
  BillingError,
  releaseReservation,
  reserveBalance,
  settleReservation,
} from "@/providers/billing/service";
import { loadPolicy, ready } from "./settings";
import type { Tool } from "./catalog";

/**
 * MCP 工具调用 + 按次计费的统一执行入口（2026-12-15）。
 * /api/v1/mcp（Code 客户端显式调用）与网关层识图（文本模型的 image_url
 * 块先经 analyze_image 转文字）共用：同一份策略开关、同一套
 * 预留 → 调用 → 结算 / 失败退款事务与用量账本。
 * 调用失败不扣款；预留失败（余额不足）原样抛 BillingError，由调用方决定
 * 是拒绝请求还是降级到其他识别链。
 */

export class McpToolUnavailableError extends Error {
  constructor(reason: "disabled" | "not_ready") {
    super(reason === "disabled" ? "MCP_TOOL_DISABLED" : "MCP_TOOL_NOT_READY");
    this.name = "McpToolUnavailableError";
  }
}

export interface ChargedMcpCall {
  requestId: string;
  chargedMicros: number;
  text: string;
}

export interface McpCallContext {
  /** 计费主体（用户）。 */
  userId: string;
  /** 请求方身份：网关识图来自任何调用方形态，记录实际来源便于用量页区分。 */
  callerKind: "session" | "apikey" | "sandbox_key" | "agent_service";
  callerId: string;
  /** 上游标识（用量页 upstreamModel 字段）。 */
  upstreamModel: string;
  /** 取消信号：外部取消不结算。 */
  signal: AbortSignal;
}

/** 调一次计费型 MCP 工具：策略校验 → 预留 → 调用 → 结算；失败退款。 */
export async function callChargedMcpTool(
  name: Tool,
  params: Record<string, unknown>,
  priceMicros: number,
  context: McpCallContext,
  invoke: (name: Tool, params: Record<string, unknown>, cancel: AbortSignal) => Promise<string>,
): Promise<ChargedMcpCall> {
  const policy = await loadPolicy();
  const rate = policy.rates[name];
  if (!policy.enabled || !rate.enabled) throw new McpToolUnavailableError("disabled");
  if (!ready(name)) throw new McpToolUnavailableError("not_ready");
  const requestId = randomUUID();
  await connectMongo();
  const began = Date.now();
  const usage = await UsageModel.create({
    userId: context.userId,
    callerKind: context.callerKind,
    callerId: context.callerId,
    requestId: "mcp:" + requestId,
    model: "mcp/" + name,
    upstreamModel: context.upstreamModel,
    status: "processing",
  });
  let stage: "reserve" | "call" | "settle" = "reserve";
  try {
    await reserveBalance({ usageId: usage._id, userId: context.userId, apiKeyId: null, amountMicros: priceMicros });
    stage = "call";
    context.signal.throwIfAborted();
    const text = await invoke(name, params, context.signal);
    context.signal.throwIfAborted();
    stage = "settle";
    await settleReservation(usage._id, {
      chargedMicros: priceMicros,
      costMicros: rate.costMicros,
      channelId: null,
      upstreamModel: context.upstreamModel,
      latencyMs: Date.now() - began,
      promptTokens: 0, completionTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
      inputPricePer1kMicros: 0, outputPricePer1kMicros: 0, cacheReadPricePer1kMicros: 0, cacheWritePricePer1kMicros: 0,
      inputCostPer1kTokensMicros: 0, outputCostPer1kTokensMicros: 0, cacheReadCostPer1kTokensMicros: 0, cacheWriteCostPer1kTokensMicros: 0,
    });
    return { requestId, chargedMicros: priceMicros, text };
  } catch (error) {
    if (!(error instanceof BillingError)) {
      await releaseReservation(usage._id).catch(() => undefined);
      await UsageModel.updateOne({ _id: usage._id, status: "processing" }, { $set: { status: stage === "settle" ? "unsettled" : "failed", lastError: stage === "call" ? "MCP_UPSTREAM_FAILED" : "BILLING_UNAVAILABLE", latencyMs: Date.now() - began } }).catch(() => undefined);
    } else {
      await UsageModel.updateOne({ _id: usage._id, status: "processing" }, { $set: { status: "failed", lastError: error.code, latencyMs: Date.now() - began } }).catch(() => undefined);
    }
    throw error;
  }
}
