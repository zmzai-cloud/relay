import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  policy: { enabled: true, rates: { analyze_image: { enabled: true, priceMicros: 1250, costMicros: 300 } } },
  ready: true,
  invoke: null as null | ((name: string, params: Record<string, unknown>) => Promise<string>),
  usage: [] as Record<string, unknown>[],
  usageUpdates: [] as Record<string, unknown>[],
  reservations: [] as unknown[],
  settlements: [] as unknown[],
  releases: [] as unknown[],
}));

vi.mock("@/providers/database/mongodb/connection", () => ({ connectMongo: async () => {} }));
vi.mock("@/providers/database/mongodb/models/usage", () => ({
  UsageModel: {
    create: async (doc: Record<string, unknown>) => { state.usage.push(doc); return { _id: "usage-1" }; },
    updateOne: async (_filter: unknown, update: Record<string, unknown>) => { state.usageUpdates.push(update); return { matchedCount: 1 }; },
  },
}));
vi.mock("@/providers/mcp/settings", () => ({
  loadPolicy: async () => state.policy,
  ready: () => state.ready,
}));
vi.mock("@/providers/billing/service", () => ({
  BillingError: class extends Error { code: string; constructor(code: string) { super(code); this.code = code; } },
  reserveBalance: async (input: unknown) => { state.reservations.push(input); },
  releaseReservation: async (usageId: unknown) => { state.releases.push(usageId); },
  settleReservation: async (usageId: unknown, settlement: unknown) => { state.settlements.push({ usageId, settlement }); },
}));

import { callChargedMcpTool, McpToolUnavailableError } from "@/providers/mcp/charged-call";

const context = { userId: "user-1", callerKind: "session" as const, callerId: "user-1", upstreamModel: "glm/analyze_image", signal: new AbortController().signal };
const invoke = vi.fn<(name: string, params: Record<string, unknown>, cancel: AbortSignal) => Promise<string>>();

beforeEach(() => {
  vi.clearAllMocks();
  state.policy = { enabled: true, rates: { analyze_image: { enabled: true, priceMicros: 1250, costMicros: 300 } } };
  state.ready = true;
  state.usage = [];
  state.usageUpdates = [];
  state.reservations = [];
  state.settlements = [];
  state.releases = [];
});

describe("callChargedMcpTool", () => {
  it("reserves, invokes and settles with the policy rate snapshot", async () => {
    invoke.mockResolvedValue("识别文本");
    const result = await callChargedMcpTool("analyze_image", { image_source: "https://x.example/a.png", prompt: "描述" }, 1250, context, invoke);
    expect(result).toEqual({ requestId: expect.stringMatching(/^[0-9a-f-]{36}$/), chargedMicros: 1250, text: "识别文本" });
    expect(state.usage[0]).toMatchObject({ model: "mcp/analyze_image", upstreamModel: "glm/analyze_image", status: "processing", callerKind: "session" });
    expect(state.reservations).toHaveLength(1);
    expect(invoke).toHaveBeenCalledWith("analyze_image", { image_source: "https://x.example/a.png", prompt: "描述" }, context.signal);
    expect(state.settlements).toHaveLength(1);
    expect(state.settlements[0]).toMatchObject({ settlement: { chargedMicros: 1250, costMicros: 300, channelId: null } });
    expect(state.releases).toHaveLength(0);
  });

  it("refunds and marks failed when the upstream invoke fails", async () => {
    invoke.mockRejectedValue(new Error("upstream down"));
    await expect(callChargedMcpTool("analyze_image", {}, 1250, context, invoke)).rejects.toThrow("upstream down");
    expect(state.settlements).toHaveLength(0);
    expect(state.releases).toHaveLength(1);
    expect(state.usageUpdates[0]).toMatchObject({ $set: { status: "failed", lastError: "MCP_UPSTREAM_FAILED" } });
  });

  it("rejects without reserving when the tool is disabled or not ready", async () => {
    state.policy = { enabled: false, rates: state.policy.rates };
    await expect(callChargedMcpTool("analyze_image", {}, 1250, context, invoke)).rejects.toBeInstanceOf(McpToolUnavailableError);
    state.ready = false;
    await expect(callChargedMcpTool("analyze_image", {}, 1250, context, invoke)).rejects.toBeInstanceOf(McpToolUnavailableError);
    expect(invoke).not.toHaveBeenCalled();
    expect(state.reservations).toHaveLength(0);
  });
});
