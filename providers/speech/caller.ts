import type { NextRequest } from "next/server";

import { resolveApiKey } from "@/providers/auth/apikey";
import { getCurrentUser } from "@/providers/auth/session";
import { RateLimitBucketModel } from "@/providers/database/mongodb/models/rate-limit";

export interface SpeechCaller {
  kind: "apikey" | "session";
  id: string;
  userId: string;
  /** null 表示不限制模型（会话调用）。 */
  allowedModels: string[] | null;
  rpm: number | null;
}

/** 与 /v1/models 相同的调用方解析：Bearer zrk_ Key 或登录会话。 */
export async function resolveSpeechCaller(req: NextRequest): Promise<SpeechCaller | null> {
  const authorization = req.headers.get("authorization");
  if (authorization?.startsWith("Bearer ")) {
    const key = await resolveApiKey(authorization.slice(7).trim());
    return key
      ? { kind: "apikey", id: key.id, userId: key.userId, allowedModels: key.allowedModels.length ? key.allowedModels : null, rpm: key.rateLimitPerMinute }
      : null;
  }
  const user = await getCurrentUser();
  return user ? { kind: "session", id: user.id, userId: user.id, allowedModels: null, rpm: null } : null;
}

export function speechModelAllowed(caller: SpeechCaller, model: string): boolean {
  return !caller.allowedModels || caller.allowedModels.includes(model);
}

/** 复用 API Key 的每分钟调用上限；会话调用不限速。 */
export async function consumeSpeechRateLimit(caller: SpeechCaller): Promise<boolean> {
  if (caller.kind !== "apikey") return true;
  const now = new Date();
  now.setSeconds(0, 0);
  const bucket = await RateLimitBucketModel.findOneAndUpdate(
    { keyId: `speech:${caller.id}`, windowStart: now },
    { $inc: { count: 1 }, $setOnInsert: { keyId: `speech:${caller.id}`, windowStart: now } },
    { upsert: true, new: true },
  );
  return bucket.count <= (caller.rpm ?? 60);
}
