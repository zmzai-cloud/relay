import { redirect } from "next/navigation";
import { Types } from "mongoose";

import { Overview } from "./overview";
import { getLocale } from "@/lib/i18n";
import { getCurrentUser } from "@/providers/auth/session";
import { loginUrl } from "@/config/site-origin";
import { connectMongo } from "@/providers/database/mongodb/connection";
import { BalanceAccountModel } from "@/providers/database/mongodb/models/balance";
import { UsageModel } from "@/providers/database/mongodb/models/usage";
import { ensureWelcomeCredit } from "@/providers/billing/onboarding";

import { getServerEnv } from "@/config/env";
import { ApiKeyModel } from "@/providers/database/mongodb/models/apikey";
import { getPublicChannels } from "@/providers/catalog/public-models";

export const dynamic = "force-dynamic";

const dayMs = 86400000;

async function spendByDay(userId: Types.ObjectId, days: number) {
  const now = Date.now();
  const offset = 8 * 3600000;
  const start = Math.floor((now + offset) / dayMs) * dayMs - offset - (days - 1) * dayMs;
  const rows = await UsageModel.aggregate<{ _id: { day: string; model: string }; amount: number; calls: number }>([
    { $match: { userId, status: "completed", createdAt: { $gte: new Date(start), $lte: new Date(now) } } },
    { $group: {
      _id: { model: "$model", day: { $dateToString: { date: "$createdAt", timezone: "Asia/Shanghai", format: "%Y-%m-%d" } } },
      amount: { $sum: "$chargedMicros" }, calls: { $sum: 1 },
    } },
  ]);
  const calendar = new Map<string, number>();
  const models = new Map<string, number>();
  for (let i = 0; i < days; i++) calendar.set(new Date(start + offset + i * dayMs).toISOString().slice(0,10), 0);
  let calls = 0, total = 0;
  for (const { _id, amount, calls: count } of rows) {
    calendar.set(_id.day, (calendar.get(_id.day) ?? 0) + amount);
    models.set(_id.model, (models.get(_id.model) ?? 0) + amount);
    total += amount;
    calls += count;
  }
  return { total, calls, points: Array.from(calendar), ranking: Array.from(models).sort((a,b) => b[1] - a[1]) };
}

export default async function DashboardPage({ searchParams }: {
  searchParams: Promise<{ days?: string; model?: string; keyId?: string }>;
}) {
  const params = await searchParams;
  const days = params.days === "30" ? 30 : 7;
  const requested = typeof params.model === "string" ? params.model : undefined;
  const user = await getCurrentUser();
  if (!user) {
    const target = requested ? "/dashboard?model=" + encodeURIComponent(requested) : "/dashboard";
    if (getServerEnv().AUTH_PROVIDER === "local") redirect("/login?next=" + encodeURIComponent(target));
    redirect(loginUrl(target));
  }
  const uid = new Types.ObjectId(user.id);
  await connectMongo();
  await ensureWelcomeCredit(user.id);
  const [locale, account, usage, spend, channels, keys] = await Promise.all([
    getLocale(),
    BalanceAccountModel.findOne({ userId: uid }).lean(),
    UsageModel.find({ userId: uid }).sort({ createdAt: -1 }).limit(8).lean(),
    spendByDay(uid, days),
    getPublicChannels(),
    ApiKeyModel.find({ userId: uid, status: "active" }).sort({ createdAt: -1 }).select("name prefix allowedModels").lean(),
  ]);
  const models = [...new Set(channels.flatMap(c => c.models.filter(m => m.available).map(m => m.model)))];
  const available = Math.max(0, (account?.balanceMicros ?? 0) - (account?.reservedMicros ?? 0));
  return <Overview
    locale={locale}
    userName={user.name} admin={user.role === "admin"} days={days} requested={requested}
    keyId={typeof params.keyId === "string" ? params.keyId : undefined}
    available={available} reserved={account?.reservedMicros ?? 0}
    balance={account?.balanceMicros ?? 0} spend={spend} models={models}
    keys={keys.map(k => ({ _id: String(k._id), name: k.name, prefix: k.prefix, allowedModels: k.allowedModels ?? [] }))}
    usage={usage.map(u => ({
      id: String(u._id), at: new Date(u.createdAt).toISOString(), model: u.model, status: u.status,
      input: u.promptTokens, output: u.completionTokens, charge: u.chargedMicros,
    }))}
  />;
}
