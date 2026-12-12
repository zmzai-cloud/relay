"use client";

import { useState } from "react";
import { Badge, Button } from "@zmzai/theme";
import { cnyFenLabel, cnyMicrosLabel } from "@/providers/billing/currency";

import type { PaymentProviderId, WalletOrderRecord } from "@/providers/database/mongodb/models/wallet-order";

type Order = Pick<WalletOrderRecord,
  "orderNo" | "productName" | "creditMicros" | "paymentAmountFen" | "paymentMethod" |
  "claimKey" | "payerName" | "screenshotUrl" | "paymentNote" | "reviewNote"
> & {
  _id: string;
  paymentProvider?: PaymentProviderId;
  status: string;
  creditIssues?: string[];
  expiresAt: string;
  submittedAt: string | null;
  user: { name: string; email: string } | null;
};
const cny = cnyFenLabel;
const statusVariant = (status: string): "success" | "warning" | "danger" | "outline" => {
  if (status === "completed" || status === "approved" || status === "paid") return "success";
  if (status === "submitted" || status === "pending" || status === "processing") return "warning";
  if (status === "rejected" || status === "failed") return "danger";
  return "outline";
};
const statusLabel = (order: Order): string => {
  const { status } = order;
  if (status === "completed" || status === "approved" || status === "paid") return "已确认收款";
  if (status === "pending" && !isManual(order)) return "待支付确认";
  if (status === "processing") return "支付处理中";
  if (status === "failed") return "支付失败";
  if (status === "submitted") return "待确认";
  if (status === "pending") return "申请中";
  if (status === "rejected") return "已驳回";
  if (status === "expired") return "已过期";
  return status;
};

const isManual = (order: Order) => (order.paymentProvider ?? "manual") === "manual";
const reviewable = (order: Order) => isManual(order) && (order.status === "pending" || order.status === "submitted");

