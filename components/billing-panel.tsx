"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { Badge, Button } from "@zmzai/theme";
import type { Locale } from "@/lib/i18n";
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

const statusView = (order: Order, en: boolean): { label: string; variant: "success" | "warning" | "danger" | "outline" } => {
  if (order.status === "completed") return { label: en ? "Credited" : "已到账", variant: "success" };
  if (order.status === "rejected") return { label: en ? "Rejected" : "已驳回", variant: "danger" };
  if (order.status === "paid") return { label: en ? "Pending credit" : "待入账", variant: "warning" };
  if (order.status === "processing") return { label: en ? "Processing" : "支付处理中", variant: "warning" };
  if (order.status === "failed") return { label: en ? "Payment failed" : "支付失败", variant: "danger" };
  if (order.status === "refunding") return { label: en ? "Refunding" : "退款中", variant: "warning" };
  if (order.status === "refunded") return { label: en ? "Refunded" : "已退款", variant: "outline" };
  if (order.status === "pending" && isOnline(order)) return { label: en ? "Awaiting payment" : "待支付确认", variant: "warning" };
  if (order.status === "pending") return remainingMs(order) > 0 ? { label: en ? "Pending review" : "待管理员核对", variant: "warning" } : { label: en ? "Expired" : "已过期", variant: "outline" };
  if (order.status === "expired") return { label: en ? "Expired" : "已过期", variant: "outline" };
  if (order.status === "submitted") return { label: en ? "Pending review" : "待管理员核对", variant: "warning" };
  return { label: order.status, variant: "outline" };
};

type BillingPanelProps = {
  products: WalletProduct[];
  paymentProvider?: PaymentProviderId;
  returnOrderNo?: string;
  cancelled?: boolean;
  locale?: Locale;
};

