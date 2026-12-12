import Link from "next/link";
import { redirect } from "next/navigation";
import { Kpi, KpiRow, LedgerHead, SectHead, ledgerNum } from "@/components/ledger-ui";
import { RelayShell } from "@/components/relay-shell";
import { loginUrl } from "@/config/site-origin";
import { getCurrentUser } from "@/providers/auth/session";
import { cnyMicrosLabel as money } from "@/providers/billing/currency";
import { operationsReport, type ReportRow } from "@/providers/billing/operations-report";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { ChannelModel } from "@/providers/database/mongodb/models/channel";
import { ModelTrend } from "./model-trend";

export const dynamic = "force-dynamic";

function margin(row: Pick<ReportRow, "knownRevenue" | "profit">) {
  return row.knownRevenue > 0 ? (row.profit * 100 / row.knownRevenue).toFixed(1) + "%" : "—";
}

function Breakdown({ rows, channelNames }: { rows: ReportRow[]; channelNames?: Map<string, string> }) {
  const maxCost = rows[0]?.cost || 1;
  return (
    <div className="min-w-0">
      <SectHead title={channelNames ? "渠道成本排行" : "模型毛利排行"} />
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-sm">
          <thead>
            <tr className="border-b border-line text-xs text-ink-2">
              {[channelNames ? "渠道" : "模型", "调用", "Tokens", "收入", "成本", "毛利", "毛利率"].map((text, i) => (
                <th key={text} className={`px-4 py-3 font-normal ${i ? "text-right" : "text-left"}`}>{text}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((row, index) => {
              const known = row.unknown < row.calls;
              return (
                <tr key={row.name}>
                  <th scope="row" className="px-4 py-3 text-left text-xs font-normal">
                    <span className="mr-3 font-mono text-muted">{known ? index + 1 : "—"}</span>
                    {channelNames ? channelNames.get(row.name) ?? row.name.slice(0, 8) : row.name}
                    {row.unknown > 0 && <span className="ml-2 text-muted">缺 {row.unknown} 笔成本</span>}
                  </th>
                  <td className={ledgerNum}>{row.calls.toLocaleString()}</td>
                  <td className={ledgerNum}>{row.tokens.toLocaleString()}</td>
                  <td className={ledgerNum}>{money(row.revenue)}</td>
                  <td className={ledgerNum}>
                    {known ? money(row.cost) : "—"}
                    {channelNames && known && <div className="mt-1 h-1 rounded-sm bg-line">
                      <div className="h-full rounded-sm bg-accent" style={{ width: row.cost / maxCost * 100 + "%" }} />
                    </div>}
                  </td>
                  <td className={`${ledgerNum} ${row.profit < 0 ? "text-danger" : "text-success"}`}>{known ? money(row.profit) : "—"}</td>
                  <td className={ledgerNum}>{margin(row)}</td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={7} className="py-8 text-center text-xs text-muted">暂无已结算调用</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default async function ProfitPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect(loginUrl("/admin/profit"));
  if (user.role !== "admin") redirect("/dashboard");
  const days = (await searchParams).days === "30" ? 30 : 7;
  await connectMongo();
  const { byChannel, byModel, dates, totals, unsettled, retention } = await operationsReport(days);
  const channels = await ChannelModel.find({ _id: { $in: byChannel.map(row => row.name) } }).select("name").lean();
  const names = new Map(channels.map(channel => [String(channel._id), channel.name]));
  const known = totals.calls > totals.unknown;
  return (
    <RelayShell role="admin" userName={user.name}>
      <LedgerHead eyebrow="管理后台" title="运营分析"
        description={`${dates[0]} 至 ${dates.at(-1)} · 北京时间，今天截至当前。仅统计已结算调用。`}
        actions={[7, 30].map(d => (
          <Link key={d} href={`/admin/profit?days=${d}`} aria-current={days === d ? "page" : undefined}
            className={`rounded-full border px-3 py-1 text-[13px] ${days === d ? "border-accent bg-accent text-accent-ink" : "border-line text-ink-2 hover:text-ink"}`}>
            最近 {d} 天
          </Link>
        ))} />
      <KpiRow cols={4}>
        <Kpi label="收入" value={money(totals.revenue)} hint={`${totals.calls.toLocaleString()} 次调用`} />
        <Kpi label="上游成本" value={known ? money(totals.cost) : "—"} />
        <Kpi label="毛利" value={known ? money(totals.profit) : "—"} success={totals.profit > 0} danger={totals.profit < 0} />
        <Kpi label="毛利率" value={margin(totals)} />
      </KpiRow>
      {(totals.unknown > 0 || unsettled > 0) && (
        <p className="mt-3 text-xs leading-5 text-ink-2">
          {totals.unknown > 0 && `${totals.unknown} 次调用缺少成本，仅计入收入和用量。毛利、毛利率与趋势仅统计成本已知的调用。 `}
          {unsettled > 0 && `${unsettled} 次调用待结算，暂未计入。 `}
          <Link className="text-accent underline" href="/admin/activity">查看调用记录</Link>
        </p>
      )}
      <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_2fr]">
        <section className="min-w-0">
          <SectHead title="用户留存" />
          <p className="mt-4 font-mono text-3xl font-semibold">{retention.percent === null ? "—" : retention.percent.toFixed(1) + "%"}</p>
          <p className="mt-2 text-xs leading-5 text-ink-2">上个 {days} 天内有已结算调用的用户中，本期再次调用的比例。按用户去重。</p>
          <dl className="mt-4 divide-y divide-line text-sm">
            {Object.entries({ 本期活跃: retention.active, 上期活跃: retention.previous, 本期回访: retention.returned }).map(([key, value]) => (
              <div key={key} className="flex justify-between py-2">
                <dt>{key}</dt><dd className="font-mono">{value.toLocaleString()}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="min-w-0">
          <SectHead title="模型毛利趋势" />
          <ModelTrend key={days} dates={dates} models={byModel.map(({ name, trend }) => ({ name, trend }))} />
        </section>
      </div>
      <div className="mt-8 grid min-w-0 gap-8">
        <Breakdown rows={byChannel} channelNames={names} />
        <Breakdown rows={byModel} />
      </div>
    </RelayShell>
  );
}
