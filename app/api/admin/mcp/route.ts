import mongoose from "mongoose";
import { z } from "zod";
import { requireAdmin, AdminRequiredError } from "@/providers/auth/session";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { AdminAuditModel } from "@/providers/database/mongodb/models/admin-audit";
import { names, policySchema } from "@/providers/mcp/catalog";
import { McpSettings, ready } from "@/providers/mcp/settings";

export async function POST(req: Request) {
  try {
    const admin = await requireAdmin();
    if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
      return Response.json({ error: "需要 JSON" }, { status: 415 });
    const body = z
      .object({
        policy: policySchema,
        reason: z.string().trim().min(1).max(500),
      })
      .safeParse(await req.json().catch(() => null));
    if (!body.success)
      return Response.json(
        { error: "请填写有效的单价、成本和变更原因" },
        { status: 400 },
      );
    const { policy, reason } = body.data;
    if (
      policy.enabled &&
      names.some((n) => policy.rates[n]?.enabled && !ready(n))
    )
      return Response.json(
        { error: "服务端凭据或视觉入口尚未配置" },
        { status: 409 },
      );
    await connectMongo();
    await mongoose.connection.transaction(async (session) => {
      const before = await McpSettings.findOneAndUpdate(
        { _id: "glm" },
        { $set: { policy } },
        { session, upsert: true, returnDocument: "before" },
      ).lean();
      await AdminAuditModel.create(
        [
          {
            operatorUserId: admin.id,
            resourceType: "mcp",
            resourceId: "glm",
            reason,
            before: before?.policy ?? null,
            after: policy,
          },
        ],
        { session },
      );
    });
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof AdminRequiredError)
      return Response.json({ error: "需要管理员权限" }, { status: 403 });
    return Response.json({ error: "保存失败，请重试" }, { status: 503 });
  }
}
