import Stripe from "stripe";
import { getServerEnv } from "@/config/env";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { WalletOrderModel } from "@/providers/database/mongodb/models/wallet-order";
import { generateOrderNo } from "./manual";
import { epayCheckout } from "./epay";
import { CheckoutError, PaymentConfigError, type CreateOrderInput, type PaymentProvider } from "./types";

async function stripeCheckout(orderNo: string, returnUrl: string, input: CreateOrderInput, expiresAt: Date) {
  const { STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET } = getServerEnv();
  if (!STRIPE_SECRET_KEY || !STRIPE_WEBHOOK_SECRET?.startsWith("whsec_")) throw new PaymentConfigError();
  const stripe = new Stripe(STRIPE_SECRET_KEY, {
    httpClient: Stripe.createFetchHttpClient(), timeout: 12_000, maxNetworkRetries: 1,
  });
  try {
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      client_reference_id: orderNo,
      success_url: returnUrl,
      cancel_url: returnUrl + "&cancelled=1",
      expires_at: Math.floor(expiresAt.getTime() / 1000),
      line_items: [{
        quantity: 1,
        price_data: {
          currency: "cny",
          unit_amount: input.product.paymentAmountFen,
          product_data: { name: input.product.name },
        },
      }],
    }, { idempotencyKey: orderNo });
    if (!session.id || !session.url || new URL(session.url).protocol !== "https:") throw new CheckoutError();
    return { checkoutUrl: session.url, checkoutSessionId: session.id };
  } catch {
    throw new CheckoutError();
  }
}

function onlineProvider(id: "stripe" | "epay"): PaymentProvider {
  return {
    id,
    async createOrder(input) {
      const { product, userId, paymentMethod } = input;
      const app = new URL(getServerEnv().APP_URL);
      if (app.protocol !== "https:" || app.username || app.password ||
          !Number.isSafeInteger(product.paymentAmountFen) || !Number.isSafeInteger(product.creditMicros)) {
        throw new PaymentConfigError();
      }

      await connectMongo();
      const orderNo = generateOrderNo();
      const returnUrl = app.origin + "/dashboard/billing?orderNo=" + orderNo;
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
      // 先创建支付会话，订单和会话 ID 一起落库后才向用户交付收银台地址。
      const checkout = id === "stripe"
        ? await stripeCheckout(orderNo, returnUrl, input, expiresAt)
        : {
            checkoutUrl: epayCheckout({
              orderNo, origin: app.origin, returnUrl, amountFen: product.paymentAmountFen,
              method: paymentMethod === "wechat" ? "wechat" : "alipay",
            }),
            checkoutSessionId: undefined,
          };
      const order = await new WalletOrderModel({
        orderNo, userId, paymentMethod, paymentProvider: id, expiresAt,
        productId: product.id, productName: product.name,
        paymentAmountFen: product.paymentAmountFen, creditMicros: product.creditMicros,
        checkoutSessionId: checkout.checkoutSessionId,
      }).save();
      return { order, checkoutUrl: checkout.checkoutUrl };
    },
  };
}

export const epayProvider = onlineProvider("epay");
export const stripeProvider = onlineProvider("stripe");
