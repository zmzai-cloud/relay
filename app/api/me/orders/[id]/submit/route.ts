import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentUser } from "@/providers/auth/session";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { WalletOrderModel } from "@/providers/database/mongodb/models/wallet-order";

const schema = z.object({
  paymentMethod: z.enum(["wechat", "alipay"]),
  paidAmountFen: z.coerce.number().int().min(1),
  payerName: z.string().trim().max(100).optional().or(z.literal("")),
  screenshotUrl: z.string().url().max(2000).optional().or(z.literal("")),
  paymentNote: z.string().trim().max(500).optional().or(z.literal("")),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "需要登录", code: "UNAUTHENTICATED" }, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "付款信息不正确", code: "INVALID_BODY" }, { status: 400 });
  const { id } = await params;
  await connectMongo();
  const now = new Date();
  const pending = {
    _id: id, userId: user.id, status: "pending",
    $or: [{ paymentProvider: "manual" }, { paymentProvider: { $exists: false } }],
  };
  const order = await WalletOrderModel.findOneAndUpdate(
    { ...pending, expiresAt: { $gt: now } },
    { $set: {
      paymentMethod: parsed.data.paymentMethod,
      payerName: parsed.data.payerName || null,
      screenshotUrl: parsed.data.screenshotUrl || null,
      paymentNote: parsed.data.paymentNote || null,
      submittedAt: now,
      status: "submitted",
    } },
    { new: true },
  );
  if (order) return NextResponse.json({ order: order.toObject() });

  const expired = await WalletOrderModel.updateOne({ ...pending, expiresAt: { $lte: now } }, { $set: { status: "expired" } });
  if (expired.modifiedCount) {
    return NextResponse.json({ error: "订单已过期，请重新下单", code: "ORDER_EXPIRED" }, { status: 409 });
  }
  if (!await WalletOrderModel.exists({ _id: id, userId: user.id })) {
    return NextResponse.json({ error: "订单不存在", code: "NOT_FOUND" }, { status: 404 });
  }
  return NextResponse.json({ error: "当前订单不可提交付款", code: "ORDER_NOT_PENDING" }, { status: 409 });
}
