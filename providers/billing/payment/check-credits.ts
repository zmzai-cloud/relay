import { Types } from "mongoose";
import { BalanceLedgerModel } from "@/providers/database/mongodb/models/balance";
import { PaymentReconciliationModel } from "@/providers/database/mongodb/models/payment-reconciliation";
import type { WalletOrderRecord } from "@/providers/database/mongodb/models/wallet-order";

// 只核对本页已完成订单的内部凭证。老订单通过 fulfillmentId 关联余额流水。
export async function checkCredits(orders: Array<WalletOrderRecord & { _id: Types.ObjectId }>) {
  const completed = orders.filter(order => order.status === "completed");
  const results = new Map<string, string[]>();
  if (!completed.length) return results;
  const ids = completed.map(order => order._id);
  const ledgerIds = completed.flatMap(order =>
    order.fulfillmentId && /^[a-f\d]{24}$/i.test(order.fulfillmentId) ? [order.fulfillmentId] : []);
  const [receipts, credits] = await Promise.all([
    PaymentReconciliationModel.find({ orderId: { $in: ids } })
      .select("orderId orderNo userId paymentMethod paymentProvider providerTransactionId paidAmountFen").lean(),
    BalanceLedgerModel.find({ kind: "purchase_credit", $or: [
      { orderId: { $in: ids } }, { _id: { $in: ledgerIds } },
    ] }).select("orderId userId amountMicros balanceBeforeMicros balanceAfterMicros").lean(),
  ]);
  const byOrder = new Map(receipts.map(row => [String(row.orderId), row]));
  for (const order of completed) {
    const issues: string[] = [];
    const receipt = byOrder.get(String(order._id));
    const provider = order.paymentProvider ?? "manual";
    if (!receipt) issues.push("缺少收款记录");
    else if (receipt.orderNo !== order.orderNo || !order.userId.equals(receipt.userId) ||
      receipt.paidAmountFen !== order.paymentAmountFen || receipt.paymentMethod !== order.paymentMethod ||
      (receipt.paymentProvider ?? "manual") !== provider ||
      (provider !== "manual" && (!order.providerTransactionId ||
        order.providerTransactionId !== receipt.providerTransactionId))) issues.push("收款记录不符");

    const matches = credits.filter(row => order._id.equals(row.orderId) || String(row._id) === order.fulfillmentId);
    const credit = matches[0];
    if (!credit) issues.push("缺少余额流水");
    else if (matches.length > 1) issues.push("重复入账");
    else if (String(credit._id) !== order.fulfillmentId || (credit.orderId && !order._id.equals(credit.orderId)) ||
      !order.userId.equals(credit.userId) || credit.amountMicros !== order.creditMicros ||
      credit.balanceAfterMicros - credit.balanceBeforeMicros !== credit.amountMicros) issues.push("余额流水不符");
    results.set(order.orderNo, issues);
  }
  return results;
}
