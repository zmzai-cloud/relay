import Link from "next/link";
import { Icon } from "@zmzai/theme";
import { ModelTable } from "@/components/model-table";
import { PublicShell } from "@/components/public-shell";
import { Ribbon } from "@/components/relay-mark";
import { getPublicChannels } from "@/providers/catalog/public-models";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { getCurrentUser } from "@/providers/auth/session";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getCurrentUser();
  await connectMongo();
  const channels = await getPublicChannels();
  const models = new Set(channels.flatMap(c => c.models.filter(m => m.available).map(m => m.model)));
  return <PublicShell user={user ? { name: user.name } : null} isAdminUser={user?.role === "admin"}>
    <section className="ws-hero">
      <Ribbon />
      <p>OpenAI 兼容 API · {models.size} 个可用模型</p>
      <h1>选好模型，开始调用</h1>
      <p>用同一个接入地址切换模型，按实际用量结算。</p>
      <div className="flex flex-wrap items-center gap-5">
        <Link className="ws-primary" href="/dashboard">{user ? "个人工作台" : "开始接入"}<Icon name="arrow-right" size={17}/></Link>
        <Link className="ws-link" href="/docs">查看调用示例 ↗</Link>
      </div>
    </section>
    <div className="ws-between mb-5"><h2 className="text-xl font-semibold">模型与价格</h2>
      <Link href="/models" className="ws-link">完整目录 ↗</Link>
    </div>
    <ModelTable channels={channels} />
  </PublicShell>;
}
