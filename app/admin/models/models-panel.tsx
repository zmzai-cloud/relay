"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { microsToCnyYuan } from "@/providers/billing/currency";
import { effectiveCachePrices, effectivePrice, perMillionToMicrosPerThousand } from "@/providers/catalog/price-preview";
import { OFFICIAL_PRICES } from "@/providers/catalog/official-prices";
import { ProbeButton, type ProbeDisplay } from "./probe-button";
import styles from "./models.module.css";

const reasoningEfforts = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;
const formatNumber = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 4 });
const priceFields = [
  ["input", "输入售价", "inputPricePer1kMicros"],
  ["output", "输出售价", "outputPricePer1kMicros"],
  ["cacheRead", "缓存读售价", "cacheReadPricePer1kMicros"],
  ["cacheWrite", "缓存写售价", "cacheWritePricePer1kMicros"],
] as const;

const statuses = {
  connected: "已接入",
  pending: "待配置",
  disabled: "已停用",
} as const;
type Status = keyof typeof statuses;

export interface ModelRoute {
  channelId: string;
  name: string;
  enabled: boolean;
  priority: number;
  upstream: string;
  executeMultiplier: number;
  cost: { input: number; output: number; cacheRead?: number | null; cacheWrite?: number | null } | null;
  health: ReactNode;
  probe: ProbeDisplay;
}

interface ModelPriceRow {
  model: string;
  multiplier: number;
  inputPricePer1kMicros: number;
  outputPricePer1kMicros: number;
  cacheReadPricePer1kMicros: number;
  cacheWritePricePer1kMicros: number;
  maxInputTokens: number;
  maxOutputTokens: number;
  allowedReasoningEfforts: string[];
  inputModalities: string[];
  featured: boolean;
  featuredDescription: string;
  enabled: boolean;
  publicVisible: boolean;
  routes: ModelRoute[];
}

function statusOf(row: Pick<ModelPriceRow, "enabled" | "routes">): Status {
  if (!row.enabled) return "disabled";
  return row.routes.some((route) => route.enabled) ? "connected" : "pending";
}

const yuan = (micros: number) => microsToCnyYuan(micros * 1000);
const money = (micros: number) => `¥${formatNumber.format(yuan(micros))}`;
const optionalMoney = (micros?: number | null) => micros == null ? "—" : money(micros);

function ModelDetails({ row }: { row: ModelPriceRow }) {
  const cache = effectiveCachePrices(row);
  return (
    <div className={styles.details}>
      <dl className={styles.facts}>
        <div><dt>输入上限</dt><dd>{formatNumber.format(row.maxInputTokens)}</dd></div>
        <div><dt>输出上限</dt><dd>{formatNumber.format(row.maxOutputTokens)}</dd></div>
        <div><dt>缓存读 / 写</dt><dd>{money(cache.cacheRead)} / {money(cache.cacheWrite)}</dd></div>
        <div><dt>标准价倍率</dt><dd>×{row.multiplier}</dd></div>
        <div><dt>推理强度</dt><dd>{row.allowedReasoningEfforts.join(" · ")}</dd></div>
      </dl>
      {row.routes.length ? (
        <ul className={styles.routes} aria-label="上游渠道">
          {row.routes.map((route) => {
            const price = effectivePrice(row, route.executeMultiplier);
            const cache = effectiveCachePrices(price);
            return (
              <li className={styles.route} key={route.channelId}>
                <div>
                  <p className={styles.routeName}>{route.name}</p>
                  <p className={styles.meta}>{route.enabled ? "启用" : "停用"} · 优先级 {route.priority} · 执行倍率 ×{route.executeMultiplier}</p>
                  {route.upstream !== row.model ? <p className={styles.meta}>上游 ID <code>{route.upstream}</code></p> : null}
                </div>
                <div>
                  <p className={styles.meta}>执行价 · 输入 / 输出 / 缓存读 / 缓存写</p>
                  <p className={styles.routePrice}>{money(price.inputPricePer1kMicros)} / {money(price.outputPricePer1kMicros)} / {money(cache.cacheRead)} / {money(cache.cacheWrite)}</p>
                  <p className={styles.meta}>
                    {route.cost
                      ? `渠道成本 ${money(route.cost.input)} / ${money(route.cost.output)} / ${optionalMoney(route.cost.cacheRead)} / ${optionalMoney(route.cost.cacheWrite)}`
                      : "渠道成本待配置"}
                  </p>
                </div>
                <div className={styles.routeHealth}>
                  {route.health}
                  <ProbeButton channelId={route.channelId} model={row.model} initial={route.probe} />
                </div>
              </li>
            );
          })}
        </ul>
      ) : <p className={styles.meta}>尚未绑定渠道</p>}
    </div>
  );
}

