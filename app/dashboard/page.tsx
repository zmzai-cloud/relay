import Link from "next/link";
import { redirect } from "next/navigation";
import { Types } from "mongoose";

import { Badge, Icon } from "@zmzai/theme";
import { ledgerNum, ledgerTh } from "@/components/ledger-ui";
import { RelayShell } from "@/components/relay-shell";
import { getCurrentUser } from "@/providers/auth/session";
import { loginUrl } from "@/config/site-origin";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { BalanceAccountModel } from "@/providers/database/mongodb/models/balance";
import { UsageModel } from "@/providers/database/mongodb/models/usage";
import { cnyMicrosLabel } from "@/providers/billing/currency";
import { ensureWelcomeCredit } from "@/providers/billing/onboarding";

import { QuickStart } from "./quick-start";
import { Ribbon } from "@/components/relay-mark";
import { getServerEnv } from "@/config/env";
import { ApiKeyModel } from "@/providers/database/mongodb/models/apikey";
import { getPublicChannels } from "@/providers/catalog/public-models";
import { SpendChart } from "./spend-chart";

export const dynamic = "force-dynamic";

const money = (value: number) => cnyMicrosLabel(value);

const statusVariant = (status: string): "success" | "danger" | "warning" | "outline" => {
  if (status === "completed") return "success";
  if (status === "failed") return "danger";
  if (status === "unsettled") return "warning";
  return "outline";
};
const statusLabel = (status: string): string => {
  if (status === "completed") return "成功";
  if (status === "failed") return "失败";
  if (status === "unsettled") return "待结算";
  return status;
};

function formatRelative(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  const diffMs = Date.now() - d.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return "刚刚";
  if (diffMins < 60) return `${diffMins} 分钟前`;
  if (diffMins < 1440) return `${Math.floor(diffMins / 60)} 小时前`;
  if (diffMins < 43200) return `${Math.floor(diffMins / 1440)} 天前`;
  return d.toLocaleDateString("zh-CN", { month: "short", day: "numeric" });
}

const dayMs = 86400000;

async function spendByDay(userId: Types.ObjectId, days: number) {
  const now = Date.now();
  const offset = 8 * 3600000;
  const start = Math.floor((now + offset) / dayMs) * dayMs - offset - (days - 1) * dayMs;
  const rows = await UsageModel.aggregate<{ _id: { day: string; model: string }; amount: number; calls: number }>([
    { $match: { userId, status: "completed", createdAt: { $gte: new Date(start), $lte: new Date(now) } } },
    { $group: {
      _id: { model: "$model", day: { $dateToString: { date: "$createdAt", timezone: "Asia/Shanghai", format: "%Y-%m-%d" } } },
      amount: { $sum: "$chargedMicros" }, calls: { $sum: 1 },
    } },
  ]);
  const calendar = new Map<string, number>();
  const models = new Map<string, number>();
  for (let i = 0; i < days; i++) calendar.set(new Date(start + offset + i * dayMs).toISOString().slice(0,10), 0);
  let calls = 0, total = 0;
  for (const { _id, amount, calls: count } of rows) {
    calendar.set(_id.day, (calendar.get(_id.day) ?? 0) + amount);
    models.set(_id.model, (models.get(_id.model) ?? 0) + amount);
    total += amount;
    calls += count;
  }
  return { total, calls, points: Array.from(calendar), ranking: Array.from(models).sort((a,b) => b[1] - a[1]) };
}

