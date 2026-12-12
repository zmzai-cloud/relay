import { createHmac, generateKeyPairSync, sign, verify } from "node:crypto";
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useMongoReplica } from "./mongo-replica";
import { BalanceLedgerModel } from "@/providers/database/mongodb/models/balance";
import { WalletOrderModel } from "@/providers/database/mongodb/models/wallet-order";
import { GET as getOrders, POST as buy } from "@/app/api/me/orders/route";

const origin = "https://relay.example.org";
const userId = new mongoose.Types.ObjectId().toString();
const platform = generateKeyPairSync("rsa", { modulusLength: 2048 });
const merchant = generateKeyPairSync("rsa", { modulusLength: 2048 });
const settings = {
  APP_URL: origin,
  PAYMENT_PROVIDER: "epay",
  EPAY_GATEWAY: "https://cashier.example.org",
  EPAY_PID: "1234",
  EPAY_PRIVATE_KEY: merchant.privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
  EPAY_PUBLIC_KEY: platform.publicKey.export({ format: "pem", type: "spki" }).toString(),
  STRIPE_SECRET_KEY: "sk_test_example",
  STRIPE_WEBHOOK_SECRET: "whsec_localtest",
};

vi.mock("@/providers/auth/session", () => ({ getCurrentUser: async () => ({ id: userId }) }));
vi.mock("@/providers/database/mongodb/connection", () => ({ connectMongo: async () => mongoose }));
vi.mock("@/config/env", () => ({ getServerEnv: () => settings }));
useMongoReplica();