export function BillingPanel({ products, paymentProvider = "manual", returnOrderNo, cancelled, locale = "zh" }: BillingPanelProps) {
  const en = locale === "en";
  const router = useRouter();
  const [productId, setProductId] = useState(products[0]?.id);
  const chosen = products.find(item => item.id === productId) ?? products[0];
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
        setError(json.error ?? (en ? "Failed to create order. Please try again later." : "创建订单失败，请稍后再试"));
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
      setError(en ? "Unable to start top-up. Please refresh orders and try again." : "暂时无法发起充值，请刷新订单核对后重试。");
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
                {returned.status === "pending" && cancelled
                  ? (en ? "Payment cancelled" : "已取消本次支付")
                  : statusView(returned, en).label}
                {" · "}{returned.productName}
              </p>
              <p className="mt-1 break-all font-mono text-xs text-muted">
                {en ? `Order ${returned.orderNo}` : `订单号 ${returned.orderNo}`}
              </p>
              {returned.status === "pending" && !cancelled ? (
                <p className="mt-2 text-sm text-ink-2">
                  {en
                    ? "If you already paid, please wait for payment confirmation and avoid paying twice."
                    : "如已付款，请等待支付平台确认，避免重复支付。"}
                </p>
              ) : null}
            </>
          ) : (
            <p className="text-sm">
              {en ? "Matching order not found. Please check your signed-in account." : "未找到对应的充值订单，请核对登录账号。"}
            </p>
          )}
        </section>
      ) : null}
      {loadError ? (
        <p role="alert" className="text-sm text-danger">
          {en ? "Unable to refresh order status. Please click Refresh." : "订单状态暂时无法更新，请刷新订单。"}
        </p>
      ) : null}
      {!online ? (
        <section className="rounded-xl border border-line bg-surface p-5 text-sm leading-6 text-ink-2">
          <p className="font-medium text-ink">
            {en ? "Trial Credits & BYOK Guide" : "体验额度与自备 Key 说明"}
          </p>
          <p className="mt-1.5">
            {en ? (
              <>
                Self-serve online top-up is not yet open. Every new account starts with <strong>¥1</strong> welcome credit.
                For heavy usage, connect local <strong>Ollama</strong> or your own OpenAI-compatible API key (BYOK) inside apps like Zheye,
                or email <a href="mailto:mifindxuan@gmail.com" className="font-mono text-accent underline underline-offset-4">mifindxuan@gmail.com</a> with your account email to request <strong>¥5–¥20</strong> manual trial credits.
              </>
            ) : (
              <>
                自助在线充值尚未开放，新注册账号默认附带 <strong>¥1</strong> 体验额度。
                日常重度使用建议在 Zheye 等客户端中直接配置本地 <strong>Ollama</strong> 或自有 API Key（BYOK）；如需申请 <strong>¥5–¥20</strong> 深度体验额度，可发送你的注册邮箱至{" "}
                <a href="mailto:mifindxuan@gmail.com" className="font-mono text-accent underline underline-offset-4">mifindxuan@gmail.com</a> 人工开通。
              </>
            )}
          </p>
        </section>
      ) : null}
      <section className="ws-panel">
        <h2>{en ? "Choose a credit pack" : "选择充值金额"}</h2>
        {paymentProvider === "epay" ? (
          <fieldset disabled={busy} className="mt-4 flex flex-wrap gap-4 text-sm">
            <legend className="sr-only">{en ? "Payment method" : "支付方式"}</legend>
            {(["wechat", "alipay"] as const).map((value) => (
              <label key={value} className="flex cursor-pointer items-center gap-2">
                <input type="radio" name="paymentMethod" value={value} checked={method === value} onChange={() => setMethod(value)} />
                {value === "wechat" ? (en ? "WeChat Pay" : "微信支付") : (en ? "Alipay" : "支付宝")}
              </label>
            ))}
          </fieldset>
        ) : null}
        <fieldset className="ws-products" disabled={busy}>
          <legend className="sr-only">{en ? "Select credit pack" : "选择额度包"}</legend>
          {products.map(product => <label key={product.id}>
            <input type="radio" name="product" checked={chosen?.id === product.id} onChange={() => setProductId(product.id)} />
            <strong>{cnyFenLabel(product.paymentAmountFen)}</strong>
            <span>{product.name}</span>
          </label>)}
        </fieldset>
        {chosen ? <>
          <div className="ws-between mt-5 flex-wrap">
            <div>
              {en ? (
                <>Pay <b>{cnyFenLabel(chosen.paymentAmountFen)}</b> · Receive <b>{cnyMicrosLabel(chosen.creditMicros, 2)}</b></>
              ) : (
                <>实付 <b>{cnyFenLabel(chosen.paymentAmountFen)}</b> · 到账 <b>{cnyMicrosLabel(chosen.creditMicros, 2)}</b></>
              )}
            </div>
            <Button type="button" disabled={busy || loading} onClick={() => apply(chosen.id)}>
              {paymentProvider === "stripe"
                ? (en ? "Pay with Stripe" : "通过 Stripe 支付")
                : online
                  ? (en ? "Proceed to payment" : "前往支付")
                  : (en ? "Request manual top-up" : "申请充值")}
            </Button>
          </div>
          {!online && (
            <small>
              {en
                ? "Generates a 5-minute claim code. Send it to mifindxuan@gmail.com to complete manual credit approval."
                : "申请后将生成 5 分钟有效的申请码，管理员确认收款后到账。"}
            </small>
          )}
        </> : <p className="ws-empty">{en ? "No credit packs available right now." : "暂时没有可用的额度包"}</p>}
        {error ? <p role="alert" className="mt-3 text-sm text-danger">{error}</p> : null}
      </section>

      {active ? (
        <section className="rounded-xl border border-line bg-bg p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{en ? "Your claim code" : "你的申请码"}</h2>
            {active.status === "pending" ? (
              <Badge variant={activeRemaining > 0 ? "warning" : "outline"} size="sm">
                {activeRemaining > 0
                  ? (en ? `Expires in ${formatRemaining(activeRemaining)}` : `有效期剩余 ${formatRemaining(activeRemaining)}`)
                  : (en ? "Expired, please request again" : "已过期，请重新申请")}
              </Badge>
            ) : null}
          </div>
          {active.status === "pending" && activeRemaining > 0 ? (
            <>
              <div className="mt-4 flex flex-wrap items-center gap-4">
                <span className="font-mono text-3xl font-semibold tracking-widest text-accent-readable">{active.claimKey}</span>
                <Button type="button" size="sm" variant="secondary" onClick={() => copyCode(active.claimKey ?? "")}>
                  {copied ? (en ? "Copied" : "已复制") : (en ? "Copy" : "复制")}
                </Button>
              </div>
              <p className="mt-4 text-sm leading-6 text-ink-2">
                {en
                  ? `Send this claim code to mifindxuan@gmail.com before it expires, along with the selected pack (${active.productName} · ${cnyFenLabel(active.paymentAmountFen)}). Once approved, ${cnyMicrosLabel(active.creditMicros, 2)} will be credited automatically.`
                  : `请在有效期内将申请码发送给管理员，并说明本次充值的额度包（${active.productName} · ${cnyFenLabel(active.paymentAmountFen)}）。管理员确认收款后，${cnyMicrosLabel(active.creditMicros, 2)} 额度会自动到账。`}
              </p>
            </>
          ) : active.status === "pending" ? (
            <p className="mt-4 text-sm text-muted">
              {en
                ? "This claim code has expired. Expired requests are not charged — select a pack to create a new one."
                : "申请码已过期。过期申请不会扣费，重新选择额度包申请即可。"}
            </p>
          ) : (
            <p className="mt-4 text-sm text-muted">
              {en ? `Request status: ${statusView(active, en).label}.` : `该申请状态为「${statusView(active, en).label}」。`}
            </p>
          )}
        </section>
      ) : null}

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">
            {online ? (en ? "Top-up history" : "充值记录") : (en ? "My top-up requests" : "我的充值申请")}
          </h2>
          <Button type="button" size="sm" variant="secondary" disabled={loading || busy} onClick={() => void loadOrders()}>
            {en ? "Refresh" : "刷新订单"}
          </Button>
        </div>
        {!orders ? null : orders.length === 0 ? (
          <p className="mt-4 rounded-lg border border-line px-4 py-6 text-sm text-muted">
            {online ? (en ? "No top-up records yet." : "暂无充值记录。") : (en ? "No requests yet." : "暂无申请记录。")}
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto rounded-lg border border-line bg-bg">
            <table className="block w-full border-collapse text-sm sm:table">
              <thead className="hidden sm:table-header-group">
                <tr className="border-b border-rule text-left font-mono text-xs text-ink-2">
                  <th className="px-4 py-2.5 font-normal">{en ? "Pack" : "额度包"}</th>
                  <th className="px-4 py-2.5 font-normal">{en ? "Method / Claim code" : "支付方式 / 申请码"}</th>
                  <th className="px-4 py-2.5 text-right font-normal">{en ? "Amount" : "金额"}</th>
                  <th className="px-4 py-2.5 text-right font-normal">{en ? "Created" : "申请时间"}</th>
                  <th className="px-4 py-2.5 text-right font-normal">{en ? "Status" : "状态"}</th>
                </tr>
              </thead>
              <tbody className="block divide-y divide-line sm:table-row-group">
                {orders.map((order) => {
                  const view = statusView(order, en);
                  return (
                    <tr key={order._id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 p-4 transition-colors hover:bg-surface sm:table-row">
                      <td className="min-w-0 break-all sm:px-4 sm:py-3">{order.productName}
                        {isOnline(order) ? <span className="mt-1 block font-mono text-xs text-muted">{order.orderNo}</span> : null}
                      </td>
                      <td className="row-start-2 sm:px-4 sm:py-3">
                        {isOnline(order) ? (
                          order.paymentProvider === "stripe"
                            ? "Stripe"
                            : order.paymentMethod === "alipay"
                              ? (en ? "Alipay" : "支付宝")
                              : (en ? "WeChat Pay" : "微信支付")
                        ) : <span className="font-mono text-xs"><span className="sm:hidden">{en ? "Code " : "申请码 "}</span>{order.claimKey ?? "—"}</span>}
                      </td>
                      <td className="col-start-2 row-start-2 text-right font-mono text-xs sm:px-4 sm:py-3">{cnyFenLabel(order.paymentAmountFen)}</td>
                      <td className="col-span-2 row-start-3 font-mono text-xs text-muted sm:px-4 sm:py-3 sm:text-right">{new Date(order.createdAt).toLocaleString(en ? "en-US" : "zh-CN")}</td>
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
