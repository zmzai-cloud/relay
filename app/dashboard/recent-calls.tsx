"use client";

import Link from "next/link";
import { useState } from "react";
import { cnyMicrosLabel } from "@/providers/billing/currency";
import type { UsageStatus } from "@/providers/database/mongodb/models/usage";

export type CallRow = {
  id: string; at: string; model: string; status: UsageStatus;
  input: number; output: number; charge: number;
};

const labels: Record<UsageStatus,string> = {
  completed:"成功", failed:"失败", unsettled:"待结算", processing:"处理中", received:"已接收", streaming:"输出中",
};

const clock = new Intl.DateTimeFormat("zh-CN", {
  timeZone:"Asia/Shanghai", month:"2-digit", day:"2-digit",
  hour:"2-digit", minute:"2-digit", second:"2-digit", hourCycle:"h23",
});

export function RecentCalls({rows}:{rows: CallRow[]}) {
  const [failedOnly,setFailedOnly] = useState(false);
  const list = failedOnly ? rows.filter(item => item.status==="failed") : rows;
  return (
    <section className="ws-panel relay-recent" id="recent">
      <div className="ws-between">
        <h2>最近 {rows.length} 次调用</h2>
        <div className="ws-switch" role="group" aria-label="筛选最近调用">
          <button type="button" aria-pressed={!failedOnly} onClick={() => setFailedOnly(false)}>全部调用</button>
          <button type="button" aria-pressed={failedOnly} onClick={() => setFailedOnly(true)}>仅看失败</button>
        </div>
        <Link href="/dashboard/activity" className="ws-link">完整用量 ↗</Link>
      </div>
      {!list.length ? <p className="ws-empty" role="status">最近 {rows.length} 次调用没有失败记录。</p> :
        <div className="relay-log" role="region" aria-label="调用明细，可横向滚动" tabIndex={0}>
          <table>
            <thead><tr><th>时间（北京）</th><th>模型</th><th>状态</th><th>输入 tokens</th><th>输出 tokens</th><th>费用</th></tr></thead>
            <tbody>{list.map(item => <tr key={item.id}>
              <td><time dateTime={item.at}>{clock.format(new Date(item.at))}</time></td>
              <td>{item.model}</td><td><span data-status={item.status}>{labels[item.status] ?? item.status}</span></td>
              <td>{item.input.toLocaleString("zh-CN")}</td>
              <td>{item.output.toLocaleString("zh-CN")}</td>
              <td>{item.charge ? cnyMicrosLabel(item.charge) : "¥0.00"}</td>
            </tr>)}</tbody>
          </table>
        </div>}
    </section>
  );
}
