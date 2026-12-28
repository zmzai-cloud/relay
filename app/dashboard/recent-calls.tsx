"use client";

import Link from "next/link";
import { useState } from "react";
import type { Locale } from "@/lib/i18n";
import { cnyMicrosLabel } from "@/providers/billing/currency";
import type { UsageStatus } from "@/providers/database/mongodb/models/usage";

export type CallRow = {
  id: string; at: string; model: string; status: UsageStatus;
  input: number; output: number; charge: number;
};

const labelsZh: Record<UsageStatus,string> = {
  completed:"成功", failed:"失败", unsettled:"待结算", processing:"处理中", received:"已接收", streaming:"输出中",
};

const labelsEn: Record<UsageStatus,string> = {
  completed:"Succeeded", failed:"Failed", unsettled:"Unsettled", processing:"Processing", received:"Received", streaming:"Streaming",
};

const clockZh = new Intl.DateTimeFormat("zh-CN", {
  timeZone:"Asia/Shanghai", month:"2-digit", day:"2-digit",
  hour:"2-digit", minute:"2-digit", second:"2-digit", hourCycle:"h23",
});

const clockEn = new Intl.DateTimeFormat("en-US", {
  timeZone:"Asia/Shanghai", month:"2-digit", day:"2-digit",
  hour:"2-digit", minute:"2-digit", second:"2-digit", hourCycle:"h23",
});

export function RecentCalls({rows, locale = "zh"}:{rows: CallRow[]; locale?: Locale}) {
  const en = locale === "en";
  const labels = en ? labelsEn : labelsZh;
  const clock = en ? clockEn : clockZh;
  const [failedOnly,setFailedOnly] = useState(false);
  const list = failedOnly ? rows.filter(item => item.status==="failed") : rows;
  return (
    <section className="ws-panel relay-recent" id="recent">
      <div className="ws-between">
        <h2>{en ? `Last ${rows.length} calls` : `最近 ${rows.length} 次调用`}</h2>
        <div className="ws-switch" role="group" aria-label={en ? "Filter recent calls" : "筛选最近调用"}>
          <button type="button" aria-pressed={!failedOnly} onClick={() => setFailedOnly(false)}>{en ? "All" : "全部调用"}</button>
          <button type="button" aria-pressed={failedOnly} onClick={() => setFailedOnly(true)}>{en ? "Failed only" : "仅看失败"}</button>
        </div>
        <Link href="/dashboard/activity" className="ws-link">{en ? "Full usage ↗" : "完整用量 ↗"}</Link>
      </div>
      {!list.length ? <p className="ws-empty" role="status">{en ? `No failed calls in the last ${rows.length} requests.` : `最近 ${rows.length} 次调用没有失败记录。`}</p> :
        <div className="relay-log" role="region" aria-label={en ? "Recent calls table, horizontally scrollable" : "调用明细，可横向滚动"} tabIndex={0}>
          <table>
            <thead><tr>
              <th>{en ? "Time (UTC+8)" : "时间（北京）"}</th>
              <th>{en ? "Model" : "模型"}</th>
              <th>{en ? "Status" : "状态"}</th>
              <th>{en ? "Input tokens" : "输入 tokens"}</th>
              <th>{en ? "Output tokens" : "输出 tokens"}</th>
              <th>{en ? "Cost" : "费用"}</th>
            </tr></thead>
            <tbody>{list.map(item => <tr key={item.id}>
              <td><time dateTime={item.at}>{clock.format(new Date(item.at))}</time></td>
              <td>{item.model}</td><td><span data-status={item.status}>{labels[item.status] ?? item.status}</span></td>
              <td>{item.input.toLocaleString(en ? "en-US" : "zh-CN")}</td>
              <td>{item.output.toLocaleString(en ? "en-US" : "zh-CN")}</td>
              <td>{item.charge ? cnyMicrosLabel(item.charge) : "¥0.00"}</td>
            </tr>)}</tbody>
          </table>
        </div>}
    </section>
  );
}
