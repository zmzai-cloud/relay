import Link from "next/link";
import { RelayShell } from "@/components/relay-shell";
import { cnyMicrosLabel } from "@/providers/billing/currency";
import type { KeyOption } from "./token-panel";
import { QuickStart } from "./quick-start";
import { SpendChart } from "./spend-chart";
import { RecentCalls, type CallRow } from "./recent-calls";
import "./overview.css";

type OverviewProps = {
  userName: string;
  admin: boolean;
  days: 7 | 30;
  requested?: string;
  keyId?: string;
  available: number;
  reserved: number;
  balance: number;
  models: string[];
  keys: KeyOption[];
  usage: CallRow[];
  spend: {
    total: number;
    calls: number;
    points: [string, number][];
    ranking: [string, number][];
  };
};

function amount(micros: number) {
  return cnyMicrosLabel(micros, micros % 1250 ? 4 : 2);
}

export function Overview({userName, admin, days, requested, keyId, available, reserved,
  balance, models, keys, usage, spend}: OverviewProps) {
  const onboarding = !usage.length || !keys.length || !!requested || !!keyId;
  const connect = <QuickStart models={models} initialModel={requested} initialKeyId={keyId}
    key={JSON.stringify([requested,keyId])} initialKeys={keys} expanded={onboarding} />;
  const top = spend.ranking.slice(0,5);
  const remainder = spend.total - top.reduce((sum, [,value]) => sum + value, 0);
  if (remainder > 0) top.push(["其他模型", remainder]);
  const failed = usage.filter(item => item.status === "failed").length;
  return (
    <RelayShell role="user" userName={userName} isAdminUser={admin}>
      <div className="relay-overview">
        <h1 className="ws-title">用量概览</h1>
        <div className="relay-stats">
          <div>
            <span>可用余额</span>
            <strong>{amount(available)}</strong>
            <div className="relay-balance-links">
              <Link href="/dashboard/billing">充值 ↗</Link><Link href="/dashboard/ledger">收支明细</Link>
            </div>
          </div>
          <div><span>近 {days} 天消费</span><strong>{amount(spend.total)}</strong><small>仅统计已结算调用</small></div>
          <div><span>近 {days} 天已结算</span><strong>{spend.calls.toLocaleString("zh-CN")}</strong><small>次模型调用</small></div>
          <div><span>最近调用失败</span><strong data-warn={failed > 0}>{usage.length ? failed : "—"}</strong>
            {usage.length ? <a href="#recent">最近 {usage.length} 次 · 查看记录 ↓</a> : <small>暂无调用记录</small>}
          </div>
        </div>
        {available === 0 && <p className="relay-notice">可用余额为零，请检查预留金额或充值后再调用。</p>}
        {reserved > 0 && <p className="relay-reserved">总余额 {amount(balance)}　已预留 {amount(reserved)}</p>}
        {onboarding && connect}
        {usage.length > 0 && <>
          <div className="relay-charts">
            <section className="ws-panel">
              <div className="ws-between">
                <h2>每日消费</h2>
                <nav className="ws-switch" aria-label="消费统计周期">{[7,30].map(n =>
                  <Link key={n} href={{ pathname: "/dashboard", query: {days:n, ...(requested && {model:requested}), ...(keyId && {keyId})} }}
                    scroll={false} aria-current={days === n ? "page" : undefined}>{n} 天</Link>)}
                </nav>
              </div>
              <SpendChart points={spend.points} key={days}/>
            </section>
            <section className="ws-panel">
              <div className="ws-between"><h2>模型费用占比</h2><small>近 {days} 天</small></div>
              {spend.total > 0 && <div className="relay-stack" aria-hidden="true">
                {top.map(([name,value], i) => <i key={i} title={name} style={{width: value*100/spend.total+"%"}}/>)}
              </div>}
              <ol className="relay-ranking">{top.map(([name,value], i) =>
                <li key={i}><i/><span title={name}>{name}</span>
                  <span>{spend.total ? (100*value/spend.total).toFixed(1)+"%" : "—"}</span>
                  <b>{amount(value)}</b>
                </li>)}</ol>
              {!top.length && <p className="ws-empty">近 {days} 天暂无已结算调用</p>}
            </section>
          </div>
          <RecentCalls rows={usage}/>
        </>}
        {!onboarding && connect}
      </div>
    </RelayShell>
  );
}
