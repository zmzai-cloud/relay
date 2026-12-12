import { Types } from "mongoose";
import { expect, it, vi } from "vitest";
import { useMongoReplica } from "./mongo-replica";
import { probeFingerprint } from "@/providers/catalog/model-probe";
import { ChannelAttemptModel } from "@/providers/database/mongodb/models/channel-attempt";
import { smartRoute } from "@/providers/channels/smart-routing";

useMongoReplica();
function channel(cost: number | null, priority = 10) {
  return {
    _id: new Types.ObjectId(), priority, baseUrl: "https://example.org", apiKey: "test",
    models: [{ public: "m", upstream: "up" }],
    modelCosts: {}, inputCostPer1kTokensMicros: cost, outputCostPer1kTokensMicros: cost,
    cacheReadCostPer1kTokensMicros: null, cacheWriteCostPer1kTokensMicros: null,
  };
}
async function samples(ch: ReturnType<typeof channel>, latencyMs: number, successes = 10, age = 0) {
  const routingFingerprint = probeFingerprint({ ...ch, publicModel: "m", upstreamModel: "up" });
  await ChannelAttemptModel.insertMany(Array.from({ length: 10 }, (_, i) => ({
    channelId: ch._id, routingFingerprint, upstreamModel: "up", usageId: new Types.ObjectId(),
    latencyMs, status: i < successes ? "completed" : "failed", costStatus: "known",
    createdAt: new Date(Date.now() - age),
  })));
}
const route = (channels: ReturnType<typeof channel>[]) => smartRoute(channels, "m", 1000, 250);

it("同优先级按模型覆盖价比成本，未知成本不视作免费，保留备选", async () => {
  const cheap = { ...channel(100), modelCosts: { m: { inputCostPer1kTokensMicros: 1, outputCostPer1kTokensMicros: 2 } } };
  const unknown = channel(null), expensive = channel(30), backup = channel(0, 20);
  expect(await route([unknown, expensive, cheap, backup])).toEqual([cheap, expensive, unknown, backup]);
});
it("优先稳定上游，同成功率时优先低延迟，过期和不同凭据样本隔离", async () => {
  const unreliable = channel(1), slow = channel(5), fast = channel(5);
  await samples(unreliable, 50, 2);
  await samples(slow, 12000);
  await samples(fast, 300);
  await samples(fast, 1000, 0, 61 * 60_000);
  await samples({ ...fast, apiKey: "old" }, 1000, 0);
  expect(await route([unreliable, slow, fast])).toEqual([fast, slow, unreliable]);
});
it("并发请求复用统计，读取失败按原顺序，单渠道跳过读取", async () => {
  const a = channel(50), b = channel(2);
  const find = vi.spyOn(ChannelAttemptModel, "find").mockImplementation(() => { throw Error("timeout"); });
  try {
    expect(await route([a])).toEqual([a]);
    expect(find).not.toHaveBeenCalled();
    expect(await Promise.all([route([a,b]), route([a,b])])).toEqual([[a,b],[a,b]]);
    expect(find.mock.calls.length).toBeLessThanOrEqual(2);
  } finally { find.mockRestore(); }
});