export default async function DashboardPage({ searchParams }: {
  searchParams: Promise<{ days?: string; model?: string; keyId?: string }>;
}) {
  const params = await searchParams;
  const days = params.days === "30" ? 30 : 7;
  const requested = typeof params.model === "string" ? params.model : undefined;
  const user = await getCurrentUser();
  if (!user) {
    const target = requested ? "/dashboard?model=" + encodeURIComponent(requested) : "/dashboard";
    if (getServerEnv().AUTH_PROVIDER === "local") redirect("/login?next=" + encodeURIComponent(target));
    redirect(loginUrl(target));
  }
  const uid = new Types.ObjectId(user.id);
  await connectMongo();
  await ensureWelcomeCredit(user.id);
  const [account, usage, spend, channels, keys] = await Promise.all([
    BalanceAccountModel.findOne({ userId: uid }).lean(),
    UsageModel.find({ userId: uid }).sort({ createdAt: -1 }).limit(8).lean(),
    spendByDay(uid, days),
    getPublicChannels(),
    ApiKeyModel.find({ userId: uid, status: "active" }).sort({ createdAt: -1 }).select("name prefix allowedModels").lean(),
  ]);
  const models = [...new Set(channels.flatMap(c => c.models.filter(m => m.available).map(m => m.model)))];
  const available = Math.max(0, (account?.balanceMicros ?? 0) - (account?.reservedMicros ?? 0));
  const recentSuccess = usage.filter(u => u.status === "completed").length;
  const keyId = typeof params.keyId === "string" ? params.keyId : undefined;
  return (
    <RelayShell role="user" userName={user.name} isAdminUser={user.role === "admin"}>
      <h1 className="ws-title">个人概览</h1>
      <div className="ws-dashboard">
        <section className="ws-panel ws-balance">
          <Ribbon />
          <div className="flex items-center gap-2 text-sm"><Icon name="wallet" size={18}/>可用余额</div>
          <strong>{cnyMicrosLabel(available, available % 1250 ? 4 : 2)}</strong>
          {available === 0 && <p className="text-sm">当前余额已用尽，请充值后再调用。</p>}
          <div className="flex items-center gap-4">
            <Link className="ws-primary" href="/dashboard/billing"><Icon name="plus" size={16}/>充值</Link>
            <Link className="ws-link" href="/dashboard/ledger">收支明细 ↗</Link>
          </div>
          {!!account?.reservedMicros && <small>总余额 {money(account.balanceMicros)} · 已预留 {money(account.reservedMicros)}</small>}
        </section>
        <QuickStart models={models} initialModel={requested} initialKeyId={keyId}
          key={JSON.stringify([requested,keyId])}
          initialKeys={keys.map(k => ({ _id:String(k._id), name:k.name, prefix:k.prefix, allowedModels:k.allowedModels ?? [] }))}
          expanded={!usage.length || !keys.length || !!requested || !!keyId} />
        {!!usage.length && <>
          <section className="ws-panel">
            <div className="ws-between"><h2>消费趋势</h2>
              <div className="ws-switch">{[7,30].map(n => <Link key={n} href={{ pathname: "/dashboard", query: { days: n, ...(requested && { model: requested }), ...(keyId && { keyId }) } }} scroll={false}
                aria-current={days === n ? "page" : undefined}>{n} 天</Link>)}</div>
            </div>
            <div className="ws-metrics"><div><small>累计消费</small><strong>{money(spend.total)}</strong></div>
              <div><small>已结算调用</small><strong>{spend.calls.toLocaleString()}</strong></div></div>
            <SpendChart points={spend.points}/>
          </section>
          <section className="ws-panel">
            <div className="ws-between"><h2>模型消费</h2><Link href="/dashboard/activity" className="ws-link">查看用量 ↗</Link></div>
            {spend.ranking.slice(0,5).map(([name,amount],i) => <div key={name} className="ws-rank">
              <div className="ws-between"><span className="truncate" title={name}>{name}</span><b>{money(amount)}</b></div>
              <div><i style={{width: (spend.total ? amount*100/spend.total : 0)+"%", background:["#128771","#3880ba","#7561ba","#b28131","#788e86"][i]}} /></div>
            </div>)}
            {!spend.ranking.length && <p className="ws-empty">近 {days} 天暂无已结算调用</p>}
          </section>
        </>}
      </div>
      {!!usage.length && <section className="ws-panel mt-5">
        <div className="ws-between"><h2>最近调用</h2><Link href="/dashboard/activity" className="ws-link">全部记录 ↗</Link></div>
        <small>最近 {usage.length} 次调用中 {recentSuccess} 次成功</small>
        <div className="mt-4 overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[36rem] border-collapse text-sm">
            <thead>
              <tr>
                <th className={ledgerTh}>时间</th>
                <th className={ledgerTh}>模型</th>
                <th className={ledgerTh}>状态</th>
                <th className={`${ledgerTh} text-right`}>输入</th>
                <th className={`${ledgerTh} text-right`}>输出</th>
                <th className={`${ledgerTh} text-right`}>费用</th>
              </tr>
            </thead>
            <tbody>
              {usage.map((item) => (
                <tr key={String(item._id)} className="border-b border-line last:border-b-0 transition-colors hover:bg-surface">
                  <td className="px-4 py-3 font-mono text-xs whitespace-nowrap text-ink-2">{formatRelative(item.createdAt)}</td>
                  <td className="px-4 py-3 font-mono text-xs font-medium">{item.model}</td>
                  <td className="px-4 py-3">
                    <Badge variant={statusVariant(item.status)} size="sm">{statusLabel(item.status)}</Badge>
                  </td>
                  <td className={`${ledgerNum} text-ink-2`}>{item.promptTokens.toLocaleString()}</td>
                  <td className={`${ledgerNum} text-ink-2`}>{item.completionTokens.toLocaleString()}</td>
                  <td className={`${ledgerNum} font-medium`}>{item.chargedMicros ? money(item.chargedMicros) : "¥0.00"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>}
    </RelayShell>
  );
}