beforeEach(() => {
  settings.PAYMENT_PROVIDER = "epay";
  vi.stubEnv("RELAY_WALLET_PRODUCTS_JSON", "");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function purchase(paymentMethod: string) {
  return buy(new NextRequest(origin + "/api/me/orders", {
    method: "POST",
    body: JSON.stringify({ productId: "starter", paymentMethod, paymentAmountFen: 1 }),
  }));
}

it("用服务端金额和商户签名发起易支付，并为每次下单创建独立订单", async () => {
  const response = await purchase("alipay");
  expect(response.status).toBe(201);
  const { checkoutUrl, order } = await response.json();
  expect(order).toMatchObject({ paymentProvider: "epay", paymentAmountFen: 800, status: "pending" });
  expect(order.claimKey).toBeFalsy();
  const url = new URL(checkoutUrl);
  expect(url.origin + url.pathname).toBe("https://cashier.example.org/api/pay/submit");
  const params = Object.fromEntries(url.searchParams);
  expect(params).toMatchObject({
    money: "8.00", pid: "1234", type: "alipay", out_trade_no: order.orderNo,
    notify_url: origin + "/api/payments/epay/notify",
    return_url: origin + "/dashboard/billing?orderNo=" + order.orderNo, sign_type: "RSA",
  });
  const canonical = ["money", "name", "notify_url", "out_trade_no", "pid", "return_url", "timestamp", "type"]
    .map(key => key + "=" + params[key]).join("&");
  expect(verify("sha256", Buffer.from(canonical), merchant.publicKey, Buffer.from(params.sign, "base64"))).toBe(true);
  const other = await (await purchase("wechat")).json();
  expect(new URL(other.checkoutUrl).searchParams.get("type")).toBe("wxpay");
  expect(other.order.orderNo).not.toBe(order.orderNo);
  expect(await BalanceLedgerModel.countDocuments()).toBe(0);
});

it("支付配置不完整和不支持的支付方式都不会生成待支付订单", async () => {
  expect((await purchase("stripe")).status).toBe(400);
  const saved = settings.EPAY_PUBLIC_KEY;
  try {
    settings.EPAY_PUBLIC_KEY = "";
    expect((await purchase("wechat")).status).toBe(503);
  } finally {
    settings.EPAY_PUBLIC_KEY = saved;
  }
  expect(await WalletOrderModel.countDocuments()).toBe(0);
});

it("人工申请码兼容旧客户端，切换提供方后仍按订单归属查询历史", async () => {
  settings.PAYMENT_PROVIDER = "manual";
  const { order, checkoutUrl } = await (await purchase("wechat")).json();
  expect(order.claimKey).toMatch(/^R/);
  expect(checkoutUrl).toBeUndefined();
  expect((await purchase("stripe")).status).toBe(400);
  settings.PAYMENT_PROVIDER = "epay";
  const query = () => getOrders(new NextRequest(origin + "/api/me/orders?orderNo=" + order.orderNo));
  const { _id, claimKey, ...record } = order;
  await WalletOrderModel.insertMany(Array.from({ length: 30 }, (_, index) => ({
    ...record, orderNo: "NEW" + index, createdAt: new Date(Date.now() + index + 1000),
  })));
  const history = await (await query()).json();
  expect(history.paymentProvider).toBe("epay");
  expect(history.orders.at(-1).orderNo).toBe(order.orderNo);
  expect(history.orders).toHaveLength(31);
  await WalletOrderModel.updateOne({ _id }, { userId: new mongoose.Types.ObjectId() });
  expect((await (await query()).json()).orders).toHaveLength(30);
});

function epayNotification(orderNo: string, changes: Record<string, string> = {}) {
  const fields = new URLSearchParams({
    pid: "1234", type: "alipay", trade_no: "2026121000001", trade_status: "TRADE_SUCCESS",
    out_trade_no: orderNo, money: "8.00", name: "额度包", timestamp: String(Math.floor(Date.now() / 1000)),
    api_trade_no: "extension", ...changes,
  });
  fields.sort();
  const message = [...fields].map(([key, value]) => key + "=" + value).join("&");
  fields.set("sign_type", "RSA");
  fields.set("sign", sign("sha256", Buffer.from(message), platform.privateKey).toString("base64"));
  return new NextRequest(origin + "/api/payments/epay/notify?" + fields);
}

it("易支付只接收平台签名且匹配本订单的成功通知，重试不重复入账", async () => {
  const { GET: notify } = await import("@/app/api/payments/epay/notify/route");
  const { order } = await (await purchase("alipay")).json();
  await WalletOrderModel.updateOne({ orderNo: order.orderNo }, { expiresAt: new Date(Date.now() - 1) });
  const result = await getOrders(new NextRequest(origin + "/api/me/orders"));
  expect((await result.json()).orders[0].status).toBe("expired");
  const send = (changes = {}) => notify(epayNotification(order.orderNo, changes));
  const forged = epayNotification(order.orderNo);
  forged.nextUrl.searchParams.set("sign", "broken");
  expect((await notify(new NextRequest(forged.nextUrl))).ok).toBe(false);
  for (const invalid of [{ pid: "4321" }, { trade_status: "WAIT" }, { money: "8.001" }, { money: "0.01" }, { type: "wxpay" }]) {
    expect((await send(invalid)).ok).toBe(false);
  }
  expect(await BalanceLedgerModel.countDocuments()).toBe(0);
  expect(await (await send()).text()).toBe("success");
  expect(await (await send()).text()).toBe("success");
  expect(await BalanceLedgerModel.countDocuments()).toBe(1);
});

function stripeEvent(orderNo: string, overrides = {}, eventType = "checkout.session.completed") {
  const body = JSON.stringify({
    type: eventType, object: "event", livemode: false,
    data: { object: {
      id: "cs_test_1", object: "checkout.session", mode: "payment", client_reference_id: orderNo,
      payment_status: "paid", amount_total: 800, currency: "cny", payment_intent: "pi_123", ...overrides,
    } },
  });
  const time = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", settings.STRIPE_WEBHOOK_SECRET).update(time + "." + body).digest("hex");
  return new NextRequest(origin + "/api/payments/stripe/webhook", {
    method: "POST", body, headers: { "stripe-signature": "t=" + time + ",v1=" + signature },
  });
}

it("Stripe 按分创建 Checkout，签名、会话、币种、实付金额和到账状态均正确才核销", async () => {
  settings.PAYMENT_PROVIDER = "stripe";
  const { POST: webhook } = await import("@/app/api/payments/stripe/webhook/route");
  const checkout = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" }));
  vi.stubGlobal("fetch", checkout);
  const { order, checkoutUrl } = await (await purchase("stripe")).json();
  expect(checkoutUrl).toBe("https://checkout.stripe.com/c/pay/cs_test_1");
  const [url, options] = checkout.mock.calls[0];
  expect(url).toBe("https://api.stripe.com/v1/checkout/sessions");
  const body = new URLSearchParams(String(options.body));
  expect(body.get("client_reference_id")).toBe(order.orderNo);
  expect(body.get("line_items[0][price_data][unit_amount]")).toBe("800");
  expect(body.get("line_items[0][price_data][currency]")).toBe("cny");
  expect(body.get("success_url")).toBe(origin + "/dashboard/billing?orderNo=" + order.orderNo);
  expect(body.get("cancel_url")).toBe(body.get("success_url") + "&cancelled=1");
  const event = stripeEvent(order.orderNo);
  event.headers.set("stripe-signature", "invalid");
  expect((await webhook(event)).ok).toBe(false);
  const send = (fields = {}, type?: string) => webhook(stripeEvent(order.orderNo, fields, type));
  expect((await send({ payment_status: "unpaid" })).ok).toBe(true);
  const status = async () => (await WalletOrderModel.findById(order._id))?.status;
  expect(await status()).toBe("processing");
  for (const fields of [{ amount_total: 1 }, { currency: "usd" }, { id: "cs_test_2" }]) {
    expect((await send(fields)).ok).toBe(false);
  }
  expect(await BalanceLedgerModel.countDocuments()).toBe(0);
  expect((await send({}, "checkout.session.async_payment_succeeded")).ok).toBe(true);
  expect((await send()).ok).toBe(true);
  await send({ payment_status: "unpaid" }, "checkout.session.async_payment_failed");
  expect(await status()).toBe("completed");
  expect(await BalanceLedgerModel.countDocuments()).toBe(1);
});

it.each([
  ["checkout.session.async_payment_failed", "failed"],
  ["checkout.session.expired", "expired"],
])("Stripe %s 仅结束匹配的未支付订单，过时通知不覆盖终态", async (eventType, expected) => {
  const { POST: webhook } = await import("@/app/api/payments/stripe/webhook/route");
  const order = await WalletOrderModel.create({
    orderNo: "ZMZENDING", userId, productId: "starter", productName: "入门额度",
    paymentAmountFen: 800, creditMicros: 1_000_000, paymentMethod: "stripe",
    paymentProvider: "stripe", checkoutSessionId: "cs_test_1", expiresAt: new Date(Date.now() + 60_000),
  });
  const unpaid = { payment_status: "unpaid" };
  await webhook(stripeEvent(order.orderNo, { ...unpaid, id: "cs_other" }, eventType));
  expect((await WalletOrderModel.findById(order._id))?.status).toBe("pending");
  await webhook(stripeEvent(order.orderNo, unpaid, eventType));
  await webhook(stripeEvent(order.orderNo, unpaid));
  expect((await WalletOrderModel.findById(order._id))?.status).toBe(expected);
  expect(await BalanceLedgerModel.countDocuments()).toBe(0);
});

it("Stripe 创建失败不会留下可误付的订单或返回网关异常详情", async () => {
  settings.PAYMENT_PROVIDER = "stripe";
  vi.stubGlobal("fetch", async () => Response.json({ error: { message: "sensitive gateway error" } }, { status: 400 }));
  const response = await purchase("stripe");
  expect(response.status).toBe(502);
  expect(await response.text()).not.toContain("sensitive");
  expect(await WalletOrderModel.countDocuments()).toBe(0);
});

it("核对每笔到账的收款金额和余额流水，重复通知只产生一笔入账", async () => {
  const { GET: notify } = await import("@/app/api/payments/epay/notify/route");
  const { PaymentReconciliationModel } = await import("@/providers/database/mongodb/models/payment-reconciliation");
  const { order } = await (await purchase("alipay")).json();
  const send = () => notify(epayNotification(order.orderNo));
  const responses = await Promise.all([send(), send()]);
  expect(responses.every(r => r.ok)).toBe(true);
  const paid = await WalletOrderModel.findOne({ orderNo: order.orderNo }).lean().orFail();
  expect(await BalanceLedgerModel.countDocuments({ orderId: paid._id })).toBe(1);
  const { checkCredits } = await import("@/providers/billing/payment/check-credits");
  const check = async () => (await checkCredits([paid])).get(paid.orderNo);
  expect(await check()).toEqual([]);
  await PaymentReconciliationModel.updateOne({ orderId: paid._id }, { paidAmountFen: 1 });
  await BalanceLedgerModel.updateOne({ orderId: paid._id }, { amountMicros: 1 });
  expect(await check()).toEqual(["收款记录不符", "余额流水不符"]);
  await BalanceLedgerModel.deleteMany({});
  expect(await check()).toContain("缺少余额流水");
  expect(await BalanceLedgerModel.countDocuments()).toBe(0);
});
