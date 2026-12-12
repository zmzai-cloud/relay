"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { Badge, Button } from "@zmzai/theme";
import { cnyFenLabel, cnyMicrosLabel } from "@/providers/billing/currency";
import type { WalletProduct } from "@/providers/billing/wallet-products";
import type { PaymentMethod, PaymentProviderId } from "@/providers/database/mongodb/models/wallet-order";

type Order = {
  _id: string;
  orderNo: string;
  productName: string;
  creditMicros: number;
  paymentAmountFen: number;
  paymentProvider?: PaymentProviderId;
  paymentMethod: PaymentMethod;
  status: string;
  claimKey?: string | null;
  expiresAt: string;
  createdAt: string;
  reviewNote: string | null;
};

const remainingMs = (order: Order) => new Date(order.expiresAt).getTime() - Date.now();
const isOnline = (order: Order) => order.paymentProvider === "epay" || order.paymentProvider === "stripe";

const formatRemaining = (ms: number) => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};

const statusView = (order: Order): { label: string; variant: "success" | "warning" | "danger" | "outline" } => {
  if (order.status === "completed") return { label: "已到账", variant: "success" };
  if (order.status === "rejected") return { label: "已驳回", variant: "danger" };
  if (order.status === "paid") return { label: "待入账", variant: "warning" };
  if (order.status === "processing") return { label: "支付处理中", variant: "warning" };
  if (order.status === "failed") return { label: "支付失败", variant: "danger" };
  if (order.status === "refunding") return { label: "退款中", variant: "warning" };
  if (order.status === "refunded") return { label: "已退款", variant: "outline" };
  if (order.status === "pending" && isOnline(order)) return { label: "待支付确认", variant: "warning" };
  if (order.status === "pending") return remainingMs(order) > 0 ? { label: "待管理员核对", variant: "warning" } : { label: "已过期", variant: "outline" };
  if (order.status === "expired") return { label: "已过期", variant: "outline" };
  if (order.status === "submitted") return { label: "待管理员核对", variant: "warning" };
  return { label: order.status, variant: "outline" };
};

type BillingPanelProps = {
  products: WalletProduct[];
  paymentProvider?: PaymentProviderId;
  returnOrderNo?: string;
  cancelled?: boolean;
};

