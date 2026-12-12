"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@zmzai/theme/components/button";
import { Dialog, DialogContent, DialogTitle, DialogHeader, DialogDescription } from "@zmzai/theme/components/dialog";
import { cnyYuanToMicros, cnyMicrosLabel } from "@/providers/billing/currency";

export type Target = { id:string; email:string; name:string; availableMicros:number };

export function AdjustBalance({ target, onSaved }: { target: Target; onSaved?: () => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<{ amountMicros: number; reason: string }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  function preview(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const amountMicros = cnyYuanToMicros(Number(form.get("amount"))) * (form.get("kind") === "credit" ? 1 : -1);
    const reason = String(form.get("reason")).trim();
    if (!Number.isSafeInteger(amountMicros) || !amountMicros || !reason) return setError("请填写金额和原因");
    if (target.availableMicros + amountMicros < 0) return setError("扣减金额超出可用余额");
    setError("");
    setDraft({ amountMicros, reason });
  }
  async function save() {
    if (!draft || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/balances", {
        method:"POST", headers: { "Content-Type":"application/json" },
        body: JSON.stringify({ userId:target.id, ...draft }),
      });
      const data = await response.json();
      if (!response.ok) return setError(data.error || "调整失败，请核对账本");
      setResult("已调整 · 总余额 "+cnyMicrosLabel(data.balanceMicros));
      setOpen(false);
      onSaved?.();
      router.refresh();
    } catch {
      setError("无法确认调整结果，请先刷新核对账本，避免重复操作。");
    } finally { setBusy(false); }
  }
  return <div>
    <Button variant="secondary" size="sm" onClick={() => {
      setOpen(true); setError(""); setResult(""); setDraft(undefined);
    }}>调整余额</Button>
    {result && <small role="status">{result}</small>}
    <Dialog open={open} onOpenChange={next => { if (!busy) setOpen(next); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{draft ? "核对余额变动" : "调整余额"}</DialogTitle>
          <DialogDescription>{target.name} · {target.email}</DialogDescription>
        </DialogHeader>
        <form className="ws-form" hidden={!!draft} onSubmit={preview}>
          <p>可用余额 {cnyMicrosLabel(target.availableMicros)} · 不动用资金池</p>
          <label>操作<select name="kind"><option value="credit">增加余额</option><option value="debit">扣减余额</option></select></label>
          <label>金额（元）<input required name="amount" type="number" min="0.01" step="0.01" /></label>
          <label>原因<input name="reason" required maxLength={500} /></label>
          <Button type="submit">核对变动</Button>
        </form>
        {draft && <div className="grid gap-4 text-sm">
          <p className="break-all">{draft.reason}</p>
          <p>{draft.amountMicros>0 ? "增加" : "扣减"} {cnyMicrosLabel(Math.abs(draft.amountMicros),2)} · 不动用资金池</p>
          <strong>预计可用余额 {cnyMicrosLabel(target.availableMicros)} → {cnyMicrosLabel(target.availableMicros+draft.amountMicros)}</strong>
          <Button disabled={busy} onClick={save} variant={draft.amountMicros>0?"primary":"danger"}>
            {busy ? "保存中…" : draft.amountMicros>0 ? "确认增加" : "确认扣减"}
          </Button>
          <Button disabled={busy} variant="secondary" onClick={() => { setError(""); setDraft(undefined); }}>返回修改</Button>
        </div>}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </DialogContent>
    </Dialog>
  </div>;
}
