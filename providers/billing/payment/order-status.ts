import type { WalletOrderRecord, WalletOrderStatus } from "@/providers/database/mongodb/models/wallet-order";

/** 展示已超时的订单，保留支付平台延迟通知的核销能力。 */
export function orderStatus(order: Pick<WalletOrderRecord, "status" | "expiresAt">): WalletOrderStatus {
  if (order.status === "pending" && order.expiresAt.getTime() <= Date.now()) return "expired";
  return order.status;
}
