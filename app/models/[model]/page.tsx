import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Terminal } from "@zmzai/theme";
import { LedgerHead } from "@/components/ledger-ui";
import { PublicShell } from "@/components/public-shell";
import { getLocale } from "@/lib/i18n";
import { getPublicChannels, moneyMicros } from "@/providers/catalog/public-models";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { getCurrentUser } from "@/providers/auth/session";
import { apiUrl } from "@/config/site-origin";

export const dynamic = "force-dynamic";

export default async function ModelDetailPage({ params }: { params: Promise<{ model: string }> }) {
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  const en = locale === "en";
  await connectMongo();
  const { model: slug } = await params;
  const target = decodeURIComponent(slug);
  const channels = await getPublicChannels();
  const matches = channels.flatMap((channel) => channel.models.map((model) => ({ channel: channel.channel, model }))).filter((item) => item.model.model === target);
  const found = matches.find((item) => item.model.available) ?? matches[0];
  if (!found) notFound();
  const { model, channel } = found;
  const example = `curl -N ${apiUrl("/api/v1/chat/completions")} \\
  -H "Authorization: Bearer <YOUR_API_KEY>" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${model.model}","stream":true,"messages":[{"role":"user","content":"${en ? "Hello" : "你好"}"}]}'`;
  const stats: Array<[string, string]> = [
    [en ? "Input / 1K" : "输入 / 1K", moneyMicros(model.inputPricePer1kMicros)],
    [en ? "Output / 1K" : "输出 / 1K", moneyMicros(model.outputPricePer1kMicros)],
    [en ? "Cache Read / 1K" : "缓存读 / 1K", model.cacheReadPricePer1kMicros > 0 ? moneyMicros(model.cacheReadPricePer1kMicros) : (en ? "Input rate" : "按输入价")],
    [en ? "Cache Write / 1K" : "缓存写 / 1K", model.cacheWritePricePer1kMicros > 0 ? moneyMicros(model.cacheWritePricePer1kMicros) : (en ? "Input rate" : "按输入价")],
    [en ? "Context" : "上下文", `${model.maxInputTokens.toLocaleString()} tokens`],
  ];
  return (
    <PublicShell user={user} isAdminUser={user?.role === "admin"} locale={locale}>
      <div className="pt-7">
        <Link href="/models" className="font-mono text-xs text-ink-2 transition-colors hover:text-ink">
          {en ? "← Back to Models" : "← 返回模型列表"}
        </Link>
      </div>
      <div className="mt-5">
        <LedgerHead
          eyebrow={en ? "Model Details" : "模型详情"}
          title={model.model}
          monoTitle
          description={en ? "Per-1K-token pricing in CNY for this channel. When auto-failover switches channels, final billing uses the channel that served the call." : "以下为对应渠道每 1K token 的人民币实际单价；自动切换渠道时，最终费用按实际使用的渠道计算。"}
          actions={<>
            {model.available && <Link className="ws-primary" href={`/dashboard?model=${encodeURIComponent(model.model)}`}>{en ? "Use model" : "使用模型"}</Link>}
            <Badge variant="outline" size="sm">{en ? `Channel ${channel}` : `渠道 ${channel}`}</Badge>
            <Badge variant={model.available ? "success" : "warning"} size="sm">{model.available ? (en ? "Routable" : "可路由") : (en ? "Unavailable" : "暂不可用")}</Badge>
          </>}
        />
      </div>

      <div className="mt-8 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-3 lg:grid-cols-5">
        {stats.map(([label, value]) => (
          <div key={label} className="bg-bg p-4">
            <p className="font-mono text-xs text-muted">{label}</p>
            <p className="mt-1.5 font-mono text-sm font-medium">{value}</p>
          </div>
        ))}
      </div>

      <p className="mt-2.5 text-xs text-ink-2">
        {en ? (
          <>Maximum output token limits follow operational config; requests exceeding the limit return <code className="font-mono">MAX_TOKENS_EXCEEDED</code>.</>
        ) : (
          <>最大输出上限以运营配置为准；超过上限的请求返回 <code className="font-mono">MAX_TOKENS_EXCEEDED</code> 并记录为一次被拒绝的调用。</>
        )}
      </p>

      {matches.length > 1 ? <div className="mt-8 overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[36rem] text-left text-sm">
          <caption className="bg-surface p-3 text-left font-medium">{en ? "Pricing by channel / 1K" : "各渠道实际价格 / 1K"}</caption>
          <thead><tr>
            <th className="p-3">{en ? "Channel" : "渠道"}</th>
            <th className="p-3">{en ? "Status" : "状态"}</th>
            <th className="p-3">{en ? "Input" : "输入"}</th>
            <th className="p-3">{en ? "Output" : "输出"}</th>
            <th className="p-3">{en ? "Cache Read" : "缓存读"}</th>
            <th className="p-3">{en ? "Cache Write" : "缓存写"}</th>
          </tr></thead>
          <tbody>{matches.map(({channel: name, model: item}) => <tr key={name} className="border-t border-line"><td className="p-3">{name}</td><td className="p-3">{item.available ? (en ? "Routable" : "可路由") : (en ? "Unavailable" : "暂不可用")}</td><td className="p-3">{moneyMicros(item.inputPricePer1kMicros)}</td><td className="p-3">{moneyMicros(item.outputPricePer1kMicros)}</td><td className="p-3">{moneyMicros(item.cacheReadPricePer1kMicros)}</td><td className="p-3">{moneyMicros(item.cacheWritePricePer1kMicros)}</td></tr>)}</tbody>
        </table>
      </div> : null}

      <div className="mt-8">
        <p className="font-mono text-xs text-muted">{en ? "reasoning_effort" : "推理强度 reasoning_effort"}</p>
        <p className="mt-1.5 text-sm">{model.allowedReasoningEfforts.join(" · ")}</p>
      </div>

      <div className="mt-8 max-w-3xl">
        <p className="mb-3 text-sm font-medium">{en ? "Streaming example" : "流式调用示例"}</p>
        <Terminal title={`curl — ${model.model}`}>
          <span>{example}</span>
        </Terminal>
      </div>

      <p className="mt-8 text-sm text-ink-2">
        {en ? (
          <>See <Link href="/docs" className="text-accent underline underline-offset-4">API Documentation</Link> for full parameter details.</>
        ) : (
          <>完整参数说明见 <Link href="/docs" className="text-accent underline underline-offset-4">API 文档</Link>。</>
        )}
      </p>
    </PublicShell>
  );
}
