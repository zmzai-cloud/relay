import { type NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import { z } from "zod";

import { AdminRequiredError, requireAdmin } from "@/providers/auth/session";
import { OrderSettlementError, reviewManualOrder } from "@/providers/billing/payment/settle";

const schema = z.object({
  action: z.enum(["approve", "reject"]),
  reviewNote: z.string().trim().max(500).optional().or(z.literal("")),
  paidAmountFen: z.coerce.number().int().min(1).optional(),
  payerIdentifier: z.string().trim().max(100).optional().or(z.literal("")),
  transactionNote: z.string().trim().max(500).optional().or(z.literal("")),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let admin;
  try { admin = await requireAdmin(); } catch (error) { if (error instanceof AdminRequiredError) return NextResponse.json({ error: "需要管理员权限", code: "ADMIN_REQUIRED" }, { status: 403 }); throw error; }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "审核参数不正确", code: "INVALID_BODY" }, { status: 400 });
  const { id } = await params;
  if (!mongoose.isValidObjectId(id)) return NextResponse.json({ error: "订单不存在", code: "NOT_FOUND" }, { status: 404 });
  try {
    return NextResponse.json(await reviewManualOrder(id, admin.id, parsed.data));
  } catch (error) {
    if (!(error instanceof OrderSettlementError)) {
      return NextResponse.json({ error: "订单审核失败", code: "ORDER_REVIEW_FAILED" }, { status: 500 });
    }
    const messages: Record<string, string> = {
      ORDER_PAYMENT_MISMATCH: "实收金额与订单不符，未入账",
      ORDER_NOT_FOUND: "订单不存在",
      ORDER_ONLINE_ONLY: "在线订单由支付平台自动确认，不能人工审核",
      ORDER_NOT_SUBMITTED: "订单已处理，不能重复审核",
      ORDER_CLAIM_EXPIRED: "申请码已过期，用户需重新申请",
    };
    const code = error.message;
    return NextResponse.json({ error: messages[code] ?? "订单审核失败", code }, { status: code === "ORDER_NOT_FOUND" ? 404 : 409 });
  }
}
