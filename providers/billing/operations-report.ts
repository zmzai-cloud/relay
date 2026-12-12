import type { PipelineStage } from "mongoose";
import { ChannelAttemptModel } from "@/providers/database/mongodb/models/channel-attempt";
import { UsageModel } from "@/providers/database/mongodb/models/usage";

const DAY = 86_400_000;
const OFFSET = 8 * 3600_000;
const empty = () => ({ calls: 0, tokens: 0, revenue: 0, knownRevenue: 0, cost: 0, profit: 0, unknown: 0 });
type Totals = ReturnType<typeof empty>;
export type ReportRow = Totals & { name: string };
type Daily = Totals & { _id: { day: string; model: string; channel: string | null } };

function add(target: Totals, source: Totals) {
  target.calls += source.calls;
  target.tokens += source.tokens;
  target.revenue += source.revenue;
  target.knownRevenue += source.knownRevenue;
  target.cost += source.cost;
  target.profit += source.profit;
  target.unknown += source.unknown;
}

function costStages(): (PipelineStage.Set | PipelineStage.Lookup)[] {
  return [
    // 历史零成本可能是缺失的报价。只为这些记录按 usageId 查找上游凭证。
    { $set: { attemptKey: { $cond: [{ $eq: ["$costMicros", 0] }, "$_id", null] } } },
    { $lookup: {
      from: ChannelAttemptModel.collection.name, localField: "attemptKey", foreignField: "usageId",
      pipeline: [{ $match: { status: "completed", costStatus: "known" } }, { $project: { _id: 1 } }, { $limit: 1 }],
      as: "priced",
    } },
    { $set: { known: { $or: [
      { $gt: ["$costMicros", 0] }, { $gt: [{ $size: "$priced" }, 0] },
      { $gt: ["$inputCostPer1kTokensMicros", 0] }, { $gt: ["$outputCostPer1kTokensMicros", 0] },
    ] } } },
  ];
}

function financialSums() {
  return {
    calls: { $sum: 1 }, tokens: { $sum: "$totalTokens" }, revenue: { $sum: "$chargedMicros" },
    knownRevenue: { $sum: { $cond: ["$known", "$chargedMicros", 0] } },
    cost: { $sum: "$costMicros" },
    profit: { $sum: { $cond: ["$known", "$grossProfitMicros", 0] } },
    unknown: { $sum: { $cond: ["$known", 0, 1] } },
  };
}

/** 首页保留滚动时间窗口，失败与待结算仅计入请求数。 */
export async function usageWindow(since: Date, now = new Date()) {
  const [row] = await UsageModel.aggregate<{ requests: { count: number }[]; settled: Totals[] }>([
    { $match: { createdAt: { $gte: since, $lte: now }, status: { $in: ["completed", "failed", "unsettled"] } } },
    { $facet: {
      requests: [{ $count: "count" }],
      settled: [
        { $match: { status: "completed" } },
        ...costStages(),
        { $group: { _id: null, ...financialSums() } },
      ],
    } },
  ]);
  const totals = row?.settled[0] ?? empty();
  return { ...totals, requests: row?.requests[0]?.count ?? 0, completed: totals.calls };
}

export async function operationsReport(days: 7 | 30, now = new Date()) {
  const midnight = Math.floor((now.getTime() + OFFSET) / DAY) * DAY - OFFSET;
  const start = new Date(midnight - (days - 1) * DAY);
  const previousStart = new Date(start.getTime() - days * DAY);
  const dates = Array.from({ length: days }, (_, i) =>
    new Date(start.getTime() + OFFSET + i * DAY).toISOString().slice(0, 10));
  const current = { createdAt: { $gte: start, $lte: now } };
  const [daily, users, unsettled] = await Promise.all([
    UsageModel.aggregate<Daily>([
      { $match: { ...current, status: "completed" } },
      ...costStages(),
      { $group: {
        _id: {
          day: { $dateToString: { date: "$createdAt", timezone: "Asia/Shanghai", format: "%Y-%m-%d" } },
          model: "$model", channel: { $toString: "$channelId" },
        },
        ...financialSums(),
      } },
    ]),
    UsageModel.aggregate<{ previous: number; active: number; returned: number }>([
      { $match: { createdAt: { $gte: previousStart, $lte: now }, status: "completed", userId: { $ne: null } } },
      { $group: {
        _id: "$userId",
        previous: { $max: { $cond: [{ $lt: ["$createdAt", start] }, 1, 0] } },
        active: { $max: { $cond: [{ $gte: ["$createdAt", start] }, 1, 0] } },
      } },
      { $group: {
        _id: null, previous: { $sum: "$previous" }, active: { $sum: "$active" },
        returned: { $sum: { $multiply: ["$previous", "$active"] } },
      } },
    ]),
    UsageModel.countDocuments({ ...current, status: "unsettled" }),
  ]);

  const totals = empty();
  const models = new Map<string, ReportRow & { daily: Map<string, Totals> }>();
  const channels = new Map<string, ReportRow>();
  for (const row of daily) {
    const { model, channel, day } = row._id;
    add(totals, row);
    const entry = models.get(model) ?? { ...empty(), name: model, daily: new Map<string, Totals>() };
    add(entry, row);
    const point = entry.daily.get(day) ?? empty();
    add(point, row);
    entry.daily.set(day, point);
    models.set(model, entry);
    if (channel) {
      const item = channels.get(channel) ?? { ...empty(), name: channel };
      add(item, row);
      channels.set(channel, item);
    }
  }
  const { previous = 0, active = 0, returned = 0 } = users[0] ?? {};
  const unpriced = (row: Totals) => Number(row.unknown === row.calls);
  return {
    dates, totals, unsettled,
    retention: { previous, active, returned, percent: previous ? returned * 100 / previous : null },
    byModel: [...models.values()].map(({ daily, ...row }) => ({
      ...row, trend: dates.map(date => {
        const day = daily.get(date);
        return day && unpriced(day) ? null : day?.profit ?? 0;
      }),
    })).sort((a, b) => unpriced(a) - unpriced(b) || b.profit - a.profit || a.name.localeCompare(b.name)),
    byChannel: [...channels.values()].sort((a, b) =>
      unpriced(a) - unpriced(b) || b.cost - a.cost || a.name.localeCompare(b.name)),
  };
}
