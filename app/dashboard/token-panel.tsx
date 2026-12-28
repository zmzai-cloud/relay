"use client";

import { useRef, useState, type FormEvent } from "react";
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input } from "@zmzai/theme";
import type { Locale } from "@/lib/i18n";
import { cnyMicrosLabel, cnyYuanToMicros } from "@/providers/billing/currency";
import Link from "next/link";

export type KeyOption = { _id: string; name: string; prefix: string; allowedModels: string[] };
type Key = KeyOption & {
  status: string; rateLimitPerMinute: number; monthlySpendLimitMicros: number;
  monthlySpendUsedMicros: number; lastUsedAt: string | null;
};

export function CreateKey({ models, onCreated, suggested, locale = "zh" }: {
  models: string[]; onCreated: (record: Key) => void; suggested?: string; locale?: Locale;
}) {
  const en = locale === "en";
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [secret, setSecret] = useState("");
  const [copied, setCopied] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [manual, setManual] = useState("");
  const ids = manual.split(/[,，]/).map(s => s.trim()).filter(Boolean);
  const allowedModels = Array.from(new Set([...selected, ...ids]));
  function dismiss(next: boolean) {
    if (busy) return;
    setOpen(next);
    setSecret("");
    setError("");
    setCopied(false);
    setManual("");
    setSelected(suggested ? [suggested] : []);
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name")).trim();
    if (!name) return setError(en ? "Please enter a key name." : "请填写密钥名称");
    const rateLimitPerMinute = Number(data.get("rate"));
    const monthlySpendLimitMicros = cnyYuanToMicros(Number(data.get("limit")));
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/me/keys", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, allowedModels, rateLimitPerMinute, monthlySpendLimitMicros }),
      });
      const result = await response.json();
      if (!response.ok) return setError(result.error || (en ? "Failed to create key. Please check your settings." : "创建失败，请检查设置"));
      setSecret(result.key);
      onCreated({ ...result.record, allowedModels, rateLimitPerMinute, monthlySpendLimitMicros,
        monthlySpendUsedMicros: 0, lastUsedAt: null });
    } catch {
      setError(en ? "Could not confirm creation. Please refresh the key list." : "无法确认创建结果，请刷新密钥列表后再试。");
    } finally { setBusy(false); }
  }

  return <Dialog open={open} onOpenChange={dismiss}>
    <Button type="button" onClick={() => dismiss(true)}>{en ? "Create key" : "创建密钥"}</Button>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{secret ? (en ? "API key created" : "密钥已创建") : (en ? "Create API key" : "创建 API 密钥")}</DialogTitle>
        <DialogDescription>
          {secret
            ? (en ? "The full secret is shown only once. Copy and store it securely now." : "完整密钥仅显示一次，请复制并妥善保存。")
            : (en ? "Create a dedicated key per app to track usage and restrict model access." : "为应用创建独立凭证，方便查看用量和管理权限。")}
        </DialogDescription>
      </DialogHeader>
      {secret ? <div className="grid gap-4">
        <code className="select-all break-all rounded-xl bg-surface p-4 text-sm">{secret}</code>
        <Button onClick={async () => {
          try { await navigator.clipboard.writeText(secret); setCopied(true); setError(""); }
          catch { setError(en ? "Copy failed. Select and copy the key above manually." : "复制失败，请选中上方密钥手动复制。"); }
        }}>{copied ? (en ? "Copied" : "已复制") : (en ? "Copy key" : "复制密钥")}</Button>
        <Button variant="secondary" onClick={() => dismiss(false)}>{en ? "I have saved it" : "我已保存"}</Button>
      </div> : <form className="grid max-h-[62dvh] gap-4 overflow-y-auto p-1" onSubmit={create}>
        <label className="grid gap-2 text-sm">{en ? "Name" : "名称"}<Input name="name" required maxLength={80} placeholder={en ? "e.g. Local dev" : "例如，本地开发"} /></label>
        <details className="ws-disclosure">
          <summary>
            {en ? "Permissions & limits" : "权限与限额"}{" "}
            <span>
              {allowedModels.length
                ? (en ? `${allowedModels.length} model(s) selected` : `已选 ${allowedModels.length} 个模型`)
                : (en ? "All models allowed by default" : "默认允许全部模型")}
            </span>
          </summary>
          <div className="mt-4 grid gap-4">
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">{en ? "Allowed models · leave empty for all" : "允许的模型 · 留空允许全部"}</legend>
              {models.map(model => <label key={model} className="flex items-center gap-2 break-all text-sm">
                <input type="checkbox" checked={selected.includes(model)} onChange={e =>
                  setSelected(e.target.checked ? [...selected, model] : selected.filter(id => id !== model))} />{model}
              </label>)}
            </fieldset>
            <label className="grid gap-1 text-sm">{en ? "Other model IDs" : "其他模型 ID"}<Input name="manual" value={manual} onChange={e => setManual(e.target.value)} placeholder={en ? "Comma-separated IDs" : "多个 ID 用逗号分隔"} /></label>
            <label className="grid gap-1 text-sm">{en ? "Requests per minute limit" : "每分钟请求上限"}<Input name="rate" type="number" min={1} max={10000} required defaultValue={60} /></label>
            <label className="grid gap-1 text-sm">{en ? "Monthly spend limit (CNY, 0 = unlimited)" : "月消费上限（元，0 为不限）"}<Input name="limit" type="number" min={0} step="0.01" required defaultValue={0} /></label>
          </div>
        </details>
        <Button type="submit" disabled={busy}>{busy ? (en ? "Creating…" : "创建中…") : (en ? "Create" : "确认创建")}</Button>
      </form>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </DialogContent>
  </Dialog>;
}

