import { type NextRequest, NextResponse } from "next/server";

import { AdminRequiredError, requireAdmin } from "@/providers/auth/session";
import { listAdminOrders } from "@/app/admin/orders/list-orders";
import { walletOrderStatuses } from "@/providers/database/mongodb/models/wallet-order";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try { await requireAdmin(); } catch (error) { if (error instanceof AdminRequiredError) return NextResponse.json({ error: "需要管理员权限", code: "ADMIN_REQUIRED" }, { status: 403 }); throw error; }
  const params = new URL(req.url).searchParams;
  const requestedStatus = params.get("status");
  const status = walletOrderStatuses.find((candidate) => candidate === requestedStatus);
  // 凭申请码查找（用户微信发来的码），忽略其它过滤条件
  const claimKey = params.get("claimKey")?.trim().toUpperCase() || undefined;
  return NextResponse.json({ orders: await listAdminOrders(status, claimKey) });
}
