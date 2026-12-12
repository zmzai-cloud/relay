"use client";

import { useEffect, useState } from "react";
import { healthLabels } from "@/providers/channels/health-labels";
import { Badge } from "@zmzai/theme/components/badge";
import { Button } from "@zmzai/theme/components/button";
import { Input } from "@zmzai/theme/components/input";
import { cnyMicrosLabel, cnyYuanToMicros, microsToCnyYuan } from "@/providers/billing/currency";
import { OFFICIAL_PRICES } from "@/providers/catalog/official-prices";
import { ChannelPresetSelect } from "@/app/admin/channel-preset-select";

interface ModelMapping { public: string; upstream: string; }
interface ModelCostEntry { inputCostPer1kTokensMicros: number; outputCostPer1kTokensMicros: number; cacheReadCostPer1kTokensMicros?: number; cacheWriteCostPer1kTokensMicros?: number; }
interface Channel {
  _id: string; name: string; baseUrl: string; protocol: string; models: ModelMapping[]; priority: number;
  inputCostPer1kTokensMicros: number | null; outputCostPer1kTokensMicros: number | null;
  cacheReadCostPer1kTokensMicros: number | null; cacheWriteCostPer1kTokensMicros: number | null;
  modelCosts: Record<string, ModelCostEntry>;
  costMultiplier: number;
  executeMultiplier: number;
  consecutiveFailures: number;
  cooldownUntil: string | null;
  enabled: boolean; timeoutMs: number;
}
interface ChannelForm {
  name: string; baseUrl: string; apiKey: string; modelsText: string; priority: number; inputCost: number; outputCost: number; cacheReadCost: number; cacheWriteCost: number; modelCostsText: string; costMultiplier: number; executeMultiplier: number; timeoutMs: number; enabled: boolean; costsPending: boolean;
}
interface ChannelTestResult {
  ok: boolean;
  models: { ok: boolean; status: number; latencyMs: number; error?: string } | null;
  completion: { ok: boolean; status: number; latencyMs: number; model: string; error?: string } | null;
}

const emptyForm = (): ChannelForm => ({ name: "", baseUrl: "", apiKey: "", modelsText: "", priority: 10, inputCost: 0, outputCost: 0, cacheReadCost: 0, cacheWriteCost: 0, modelCostsText: "", costMultiplier: 1, executeMultiplier: 1, timeoutMs: 60000, enabled: true, costsPending: true });
const modelCostsText = (modelCosts: Record<string, ModelCostEntry>) => Object.entries(modelCosts ?? {}).map(([modelName, entry]) => `${modelName}=${microsToCnyYuan(entry.inputCostPer1kTokensMicros)}/${microsToCnyYuan(entry.outputCostPer1kTokensMicros)}`).join(", ");
const formForChannel = (channel: Channel): ChannelForm => ({ name: channel.name, baseUrl: channel.baseUrl, apiKey: "", modelsText: channel.models.map((mapping) => `${mapping.public}=${mapping.upstream}`).join(", "), priority: channel.priority, inputCost: channel.inputCostPer1kTokensMicros === null ? 0 : microsToCnyYuan(channel.inputCostPer1kTokensMicros), outputCost: channel.outputCostPer1kTokensMicros === null ? 0 : microsToCnyYuan(channel.outputCostPer1kTokensMicros), cacheReadCost: channel.cacheReadCostPer1kTokensMicros === null ? 0 : microsToCnyYuan(channel.cacheReadCostPer1kTokensMicros), cacheWriteCost: channel.cacheWriteCostPer1kTokensMicros === null ? 0 : microsToCnyYuan(channel.cacheWriteCostPer1kTokensMicros), modelCostsText: modelCostsText(channel.modelCosts), costMultiplier: channel.costMultiplier ?? 1, executeMultiplier: channel.executeMultiplier ?? 1, timeoutMs: channel.timeoutMs, enabled: channel.enabled, costsPending: channel.inputCostPer1kTokensMicros === null });

/** 解析「模型=输入/输出」文本（元/1k）；格式不合法的条目直接丢弃，保存前由服务端 zod 兜底。 */
function parseModelCosts(text: string): Record<string, ModelCostEntry> {
  const result: Record<string, ModelCostEntry> = {};
  for (const entry of text.split(/[\n,]/).map((item) => item.trim()).filter(Boolean)) {
    const [modelName, costs] = entry.split("=").map((item) => item.trim());
    const [input, output] = (costs ?? "").split("/").map((item) => Number(item.trim()));
    if (!modelName || !Number.isFinite(input) || !Number.isFinite(output) || input < 0 || output < 0) continue;
    result[modelName] = { inputCostPer1kTokensMicros: cnyYuanToMicros(input), outputCostPer1kTokensMicros: cnyYuanToMicros(output) };
  }
  return result;
}

