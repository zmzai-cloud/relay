import { LedgerHead } from "@/components/ledger-ui";
import { ModelTable } from "@/components/model-table";
import { PublicShell } from "@/components/public-shell";
import { getLocale } from "@/lib/i18n";
import { getPublicChannels } from "@/providers/catalog/public-models";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { getCurrentUser } from "@/providers/auth/session";

export const dynamic = "force-dynamic";

export const metadata = { title: "Relay · Models" };

export default async function ModelsPage() {
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const en = locale === "en";
  await connectMongo();
  const channels = await getPublicChannels();
  return (
    <PublicShell user={user} isAdminUser={user?.role === "admin"} locale={locale}>
      <div className="pt-2">
        <LedgerHead
          eyebrow={en ? "Public Catalog" : "公开目录"}
          title={en ? "Model Catalog" : "模型目录"}
          description={en ? "Compare per-1K-token pricing (CNY). Automatic routing bills by the actual routed channel." : "按每千 Token 的实际价格比较。自动路由按最终命中的渠道计费。"}
        />
      </div>
      <div className="mt-8">
        <ModelTable channels={channels} locale={locale} />
      </div>
    </PublicShell>
  );
}