export function BillingPanel({ products, paymentProvider = "manual", returnOrderNo, cancelled }: BillingPanelProps) {
  const router = useRouter();
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [method, setMethod] = useState<"wechat" | "alipay">("wechat");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const request = useRef<AbortController | null>(null);
  const settled = useRef<Set<string> | null>(null);
  const active = orders?.find((order) => order._id === activeId);
  const returned = orders?.find((order) => order.orderNo === returnOrderNo && isOnline(order));
  const online = paymentProvider !== "manual";
  // 每秒重渲染以驱动申请码倒计时
  const [, setTick] = useState(0);

  useEffect(() => {
    if (active?.status !== "pending") return;
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [active?.status]);

  const loadOrders = useCallback(async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const query = returnOrderNo ? `?orderNo=${encodeURIComponent(returnOrderNo)}` : "";
      const res = await fetch(`/api/me/orders${query}`, { signal: controller.signal, cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !Array.isArray(json.orders)) throw new Error("ORDERS_UNAVAILABLE");
      if (controller.signal.aborted) return;
      setOrders(json.orders);
      setLoadError(false);
    } catch {
      if (!controller.signal.aborted) setLoadError(true);
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setLoading(false);
      }
    }
  }, [returnOrderNo]);

  useEffect(() => {
    void loadOrders();
    // 浏览器从支付页返回时可能直接恢复跳转前的按钮状态。
    function restore(event: PageTransitionEvent) {
      if (!event.persisted) return;
      setBusy(false);
      void loadOrders();
      router.refresh();
    }
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("pageshow", restore);
      request.current?.abort();
      request.current = null;
    };
  }, [loadOrders, router]);

  const returnStatus = returned?.status;
  useEffect(() => {
    if (!orders) return;
    const previous = settled.current;
    const completed = orders.filter((order) => order.status === "completed");
    settled.current = new Set(completed.map((order) => order._id));
    const credited = previous ? completed.some((order) => !previous.has(order._id)) : returnStatus === "completed";
    if (credited) router.refresh();
  }, [orders, returnStatus, router]);

  useEffect(() => {
    const waiting = (returnStatus === "pending" && !cancelled) || returnStatus === "processing" || returnStatus === "paid";
    if (!waiting) return;
    let attempts = 0;
    const timer = setInterval(() => {
      void loadOrders();
      if (++attempts >= 10) clearInterval(timer);
    }, 3000);
    return () => clearInterval(timer);
  }, [cancelled, returnStatus, loadOrders]);

  async function apply(productId: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const res = await fetch("/api/me/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId, paymentMethod: paymentProvider === "stripe" ? "stripe" : method }),
      });
      const json = await res.json();
      if (!res.ok || !json.order) {
        setError(json.error ?? "创建订单失败，请稍后再试");
      } else if (isOnline(json.order)) {
        const checkout = new URL(json.checkoutUrl);
        if (checkout.protocol !== "https:") throw new Error("INVALID_CHECKOUT_URL");
        location.assign(checkout.href);
        return;
      } else {
        setOrders((current) => [json.order, ...(current ?? [])]);
        setActiveId(json.order._id);
      }
    } catch {
      setError("暂时无法发起充值，请刷新订单核对后重试。");
    }
    setBusy(false);
  }

  function copyCode(code: string) {
    void navigator.clipboard?.writeText(code);
    setCopied(true);
  }

  const activeRemaining = active && active.status === "pending" ? remainingMs(active) : 0;

  return (
    <div className="flex min-w-0 flex-col gap-10">
      {returnOrderNo && orders && !loadError ? (
        <section role="status" className="rounded-lg border border-line bg-bg p-4">
          {returned ? (
            <>
              <p className="font-medium">
                {returned.status === "pending" && cancelled ? "已取消本次支付" : statusView(returned).label}
                {" · "}{returned.productName}
              </p>
              <p className="mt-1 break-all font-mono text-xs text-muted">订单号 {returned.orderNo}</p>
              {returned.status === "pending" && !cancelled ? (
                <p className="mt-2 text-sm text-ink-2">如已付款，请等待支付平台确认，避免重复支付。</p>
              ) : null}
            </>
          ) : <p className="text-sm">未找到对应的充值订单，请核对登录账号。</p>}
        </section>
      ) : null}
      {loadError ? <p role="alert" className="text-sm text-danger">订单状态暂时无法更新，请刷新订单。</p> : null}
      <section>
        <h2 className="text-lg font-semibold">额度包</h2>
        {paymentProvider === "epay" ? (
          <fieldset disabled={busy} className="mt-4 flex flex-wrap gap-4 text-sm">
            <legend className="sr-only">支付方式</legend>
            {(["wechat", "alipay"] as const).map((value) => (
              <label key={value} className="flex cursor-pointer items-center gap-2">
                <input type="radio" name="paymentMethod" value={value} checked={method === value} onChange={() => setMethod(value)} />
                {value === "wechat" ? "微信支付" : "支付宝"}
              </label>
            ))}
          </fieldset>
        ) : null}
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {products.map((product) => (
            <div key={product.id} className="flex flex-col rounded-xl border border-line bg-bg p-5 transition-all duration-200 hover:border-line-strong hover:shadow-md">
              <p className="font-medium text-ink">{product.name}</p>
              <div className="mt-4 flex items-end justify-between border-t border-line pt-4">
                <div>
                  <p className="text-xs text-muted">到账额度</p>
                  <p className="mt-1 font-mono text-2xl font-semibold text-ink">{cnyMicrosLabel(product.creditMicros, 2)}</p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-muted">支付</p>
                  <p className="mt-1 font-mono text-lg font-medium text-ink-2">{cnyFenLabel(product.paymentAmountFen)}</p>
                </div>
              </div>
              <Button type="button" size="sm" className="mt-4" disabled={busy || loading} onClick={() => apply(product.id)}>
                {paymentProvider === "stripe" ? "通过 Stripe 支付" : online ? "前往支付" : "申请充值"}
              </Button>
            </div>
          ))}
        </div>
        {error ? <p role="alert" className="mt-3 text-sm text-danger">{error}</p> : null}
      </section>

      {active ? (
        <section className="rounded-xl border border-line bg-bg p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">你的申请码</h2>
            {active.status === "pending" ? (
              <Badge variant={activeRemaining > 0 ? "warning" : "outline"} size="sm">
                {activeRemaining > 0 ? `有效期剩余 ${formatRemaining(activeRemaining)}` : "已过期，请重新申请"}
              </Badge>
            ) : null}
          </div>
          {active.status === "pending" && activeRemaining > 0 ? (
            <>
              <div className="mt-4 flex flex-wrap items-center gap-4">
                <span className="font-mono text-3xl font-semibold tracking-widest text-accent-readable">{active.claimKey}</span>
                <Button type="button" size="sm" variant="secondary" onClick={() => copyCode(active.claimKey ?? "")}>
                  {copied ? "已复制" : "复制"}
                </Button>
              </div>
              <p className="mt-4 text-sm leading-6 text-ink-2">
                请在有效期内将申请码发送给管理员，并说明本次充值的额度包（{active.productName} · {cnyFenLabel(active.paymentAmountFen)}）。管理员确认收款后，{cnyMicrosLabel(active.creditMicros, 2)} 额度会自动到账。
              </p>
            </>
          ) : active.status === "pending" ? (
            <p className="mt-4 text-sm text-muted">申请码已过期。过期申请不会扣费，重新选择额度包申请即可。</p>
          ) : (
            <p className="mt-4 text-sm text-muted">
              该申请状态为「{statusView(active).label}」。
            </p>
          )}
        </section>
      ) : null}

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{online ? "充值记录" : "我的充值申请"}</h2>
          <Button type="button" size="sm" variant="secondary" disabled={loading || busy} onClick={() => void loadOrders()}>刷新订单</Button>
        </div>
        {!orders ? null : orders.length === 0 ? (
          <p className="mt-4 rounded-lg border border-line px-4 py-6 text-sm text-muted">{online ? "暂无充值记录。" : "暂无申请记录。"}</p>
        ) : (
          <div className="mt-4 overflow-x-auto rounded-lg border border-line bg-bg">
            <table className="block w-full border-collapse text-sm sm:table">
              <thead className="hidden sm:table-header-group">
                <tr className="border-b border-rule text-left font-mono text-xs text-ink-2">
                  <th className="px-4 py-2.5 font-normal">额度包</th>
                  <th className="px-4 py-2.5 font-normal">支付方式 / 申请码</th>
                  <th className="px-4 py-2.5 text-right font-normal">金额</th>
                  <th className="px-4 py-2.5 text-right font-normal">申请时间</th>
                  <th className="px-4 py-2.5 text-right font-normal">状态</th>
                </tr>
              </thead>
              <tbody className="block divide-y divide-line sm:table-row-group">
                {orders.map((order) => {
                  const view = statusView(order);
                  return (
                    <tr key={order._id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 p-4 transition-colors hover:bg-surface sm:table-row">
                      <td className="min-w-0 break-all sm:px-4 sm:py-3">{order.productName}
                        {isOnline(order) ? <span className="mt-1 block font-mono text-xs text-muted">{order.orderNo}</span> : null}
                      </td>
                      <td className="row-start-2 sm:px-4 sm:py-3">
                        {isOnline(order) ? (
                          order.paymentProvider === "stripe" ? "Stripe" : order.paymentMethod === "alipay" ? "支付宝" : "微信支付"
                        ) : <span className="font-mono text-xs"><span className="sm:hidden">申请码 </span>{order.claimKey ?? "—"}</span>}
                      </td>
                      <td className="col-start-2 row-start-2 text-right font-mono text-xs sm:px-4 sm:py-3">{cnyFenLabel(order.paymentAmountFen)}</td>
                      <td className="col-span-2 row-start-3 font-mono text-xs text-muted sm:px-4 sm:py-3 sm:text-right">{new Date(order.createdAt).toLocaleString("zh-CN")}</td>
                      <td className="col-start-2 row-start-1 max-w-32 break-all text-right sm:px-4 sm:py-3">
                        <Badge variant={view.variant} size="sm">{view.label}</Badge>
                        {order.status === "rejected" && order.reviewNote ? <span className="mt-1 block text-xs text-muted">{order.reviewNote}</span> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