function toPayload(form: ChannelForm, requireKey: boolean) {
  const models = form.modelsText.split(",").map((item) => item.trim()).filter(Boolean).map((pair) => {
    const [publicModel, upstream] = pair.split("=").map((item) => item.trim());
    return { public: publicModel, upstream: upstream || publicModel };
  });
  return {
    name: form.name, baseUrl: form.baseUrl, ...(requireKey ? { apiKey: form.apiKey } : { apiKey: form.apiKey.trim() }), models,
    priority: form.priority, inputCostPer1kTokensMicros: form.costsPending ? null : cnyYuanToMicros(form.inputCost),
    outputCostPer1kTokensMicros: form.costsPending ? null : cnyYuanToMicros(form.outputCost),
    cacheReadCostPer1kTokensMicros: form.costsPending ? null : cnyYuanToMicros(form.cacheReadCost),
    cacheWriteCostPer1kTokensMicros: form.costsPending ? null : cnyYuanToMicros(form.cacheWriteCost),
    modelCosts: parseModelCosts(form.modelCostsText),
    costMultiplier: form.costMultiplier,
    executeMultiplier: form.executeMultiplier,
    enabled: form.enabled, timeoutMs: form.timeoutMs,
  };
}

/** 双段探测结果文案：以真实推理（completion）结果为准，/models 只作连通性诊断。 */
function formatTestResult(json: ChannelTestResult): string {
  const completion = json.completion;
  if (completion?.ok) return `推理连通 (${completion.latencyMs}ms · ${completion.model})`;
  if (completion) return `推理失败：${healthLabels[completion.error ?? ""] ?? completion.error ?? (completion.status || "未知")}（models ${json.models?.status ?? "?"}）`;
  if (json.models?.ok) return `已连通 (${json.models.latencyMs}ms，无模型映射)`;
  return `连接失败：${json.models?.status || json.models?.error || "未知"}`;
}

