import { redirect } from "next/navigation";
import { LedgerHead } from "@/components/ledger-ui";

import { RelayShell } from "@/components/relay-shell";
import { getCurrentUser } from "@/providers/auth/session";
import { listAdminOrders } from "./list-orders";
import { OrderAdminPanel } from "./order-admin-panel";
import { loginUrl } from "@/config/site-origin";

export const dynamic = "force-dynamic";

export default async function OrdersPage() {
  const user = await getCurrentUser();
  if (!user) redirect(loginUrl("/admin/orders"));
  if (user.role !== "admin") redirect("/dashboard");
  const orders = await listAdminOrders();
  return (
    <RelayShell role="admin" userName={user.name}>
      <LedgerHead eyebrow="管理后台" title="充值订单" description="查看在线支付状态，核对人工充值申请。" />
      <div className="mt-8">
        <OrderAdminPanel initialOrders={orders.map((order) => ({
          _id: String(order._id),
          orderNo: order.orderNo,
          productName: order.productName,
          creditMicros: order.creditMicros,
          paymentAmountFen: order.paymentAmountFen,
          paymentMethod: order.paymentMethod,
          paymentProvider: order.paymentProvider,
          status: order.status,
          creditIssues: order.creditIssues,
          claimKey: order.claimKey,
          expiresAt: order.expiresAt.toISOString(),
          payerName: order.payerName,
          screenshotUrl: order.screenshotUrl,
          paymentNote: order.paymentNote,
          submittedAt: order.submittedAt?.toISOString() ?? null,
          reviewNote: order.reviewNote,
          user: order.user,
        }))} />
      </div>
    </RelayShell>
  );
}
