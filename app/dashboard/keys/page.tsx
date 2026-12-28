import { redirect } from "next/navigation";
import { LedgerHead } from "@/components/ledger-ui";
import { RelayShell } from "@/components/relay-shell";
import { getLocale } from "@/lib/i18n";
import { getCurrentUser } from "@/providers/auth/session";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { ApiKeyModel } from "@/providers/database/mongodb/models/apikey";
import { ModelPriceModel } from "@/providers/database/mongodb/models/model-price";
import { currentPeriod } from "@/providers/billing/period";
import { TokenPanel } from "../token-panel";
import { loginUrl } from "@/config/site-origin";

export const dynamic = "force-dynamic";

export default async function KeysPage() {
  const user = await getCurrentUser();
  if (!user) redirect(loginUrl("/dashboard/keys"));
  const locale = await getLocale();
  const en = locale === "en";
  await connectMongo();
  const [keys, models] = await Promise.all([ApiKeyModel.find({ userId: user.id }).sort({ createdAt: -1 }).lean(), ModelPriceModel.find({ enabled: true, publicVisible: { $ne: false } }).sort({ model: 1 }).lean()]);
  const period = currentPeriod();
  return (
    <RelayShell role="user" userName={user.name} isAdminUser={user.role === "admin"} locale={locale}>
      <LedgerHead
        eyebrow={en ? "Console" : "控制台"}
        title={en ? "API Keys" : "API 密钥"}
        description={en ? "Configure model permissions and monthly spend limits per app." : "每个应用可单独设置模型权限和消费上限。"}
      />
      <div className="mt-6">
        <TokenPanel
          locale={locale}
          initialKeys={keys.map((key) => ({ _id: String(key._id), prefix: key.prefix, allowedModels: key.allowedModels ?? [], name: key.name, status: key.status, rateLimitPerMinute: key.rateLimitPerMinute, monthlySpendLimitMicros: key.monthlySpendLimitMicros, monthlySpendUsedMicros: key.monthlySpendPeriod === period ? key.monthlySpendUsedMicros : 0, lastUsedAt: key.lastUsedAt?.toISOString() ?? null }))}
          models={models.map((model) => model.model)}
        />
      </div>
    </RelayShell>
  );
}
