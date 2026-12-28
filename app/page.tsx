import Link from "next/link";
import { Icon } from "@zmzai/theme";
import { ModelTable } from "@/components/model-table";
import { PublicShell } from "@/components/public-shell";
import { Ribbon } from "@/components/relay-mark";
import { getLocale } from "@/lib/i18n";
import { getPublicChannels } from "@/providers/catalog/public-models";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { getCurrentUser } from "@/providers/auth/session";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const en = locale === "en";
  await connectMongo();
  const channels = await getPublicChannels();
  const models = new Set(channels.flatMap(c => c.models.filter(m => m.available).map(m => m.model)));
  return <PublicShell user={user ? { name: user.name } : null} isAdminUser={user?.role === "admin"} locale={locale}>
    <section className="ws-hero">
      <Ribbon />
      <p>{en ? `OpenAI-compatible API · ${models.size} available models` : `OpenAI 兼容 API · ${models.size} 个可用模型`}</p>
      <h1>{en ? "Pick a model, start calling" : "选好模型，开始调用"}</h1>
      <p>{en ? "One OpenAI-compatible endpoint to switch across models, billed by actual usage." : "用同一个接入地址切换模型，按实际用量结算。"}</p>
      <div className="flex flex-wrap items-center gap-5">
        <Link className="ws-primary" href="/dashboard">{user ? (en ? "Console" : "个人工作台") : (en ? "Get started" : "开始接入")}<Icon name="arrow-right" size={17}/></Link>
        <Link className="ws-link" href="/docs">{en ? "View API examples ↗" : "查看调用示例 ↗"}</Link>
      </div>
    </section>
    <div className="ws-between mb-5"><h2 className="text-xl font-semibold">{en ? "Models & Pricing" : "模型与价格"}</h2>
      <Link href="/models" className="ws-link">{en ? "Full catalog ↗" : "完整目录 ↗"}</Link>
    </div>
    <ModelTable channels={channels} locale={locale} />
  </PublicShell>;
}
