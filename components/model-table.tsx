"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { Icon } from "@zmzai/theme";
import type { Locale } from "@/lib/i18n";
// client 组件禁止从 public-models 引用（会带进 Mongoose），用 client-safe 模块
import type { PublicChannel } from "@/providers/catalog/public-model-types";
import { moneyMicros } from "@/providers/catalog/public-model-types";

type FlatModel = {
  key: string;
  channel: string;
  model: string;
  available: boolean;
  maxInputTokens: number;
  inputPricePer1kMicros: number;
  outputPricePer1kMicros: number;
  cacheReadPricePer1kMicros: number;
};

type SortKey = "input" | "output" | "context";
type SortState = { key: SortKey; dir: "asc" | "desc" } | null;

const sortValue = (row: FlatModel, key: SortKey): number => {
  if (key === "context") return row.maxInputTokens;
  if (key === "input") return row.inputPricePer1kMicros;
  return row.outputPricePer1kMicros;
};

/**
 * 扁平模型表（OpenRouter 式）：一行一个模型，渠道作为行内属性。
 * 首页、/models 共用，保证全站只有一种模型展示语言。
 * client 组件：模型名即时搜索 + 表头点击排序（升↔降切换）。
 */
export function ModelTable({ channels, locale = "zh" }: { channels: PublicChannel[]; locale?: Locale }) {
  const en = locale === "en";
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortState>(null);

  const rows = useMemo<FlatModel[]>(
    () =>
      channels.flatMap((channel) =>
        channel.models.map((model) => ({
          key: `${channel.channel}-${model.model}`,
          channel: channel.channel,
          model: model.model,
          available: model.available,
          maxInputTokens: model.maxInputTokens,
          inputPricePer1kMicros: model.inputPricePer1kMicros,
          outputPricePer1kMicros: model.outputPricePer1kMicros,
          cacheReadPricePer1kMicros: model.cacheReadPricePer1kMicros,
        })),
      ),
    [channels],
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q ? rows.filter((row) => `${row.model} ${row.channel}`.toLowerCase().includes(q)) : rows;
    if (!sort) return filtered;
    const sorted = [...filtered].sort((a, b) => sortValue(a, sort.key) - sortValue(b, sort.key));
    return sort.dir === "asc" ? sorted : sorted.reverse();
  }, [rows, query, sort]);

  const toggleSort = (key: SortKey) => {
    setSort((current) => {
      if (!current || current.key !== key) return { key, dir: "asc" };
      if (current.dir === "asc") return { key, dir: "desc" };
      return null;
    });
  };

  const thSort = (key: SortKey) => {
    const active = sort?.key === key;
    const ariaSort = !active ? undefined : sort?.dir === "asc" ? "ascending" : "descending";
    const label = key === "context"
      ? (en ? "Context" : "上下文")
      : key === "input"
        ? (en ? "Input / 1K" : "输入 / 1K")
        : (en ? "Output / 1K" : "输出 / 1K");
    return (
      <th className="px-4 py-2.5 text-right font-normal" aria-sort={ariaSort}>
        <button
          type="button"
          onClick={() => toggleSort(key)}
          className={`inline-flex items-center gap-1 transition-colors hover:text-accent ${active ? "text-accent" : ""}`}
        >
          {label}
          <Icon name={active && sort?.dir === "asc" ? "arrow-up" : "arrow-down"} size={11} className={active ? "" : "opacity-30"} />
        </button>
      </th>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 rounded-md border border-line bg-bg px-3 py-2 focus-within:border-accent">
        <Icon name="search" size={14} className="text-muted" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={en ? "Search models or channels…" : "搜索模型或渠道…"}
          className="w-full bg-transparent font-mono text-sm outline-none placeholder:text-ink-3"
        />
        <span className="font-mono text-[11px] text-ink-3">{visible.length}</span>
      </div>
      <p className="text-xs text-ink-2">
        {en
          ? '"Routable" means no active block record; live upstream availability is not guaranteed. Billing uses the actual routed channel (prices in CNY).'
          : "「可路由」表示当前没有阻断记录，不保证上游实时可用。价格按实际使用的渠道计算。"}
      </p>
      <div className="overflow-x-auto rounded-lg border border-line bg-bg">
        <table className="ws-catalog w-full min-w-[44rem] border-collapse text-sm">
          <thead>
            <tr className="border-b border-rule text-left font-mono text-xs text-ink-2">
              <th className="px-4 py-2.5 font-normal">{en ? "Model" : "模型"}</th>
              <th className="px-4 py-2.5 font-normal">{en ? "Channel" : "渠道"}</th>
              <th className="px-4 py-2.5 font-normal">{en ? "Status" : "当前状态"}</th>
              {thSort("context")}
              {thSort("input")}
              {thSort("output")}
              <th className="px-4 py-2.5 text-right font-normal tabular-nums">{en ? "Cache Read / 1K" : "缓存读 / 1K"}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {visible.map((row) => (
              <tr key={row.key} className="transition-colors hover:bg-surface">
                <td className="px-4 py-3">
                  <Link href={`/models/${encodeURIComponent(row.model)}`} className="inline-flex items-center gap-1.5 font-medium hover:text-accent-readable">
                    {row.model}
                    <Icon name="arrow-right" size={12} className="text-muted" />
                  </Link>
                </td>
                <td className="px-4 py-3 font-mono text-xs text-ink-2">{row.channel}</td>
                <td className="px-4 py-3 text-xs text-ink-2">{row.available ? (en ? "Routable" : "可路由") : (en ? "Unavailable" : "暂不可用")}</td>
                <td data-label={en ? "Context" : "上下文"} className="px-4 py-3 text-right font-mono text-xs tabular-nums text-muted">{row.maxInputTokens.toLocaleString()}</td>
                <td data-label={en ? "Input / 1K" : "输入 / 1K"} className="px-4 py-3 text-right font-mono text-xs tabular-nums">{moneyMicros(row.inputPricePer1kMicros)}</td>
                <td data-label={en ? "Output / 1K" : "输出 / 1K"} className="px-4 py-3 text-right font-mono text-xs tabular-nums">{moneyMicros(row.outputPricePer1kMicros)}</td>
                <td className="px-4 py-3 text-right font-mono text-xs text-muted">
                  {row.cacheReadPricePer1kMicros > 0 ? moneyMicros(row.cacheReadPricePer1kMicros) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
