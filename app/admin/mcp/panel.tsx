"use client";
import { useState } from "react";
import { names, labels, type Policy, type Tool } from "@/providers/mcp/catalog";
import { cnyYuanToMicros, microsToCnyYuan } from "@/providers/billing/currency";

export function Panel({
  initial,
  available,
}: {
  initial: Policy;
  available: Tool[];
}) {
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-5"
      onSubmit={async (event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const rates = Object.fromEntries(
          names.map((n) => [
            n,
            {
              enabled: data.has(n),
              priceMicros: cnyYuanToMicros(Number(data.get(n + "price"))),
              costMicros: cnyYuanToMicros(Number(data.get(n + "cost"))),
            },
          ]),
        );
        setBusy(true);
        try {
          const res = await fetch("/api/admin/mcp", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              policy: { enabled: data.has("enabled"), rates },
              reason: data.get("reason"),
            }),
          });
          setMessage(
            res.ok
              ? "已保存。新请求立即执行最新价格和权限，客户端重启后刷新工具列表。"
              : (await res.json()).error,
          );
        } catch {
          setMessage("网络异常，请刷新确认保存结果。");
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="flex items-center gap-3 font-semibold">
        <input
          type="checkbox"
          name="enabled"
          defaultChecked={initial.enabled}
        />
        允许 ZMZAI Code 用户调用智谱 MCP
      </label>
      <div className="overflow-auto rounded-xl border">
        <table className="w-full text-left text-sm">
          <thead>
            <tr>
              {["启用工具", "服务端配置", "售价（元/次）", "成本（元/次）"].map(
                (t) => (
                  <th className="p-3" key={t}>
                    {t}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {names.map((n) => (
              <tr key={n} className="border-t">
                <td className="p-3 whitespace-nowrap">
                  <label>
                    <input
                      name={n}
                      type="checkbox"
                      defaultChecked={initial.rates[n].enabled}
                    />{" "}
                    {labels[n]}
                  </label>
                  <div className="font-mono text-xs opacity-60">{n}</div>
                </td>
                <td className="p-3">
                  {available.includes(n) ? "已配置" : "缺少配置"}
                </td>
                {(["price", "cost"] as const).map((k) => (
                  <td key={k} className="p-3">
                    <input
                      aria-label={labels[n] + (k === "price" ? "售价" : "成本")}
                      name={n + k}
                      className="w-32 rounded border p-2"
                      type="number"
                      required
                      min="0"
                      max="1000"
                      step="0.000008"
                      defaultValue={Number(
                        microsToCnyYuan(
                          initial.rates[n][
                            k === "price" ? "priceMicros" : "costMicros"
                          ],
                        ).toFixed(6),
                      )}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm">
        每次调用最小计价单位为 0.000008
        元。仅在已获上游服务授权时启用。图片分析仅接收公开 HTTPS 图片链接。
      </p>
      <input
        name="reason"
        placeholder="变更原因"
        aria-label="变更原因"
        required
        maxLength={500}
        className="w-full rounded border p-3"
      />
      <button
        className="rounded-lg bg-black px-5 py-2 text-white"
        disabled={busy}
      >
        {busy ? "保存中…" : "保存配置"}
      </button>
      <p role="status">{message}</p>
    </form>
  );
}