export function TokenPanel({ initialKeys, models, locale = "zh" }: { initialKeys: Key[]; models: string[]; locale?: Locale }) {
  const en = locale === "en";
  const [keys, setKeys] = useState(initialKeys);
  const [target, setTarget] = useState<Key | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  async function revoke() {
    if (!target || pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const response = await fetch(`/api/me/keys/${target._id}`, { method: "DELETE" });
      if (!response.ok) return setError(en ? "Revoke failed. Please refresh and try again." : "吊销失败，请刷新后重试");
      setKeys(keys.map(k => k._id === target._id ? { ...k, status: "revoked" } : k));
      setTarget(null);
    } catch { setError(en ? "Request failed. Please refresh to verify status." : "请求失败，请刷新核实状态"); }
    finally { pending.current = false; setBusy(false); }
  }
  return <section className="ws-panel">
    <div className="ws-between">
      <h2>
        {en
          ? `My Keys · ${keys.filter(k => k.status === "active").length} active`
          : `我的密钥 · ${keys.filter(k => k.status === "active").length} 个可用`}
      </h2>
      <CreateKey models={models} locale={locale} onCreated={k => setKeys(prev => [k, ...prev])} />
    </div>
    {!keys.length && <p className="ws-empty">{en ? "No API keys yet. Create one and return to Overview for code snippets." : "还没有密钥。创建后可回到概览复制调用示例。"}</p>}
    {keys.map(k => <div className="ws-list-row" key={k._id}>
      <div className="min-w-0 flex-1 break-all">
        <strong>{k.name}</strong>
        <small>{k.prefix}… · {k.allowedModels.length ? k.allowedModels.join(en ? ", " : "、") : (en ? "All models" : "全部模型")}</small>
        <small>
          {en
            ? `${k.rateLimitPerMinute} req/min · Spent this month ${cnyMicrosLabel(k.monthlySpendUsedMicros)} · ${k.monthlySpendLimitMicros ? `Cap ${cnyMicrosLabel(k.monthlySpendLimitMicros, 2)}` : "No monthly cap"}`
            : `每分钟 ${k.rateLimitPerMinute} 次 · 本月已用 ${cnyMicrosLabel(k.monthlySpendUsedMicros)} · ${k.monthlySpendLimitMicros ? "上限 "+cnyMicrosLabel(k.monthlySpendLimitMicros,2) : "无月限额"}`}
        </small>
        <small>
          {k.lastUsedAt
            ? (en ? "Last used " : "最近调用 ") + new Date(k.lastUsedAt).toLocaleString(en ? "en-US" : "zh-CN", { timeZone: "Asia/Shanghai" })
            : (en ? "Never used" : "从未使用")}
        </small>
      </div>
      {k.status === "active" ? <>
        <Link className="ws-link" href={`/dashboard?keyId=${k._id}`}>{en ? "Use" : "使用"}</Link>
        <button className="text-sm text-danger" onClick={() => { setTarget(k); setError(""); }}>{en ? "Revoke" : "吊销"}</button>
      </> : <span className="text-sm text-muted">{en ? "Revoked" : "已吊销"}</span>}
    </div>)}
    <Dialog open={!!target} onOpenChange={open => { if (!open && !busy) setTarget(null); }}>
      <DialogContent><DialogHeader>
        <DialogTitle>{en ? `Revoke "${target?.name}"?` : `确认吊销「${target?.name}」？`}</DialogTitle>
        <DialogDescription>{en ? "Apps using this key will immediately lose access. This action cannot be undone." : "依赖这把密钥的应用将立即无法调用，操作无法撤回。"}</DialogDescription>
      </DialogHeader>
        {error && <p role="alert" className="text-danger">{error}</p>}
        <Button variant="danger" disabled={busy} onClick={revoke}>{en ? "Revoke" : "确认吊销"}</Button>
        <Button variant="secondary" disabled={busy} onClick={() => setTarget(null)}>{en ? "Cancel" : "取消"}</Button>
      </DialogContent>
    </Dialog>
  </section>;
}
