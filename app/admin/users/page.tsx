import { redirect } from "next/navigation";
import { UserList } from "./user-list";
import { getLocalUserModel } from "@/providers/auth/local/user-model";
import { getServerEnv } from "@/config/env";
import { LedgerHead } from "@/components/ledger-ui";
import { RelayShell } from "@/components/relay-shell";
import { getCurrentUser } from "@/providers/auth/session";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { BalanceAccountModel } from "@/providers/database/mongodb/models/balance";
import { ApiKeyModel } from "@/providers/database/mongodb/models/apikey";
import { UserModel } from "@zmzai/db";

import { loginUrl } from "@/config/site-origin";


export const dynamic = "force-dynamic";
export default async function UsersPage() {
  const user = await getCurrentUser();
  if (!user) redirect(loginUrl("/admin/users"));
  if (user.role !== "admin") redirect("/dashboard");
  await connectMongo();
  const [users, accounts, counts] = await Promise.all([
    getServerEnv().AUTH_PROVIDER === "local"
      ? (await getLocalUserModel()).find().select("name email").sort({ createdAt:-1 }).lean()
      : UserModel.find().select("name email").sort({ createdAt:-1 }).lean(),
    BalanceAccountModel.find().select("userId balanceMicros reservedMicros").lean(),
    ApiKeyModel.aggregate<{ _id: unknown; count: number }>([
      { $match:{ status:"active" } }, { $group:{ _id:"$userId", count:{ $sum:1 } } },
    ]),
  ]);
  const balances = new Map(accounts.map(a => [String(a.userId), Math.max(0,a.balanceMicros-a.reservedMicros)]));
  const active = new Map(counts.map(k => [String(k._id),k.count]));
  return (
    <RelayShell role="admin" userName={user.name}>
      <LedgerHead eyebrow="管理后台" title="用户与余额" description="直接调整个人余额可在这里操作。资金池划拨请使用额度管理。" />
      <UserList users={users.map(u => ({
        id:String(u._id), name:u.name || "", email:u.email || "",
        availableMicros: balances.get(String(u._id)) ?? 0, activeKeys:active.get(String(u._id)) ?? 0,
      }))} />
    </RelayShell>
  );
}
