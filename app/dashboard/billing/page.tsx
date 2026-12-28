import { redirect } from "next/navigation";
import { LedgerHead } from "@/components/ledger-ui";

import { BillingPanel } from "@/components/billing-panel";
import { RelayShell } from "@/components/relay-shell";
import { getLocale } from "@/lib/i18n";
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
  const locale = await getLocale();
  const en = locale === "en";
  await connectMongo();
  await ensureWelcomeCredit(user.id);
  const account = await BalanceAccountModel.findOne({ userId: user.id }).lean();
  const products = getWalletProducts();
  const availableMicros = Math.max(0, (account?.balanceMicros ?? 0) - (account?.reservedMicros ?? 0));
  return (
    <RelayShell role="user" userName={user.name} isAdminUser={user.role === "admin"} locale={locale}>
      <LedgerHead eyebrow={en ? "Console" : "控制台"} title={en ? "Credits & Top-up" : "余额充值"} />
      <div className="ws-panel ws-between mb-5">
        <div><small>{en ? "Available balance" : "可用余额"}</small><strong className="text-2xl">{cnyMicrosLabel(availableMicros)}</strong></div>
        {!!account?.reservedMicros && <small>{en ? `Reserved ${cnyMicrosLabel(account.reservedMicros)}` : `已预留 ${cnyMicrosLabel(account.reservedMicros)}`}</small>}
      </div>
      <div>
        <BillingPanel products={products} paymentProvider={paymentProvider} returnOrderNo={returnOrderNo} cancelled={cancelled === "1"} locale={locale} />
      </div>
    </RelayShell>
  );
}
