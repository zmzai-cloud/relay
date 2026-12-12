"use client";

import { useState } from "react";
import { cnyMicrosLabel } from "@/providers/billing/currency";

type Trend = { name: string; trend: Array<number | null> };

export function ModelTrend({ dates, models }: { dates: string[]; models: Trend[] }) {
  const [selected, setSelected] = useState("");
  const [index, setIndex] = useState(dates.length - 1);
  const model = models.find(item => item.name === selected) ?? models[0];
  if (!model) return <p className="py-12 text-center text-sm text-muted">暂无已结算调用</p>;
  const values = model.trend.map(amount => amount ?? 0);
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const range = max - min || 1;
  const baseline = -min / range * 100;
  const label = (i: number) => dates[i].slice(5) + " · " +
    (model.trend[i] === null ? "成本待补" : cnyMicrosLabel(values[i]));

  return (
    <div className="pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <select aria-label="选择趋势模型" className="min-w-0 max-w-full rounded-md border border-line bg-bg px-2 py-1 text-sm"
          value={model.name} onChange={event => setSelected(event.target.value)}>
          {models.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
        </select>
        <output className={`font-mono text-sm ${values[index] < 0 ? "text-danger" : "text-ink"}`}>{label(index)}</output>
      </div>
      <div className="relative mt-5 flex h-32 gap-0.5 border-y border-line">
        <div className="absolute inset-x-0 h-px bg-rule" style={{ bottom: baseline + "%" }} />
        {model.trend.map((value, i) => (
          <button key={dates[i]} type="button" title={label(i)} aria-label={label(i)} aria-pressed={i === index}
            className={`relative flex-1 rounded-sm hover:bg-accent/10 ${i === index ? "bg-accent/10" : ""}`}
            onFocus={() => setIndex(i)} onMouseEnter={() => setIndex(i)} onClick={() => setIndex(i)}>
            {value === null ? <span className="absolute inset-x-0 top-1/2 text-xs text-muted">?</span> :
              <span className={`absolute inset-x-[15%] rounded-sm ${value < 0 ? "bg-danger" : "bg-success"}`}
                style={{ bottom: (value < 0 ? (value - min) / range * 100 : baseline) + "%",
                  height: Math.abs(value) / range * 100 + "%", minHeight: value ? 2 : 0 }} />}
          </button>
        ))}
      </div>
      <div className="mt-2 flex justify-between font-mono text-xs text-muted">
        <span>{dates[0].slice(5)}</span><span>每日毛利 · 元</span><span>{dates.at(-1)?.slice(5)}</span>
      </div>
    </div>
  );
}