export function OrderAdminPanel({ initialOrders }: { initialOrders: Order[] }) {
  const [orders, setOrders] = useState(initialOrders);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [lookup, setLookup] = useState("");
  const [filtered, setFiltered] = useState(false);
  const [decision, setDecision] = useState<{ id: string; action: "approve" | "reject"; note: string } | null>(null);

  async function review(order: Order) {
    if (busy || decision?.id !== order._id) return;
    const { action } = decision;
    const reviewNote = decision.note.trim();
    if (action === "reject" && !reviewNote) return;
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/admin/orders/${order._id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, reviewNote }),
      });
      const json = await response.json();
      if (!response.ok) {
        if (filtered) await loadOrders(lookup.trim());
        setMessage(json.error ?? "审核失败");
        return;
      }
      setDecision(null);
      setOrders((current) => current.map((item) => item._id === order._id ? { ...item, status: json.status, reviewNote } : item));
      if (action === "approve" && !await loadOrders(filtered ? order.claimKey ?? "" : "")) {
        setMessage(`${order.orderNo} 已核销，暂时无法复查到账，请刷新订单。`);
        return;
      }
      setMessage(`${order.orderNo} 已${action === "approve" ? "确认收款并开通" : "驳回"}`);
    } catch {
      setMessage("无法确认审核结果，请刷新订单后核对。");
    } finally {
      setBusy(false);
    }
  }

  async function loadOrders(key = "") {
    setBusy(true);
    setMessage(null);
    try {
      const query = key ? `?claimKey=${encodeURIComponent(key)}` : "";
      const response = await fetch(`/api/admin/orders${query}`, { cache: "no-store" });
      const json = await response.json();
      if (!response.ok || !Array.isArray(json.orders)) {
        setMessage(json.error ?? "订单加载失败，请重试。");
        return false;
      }
      setDecision(null);
      setOrders(json.orders);
      setFiltered(Boolean(key));
      if (!key) setLookup("");
      if (key && !json.orders.length) setMessage(`没有找到申请码 ${key} 的申请`);
      return true;
    } catch {
      setMessage("订单加载失败，请重试。");
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <p className="text-sm text-muted">人工充值请在 5 分钟内凭申请码核对微信或支付宝收款记录。在线订单由支付平台回调确认。</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <input
          value={lookup}
          onChange={(event) => setLookup(event.target.value)}
          disabled={busy}
          onKeyDown={(event) => { if (event.key === "Enter" && lookup.trim()) void loadOrders(lookup.trim()); }}
          placeholder="输入用户发来的申请码，如 R7K2M9QX"
          className="h-10 w-64 rounded-md border border-line bg-bg px-3 font-mono text-sm outline-none focus:border-accent"
        />
        <Button type="button" size="sm" onClick={() => void loadOrders(lookup.trim())} disabled={busy || !lookup.trim()}>查找</Button>
        <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void loadOrders()}>{filtered ? "显示全部" : "刷新订单"}</Button>
      </div>
      {message ? <p role="status" className="mt-4 text-sm text-accent">{message}</p> : null}
      {orders.length === 0 ? (
        <p className="mt-6 rounded-lg border border-line px-4 py-6 text-sm text-muted">暂无充值订单。</p>
      ) : (
        <ul className="mt-6 divide-y divide-line rounded-lg border border-line bg-bg">
          {orders.map((order) => (
            <li key={order._id} className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 break-all">
                  <p className="font-mono text-sm">{order.orderNo}</p>
                  <p className="mt-1 text-sm">{order.user?.name ?? "未知用户"} · {order.user?.email ?? ""}</p>
                </div>
                <Badge variant={statusVariant(order.status)} size="sm">{statusLabel(order)}</Badge>
              </div>
              <p className="mt-3 font-mono text-xs text-muted">
                {isManual(order) ? `申请码 ${order.claimKey ?? "—"}` : order.paymentProvider === "stripe" ? "Stripe" : `易支付 · ${order.paymentMethod === "alipay" ? "支付宝" : "微信支付"}`}
                {" · "}订单金额 {cny(order.paymentAmountFen)} · 充值额度 {cnyMicrosLabel(order.creditMicros, 2)}
                {isManual(order) && order.status === "pending" && order.expiresAt ? ` · 码有效期至北京时间  ${new Date(order.expiresAt).toLocaleTimeString("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit" })}` : ""}
              </p>
              {order.creditIssues && (
                <p className={`mt-2 text-xs ${order.creditIssues.length ? "text-danger" : "text-success"}`}>
                  {order.creditIssues.length ? `内部对账异常 · ${order.creditIssues.join("、")}` : "内部对账一致 · 收款记录与余额流水已核对"}
                </p>
              )}
              {isManual(order) ? <p className="mt-2 text-xs text-muted">付款人：{order.payerName || "未填写"}{order.paymentNote ? ` · ${order.paymentNote}` : ""}</p> : null}
              {isManual(order) && order.screenshotUrl ? <a href={order.screenshotUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block font-mono text-xs text-accent underline">查看付款截图</a> : null}
              {reviewable(order) && decision?.id === order._id ? (
                <div className="mt-4 grid gap-3 rounded-xl bg-surface p-4 text-sm">
                  {decision.action === "approve" && (
                    <strong>请核对已实收 {cny(order.paymentAmountFen)}，将入账 {cnyMicrosLabel(order.creditMicros, 2)}</strong>
                  )}
                  <label className="grid gap-2">
                    {decision.action === "approve" ? "核对备注（选填）" : "驳回原因（必填）"}
                    <input className="min-w-0 rounded-lg border border-line bg-bg px-3 py-2" maxLength={500}
                      value={decision.note} disabled={busy}
                      onChange={event => setDecision({ ...decision, note: event.target.value })} />
                  </label>
                  <div className="flex flex-wrap gap-3">
                    <Button type="button" disabled={busy || (decision.action === "reject" && !decision.note.trim())}
                      variant={decision.action === "reject" ? "danger" : "primary"} onClick={() => void review(order)}>
                      {decision.action === "approve" ? "确认入账" : "确认驳回"}
                    </Button>
                    <Button type="button" variant="secondary" disabled={busy} onClick={() => setDecision(null)}>取消</Button>
                  </div>
                </div>
              ) : reviewable(order) ? (
                <div className="mt-4 flex flex-wrap gap-3">
                  <Button type="button" disabled={busy} onClick={() => setDecision({ id: order._id, action: "approve", note: "" })}>确认收款并开通</Button>
                  <Button type="button" variant="secondary" disabled={busy} onClick={() => setDecision({ id: order._id, action: "reject", note: "" })}>驳回申请</Button>
                </div>
              ) : order.reviewNote ? (
                <p className="mt-3 text-xs text-muted">审核备注：{order.reviewNote}</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
