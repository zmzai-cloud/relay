import { redirect } from "next/navigation";
import { LedgerHead } from "@/components/ledger-ui";
import { RelayShell } from "@/components/relay-shell";
import { getCurrentUser } from "@/providers/auth/session";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { loadPolicy, ready } from "@/providers/mcp/settings";
import { names } from "@/providers/mcp/catalog";
import { Panel } from "./panel";

export const dynamic = "force-dynamic";
export default async function Page() {
  const user = await getCurrentUser();
  if (user?.role !== "admin") redirect("/dashboard");
  await connectMongo();
  return (
    <RelayShell role="admin" userName={user.name}>
      <LedgerHead
        eyebrow="管理后台"
        title="MCP 工具与计费"
        description="按成功调用次数计费。每次调用前预留单价，失败释放预留，模型推理费用另计。"
      />
      <p className="mb-5 text-sm">
        智谱 Search-Pro 公开价为 ¥0.03/次，默认按原价计费。其他专属 MCP
        按套餐积分抵扣，需单独确认服务授权和成本。
        <a
          className="underline"
          href="https://docs.bigmodel.cn/cn/guide/start/pricing"
          target="_blank"
          rel="noreferrer"
        >
          查看官方定价
        </a>
      </p>
      <Panel initial={await loadPolicy()} available={names.filter(ready)} />
    </RelayShell>
  );
}
