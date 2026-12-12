import { probeFingerprint } from "@/providers/catalog/model-probe";
import { ChannelAttemptModel } from "@/providers/database/mongodb/models/channel-attempt";
import { resolveChannelCosts } from "@/providers/database/mongodb/models/channel";
import type { RoutingChannel } from "./model-routing";

type Candidate = RoutingChannel & Parameters<typeof resolveChannelCosts>[0] & { priority: number };
type Metrics = { success: number; latency: number };
const cache = new Map<string, { expires: number; pending: Promise<Metrics | null> }>();

async function readMetrics(channelId: unknown, routingFingerprint: string, now: number): Promise<Metrics> {
  const rows = await ChannelAttemptModel.find({
    channelId, routingFingerprint, createdAt: { $gte: new Date(now - 3600_000) },
  }).sort({ createdAt: -1 }).limit(100).select("status latencyMs").maxTimeMS(200).lean();
  const ok = rows.filter(row => row.status === "completed");
  // 给新渠道 5 次虚拟样本，避免首个请求决定接下来一小时的路由。
  return {
    success: (ok.length + 4.5) / (rows.length + 5),
    latency: (ok.reduce((sum, row) => sum + row.latencyMs, 0) + 5 * 3000) / (ok.length + 5),
  };
}

function metrics(channel: Candidate, model: string) {
  const upstreamModel = channel.models.find(mapping => mapping.public === model)!.upstream;
  const fingerprint = probeFingerprint({ baseUrl: channel.baseUrl, apiKey: channel.apiKey, publicModel: model, upstreamModel });
  const key = String(channel._id) + "/" + fingerprint;
  const now = Date.now();
  const cached = cache.get(key);
  if (cached && cached.expires > now) return cached.pending;
  const pending = readMetrics(channel._id, fingerprint, now).catch(() => {
    console.warn("读取渠道调度统计失败，沿用优先级顺序");
    return null;
  });
  if (cache.size >= 2048) cache.delete(cache.keys().next().value!);
  cache.set(key, { expires: now + 30_000, pending });
  return pending;
}

// 仅重排同级健康候选，既不删除备选，也不改变预留及结算价格。
export async function smartRoute<T extends Candidate>(channels: T[], model: string, input: number, output: number): Promise<T[]> {
  if (channels.length < 2) return channels;
  const tiers = new Map<number, T[]>();
  for (const channel of channels) {
    const group = tiers.get(channel.priority) ?? [];
    group.push(channel);
    tiers.set(channel.priority, group);
  }
  return (await Promise.all([...tiers.keys()].sort((a,b) => a - b).map(async priority => {
    const group = tiers.get(priority)!;
    if (group.length === 1) return group;
    const stats = await Promise.all(group.map(channel => metrics(channel, model)));
    if (stats.some(item => !item)) return group;
    const costs = group.map(channel => {
      const prices = resolveChannelCosts(channel, model);
      return prices ? prices.inputCostPer1kTokensMicros * input + prices.outputCostPer1kTokensMicros * output : null;
    });
    const cheapest = Math.min(...costs.map(cost => cost ?? Infinity));
    const ranked = group.map((channel, i) => {
      const { success, latency } = stats[i]!;
      const cost = costs[i];
      const economy = cost === null ? 0 : cost === 0 ? 1 : (cheapest + 1) / (cost + 1);
      return { channel, score: 65 * success + 20 * 3000 / (3000 + latency) + 15 * economy };
    });
    return ranked.sort((a, b) => b.score - a.score).map(row => row.channel);
  }))).flat();
}
