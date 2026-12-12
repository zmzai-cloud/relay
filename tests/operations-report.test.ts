import { Types } from "mongoose";
import { expect, it } from "vitest";
import { useMongoReplica } from "./mongo-replica";
import { UsageModel } from "@/providers/database/mongodb/models/usage";
import { ChannelAttemptModel } from "@/providers/database/mongodb/models/channel-attempt";
import { operationsReport, usageWindow } from "@/providers/billing/operations-report";

useMongoReplica();
const now = new Date("2026-12-12T10:00:00Z");
const ids = Array.from({ length: 6 }, () => new Types.ObjectId());
const [a, b, c, first, second, third] = ids;
async function call(userId: Types.ObjectId, channelId: Types.ObjectId, at: string, cost = 30, status = "completed", model = "m") {
  return UsageModel.create({
    requestId: String(new Types.ObjectId()), userId, callerId: String(userId), channelId,
    model, upstreamModel: "up", status, createdAt: new Date(at), totalTokens: 20,
    chargedMicros: 100, costMicros: cost, grossProfitMicros: 100 - cost,
  });
}

it("按北京时间跨日，两个周期分别去重，排除未结算、失败和未来调用", async () => {
  await call(c, first, "2026-11-28T15:59:59Z");
  await call(a, first, "2026-11-28T16:00:00Z");
  await call(b, second, "2026-12-05T15:59:59Z");
  await call(a, first, "2026-12-05T16:00:00Z");
  await call(a, first, "2026-12-05T16:01:00Z");
  await call(c, second, "2026-12-12T09:00:00Z", 200);
  await call(b, first, "2026-12-10T08:00:00Z", 100, "failed");
  await call(b, first, "2026-12-10T08:00:00Z", 100, "unsettled");
  await call(b, first, "2026-12-12T10:01:00Z");
  const report = await operationsReport(7, now);
  expect(report.retention).toEqual({ previous: 2, active: 2, returned: 1, percent: 50 });
  expect(report.unsettled).toBe(1);
  expect(await usageWindow(new Date("2026-12-05T16:00:00Z"), now)).toMatchObject({
    requests: 5, completed: 3, knownRevenue: 300, cost: 260, profit: 40,
  });
  expect(report.totals).toMatchObject({ calls: 3, revenue: 300, cost: 260, profit: 40, tokens: 60 });
  expect(report.byChannel.map(row => row.name)).toEqual([String(second), String(first)]);
  expect(report.dates[0]).toBe("2026-12-06");
  expect(report.byModel[0].trend).toEqual([140, 0, 0, 0, 0, 0, -100]);
});
it("区分未配置成本与零成本，缺少可对比用户时不显示虚假留存", async () => {
  await call(a, third, "2026-12-11T16:00:00Z", 0, "completed", "unknown");
  const free = await call(b, first, "2026-12-11T16:00:00Z", 0);
  await ChannelAttemptModel.create({ usageId: free._id, channelId: first, upstreamModel: "up",
    status: "completed", latencyMs: 10, costStatus: "known" });
  const report = await operationsReport(30, now);
  expect(report.retention.percent).toBeNull();
  expect(await usageWindow(new Date(now.getTime() - 86400000), now)).toMatchObject({
    requests: 2, completed: 2, revenue: 200, knownRevenue: 100, cost: 0, profit: 100, unknown: 1,
  });
  expect(report.totals).toMatchObject({ revenue: 200, profit: 100, knownRevenue: 100, unknown: 1 });
  expect(report.byModel.find(row => row.name === "unknown")?.trend[29]).toBeNull();
  expect(report.byModel.find(row => row.name === "m")?.trend[29]).toBe(100);
});
it("空时段没有虚构的渠道或模型", async () => {
  const report = await operationsReport(30, now);
  expect(report.byModel).toEqual([]);
  expect(report.byChannel).toEqual([]);
  expect(report.dates).toHaveLength(30);
  expect(report.totals.calls).toBe(0);
  expect(await usageWindow(now, now)).toMatchObject({ requests: 0, completed: 0 });
});
