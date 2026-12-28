"use client";

import { useId, useRef, useState } from "react";
import type { Locale } from "@/lib/i18n";
import { cnyMicrosLabel } from "@/providers/billing/currency";

export function SpendChart({points, locale = "zh"}: {points: [string, number][]; locale?: Locale}) {
  const en = locale === "en";
  const [selected, setSelected] = useState(points.length - 1);
  const id = useId();
  const plot = useRef<HTMLDivElement>(null);
  if (!points.length) return <p className="ws-empty">{en ? "No spend data yet" : "暂无消费记录"}</p>;
  const index = Math.min(Math.max(0, selected), points.length - 1);
  const [date,amount] = points[index];
  const max = Math.max(1, ...points.map(([,value]) => value));
  const step = 600 / points.length;
  const coords = points.map(([,value],i) => [(i+.5)*step, 155-value/max*142]);
  const path = coords.map(([x,y],i) => `${i?"L":"M"}${x} ${y}`).join(" ");
  const [x,y] = coords[index];
  const labels = points.length <= 7 ? points.map((_,i) => i)
    : Array.from({length:6}, (_,i) => Math.round(i*(points.length-1)/5));

  return (
    <figure className="relay-plot">
      <figcaption aria-live="polite">{date} <strong>{cnyMicrosLabel(amount)}</strong><span>{en ? "UTC+8" : "北京时间"}</span></figcaption>
      <div ref={plot} className="relay-plot-area">
        <svg viewBox="0 0 600 162" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="currentColor" stopOpacity=".2"/>
            <stop offset="1" stopColor="currentColor" stopOpacity=".01"/>
          </linearGradient></defs>
          {[13,60,107,155].map(t => <path key={t} d={`M0 ${t}h600`} stroke="var(--color-line)" strokeDasharray="4 4"/>)}
          <path d={path+` L${600-step/2} 155H${step/2}Z`} fill={`url(#${id})`}/>
          <path d={path} fill="none" stroke="currentColor" strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round"/>
          <path d={`M${x} 3V155`} stroke="currentColor" strokeDasharray="3 4"/>
        </svg>
        <i style={{top:y/162*100+"%",left:x/6+"%"}}/>
        {max > 1 && <span className="relay-peak">{en ? `Peak ${cnyMicrosLabel(max)}` : `峰值 ${cnyMicrosLabel(max)}`}</span>}
        {points.map(([day,value],i) =>
          <button key={day} type="button" aria-label={day+" "+cnyMicrosLabel(value)}
            aria-pressed={i === index} tabIndex={i === index ? 0 : -1}
            onClick={() => setSelected(i)} onFocus={() => setSelected(i)} onPointerEnter={() => setSelected(i)}
            onKeyDown={event => {
              const next = {ArrowLeft:i-1,ArrowRight:i+1,Home:0,End:points.length-1}[event.key];
              if (next === undefined) return;
              event.preventDefault();
              plot.current?.querySelectorAll("button")[Math.min(points.length-1,Math.max(0,next))]?.focus();
            }}/>
        )}
      </div>
      <div className="relay-dates">{labels.map(i => <span key={i} style={{left:`clamp(16px, ${coords[i][0]/6}%, 100% - 16px)`}}>{points[i][0].slice(5).replace("-","/")}</span>)}</div>
    </figure>
  );
}
