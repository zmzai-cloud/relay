"use client";

import { useState } from "react";
import { Button, Input } from "@zmzai/theme";
import { cnyYuanToMicros } from "@/providers/billing/currency";
import { AdjustBalance } from "./users/adjust-balance";
import { UserPicker, type WalletTarget } from "@/components/user-picker";

export function OperationsPanel() {
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<WalletTarget | null>(null);


  async function price(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    const element = event.currentTarget;
    const form = new FormData(element);
    const res = await fetch("/api/admin/prices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: form.get("model"),
        inputPricePer1kMicros: cnyYuanToMicros(Number(form.get("input")) / 1000),
        outputPricePer1kMicros: cnyYuanToMicros(Number(form.get("output")) / 1000),
        cacheReadPricePer1kMicros: cnyYuanToMicros((Number(form.get("cacheRead")) || 0) / 1000),
        cacheWritePricePer1kMicros: cnyYuanToMicros((Number(form.get("cacheWrite")) || 0) / 1000),
        maxInputTokens: Number(form.get("maxInput")),
        maxOutputTokens: Number(form.get("maxOutput")),
        featured: form.get("featured") === "on",
        featuredDescription: form.get("featuredDescription") || "",
        enabled: true,
        reason: form.get("reason"),
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) { setError(data?.error ?? "价目保存失败"); return; }
    setMessage("价目已保存");
    element.reset();
  }

  return (
    <div className="grid gap-8 lg:grid-cols-2 lg:items-start">
      <form onSubmit={price} className="flex flex-col gap-3 rounded-lg border border-line bg-bg p-5">
        <h2 className="text-lg font-semibold">公开价目</h2>
        <Input name="model" required className="font-mono text-sm" placeholder="模型名，例如 gpt-5.6-terra" />
        <div className="grid grid-cols-2 gap-3">
          <Input name="input" required type="number" min="0" step="0.0001" placeholder="输入价格（元/1M）" />
          <Input name="output" required type="number" min="0" step="0.0001" placeholder="输出价格（元/1M）" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Input name="cacheRead" type="number" min="0" step="0.0001" placeholder="缓存读价格（元/1M）" />
          <Input name="cacheWrite" type="number" min="0" step="0.0001" placeholder="缓存写价格（元/1M）" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Input name="maxInput" required type="number" min="1" defaultValue="16384" />
          <Input name="maxOutput" required type="number" min="1" defaultValue="4096" />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="featured" /> 设为推荐模型
        </label>
        <Input name="featuredDescription" placeholder="推荐描述，例如：速度、质量和成本表现均衡的模型" />
        <Input name="reason" required placeholder="调价原因" />
        <Button className="self-start">保存价目</Button>
      </form>

      <section className="flex flex-col gap-3 rounded-lg border border-line bg-bg p-5">
        <h2 className="text-lg font-semibold">余额调整</h2>
        <p className="text-xs text-muted">
          直接给用户加款/扣款，不动 admin 资金池。要从资金池划拨请用「额度管理」。
        </p>
        <UserPicker value={target} onChange={setTarget} />
        {target && <AdjustBalance key={target.id} target={target} onSaved={() => {
          setMessage("余额已调整"); setTarget(null);
        }} />}
      </section>

      {error ? <p className="text-sm text-danger lg:col-span-2">{error}</p> : null}
      {message ? <p className="font-mono text-sm text-accent lg:col-span-2">{message}</p> : null}
    </div>
  );
}
