import { redirect } from "next/navigation";
import { LedgerHead } from "@/components/ledger-ui";
import { RelayShell } from "@/components/relay-shell";
import { loginUrl } from "@/config/site-origin";
import { getCurrentUser } from "@/providers/auth/session";
import { probeFingerprint } from "@/providers/catalog/model-probe";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { ChannelModel } from "@/providers/database/mongodb/models/channel";
import { ModelHealthModel } from "@/providers/database/mongodb/models/model-health";
import { ModelPriceModel } from "@/providers/database/mongodb/models/model-price";
import { ModelProbeModel } from "@/providers/database/mongodb/models/model-probe";
import { ModelsPanel, type ModelRoute } from "./models-panel";
import { ModelHealthStatus } from "./model-health-status";
import { OnboardingWizard } from "./onboarding-wizard";

export const dynamic = "force-dynamic";

export default async function ModelsPage() {
  const user = await getCurrentUser();
  if (!user) redirect(loginUrl("/admin/models"));
  if (user.role !== "admin") redirect("/dashboard");

  await connectMongo();
  const [models, channels, probes, health] = await Promise.all([
    ModelPriceModel.find().sort({ model: 1 }).lean(),
    ChannelModel.find().select("+apiKey").sort({ priority: 1, name: 1 }).lean(),
    ModelProbeModel.find().select("+fingerprint").lean(),
    ModelHealthModel.find().select("+fingerprint").lean(),
  ]);

  const healthByRoute = new Map(health.map((entry) => [`${entry.channelId}:${entry.publicModel}`, entry]));
  const probeByRoute = new Map(probes.map((entry) => [`${entry.channelId}:${entry.publicModel}`, entry]));
  const routesByModel = new Map(models.map((model) => [model.model, [] as ModelRoute[]]));
  for (const channel of channels) {
    for (const mapping of channel.models) {
      const routes = routesByModel.get(mapping.public);
      if (!routes) continue;
      const channelId = String(channel._id);
      const routeId = `${channelId}:${mapping.public}`;
      const fingerprint = probeFingerprint({
        baseUrl: channel.baseUrl,
        apiKey: channel.apiKey,
        publicModel: mapping.public,
        upstreamModel: mapping.upstream,
      });
      const currentHealth = healthByRoute.get(routeId);
      const probe = probeByRoute.get(routeId);
      const cost = channel.modelCosts?.[mapping.public] ?? channel;
      routes.push({
        channelId,
        name: channel.name,
        enabled: channel.enabled,
        priority: channel.priority,
        upstream: mapping.upstream,
        executeMultiplier: channel.executeMultiplier ?? 1,
        cost: cost.inputCostPer1kTokensMicros == null || cost.outputCostPer1kTokensMicros == null ? null : {
          input: cost.inputCostPer1kTokensMicros,
          output: cost.outputCostPer1kTokensMicros,
          cacheRead: cost.cacheReadCostPer1kTokensMicros,
          cacheWrite: cost.cacheWriteCostPer1kTokensMicros,
        },
        health: <ModelHealthStatus health={currentHealth?.fingerprint === fingerprint ? currentHealth : null} />,
        probe: probe ? {
          ok: probe.ok,
          category: probe.category,
          testedAt: probe.testedAt.toISOString(),
          stale: probe.fingerprint !== fingerprint,
        } : null,
      });
    }
  }

  const prices = models.map((model) => ({
    model: model.model,
    multiplier: model.multiplier ?? 1,
    inputPricePer1kMicros: model.inputPricePer1kMicros,
    outputPricePer1kMicros: model.outputPricePer1kMicros,
    cacheReadPricePer1kMicros: model.cacheReadPricePer1kMicros,
    cacheWritePricePer1kMicros: model.cacheWritePricePer1kMicros,
    maxInputTokens: model.maxInputTokens,
    maxOutputTokens: model.maxOutputTokens,
    allowedReasoningEfforts: model.allowedReasoningEfforts,
    inputModalities: model.inputModalities ?? ["text"],
    featured: model.featured,
    featuredDescription: model.featuredDescription,
    enabled: model.enabled,
    publicVisible: model.publicVisible !== false,
    routes: routesByModel.get(model.model) ?? [],
  }));

  return (
    <RelayShell role="admin" userName={user.name}>
      <LedgerHead
        eyebrow="管理后台"
        title="模型与价格"
        actions={
          <OnboardingWizard
            channels={channels.map((channel) => ({ id: String(channel._id), name: channel.name, executeMultiplier: channel.executeMultiplier ?? 1 }))}
            existingModels={prices.map(({ model, inputPricePer1kMicros, outputPricePer1kMicros, cacheReadPricePer1kMicros, cacheWritePricePer1kMicros, maxInputTokens, maxOutputTokens, allowedReasoningEfforts }) => ({
              model, inputPricePer1kMicros, outputPricePer1kMicros, cacheReadPricePer1kMicros, cacheWritePricePer1kMicros, maxInputTokens, maxOutputTokens, allowedReasoningEfforts,
            }))}
          />
        }
      />
      <ModelsPanel prices={prices} />
    </RelayShell>
  );
}
