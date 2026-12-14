import { type NextRequest, NextResponse } from "next/server";

import { availableTools } from "@/providers/mcp/settings";
import { resolveApiKey } from "@/providers/auth/apikey";
import { getCurrentUser } from "@/providers/auth/session";
import { getInternalModelSelectorData, getPublicChannels, getPublicModels } from "@/providers/catalog/public-models";

export const dynamic = "force-dynamic";

type Caller = { allowedModels: string[] | null };

async function resolveCaller(request: NextRequest): Promise<Caller | null> {
  const authorization = request.headers.get("authorization");
  if (authorization?.startsWith("Bearer ")) {
    const key = await resolveApiKey(authorization.slice(7).trim());
    return key ? { allowedModels: key.allowedModels.length ? key.allowedModels : null } : null;
  }

  return (await getCurrentUser()) ? { allowedModels: null } : null;
}

export async function GET(request: NextRequest) {
  const caller = await resolveCaller(request);
  if (!caller) {
    return NextResponse.json({ error: "需要有效的 API Token 或登录会话", code: "UNAUTHENTICATED" }, { status: 401 });
  }

  const healthyChannels = await getPublicChannels();
  const [models, modelSelectorData] = await Promise.all([
    getPublicModels(healthyChannels).then((all) =>
      all
        .filter((model) => model.routable)
        .filter((model) => !caller.allowedModels || caller.allowedModels.includes(model.model))
        .map(({ model, maxInputTokens, maxOutputTokens, allowedReasoningEfforts, inputModalities }) => ({ model, maxInputTokens, maxOutputTokens, allowedReasoningEfforts, inputModalities }))
    ),
    getInternalModelSelectorData(healthyChannels),
  ]);
  // 每个模型当前可路由的健康渠道数：0 表示提交即会失败（所有渠道禁用/冷却），
  // 供调用方（如 Sandbox 控制台）在提交前提前拦截。
  const availableChannels = new Map<string, number>();
  for (const channel of healthyChannels) {
    for (const mapping of channel.models) if(mapping.available) availableChannels.set(mapping.model, (availableChannels.get(mapping.model) ?? 0) + 1);
  }
  const modelsWithHealth = models.map((model) => ({ ...model, availableChannels: availableChannels.get(model.model) ?? 0 }));

  const allowed=(id:string)=>!caller.allowedModels || caller.allowedModels.includes(id);
  const filteredSelector={
    featured:modelSelectorData.featured.filter(item=>allowed(item.id)),
    channels:modelSelectorData.channels.map(channel=>({...channel,models:channel.models.filter(item=>allowed(item.id))})).filter(channel=>channel.models.length>0),
  };
  const mcp = request.headers.get("x-zmzai-code-tools")==="1" && !request.headers.has("authorization")
    ? {mcpTools:await availableTools().catch(()=>[])} : {};
  return NextResponse.json({ models: modelsWithHealth, modelSelectorData:filteredSelector, ...mcp });
}
