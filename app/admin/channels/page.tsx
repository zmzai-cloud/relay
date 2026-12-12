import { redirect } from "next/navigation";
import { LedgerHead } from "@/components/ledger-ui";

import { RelayShell } from "@/components/relay-shell";
import { getCurrentUser } from "@/providers/auth/session";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { ChannelModel } from "@/providers/database/mongodb/models/channel";

import { ChannelAdminPanel } from "./channel-admin-panel";
import { loginUrl } from "@/config/site-origin";

export const dynamic = "force-dynamic";

export const metadata = { title: "渠道与路由 · Relay admin" };


export default async function AdminChannelsPage() {
  const user = await getCurrentUser();

  if (!user) {
    redirect(loginUrl("/admin/channels"));
  }
  if (user.role !== "admin") {
    redirect("/dashboard");
  }

  await connectMongo();
  const channels = await ChannelModel.find().sort({ priority: 1 }).lean();
  const safe = channels.map((c) => ({
    _id: String(c._id),
    name: c.name,
    baseUrl: c.baseUrl,
    protocol: c.protocol,
    models: c.models,
    priority: c.priority,
    inputCostPer1kTokensMicros: c.inputCostPer1kTokensMicros,
    outputCostPer1kTokensMicros: c.outputCostPer1kTokensMicros,
    cacheReadCostPer1kTokensMicros: c.cacheReadCostPer1kTokensMicros,
    cacheWriteCostPer1kTokensMicros: c.cacheWriteCostPer1kTokensMicros,
    modelCosts: c.modelCosts ?? {},
    costMultiplier: c.costMultiplier ?? 1,
    executeMultiplier: c.executeMultiplier ?? 1,
    consecutiveFailures: c.consecutiveFailures ?? 0,
    cooldownUntil: c.cooldownUntil ? new Date(c.cooldownUntil).toISOString() : null,
    enabled: c.enabled,
    timeoutMs: c.timeoutMs,
  }));

  return (
    <RelayShell role="admin" userName={user.name}>
      <LedgerHead eyebrow="管理后台" title="渠道与路由" description="优先级数字越小越先尝试。同一模型、同一优先级的可用渠道按近 1 小时成功率、延迟与预计成本智能调度。指定渠道时仅走该渠道。" />
      <div className="mt-8"><ChannelAdminPanel initialChannels={safe} /></div>
    </RelayShell>
  );
}
