import { NextRequest, NextResponse } from "next/server";
import { internalModulesEnabled } from "@/config/internal-modules";
import { z } from "zod";

import { isAgentServiceAuthorization } from "@/providers/auth/agent-service";
import { reasoningEfforts } from "@/providers/database/mongodb/models/model-price";
import { getServerEnv } from "@/config/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const chatMessageSchema = z.object({
  role: z.string(),
  // 与 /api/v1/chat/completions 的 chatMessageSchema 对齐：content 可为字符串、
  // null 或多模态块数组（块只需 type，text/image_url 等字段随 passthrough 透传）。
  // WorkOS 带图任务用它把 image_url 块交给多模态模型（如 glm-5.3-flash）识图。
  content: z.string().nullable().or(
    z.array(z.object({ type: z.string() }).passthrough()).min(1),
  ),
}).passthrough();

const bodySchema = z.object({
  userId: z.string().min(1).max(128),
  taskRunId: z.string().min(1).max(128),
  requestId: z.string().min(1).max(128),
  model: z.string().min(1),
  messages: z.array(chatMessageSchema).min(1),
  tools: z.array(z.unknown()).optional(),
  tool_choice: z.unknown().optional(),
  stream: z.boolean().default(true),
  max_tokens: z.number().int().positive().optional(),
  // The completions route also checks the selected model's allowed levels.
  reasoning_effort: z.enum(reasoningEfforts).optional(),
}).strict();

export async function POST(request: NextRequest) {
  if (!internalModulesEnabled()) return NextResponse.json({ code: "INTERNAL_MODULE_DISABLED", error: "内部端点未启用" }, { status: 404 });
  const authorization = request.headers.get("authorization");
  if (!isAgentServiceAuthorization(authorization)) return NextResponse.json({ code: "INTERNAL_SERVICE_UNAUTHORIZED", error: "未授权" }, { status: 401 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ code: "INVALID_BODY", error: "请求体格式不正确" }, { status: 400 });

  const { userId, taskRunId, ...body } = parsed.data;
  const target = new URL("/api/v1/chat/completions", getServerEnv().RELAY_INTERNAL_ORIGIN);
  const response = await fetch(target, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: authorization ?? "",
      "x-zmzai-agent-user-id": userId,
      "x-zmzai-agent-task-run-id": taskRunId,
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  return new Response(response.body, {
    status: response.status,
    headers: {
      "content-type": response.headers.get("content-type") ?? "application/json",
      "cache-control": "no-store",
    },
  });
}
