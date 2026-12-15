import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  channel: null as { baseUrl: string; apiKey: string } | null,
  calls: [] as { url: string; body: Record<string, unknown> | null; authorization?: string }[],
  ocr: { ok: true, body: { content: "OCR 识别结果" } } as { ok: boolean; body: unknown },
  flash: { ok: true, body: { choices: [{ message: { role: "assistant", content: "Flash 描述" } }] } } as { ok: boolean; body: unknown },
  mcp: { priceMicros: 0, invoke: null as null | ((name: string, params: Record<string, unknown>) => Promise<string>) },
}));

vi.mock("@/providers/database/mongodb/connection", () => ({ connectMongo: async () => {} }));
vi.mock("@/providers/database/mongodb/models/channel", () => ({
  ChannelModel: { findOne: () => ({ select: () => ({ lean: async () => state.channel }) }) },
}));
vi.mock("@/providers/mcp/settings", () => ({
  availableTools: async () => state.mcp.priceMicros > 0 ? [{ name: "analyze_image", priceMicros: state.mcp.priceMicros }] : [],
  loadPolicy: async () => ({}),
  ready: () => true,
}));
vi.mock("@/providers/mcp/charged-call", () => ({
  McpToolUnavailableError: class extends Error {},
  callChargedMcpTool: async (_name: string, params: Record<string, unknown>, priceMicros: number, context: Record<string, unknown>) => {
    state.calls.push({ url: "mcp://analyze_image", body: { ...params, priceMicros, ...context } as Record<string, unknown> });
    if (!state.mcp.invoke) throw Error("MCP_UPSTREAM_FAILED");
    return { requestId: "mcp-req", chargedMicros: priceMicros, text: await state.mcp.invoke(_name, params) };
  },
}));
vi.mock("@/providers/network/safe-upstream-fetch", () => ({
  safeUpstreamFetch: async (url: string, init: { body?: string; headers?: Record<string, string> } = {}) => {
    state.calls.push({ url, body: init.body ? JSON.parse(init.body) as Record<string, unknown> : null, authorization: init.headers?.Authorization });
    if (url.includes("layout_parsing")) {
      if (!state.ocr.ok) return new Response(JSON.stringify({ error: { code: "1113", message: "余额不足" } }), { status: 200 });
      return new Response(JSON.stringify(state.ocr.body), { status: 200 });
    }
    if (!state.flash.ok) return new Response(JSON.stringify({ error: { code: "1113", message: "余额不足" } }), { status: 200 });
    return new Response(JSON.stringify(state.flash.body), { status: 200 });
  },
}));

import { adaptImagesForTextModel, messagesHaveImageBlocks, resetVisionAdaptationForTest } from "@/providers/channels/vision-adaptation";

const IMAGE = "data:image/png;base64,AAAA";
const IMAGE_2 = "data:image/png;base64,BBBB";
const imageMessage = (url: string, text = "看图") => ({ role: "user", content: [{ type: "text", text }, { type: "image_url", image_url: { url } }] });

beforeEach(() => {
  vi.clearAllMocks();
  resetVisionAdaptationForTest();
  state.channel = { baseUrl: "https://coding.example", apiKey: "zhipu-key" };
  state.calls = [];
  state.ocr = { ok: true, body: { content: "OCR 识别结果" } };
  state.flash = { ok: true, body: { choices: [{ message: { role: "assistant", content: "Flash 描述" } }] } };
  state.mcp = { priceMicros: 0, invoke: async () => "MCP 识图结果" };
});

describe("messagesHaveImageBlocks", () => {
  it("detects image_url blocks only", () => {
    expect(messagesHaveImageBlocks([{ role: "user", content: "hi" }])).toBe(false);
    expect(messagesHaveImageBlocks([{ role: "user", content: null }])).toBe(false);
    expect(messagesHaveImageBlocks([{ role: "user", content: [{ type: "text", text: "hi" }] }])).toBe(false);
    expect(messagesHaveImageBlocks([imageMessage(IMAGE)])).toBe(true);
  });
});