function ModelEditor({ row, close, onSave }: {
  row: ModelPriceRow | null;
  close: () => void;
  onSave: (model: string, status: Status) => void;
}) {
  const [model, setModel] = useState(row?.model ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const official = OFFICIAL_PRICES[model.trim()];

  function fillOfficial() {
    const form = formRef.current;
    if (!form || !official) return;
    const factor = Number(new FormData(form).get("multiplier"));
    if (!Number.isFinite(factor) || factor < 0.01 || factor > 100) {
      setError("请输入 0.01 到 100 之间的倍率");
      return;
    }
    const fields = {
      input: official.inputCnyPer1M,
      output: official.outputCnyPer1M,
      cacheRead: official.cacheReadCnyPer1M,
      cacheWrite: official.cacheWriteCnyPer1M,
    };
    for (const [name, value] of Object.entries(fields)) {
      const field = form.elements.namedItem(name);
      if (field instanceof HTMLInputElement && value !== undefined) {
        field.value = String(Number((value * factor).toFixed(3)));
      }
    }
    for (const [name, value] of [["maxInput", official.maxInputTokens], ["maxOutput", official.maxOutputTokens]] as const) {
      const field = form.elements.namedItem(name);
      if (field instanceof HTMLInputElement) field.value = String(value);
    }
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    setSaving(true);
    try {
      const amounts = Object.fromEntries(priceFields.map(([name, , key]) => [key, perMillionToMicrosPerThousand(Number(form.get(name)))]));
      const allowedReasoningEfforts = reasoningEfforts.filter((effort) => form.has(`effort-${effort}`));
      if (!allowedReasoningEfforts.length) throw new Error("至少勾选一种推理强度");
      const body = {
        ...amounts,
        model: model.trim(),
        multiplier: Number(form.get("multiplier")),
        maxInputTokens: Number(form.get("maxInput")),
        maxOutputTokens: Number(form.get("maxOutput")),
        allowedReasoningEfforts,
        inputModalities: form.has("multimodal") ? ["text", "image"] : ["text"],
        featured: form.has("featured"),
        featuredDescription: String(form.get("featuredDescription") ?? ""),
        enabled: form.has("enabled"),
        publicVisible: form.has("publicVisible"),
        reason: String(form.get("reason") ?? ""),
      };
      const response = await fetch("/api/admin/prices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error ?? "保存失败");
      }
      const status = statusOf({ enabled: body.enabled, routes: row?.routes ?? [] });
      onSave(body.model, status);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <header className={styles.dialogHeader}>
        <div>
          <h2 id="model-editor-title">{row ? "编辑模型" : "注册模型"}</h2>
          {row ? <p className={styles.routeName}>{row.model}</p> : null}
        </div>
        <button type="button" className={styles.secondaryButton} onClick={close} disabled={saving}>关闭</button>
      </header>
      <form ref={formRef} onSubmit={submit} className={styles.editorForm}>
        <fieldset disabled={saving} className={styles.editorFields}>
          <label className={styles.formField}>模型 ID
            <input name="model" value={model} onChange={(event) => setModel(event.target.value)} readOnly={Boolean(row)} required maxLength={120} pattern="[a-zA-Z0-9][a-zA-Z0-9._\x2d]*" />
          </label>
          <div className={styles.fieldGroup}>
            <label className={styles.formField}>标准价倍率
              <input name="multiplier" type="number" min="0.01" max="100" step="0.01" defaultValue={row?.multiplier ?? 1} required />
            </label>
            <button type="button" className={styles.secondaryButton} onClick={fillOfficial} disabled={!official}>按官方价填充</button>
          </div>
          {official?.note ? <p className={styles.meta}>{official.note}</p> : null}
          <fieldset>
            <legend className={styles.fieldLegend}>价格 · 元 / 百万 tokens</legend>
            <div className={styles.fieldGrid}>
              {priceFields.map(([name, label, key]) => (
                <label className={styles.formField} key={name}>{label}
                  <input name={name} type="number" min="0" step="0.001" defaultValue={row ? yuan(row[key]) : undefined} required={name === "input" || name === "output"} />
                </label>
              ))}
            </div>
          </fieldset>
          <div className={styles.fieldGrid}>
            <label className={styles.formField}>输入上限<input name="maxInput" type="number" min="1" defaultValue={row?.maxInputTokens ?? 16384} required /></label>
            <label className={styles.formField}>输出上限<input name="maxOutput" type="number" min="1" defaultValue={row?.maxOutputTokens ?? 4096} required /></label>
          </div>
          <fieldset>
            <legend className={styles.fieldLegend}>推理强度</legend>
            <div className={styles.checks}>
              {reasoningEfforts.map((effort) => (
                <label key={effort}><input type="checkbox" name={`effort-${effort}`} defaultChecked={row?.allowedReasoningEfforts.includes(effort) ?? effort !== "minimal"} /> {effort}</label>
              ))}
            </div>
          </fieldset>
          <div className={styles.checks}>
            <label><input type="checkbox" name="enabled" defaultChecked={row?.enabled ?? true} /> 开放调用</label>
            <label><input type="checkbox" name="publicVisible" defaultChecked={row?.publicVisible ?? true} /> 公开展示</label>
            <label><input type="checkbox" name="multimodal" defaultChecked={row?.inputModalities.includes("image")} /> 图片输入</label>
            <label><input type="checkbox" name="featured" defaultChecked={row?.featured} /> 推荐模型</label>
          </div>
          <label className={styles.formField}>推荐描述<input name="featuredDescription" maxLength={200} defaultValue={row?.featuredDescription} /></label>
          <label className={styles.formField}>操作原因<input name="reason" required maxLength={500} /></label>
        </fieldset>
        {error ? <p role="alert" className={styles.error}>{error}</p> : null}
        <footer className={styles.dialogFooter}>
          <button type="button" className={styles.secondaryButton} onClick={close} disabled={saving}>取消</button>
          <button className={styles.primaryButton} disabled={saving}>{saving ? "保存中…" : "保存模型"}</button>
        </footer>
      </form>
    </>
  );
}

export function ModelsPanel({ prices }: { prices: ModelPriceRow[] }) {
  const router = useRouter();
  const [filter, setFilter] = useState<Status | "all">("connected");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ row: ModelPriceRow | null } | null>(null);
  const [message, setMessage] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const counts = { connected: 0, pending: 0, disabled: 0, all: prices.length };
  for (const row of prices) counts[statusOf(row)]++;
  const filters = Object.entries({ ...statuses, all: "全部" }) as [Status | "all", string][];
  const term = query.trim().toLowerCase();
  const visible = prices.filter((row) =>
    (filter === "all" || statusOf(row) === filter) &&
    (!term || row.model.toLowerCase().includes(term) || row.routes.some((route) =>
      route.name.toLowerCase().includes(term) || route.upstream.toLowerCase().includes(term))),
  );

  useEffect(() => {
    if (editor && !dialog.current?.open) dialog.current?.showModal();
  }, [editor]);

  function saved(model: string, status: Status) {
    if (filter !== "all") setFilter(status);
    if (!editor?.row) setQuery("");
    setMessage(`已保存 ${model}`);
    dialog.current?.close();
    router.refresh();
  }

  return (
    <section className={styles.catalog} aria-label="模型目录">
      <div className={styles.toolbar}>
        <div className={styles.filters} role="group" aria-label="模型接入状态">
          {filters.map(([key, label]) => (
            <button type="button" key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
              {label} <span>{counts[key]}</span>
            </button>
          ))}
        </div>
        <div className={styles.tools}>
          <input type="search" aria-label="搜索模型或渠道" placeholder="搜索模型或渠道" value={query} onChange={(event) => setQuery(event.target.value)} />
          <button type="button" className={styles.secondaryButton} onClick={() => setEditor({ row: null })}>注册模型</button>
        </div>
      </div>
      {message ? <p className={styles.message} role="status">{message}</p> : null}
      <div className={styles.columns} aria-hidden="true">
        <span>模型</span><span>接入状态</span>
        <div className={styles.priceHead} title="标准价 · 元 / 百万 tokens"><span>输入 / 1M</span><span>输出 / 1M</span></div>
        <span>操作</span>
      </div>
      <ul className={styles.models} aria-label="模型列表">
        {visible.map((row) => {
          const status = statusOf(row);
          const activeRoutes = row.routes.filter((route) => route.enabled);
          const isExpanded = expanded === row.model;
          const detailId = `model-details-${row.model}`;
          return (
            <li className={styles.item} key={row.model}>
              <div className={styles.row}>
                <div className={styles.identity}>
                  <h2>{row.model}</h2>
                  <p className={styles.meta}>
                    {activeRoutes[0]?.name ?? row.routes[0]?.name ?? "未绑定渠道"}
                    {activeRoutes.length > 1 ? ` +${activeRoutes.length - 1}` : ""}
                    {row.inputModalities.includes("image") ? " · 图片输入" : ""}
                    {row.featured ? " · 推荐" : ""}
                  </p>
                </div>
                <div className={styles.status}>
                  <span data-status={status}>{statuses[status]}</span>
                  {!row.publicVisible ? <span className={styles.visibility}>隐藏</span> : null}
                </div>
                <dl className={styles.prices} aria-label="标准价，元 / 百万 tokens">
                  <div><dt>输入</dt><dd>{money(row.inputPricePer1kMicros)}</dd></div>
                  <div><dt>输出</dt><dd>{money(row.outputPricePer1kMicros)}</dd></div>
                </dl>
                <div className={styles.rowActions}>
                  <button type="button" aria-label={`编辑 ${row.model}`} onClick={() => setEditor({ row })}>编辑</button>
                  <button type="button" aria-label={`${isExpanded ? "收起" : "查看"} ${row.model} 详情`} aria-expanded={isExpanded} aria-controls={isExpanded ? detailId : undefined} onClick={() => setExpanded(isExpanded ? null : row.model)}>
                    {isExpanded ? "收起" : "详情"}
                  </button>
                </div>
              </div>
              {isExpanded ? <div id={detailId}><ModelDetails row={row} /></div> : null}
            </li>
          );
        })}
      </ul>
      {!visible.length ? (
        <div className={styles.empty}>
          <p>{term ? "没有匹配的模型" : filter === "all" ? "还没有注册模型" : `暂无${statuses[filter]}模型`}</p>
          {term ? <button type="button" onClick={() => setQuery("")}>清除搜索</button> : null}
        </div>
      ) : null}
      <dialog ref={dialog} className={styles.dialog} aria-labelledby="model-editor-title" onClose={() => setEditor(null)}>
        {editor ? <ModelEditor row={editor.row} close={() => dialog.current?.close()} onSave={saved} /> : null}
      </dialog>
    </section>
  );
}
