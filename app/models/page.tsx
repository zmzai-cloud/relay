import { LedgerHead } from "@/components/ledger-ui";
import { ModelTable } from "@/components/model-table";
import { PublicShell } from "@/components/public-shell";
import { getPublicChannels } from "@/providers/catalog/public-models";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { getCurrentUser } from "@/providers/auth/session";

export const dynamic = "force-dynamic";

export const metadata = { title: "模型广场 · Relay" };

export default async function ModelsPage() {
  const user = await getCurrentUser();
  await connectMongo();
  const channels = await getPublicChannels();
  return (
    <PublicShell user={user} isAdminUser={user?.role === "admin"}>
      <div className="pt-2">
        <LedgerHead
          eyebrow="公开目录"
          title="模型目录"
          description="按每千 Token 的实际价格比较。自动路由按最终命中的渠道计费。"
        />
      </div>
      <div className="mt-8">
        <ModelTable channels={channels} />
      </div>
    </PublicShell>
  );
}
