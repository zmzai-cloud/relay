import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentUser } from "@/providers/auth/session";
import { getWalletProducts } from "@/providers/billing/wallet-products";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { WalletOrderModel, paymentMethods } from "@/providers/database/mongodb/models/wallet-order";
import { getPaymentProvider } from "@/providers/billing/payment";
import { orderStatus } from "@/providers/billing/payment/order-status";
import { CheckoutError, PaymentConfigError } from "@/providers/billing/payment/types";

export const dynamic = "force-dynamic";
const createSchema = z.object({ productId: z.string().min(1).max(80), paymentMethod: z.enum(paymentMethods).default("wechat") });

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "需要登录", code: "UNAUTHENTICATED" }, { status: 401 });
  await connectMongo();
  const orders = await WalletOrderModel.find({ userId: user.id }).sort({ createdAt: -1 }).limit(30).lean();
  const orderNo = req.nextUrl.searchParams.get("orderNo");
  if (orderNo && /^ZMZ[A-Z0-9]{1,37}$/.test(orderNo) && !orders.some(order => order.orderNo === orderNo)) {
    const returned = await WalletOrderModel.findOne({ userId: user.id, orderNo }).lean();
    if (returned) orders.push(returned);
  }
  return NextResponse.json({
    orders: orders.map(order => ({ ...order, status: orderStatus(order) })),
    products: getWalletProducts(),
    paymentProvider: getPaymentProvider().id,
  });
}

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "需要登录", code: "UNAUTHENTICATED" }, { status: 401 });
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "订单参数不正确", code: "INVALID_BODY" }, { status: 400 });
  const product = getWalletProducts().find((item) => item.id === parsed.data.productId);
  if (!product) return NextResponse.json({ error: "额度商品不存在", code: "PRODUCT_NOT_FOUND" }, { status: 404 });
  const provider = getPaymentProvider();
  if ((provider.id === "stripe") !== (parsed.data.paymentMethod === "stripe")) {
    return NextResponse.json({ error: "支付方式已变更，请刷新页面后重试", code: "INVALID_PAYMENT_METHOD" }, { status: 400 });
  }
  try {
    const { order, checkoutUrl } = await provider.createOrder({ userId: user.id, product, paymentMethod: parsed.data.paymentMethod });
    return NextResponse.json({ order: order.toObject(), checkoutUrl }, { status: 201 });
  } catch (error) {
    if (error instanceof PaymentConfigError) {
      return NextResponse.json({ error: "在线支付配置不完整，请联系管理员", code: "PAYMENT_UNAVAILABLE" }, { status: 503 });
    }
    if (error instanceof CheckoutError) {
      return NextResponse.json({ error: "支付平台暂时不可用，请稍后重试", code: "CHECKOUT_FAILED" }, { status: 502 });
    }
    if ((error as Error).message === "CLAIM_KEY_COLLISION") {
      return NextResponse.json({ error: "申请码生成失败，请重试", code: "CLAIM_KEY_COLLISION" }, { status: 500 });
    }
    throw error;
  }
}
