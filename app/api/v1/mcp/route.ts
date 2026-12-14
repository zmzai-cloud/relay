import { getCurrentUser } from "@/providers/auth/session";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { RateLimitBucketModel } from "@/providers/database/mongodb/models/rate-limit";
import { UsageModel } from "@/providers/database/mongodb/models/usage";
import {
  BillingError,
  reserveBalance,
  releaseReservation,
  settleReservation,
} from "@/providers/billing/service";
import { availableTools, loadPolicy, ready } from "@/providers/mcp/settings";
import { args, callSchema } from "@/providers/mcp/catalog";
import { invoke } from "@/providers/mcp/upstream";

export const dynamic = "force-dynamic";
const error = (status: number, code: string) =>
  Response.json({ error: code }, { status });
async function session() {
  const user = await getCurrentUser();
  if (
    !user ||
    user.status !== "active" ||
    (!user.emailVerified && user.role !== "admin")
  )
    return null;
  await connectMongo();
  return user.id;
}
export async function GET() {
  if (!(await session())) return error(401, "UNAUTHENTICATED");
  return Response.json(
    { tools: await availableTools() },
    { headers: { "cache-control": "no-store" } },
  );
}
export async function POST(req: Request) {
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
    return error(415, "JSON_REQUIRED");
  const userId = await session();
  if (!userId) return error(401, "UNAUTHENTICATED");
  const parsed = callSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return error(400, "INVALID_BODY");
  const { name, requestId, priceMicros } = parsed.data;
  const input = args[name].safeParse(parsed.data.arguments);
  if (!input.success) return error(400, "INVALID_ARGUMENTS");
  const policy = await loadPolicy(),
    rate = policy.rates[name];
  if (!policy.enabled || !rate.enabled || !ready(name))
    return error(403, "MCP_DISABLED");
  if (rate.priceMicros !== priceMicros) return error(409, "PRICE_CHANGED");
  const windowStart = new Date(Math.floor(Date.now() / 60000) * 60000);
  const bucket = await RateLimitBucketModel.findOneAndUpdate(
    { keyId: "mcp:" + userId, windowStart },
    { $inc: { count: 1 } },
    { upsert: true, new: true },
  );
  if (bucket.count > 30) return error(429, "RATE_LIMIT");
  const began = Date.now(),
    model = "mcp/" + name;
  const upstreamModel =
    name === "web_search" && process.env.BIGMODEL_API_KEY?.trim()
      ? "bigmodel/search_pro"
      : "glm/" + name;
  let usage;
  try {
    usage = await UsageModel.create({
      userId,
      callerKind: "session",
      callerId: userId,
      requestId: "mcp:" + requestId,
      model,
      upstreamModel,
      status: "processing",
    });
  } catch (e) {
    if ((e as { code?: number }).code === 11000)
      return error(409, "DUPLICATE_REQUEST");
    return error(503, "BILLING_UNAVAILABLE");
  }
  let stage = "reserve";
  try {
    await reserveBalance({
      usageId: usage._id,
      userId,
      apiKeyId: null,
      amountMicros: priceMicros,
    });
    stage = "call";
    req.signal.throwIfAborted();
    const text = await invoke(name, input.data, req.signal);
    req.signal.throwIfAborted();
    stage = "settle";
    await settleReservation(usage._id, {
      chargedMicros: priceMicros,
      costMicros: rate.costMicros,
      channelId: null,
      upstreamModel,
      latencyMs: Date.now() - began,
      promptTokens: 0,
      completionTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      inputPricePer1kMicros: 0,
      outputPricePer1kMicros: 0,
      cacheReadPricePer1kMicros: 0,
      cacheWritePricePer1kMicros: 0,
      inputCostPer1kTokensMicros: 0,
      outputCostPer1kTokensMicros: 0,
      cacheReadCostPer1kTokensMicros: 0,
      cacheWriteCostPer1kTokensMicros: 0,
    });
    return Response.json(
      { requestId, chargedMicros: priceMicros, text },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (e) {
    const code =
      e instanceof BillingError
        ? e.code
        : stage === "call"
          ? "MCP_UPSTREAM_FAILED"
          : "BILLING_UNAVAILABLE";
    let released = true;
    if (!(e instanceof BillingError))
      await releaseReservation(usage._id).catch(() => {
        released = false;
      });
    await UsageModel.updateOne(
      { _id: usage._id, status: "processing" },
      {
        $set: {
          status: !released || stage === "settle" ? "unsettled" : "failed",
          lastError: code,
          latencyMs: Date.now() - began,
        },
      },
    );
    return error(
      e instanceof BillingError ? 402 : stage === "call" ? 502 : 503,
      code,
    );
  }
}
