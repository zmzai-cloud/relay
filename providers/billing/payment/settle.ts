import mongoose, { type ClientSession, Types } from "mongoose";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { AdminAuditModel } from "@/providers/database/mongodb/models/admin-audit";
import { BalanceAccountModel, BalanceLedgerModel } from "@/providers/database/mongodb/models/balance";
import { PaymentReconciliationModel } from "@/providers/database/mongodb/models/payment-reconciliation";
import { WalletOrderModel, type PaymentMethod, type WalletOrderDocument } from "@/providers/database/mongodb/models/wallet-order";

interface OnlinePayment {
  provider: "epay" | "stripe";
  orderNo: string;
  transactionId: string;
  amountFen: number;
  paymentMethod: PaymentMethod;
  checkoutSessionId?: string;
}

interface ManualReview {
  action: "approve" | "reject";
  paidAmountFen?: number;
  payerIdentifier?: string;
  transactionNote?: string;
  reviewNote?: string;
}

export class OrderSettlementError extends Error {}

/** 已验签的回调也要核对订单快照。收银台过期后仍可能收到已付订单的延迟通知。 */
export async function settleOnlineOrder(input: OnlinePayment): Promise<void> {
  if (
    !input.orderNo || !input.transactionId.trim() || input.transactionId.length > 255 ||
    !Number.isSafeInteger(input.amountFen) || input.amountFen <= 0
  ) throw new OrderSettlementError("ORDER_PAYMENT_MISMATCH");

  await connectMongo();
  // 首次回调等到渠道流水号唯一索引就绪，防止同一笔收款用于多个订单。
  await WalletOrderModel.init();
  await mongoose.connection.transaction(async (session) => {
    const order = await WalletOrderModel.findOne({ orderNo: input.orderNo }).session(session);
    if (!order) throw new OrderSettlementError("ORDER_NOT_FOUND");
    if (
      order.paymentProvider !== input.provider || order.paymentMethod !== input.paymentMethod ||
      order.paymentAmountFen !== input.amountFen ||
      (input.provider === "stripe" && (!input.checkoutSessionId || input.checkoutSessionId !== order.checkoutSessionId))
    ) throw new OrderSettlementError("ORDER_PAYMENT_MISMATCH");

    if (order.providerTransactionId && order.providerTransactionId !== input.transactionId) {
      throw new OrderSettlementError("TRANSACTION_CONFLICT");
    }
    if (order.providerTransactionId === input.transactionId && ["completed", "refunding", "refunded"].includes(order.status)) return;
    if (!["pending", "processing", "expired"].includes(order.status)) throw new OrderSettlementError("ORDER_NOT_PENDING");
    order.providerTransactionId = input.transactionId;
    await fulfillOrder(order, session);
  });
}

export async function reviewManualOrder(id: string, adminId: string, review: ManualReview) {
  await connectMongo();
  const result = await mongoose.connection.transaction(async (session) => {
    const order = await WalletOrderModel.findById(id).session(session);
    if (!order) throw new OrderSettlementError("ORDER_NOT_FOUND");
    if (order.paymentProvider !== "manual") throw new OrderSettlementError("ORDER_ONLINE_ONLY");
    if (order.status !== "pending" && order.status !== "submitted") throw new OrderSettlementError("ORDER_NOT_SUBMITTED");
    if (order.status === "pending" && order.expiresAt.getTime() <= Date.now()) {
      order.status = "expired";
      await order.save({ session });
      return null;
    }
    if (review.action === "approve" && review.paidAmountFen !== undefined && review.paidAmountFen !== order.paymentAmountFen) {
      throw new OrderSettlementError("ORDER_PAYMENT_MISMATCH");
    }
    order.reviewedBy = new Types.ObjectId(adminId);
    order.reviewedAt = new Date();
    order.reviewNote = review.reviewNote || null;
    if (review.action === "approve") return fulfillOrder(order, session, review);

    order.status = "rejected";
    order.reviewNote ||= "付款未核对通过";
    await order.save({ session });
    const rejected = { status: order.status, orderNo: order.orderNo };
    await recordAudit(order, session, rejected, review.reviewNote || "人工收款订单驳回");
    return rejected;
  });
  // 抛错会回滚事务，先提交过期状态再返回 409。
  if (!result) throw new OrderSettlementError("ORDER_CLAIM_EXPIRED");
  return result;
}

async function fulfillOrder(order: WalletOrderDocument, session: ClientSession, review?: ManualReview) {
  const now = new Date();
  const ledgerId = new Types.ObjectId();
  const source = order.paymentProvider === "manual" ? "人工收款" : order.paymentProvider;
  order.status = "completed";
  order.paidAt = now;
  order.completedAt = now;
  order.fulfillmentId = String(ledgerId);
  // 先写订单。并发回调在这里发生写冲突，MongoDB 重试事务时会重新判断订单状态。
  try {
    await order.save({ session });
  } catch (error) {
    if (error instanceof mongoose.mongo.MongoServerError && error.code === 11000 && error.keyPattern?.providerTransactionId) {
      throw new OrderSettlementError("TRANSACTION_CONFLICT");
    }
    throw error;
  }

  const account = await BalanceAccountModel.findOneAndUpdate(
    { userId: order.userId },
    { $inc: { balanceMicros: order.creditMicros }, $setOnInsert: { reservedMicros: 0 } },
    { upsert: true, new: true, session },
  );
  if (!Number.isSafeInteger(order.creditMicros) || !Number.isSafeInteger(account.balanceMicros)) {
    throw new Error("UNSAFE_CREDIT_AMOUNT");
  }
  await BalanceLedgerModel.create([{
    _id: ledgerId,
    orderId: order._id,
    userId: order.userId,
    kind: "purchase_credit",
    amountMicros: order.creditMicros,
    balanceBeforeMicros: account.balanceMicros - order.creditMicros,
    balanceAfterMicros: account.balanceMicros,
    operatorUserId: order.reviewedBy,
    note: `${source}订单 ${order.orderNo}`,
  }], { session });
  await PaymentReconciliationModel.create([{
    orderId: order._id,
    orderNo: order.orderNo,
    userId: order.userId,
    paymentMethod: order.paymentMethod,
    paymentProvider: order.paymentProvider,
    providerTransactionId: order.providerTransactionId,
    paidAmountFen: review?.paidAmountFen ?? order.paymentAmountFen,
    paidAt: now,
    payerIdentifier: review?.payerIdentifier || order.payerName || null,
    transactionNote: review?.transactionNote || null,
    reviewerId: order.reviewedBy,
  }], { session });
  const result = { status: order.status, orderNo: order.orderNo, balanceMicros: account.balanceMicros };
  await recordAudit(order, session, result, review?.reviewNote || `${source}订单确认`);
  return result;
}

async function recordAudit(order: WalletOrderDocument, session: ClientSession, result: Record<string, unknown>, reason: string) {
  await AdminAuditModel.create([{
    operatorUserId: order.reviewedBy,
    paymentProvider: order.paymentProvider === "manual" ? undefined : order.paymentProvider,
    resourceType: "wallet_order",
    resourceId: String(order._id),
    after: { ...result, providerTransactionId: order.providerTransactionId },
    reason,
  }], { session });
}
