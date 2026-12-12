import { redirect } from "next/navigation";
import { LedgerHead, SectHead } from "@/components/ledger-ui";

import { BillingPanel } from "@/components/billing-panel";
import { RelayShell } from "@/components/relay-shell";
import { getCurrentUser } from "@/providers/auth/session";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { BalanceAccountModel } from "@/providers/database/mongodb/models/balance";
import { ensureWelcomeCredit } from "@/providers/billing/onboarding";
import { getWalletProducts } from "@/providers/billing/wallet-products";
import { cnyMicrosLabel } from "@/providers/billing/currency";
import { loginUrl } from "@/config/site-origin";
import { getServerEnv } from "@/config/env";

export const dynamic = "force-dynamic";

export default async function BillingPage({ searchParams }: {
  searchParams: Promise<{ orderNo?: string | string[]; cancelled?: string | string[] }>;
}) {
  const { orderNo, cancelled } = await searchParams;
  const returnOrderNo = typeof orderNo === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(orderNo) ? orderNo : undefined;
  const user = await getCurrentUser();
  if (!user) {
    const query = returnOrderNo ? `?orderNo=${returnOrderNo}${cancelled === "1" ? "&cancelled=1" : ""}` : "";
    const target = `/dashboard/billing${query}`;
    if (getServerEnv().AUTH_PROVIDER === "local") redirect(`/login?next=${encodeURIComponent(target)}`);
    redirect(loginUrl(target));
  }
  const paymentProvider = getServerEnv().PAYMENT_PROVIDER;
  await connectMongo();
  await ensureWelcomeCredit(user.id);
  const account = await BalanceAccountModel.findOne({ userId: user.id }).lean();
  const products = getWalletProducts();
  const availableMicros = Math.max(0, (account?.balanceMicros ?? 0) - (account?.reservedMicros ?? 0));
  const steps: Array<[string, string]> = [
    ["选择额度包，点击「申请充值」", "系统生成一个 5 分钟内有效的申请码。"],
    ["把申请码发送给管理员", "在微信里把码发给管理员，并说明需要的额度包。"],
    ["管理员确认后自动到账", "管理员核对收款后在后台确认，额度即时写入你的钱包。"],
  ];
  return (
    <RelayShell role="user" userName={user.name} isAdminUser={user.role === "admin"}>
      <LedgerHead
        eyebrow="控制台"
        title="额度充值"
        description="余额按调用实际用量扣减。首次进入会自动获得 ¥1 体验额度。"
      />

      <div className="mt-6 flex flex-wrap items-end justify-between gap-4 rounded-lg border border-line bg-bg p-6">
        <div>
          <p className="font-mono text-xs text-ink-2">当前可用余额</p>
          <p className="mt-2 font-mono text-4xl font-semibold tracking-tight tabular-nums text-ink">{cnyMicrosLabel(availableMicros)}</p>
        </div>
        {account ? (
          <div className="shrink-0 text-right">
            <p className="text-xs text-ink-2">总余额 / 已预留</p>
            <p className="mt-1 font-mono text-sm tabular-nums">
              {cnyMicrosLabel(account.balanceMicros ?? 0)} / {cnyMicrosLabel(account.reservedMicros ?? 0)}
            </p>
          </div>
        ) : null}
      </div>

      {paymentProvider === "manual" ? <div className="mt-10">
        <SectHead title="充值流程" />
        <ol className="mt-4 grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-3">
          {steps.map(([title, description], index) => (
            <li key={title} className="bg-bg p-5">
              <p className="font-mono text-xs text-ink-2">{String(index + 1).padStart(2, "0")}</p>
              <p className="mt-2 text-sm font-medium text-ink">{title}</p>
              <p className="mt-1.5 text-xs leading-5 text-ink-2">{description}</p>
            </li>
          ))}
        </ol>
      </div> : null}

      <div className="mt-10">
        <BillingPanel products={products} paymentProvider={paymentProvider} returnOrderNo={returnOrderNo} cancelled={cancelled === "1"} />
      </div>
    </RelayShell>
  );
}
