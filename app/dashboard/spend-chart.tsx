"use client";

import { useId, useState } from "react";
import { cnyMicrosLabel } from "@/providers/billing/currency";

export function SpendChart({ points }: { points: [string, number][] }) {
  const [hover, setHover] = useState<string>();
  const id = useId();
  const current = points.find(([day]) => day === hover);
  const max = Math.max(1, ...points.map(([,value]) => value));
  const coords = points.map(([, value], i) => [i * 500 / (points.length - 1), 116 - value / max * 106]);
  const path = coords.map(([x,y],i) => {
    if (!i) return `M${x} ${y}`;
    const [px,py] = coords[i-1];
    const mid = (px+x)/2;
    return ` C${mid} ${py} ${mid} ${y} ${x} ${y}`;
  }).join("");
  return <figure className="ws-chart">
    <figcaption aria-live="polite">{current ? current[0]+" · "+cnyMicrosLabel(current[1]) : "按北京时间统计"}</figcaption>
    <div className="relative">
      <svg viewBox="0 0 500 122" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".18"/><stop offset="1" stopColor="currentColor" stopOpacity="0"/>
        </linearGradient></defs>
        {[10,45,80,116].map(y => <path key={y} d={`M0 ${y}h500`} stroke="var(--color-line)" strokeDasharray="4 5"/>)}
        <path d={path+" L500 120H0Z"} fill={`url(#${id})`}/>
        <path d={path} fill="none" stroke="currentColor" strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>
        {coords.map(([x,y],i) => (points.length===7 || points[i][0]===hover) &&
          <circle key={i} cx={x} cy={y} r="3.5" fill="white" stroke="currentColor" strokeWidth="2"/>)}
      </svg>
      {points.map(([day,amount],i) => <button key={day} type="button"
        aria-label={day+" "+cnyMicrosLabel(amount)} onClick={() => setHover(day)}
        onFocus={() => setHover(day)} onMouseEnter={() => setHover(day)}
        style={{ left: coords[i][0]/5+"%", width: 100/(points.length-1)+"%" }} />)}
    </div>
    <div className="ws-between">{points.map(([day],i) => (points.length===7 || [0,6,12,18,24,29].includes(i)) &&
      <span key={day}>{day.slice(5).replace("-","/")}</span>)}</div>
  </figure>;
}