export function ChannelAdminPanel({ initialChannels }: { initialChannels: Channel[] }) {
  const [channels, setChannels] = useState(initialChannels);
  const [form, setForm] = useState<ChannelForm>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [testResult, setTestResult] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const editing = channels.find((channel) => channel._id === editingId) ?? null;

  // 提示条自动退场，避免长期占据版面
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  function beginEdit(channel?: Channel) {
    setEditingId(channel?._id ?? null);
    setForm(channel ? formForChannel(channel) : emptyForm());
    setError(null);
    setNotice(null);
    setVisible(true);
  }
  function cancelEdit() {
    setVisible(false); setEditingId(null); setForm(emptyForm()); setError(null); setNotice(null);
  }
  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(null); setNotice(null);
    const requireKey = !editingId;
    if (requireKey && !form.apiKey.trim()) { setBusy(false); setError("请填写上游 Key"); return; }
    try {
    const response = await fetch(editingId ? `/api/admin/channels/${editingId}` : "/api/admin/channels", {
      method: editingId ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(toPayload(form, requireKey)),
    });
    const json = await response.json().catch(() => ({})); setBusy(false);
    if (!response.ok || !json.channel) { setError(json.error ?? "保存失败"); return; }
    setChannels((previous) => (editingId ? previous.map((channel) => channel._id === editingId ? json.channel : channel) : [...previous, json.channel]).sort((a, b) => a.priority - b.priority));
    // 保存成功后必须留下可见反馈：此前直接 cancelEdit() 会连提示一起清掉，
    // 用户点完「保存修改」看不出到底成没成功。
    const savedId: string = json.channel?._id ?? editingId ?? "";
    const savedName = form.name;
    const wasEditing = Boolean(editingId);
    setEditingId(null); setForm(emptyForm()); setError(null);
    setNotice(wasEditing ? `已保存「${savedName}」的修改` : `已新增渠道「${savedName}」`);
    setTestResult(prev => ({ ...prev, [savedId]: "" }));
    setVisible(false);
    setFlashId(savedId);
    setTimeout(() => setFlashId((current) => (current === savedId ? null : current)), 2400);
    } catch {
      setError("保存结果未知，请刷新核对后再试。");
    } finally { setBusy(false); }
  }
  async function testChannel(id: string) {
    setTestResult((previous) => ({ ...previous, [id]: "测试中..." }));
    try {
    const response = await fetch(`/api/admin/channels/${id}/test`, { method: "POST" });
    const json = await response.json().catch(() => ({})) as ChannelTestResult;
    setTestResult((previous) => ({ ...previous, [id]: formatTestResult(json) }));
    } catch {
      setTestResult(prev => ({ ...prev, [id]: "测试未完成，请重试" }));
    }
  }
  const update = <K extends keyof ChannelForm>(key: K, value: ChannelForm[K]) => setForm((previous) => ({ ...previous, [key]: value }));

  /** 按「官方价 × 成本倍率」生成模型级成本覆盖（元/1k）；不在官方价目表中的模型跳过。 */
  function applyCostMultiplier() {
    const models = form.modelsText.split(",").map((item) => item.trim()).filter(Boolean).map((pair) => (pair.split("=")[0] ?? "").trim());
    const skipped: string[] = [];
    const parts: string[] = [];
    for (const model of models) {
      const official = OFFICIAL_PRICES[model];
      if (!official) { skipped.push(model); continue; }
      const input = official.inputCnyPer1M * form.costMultiplier / 1000; // 元/1M → 元/1k
      const output = official.outputCnyPer1M * form.costMultiplier / 1000;
      parts.push(`${model}=${input.toFixed(4)}/${output.toFixed(4)}`);
    }
    if (!parts.length) { setError("模型映射中没有命中官方价目表的模型，请手动填写成本"); setNotice(null); return; }
    update("modelCostsText", parts.join(", "));
    setError(null);
    setNotice(skipped.length ? `已填充 ${parts.length} 个模型；未命中官方价目表已跳过：${skipped.join(", ")}` : `已按官方价 × ${form.costMultiplier} 生成成本覆盖（${parts.length} 个模型）`);
  }

  return (
    <section className="ws-panel">
      {notice && <p role="status" className="mb-4 rounded-lg bg-surface p-3 text-sm text-accent">{notice}</p>}
      {!visible ? <>
        <div className="ws-between">
          <h2>上游渠道 · {channels.length}</h2>
          <Button onClick={() => beginEdit()}>添加渠道</Button>
        </div>
        {channels.map(channel => <div key={channel._id} className={`ws-list-row ws-channel ${flashId === channel._id ? "bg-surface" : ""}`}>
          <div className="min-w-0 flex-1 break-all">
            <div className="flex flex-wrap items-center gap-2">
              <strong>{channel.name}</strong>
              <Badge variant={channel.enabled ? "success" : "outline"} size="sm">{channel.enabled ? "启用" : "停用"}</Badge>
            </div>
            <small>优先级 {channel.priority} · {channel.models.length} 个模型 · 执行倍率 ×{channel.executeMultiplier ?? 1}</small>
            {testResult[channel._id] && <p role="status" className="mt-2 text-sm text-accent">{testResult[channel._id]}</p>}
            <details className="mt-2 text-sm text-ink-2">
              <summary>查看映射和成本</summary>
              <small>{channel.baseUrl}</small>
              <small>{channel.models.map(m => m.public === m.upstream ? m.public : m.public+" → "+m.upstream).join("、") || "未设置映射"}</small>
              <small>每千 Token 输入 / 输出成本 · {channel.inputCostPer1kTokensMicros === null
                ? "待配置" : cnyMicrosLabel(channel.inputCostPer1kTokensMicros)+" / "+cnyMicrosLabel(channel.outputCostPer1kTokensMicros ?? 0)}
                {Object.keys(channel.modelCosts ?? {}).length > 0 && ` · ${Object.keys(channel.modelCosts).length} 个模型单独计价`}</small>
            </details>
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" size="sm" disabled={testResult[channel._id] === "测试中..."} onClick={() => testChannel(channel._id)}>测试</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => beginEdit(channel)}>编辑</Button>
          </div>
        </div>)}
        {!channels.length && <p className="ws-empty">添加第一个渠道，连接上游模型。</p>}
      </> : <div className="max-w-2xl">
        <div className="ws-between">
          <h2>{editing ? `编辑 ${editing.name}` : "添加渠道"}</h2>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={cancelEdit}>取消</Button>
        </div>
        <form onSubmit={save}><fieldset disabled={busy} className="mt-4 flex min-w-0 flex-col gap-4">
          {!editing && (
            <ChannelPresetSelect
              name={form.name}
              baseUrl={form.baseUrl}
              disabled={busy}
              onApply={(name, baseUrl) => setForm(previous => ({ ...previous, name, baseUrl, apiKey: "" }))}
            />
          )}
          <label className="flex flex-col gap-1.5"><span className="text-xs text-muted">名称</span><Input required value={form.name} onChange={(event) => update("name", event.target.value)} /></label>
          <label className="flex flex-col gap-1.5"><span className="text-xs text-muted">Base URL</span><Input required type="url" value={form.baseUrl} onChange={(event) => setForm({ ...form, baseUrl: event.target.value, apiKey: editing ? form.apiKey : "" })} className="font-mono text-xs" placeholder="https://api.example.com/v1" /></label>
          <label className="flex flex-col gap-1.5"><span className="text-xs text-muted">上游 Key{editing ? "（留空则保持不变）" : ""}</span><Input type="password" autoComplete="new-password" required={!editing} value={form.apiKey} onChange={(event) => update("apiKey", event.target.value)} placeholder={editing ? "不回显；仅填写时替换" : "sk-..."} /></label>
          <label className="flex flex-col gap-1.5"><span className="text-xs text-muted">模型映射（对外名=上游名，逗号分隔）</span><Input required value={form.modelsText} onChange={(event) => update("modelsText", event.target.value)} className="font-mono text-xs" placeholder="已注册模型 ID=上游模型 ID" /></label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.enabled} onChange={(event) => update("enabled", event.target.checked)} /> 启用</label>
          <details className="ws-disclosure"><summary>调度与成本设置 <span>优先级、倍率、超时</span></summary>
          <div className="mt-4 grid gap-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1.5"><span className="text-xs text-muted">优先级（小=先试）</span><Input type="number" min="0" value={form.priority} onChange={(event) => update("priority", Number(event.target.value))} /></label>
            <label className="flex flex-col gap-1.5"><span className="text-xs text-muted">超时（毫秒）</span><Input type="number" min="1000" max="300000" value={form.timeoutMs} onChange={(event) => update("timeoutMs", Number(event.target.value))} /></label>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.costsPending} onChange={(event) => update("costsPending", event.target.checked)} /> 成本待配置</label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1.5"><span className="text-xs text-muted">输入成本（元/1k）</span><Input disabled={form.costsPending} type="number" min="0" step="0.0001" value={form.inputCost} onChange={(event) => update("inputCost", Number(event.target.value))} className="disabled:opacity-50" /></label>
            <label className="flex flex-col gap-1.5"><span className="text-xs text-muted">输出成本（元/1k）</span><Input disabled={form.costsPending} type="number" min="0" step="0.0001" value={form.outputCost} onChange={(event) => update("outputCost", Number(event.target.value))} className="disabled:opacity-50" /></label>
            <label className="flex flex-col gap-1.5"><span className="text-xs text-muted">缓存读成本（元/1k）</span><Input disabled={form.costsPending} type="number" min="0" step="0.0001" value={form.cacheReadCost} onChange={(event) => update("cacheReadCost", Number(event.target.value))} className="disabled:opacity-50" /></label>
            <label className="flex flex-col gap-1.5"><span className="text-xs text-muted">缓存写成本（元/1k）</span><Input disabled={form.costsPending} type="number" min="0" step="0.0001" value={form.cacheWriteCost} onChange={(event) => update("cacheWriteCost", Number(event.target.value))} className="disabled:opacity-50" /></label>
          </div>
          <label className="flex flex-col gap-1.5"><span className="text-xs text-muted">模型级成本覆盖（模型=输入/输出 元/1k，逗号分隔；同渠道内模型单价不同时填，优先于渠道级）</span><Input value={form.modelCostsText} onChange={(event) => update("modelCostsText", event.target.value)} className="font-mono text-xs" placeholder="deepseek-v4-flash=0.1/0.2, deepseek-v4-pro=0.3/0.6" /></label>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1.5"><span className="text-xs text-muted">成本倍率（官方价 × 倍率 = 成本，仅用于自动填充）</span><Input type="number" min="0.01" step="0.01" value={form.costMultiplier} onChange={(event) => update("costMultiplier", Number(event.target.value))} className="font-mono text-xs" placeholder="例如 0.21（官方 2 折）" /></label>
            <label className="flex flex-col gap-1.5"><span className="text-xs text-muted">执行倍率（对用户收费 = 标准价 × 倍率）</span><Input type="number" min="0.01" step="0.01" value={form.executeMultiplier} onChange={(event) => update("executeMultiplier", Number(event.target.value))} className="font-mono text-xs" placeholder="例如 0.6（标准价 6 折卖）" /></label>
            <Button type="button" variant="secondary" onClick={applyCostMultiplier} className="self-end">按倍率填充成本</Button>
          </div>
          </div></details>
          {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
          <Button disabled={busy} className="self-start">{busy ? "保存中..." : editing ? "保存修改" : "添加渠道"}</Button>
        </fieldset></form>
      </div>}
    </section>
  );
}