describe("adaptImagesForTextModel", () => {
  it("replaces image blocks with OCR text and keeps the rest untouched", async () => {
    const messages = [
      { role: "system", content: "你是助手" },
      imageMessage(IMAGE, "这是什么"),
    ] as const;
    const adapted = await adaptImagesForTextModel([...messages]);
    expect(adapted[0]).toEqual(messages[0]);
    expect(adapted[1].content).toEqual([
      { type: "text", text: "这是什么" },
      { type: "text", text: "[图片 1 内容] OCR 识别结果" },
    ]);
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0].url).toContain("layout_parsing");
    expect(state.calls[0].body).toMatchObject({ model: "glm-ocr", file: IMAGE });
  });

  it("falls back to glm-5.3-flash when OCR has no pay-as-you-go balance", async () => {
    state.ocr = { ok: false, body: {} };
    const adapted = await adaptImagesForTextModel([imageMessage(IMAGE)]);
    expect((adapted[0].content as unknown[])[1]).toMatchObject({ type: "text", text: "[图片 1 内容] Flash 描述" });
    expect(state.calls.map(call => call.url)).toEqual(["https://open.bigmodel.cn/api/paas/v4/layout_parsing", "https://coding.example/chat/completions"]);
    expect(state.calls[1].body).toMatchObject({
      model: "glm-5.3-flash",
      thinking: { type: "disabled" },
      messages: [{ role: "user", content: [
        { type: "image_url", image_url: { url: IMAGE } },
        expect.objectContaining({ type: "text" }),
      ] }],
    });
  });

  it("keeps a placeholder when the whole chain fails, and negative-caches the failure", async () => {
    state.ocr = { ok: false, body: {} };
    state.flash = { ok: false, body: {} };
    const adapted = await adaptImagesForTextModel([imageMessage(IMAGE)]);
    expect((adapted[0].content as unknown[])[1]).toMatchObject({ type: "text", text: expect.stringContaining("图片未能识别") });
    expect(state.calls).toHaveLength(2);
    await adaptImagesForTextModel([imageMessage(IMAGE)]);
    expect(state.calls).toHaveLength(2);
  });

  it("recognizes each unique image once and numbers every occurrence", async () => {
    const messages = [
      imageMessage(IMAGE),
      { role: "assistant", content: "上一轮" },
      { ...imageMessage(IMAGE), role: "user" },
      imageMessage(IMAGE_2),
    ];
    const adapted = await adaptImagesForTextModel(messages);
    expect(state.calls).toHaveLength(2);
    const blocks = adapted.flatMap(message => Array.isArray(message.content) ? message.content : []);
    const imageTexts = blocks.filter(block => (block as { text?: string }).text?.startsWith("[图片"));
    expect(imageTexts.map(block => (block as { text: string }).text)).toEqual([
      "[图片 1 内容] OCR 识别结果",
      "[图片 2 内容] OCR 识别结果",
      "[图片 3 内容] OCR 识别结果",
    ]);
  });

  it("reuses the success cache across requests without re-calling the vision chain", async () => {
    await adaptImagesForTextModel([imageMessage(IMAGE)]);
    await adaptImagesForTextModel([imageMessage(IMAGE)]);
    expect(state.calls).toHaveLength(1);
  });

  it("stops recognizing beyond the per-request cap and marks the rest", async () => {
    const messages = Array.from({ length: 17 }, (_, index) => imageMessage(`data:image/png;base64,${index}`));
    const adapted = await adaptImagesForTextModel(messages);
    expect(state.calls).toHaveLength(16);
    const texts = (adapted[16].content as { text: string }[]).map(block => block.text);
    expect(texts[1]).toContain("超出单次识图数量上限");
  });

  it("leaves placeholders when the vision channel is unavailable", async () => {
    state.channel = null;
    const adapted = await adaptImagesForTextModel([imageMessage(IMAGE)]);
    expect((adapted[0].content as unknown[])[1]).toMatchObject({ type: "text", text: expect.stringContaining("图片未能识别") });
    expect(state.calls).toHaveLength(0);
  });

  it("prefers BIGMODEL_API_KEY for the standard-API OCR call when configured", async () => {
    process.env.BIGMODEL_API_KEY = "standard-api-key";
    try {
      await adaptImagesForTextModel([imageMessage(IMAGE)]);
      expect(state.calls[0].url).toContain("layout_parsing");
      expect(state.calls[0].authorization).toBe("Bearer standard-api-key");
      expect((state.calls[0].body as { model?: string }).model).toBe("glm-ocr");
    } finally {
      delete process.env.BIGMODEL_API_KEY;
    }
  });

  it("routes public https images through the wallet-billed MCP first", async () => {
    state.mcp.priceMicros = 1250;
    const PUBLIC = "https://cdn.example.com/photo.png";
    const adapted = await adaptImagesForTextModel([imageMessage(PUBLIC)], { userId: "user-1", callerKind: "apikey", callerId: "key-1", signal: new AbortController().signal });
    expect((adapted[0].content as unknown[])[1]).toMatchObject({ type: "text", text: "[图片 1 内容] MCP 识图结果" });
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0]).toMatchObject({
      url: "mcp://analyze_image",
      body: { image_source: PUBLIC, priceMicros: 1250, userId: "user-1", callerKind: "apikey", callerId: "key-1", upstreamModel: "glm/analyze_image" },
    });
  });

  it("skips MCP for data URLs and when the subject is missing", async () => {
    state.mcp.priceMicros = 1250;
    // data URL：MCP 不支持，直接走智谱账号链
    await adaptImagesForTextModel([imageMessage(IMAGE)], { userId: "user-1", callerKind: "session", callerId: "user-1", signal: new AbortController().signal });
    expect(state.calls[0].url).toContain("layout_parsing");
    // 无计费主体（subject 缺省）：跳过 MCP
    resetVisionAdaptationForTest();
    state.calls = [];
    await adaptImagesForTextModel([imageMessage("https://cdn.example.com/photo.png")]);
    expect(state.calls[0].url).toContain("layout_parsing");
  });

  it("falls back to the operator chain when the MCP call fails or is disabled", async () => {
    // 策略未开放（单价 0）
    await adaptImagesForTextModel([imageMessage("https://cdn.example.com/photo.png")], { userId: "user-1", callerKind: "session", callerId: "user-1", signal: new AbortController().signal });
    expect(state.calls[0].url).toContain("layout_parsing");
    // MCP 上游失败：降级 OCR
    resetVisionAdaptationForTest();
    state.calls = [];
    state.mcp = { priceMicros: 1250, invoke: null };
    const adapted = await adaptImagesForTextModel([imageMessage("https://cdn.example.com/photo.png")], { userId: "user-1", callerKind: "session", callerId: "user-1", signal: new AbortController().signal });
    expect((adapted[0].content as unknown[])[1]).toMatchObject({ type: "text", text: "[图片 1 内容] OCR 识别结果" });
    expect(state.calls.map(call => call.url)).toEqual(["mcp://analyze_image", expect.stringContaining("layout_parsing")]);
  });

  it("caches MCP results like any other description", async () => {
    state.mcp.priceMicros = 1250;
    const PUBLIC = "https://cdn.example.com/photo.png";
    const subject = { userId: "user-1", callerKind: "session" as const, callerId: "user-1", signal: new AbortController().signal };
    await adaptImagesForTextModel([imageMessage(PUBLIC)], subject);
    await adaptImagesForTextModel([imageMessage(PUBLIC)], subject);
    expect(state.calls).toHaveLength(1);
  });
});
