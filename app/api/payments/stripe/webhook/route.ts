import Stripe from "stripe";
import { getServerEnv } from "@/config/env";
import { OrderSettlementError, settleOnlineOrder } from "@/providers/billing/payment/settle";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { WalletOrderModel } from "@/providers/database/mongodb/models/wallet-order";

export async function POST(request: Request) {
  const { STRIPE_WEBHOOK_SECRET, STRIPE_SECRET_KEY } = getServerEnv();
  if (!STRIPE_WEBHOOK_SECRET || !STRIPE_SECRET_KEY) return new Response(null, { status: 503 });
  const signature = request.headers.get("stripe-signature");
  if (!signature) return new Response(null, { status: 400 });

  let event: Stripe.Event;
  try {
    event = Stripe.webhooks.constructEvent(await request.text(), signature, STRIPE_WEBHOOK_SECRET);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (
    event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded" &&
    event.type !== "checkout.session.expired" && event.type !== "checkout.session.async_payment_failed"
  ) {
    return new Response(null, { status: 200 });
  }
  const session = event.data.object;
  if (
    event.livemode !== STRIPE_SECRET_KEY.includes("_live_") ||
    session.mode !== "payment" || session.currency !== "cny" || !session.id ||
    !session.client_reference_id || !session.amount_total
  ) return new Response(null, { status: 400 });

  try {
    // 通知可能乱序到达，未支付事件只能推进匹配的在途订单。
    if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed" ||
        session.payment_status !== "paid") {
      if (event.type === "checkout.session.async_payment_succeeded") return new Response(null, { status: 400 });
      const failed = event.type === "checkout.session.async_payment_failed";
      const status = failed ? "failed" : event.type === "checkout.session.expired" ? "expired" : "processing";
      await connectMongo();
      await WalletOrderModel.updateOne({
        paymentProvider: "stripe", orderNo: session.client_reference_id, checkoutSessionId: session.id,
        paymentAmountFen: session.amount_total, status: failed ? { $in: ["pending", "processing"] } : "pending",
      }, { $set: { status } });
      return new Response(null, { status: 200 });
    }
    const transactionId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
    if (!transactionId) return new Response(null, { status: 400 });
    await settleOnlineOrder({
      provider: "stripe", paymentMethod: "stripe", orderNo: session.client_reference_id,
      checkoutSessionId: session.id, transactionId, amountFen: session.amount_total,
    });
    return new Response(null, { status: 200 });
  } catch (error) {
    return new Response(null, { status: error instanceof OrderSettlementError ? 400 : 500 });
  }
}
