import { parseEpayNotification } from "@/providers/billing/payment/epay";
import { OrderSettlementError, settleOnlineOrder } from "@/providers/billing/payment/settle";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  let payment;
  try {
    payment = parseEpayNotification(new URL(request.url).searchParams);
  } catch {
    return new Response("fail", { status: 503 });
  }
  if (!payment) return new Response("fail", { status: 400 });
  try {
    await settleOnlineOrder(payment);
    return new Response("success");
  } catch (error) {
    return new Response("fail", { status: error instanceof OrderSettlementError ? 400 : 500 });
  }
}
