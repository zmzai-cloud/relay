import { UserModel } from "@zmzai/db";
import { getServerEnv } from "@/config/env";
import { getLocalUserModel } from "@/providers/auth/local/user-model";
import { checkCredits } from "@/providers/billing/payment/check-credits";
import { orderStatus } from "@/providers/billing/payment/order-status";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { WalletOrderModel, type WalletOrderStatus } from "@/providers/database/mongodb/models/wallet-order";

function orderFilter(status?: WalletOrderStatus, claimKey?: string) {
  if (claimKey) return { claimKey };
  const now = new Date();
  if (status === "expired") {
    return { $or: [{ status }, { status: "pending", expiresAt: { $lte: now } }] };
  }
  if (status === "pending") return { status, expiresAt: { $gt: now } };
  return status ? { status } : {};
}

export async function listAdminOrders(status?: WalletOrderStatus, claimKey?: string) {
  await connectMongo();
  const orders = await WalletOrderModel.find(orderFilter(status, claimKey)).sort({ createdAt: -1 }).limit(100).lean();
  const filter = { _id: { $in: orders.map((order) => order.userId) } };
  const users = getServerEnv().AUTH_PROVIDER === "local"
    ? await (await getLocalUserModel()).find(filter).select("name email").lean()
    : await UserModel.find(filter).select("name email").lean();
  const checks = await checkCredits(orders);
  const userMap = new Map(users.map((user) => [String(user._id), { name: user.name, email: user.email }]));
  return orders.map((order) => ({
    ...order,
    status: orderStatus(order),
    creditIssues: checks.get(order.orderNo),
    user: userMap.get(String(order.userId)) ?? null,
  }));
}
