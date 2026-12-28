import mongoose, { type Types } from "mongoose";

import { ApiKeyModel } from "@/providers/database/mongodb/models/apikey";
import { BalanceAccountModel, BalanceLedgerModel } from "@/providers/database/mongodb/models/balance";
import { BalanceReservationModel } from "@/providers/database/mongodb/models/reservation";
import { UsageModel } from "@/providers/database/mongodb/models/usage";
import { cnyMicrosLabel } from "./currency";
import { currentPeriod } from "./period";
import { ensureWelcomeCredit } from "./onboarding";
import { emitUsageRecorded } from "@/providers/telemetry";

const RESERVATION_MS = 10 * 60 * 1000;

export class BillingError extends Error {
  constructor(readonly code: "INSUFFICIENT_BALANCE" | "BALANCE_RESERVED" | "REQUEST_IN_PROGRESS" | "TOKEN_SPEND_LIMIT", message: string) {
    super(message);
  }
}

export { currentPeriod } from "./period";

export function chargeMicros(tokens: number, pricePer1kMicros: number): number {
  return Math.ceil((tokens * pricePer1kMicros) / 1000);
}

export function maximumChargeMicros(price: { maxInputTokens: number; maxOutputTokens: number; inputPricePer1kMicros: number; outputPricePer1kMicros: number; cacheWritePricePer1kMicros?: number }): number {
  // Reserve using the most expensive input dimension (regular or cache-write).
  const inputMax = chargeMicros(price.maxInputTokens, price.inputPricePer1kMicros);
  const cacheWriteMax = price.cacheWritePricePer1kMicros ? chargeMicros(price.maxInputTokens, price.cacheWritePricePer1kMicros) : 0;
  return Math.max(inputMax, cacheWriteMax) + chargeMicros(price.maxOutputTokens, price.outputPricePer1kMicros);
}

interface ReserveInput {
  usageId: Types.ObjectId;
  userId: string;
  apiKeyId: string | null;
  amountMicros: number;
  retryKey?: string;
  showWallet?: boolean;
  adaptiveOutput?: { tokens: number; pricePer1kMicros: number };
}

function duplicateRequest() {
  return new BillingError("REQUEST_IN_PROGRESS", "上一笔相同请求仍在处理中，本次没有重复预留或扣费。请等待上一笔结束后重试。");
}

export async function reserveBalance(input: ReserveInput): Promise<number | undefined> {
  await ensureWelcomeCredit(input.userId);
  const dbSession = await mongoose.startSession();
  try {
    return await dbSession.withTransaction(async () => {
      const account = await BalanceAccountModel.findOne({ userId: input.userId }).session(dbSession);
      if (input.retryKey && await BalanceReservationModel.exists({
        userId: input.userId, retryKey: input.retryKey, status: "held",
      }).session(dbSession)) throw duplicateRequest();

      const balance = account?.balanceMicros ?? 0;
      const held = account?.reservedMicros ?? 0;
      const available = Math.max(0, balance - held);
      let amountMicros = input.amountMicros;
      const output = input.adaptiveOutput;
      let tokens = output?.tokens;
      // 只调整自动预算。和余额检查同一个事务，冲突重试时重新计算。
      if (output && output.pricePer1kMicros > 0 && amountMicros > available) {
        const fixed = amountMicros - chargeMicros(output.tokens, output.pricePer1kMicros);
        const affordable = Math.floor((available - fixed) * 1000 / output.pricePer1kMicros);
        tokens = Math.min(output.tokens, Math.max(1024, affordable));
        amountMicros = fixed + chargeMicros(tokens, output.pricePer1kMicros);
      }
      if (!account || available < amountMicros) {
        const required = cnyMicrosLabel(amountMicros);
        const detail = `本次需预留 ${required}` + (input.showWallet ? `，当前可用 ${cnyMicrosLabel(available)}` : "");
        if (balance >= amountMicros && held > 0) {
          const occupied = input.showWallet ? cnyMicrosLabel(held) : "部分余额";
          throw new BillingError("BALANCE_RESERVED", `其他请求暂时占用 ${occupied}。${detail}，请等任务结束后重试。`);
        }
        throw new BillingError(
          "INSUFFICIENT_BALANCE",
          `余额不足。${detail}。可缩短上下文、降低输出上限，或在应用设置中切换本地 Ollama / 自带 API Key（BYOK）；如需申请 ¥5–¥20 体验额度请邮件联系 mifindxuan@gmail.com。 / Insufficient balance (${required}). Switch to local Ollama / your own API key (BYOK), or email mifindxuan@gmail.com for ¥5–¥20 trial credits.`,
        );
      }

      if (input.apiKeyId) {
        const key = await ApiKeyModel.findById(input.apiKeyId).session(dbSession);
        if (!key) throw new BillingError("TOKEN_SPEND_LIMIT", "Token 不存在或已失效");
        const period = currentPeriod();
        if (key.monthlySpendPeriod !== period) {
          key.monthlySpendPeriod = period;
          key.monthlySpendUsedMicros = 0;
          key.monthlySpendReservedMicros = 0;
        }
        if (key.monthlySpendLimitMicros > 0 && key.monthlySpendUsedMicros + key.monthlySpendReservedMicros + amountMicros > key.monthlySpendLimitMicros) {
          throw new BillingError("TOKEN_SPEND_LIMIT", "此 Token 本月消费上限不足");
        }
        key.monthlySpendReservedMicros += amountMicros;
        await key.save({ session: dbSession });
      }

      account.reservedMicros += amountMicros;
      await account.save({ session: dbSession });
      await BalanceReservationModel.create([{
        userId: input.userId,
        apiKeyId: input.apiKeyId,
        usageId: input.usageId,
        amountMicros,
        retryKey: input.retryKey,
        status: "held",
        expiresAt: new Date(Date.now() + RESERVATION_MS),
      }], { session: dbSession });
      return tokens;
    });
  } catch (error) {
    const duplicate = error as { code?: number; keyPattern?: { retryKey?: number } };
    if (duplicate?.code === 11000 && duplicate.keyPattern?.retryKey) throw duplicateRequest();
    throw error;
  } finally {
    await dbSession.endSession();
  }
}

export async function releaseReservation(usageId: Types.ObjectId): Promise<void> {
  await settleReservation(usageId, null);
}

interface Settlement {
  chargedMicros: number;
  costMicros: number;
  promptTokens: number;
  completionTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  channelId: Types.ObjectId | null;
  upstreamModel: string;
  latencyMs: number;
  inputPricePer1kMicros: number;
  outputPricePer1kMicros: number;
  cacheReadPricePer1kMicros: number;
  cacheWritePricePer1kMicros: number;
  inputCostPer1kTokensMicros: number;
  outputCostPer1kTokensMicros: number;
  cacheReadCostPer1kTokensMicros: number;
  cacheWriteCostPer1kTokensMicros: number;
}

export async function settleReservation(usageId: Types.ObjectId, settlement: Settlement | null, context?: { traceId?: string | null }): Promise<void> {
  const dbSession = await mongoose.startSession();
  // 遥测钩子：事务提交成功后异步发 usage.recorded（fire-and-forget，绝不阻塞/影响扣费）。
  let settledUserId: string | null = null;
  try {
    await dbSession.withTransaction(async () => {
      const reservation = await BalanceReservationModel.findOne({ usageId, status: "held" }).session(dbSession);
      if (!reservation) {
        if (settlement?.channelId === null) throw new Error("MCP reservation missing");
        return;
      }
      const account = await BalanceAccountModel.findOne({ userId: reservation.userId }).session(dbSession);
      if (!account) throw new Error("Balance account disappeared during settlement");
      account.reservedMicros -= reservation.amountMicros;

      if (reservation.apiKeyId) {
        const key = await ApiKeyModel.findById(reservation.apiKeyId).session(dbSession);
        if (key) {
          key.monthlySpendReservedMicros = Math.max(0, key.monthlySpendReservedMicros - reservation.amountMicros);
          if (settlement) {
            key.monthlySpendUsedMicros += settlement.chargedMicros;
            key.quotaUsedTokens += settlement.promptTokens + settlement.completionTokens;
            key.lastUsedAt = new Date();
          }
          await key.save({ session: dbSession });
        }
      }

      if (!settlement) {
        reservation.status = "released";
        await reservation.save({ session: dbSession });
        await account.save({ session: dbSession });
        return;
      }
      if (settlement.chargedMicros > reservation.amountMicros || account.balanceMicros < settlement.chargedMicros) {
        throw new Error("Settlement exceeded its reservation");
      }
      const before = account.balanceMicros;
      account.balanceMicros -= settlement.chargedMicros;
      await account.save({ session: dbSession });
      reservation.status = "settled";
      await reservation.save({ session: dbSession });
      await UsageModel.updateOne({ _id: usageId }, { $set: {
        status: "completed", channelId: settlement.channelId, upstreamModel: settlement.upstreamModel,
        promptTokens: settlement.promptTokens, completionTokens: settlement.completionTokens,
        cacheReadTokens: settlement.cacheReadTokens, cacheWriteTokens: settlement.cacheWriteTokens,
        totalTokens: settlement.promptTokens + settlement.completionTokens, costMicros: settlement.costMicros,
        chargedMicros: settlement.chargedMicros, grossProfitMicros: settlement.chargedMicros - settlement.costMicros,
        latencyMs: settlement.latencyMs, inputPricePer1kMicros: settlement.inputPricePer1kMicros,
        outputPricePer1kMicros: settlement.outputPricePer1kMicros,
        cacheReadPricePer1kMicros: settlement.cacheReadPricePer1kMicros,
        cacheWritePricePer1kMicros: settlement.cacheWritePricePer1kMicros,
        inputCostPer1kTokensMicros: settlement.inputCostPer1kTokensMicros,
        outputCostPer1kTokensMicros: settlement.outputCostPer1kTokensMicros,
        cacheReadCostPer1kTokensMicros: settlement.cacheReadCostPer1kTokensMicros,
        cacheWriteCostPer1kTokensMicros: settlement.cacheWriteCostPer1kTokensMicros,
      }}).session(dbSession);
      await BalanceLedgerModel.create([{
        userId: reservation.userId, kind: "usage_charge", amountMicros: -settlement.chargedMicros,
        balanceBeforeMicros: before, balanceAfterMicros: account.balanceMicros, usageId,
        operatorUserId: null, note: null,
      }], { session: dbSession });
      settledUserId = String(reservation.userId);
    });
    if (settledUserId && settlement) {
      emitUsageRecorded({
        userId: settledUserId,
        product: "relay",
        metric: settlement.channelId ? "tokens" : "requests",
        amount: settlement.channelId ? settlement.promptTokens + settlement.completionTokens : 1,
        costMicros: settlement.chargedMicros,
        traceId: context?.traceId ?? undefined,
        meta: {
          usageId: String(usageId),
          upstreamModel: settlement.upstreamModel,
          channelId: settlement.channelId ? String(settlement.channelId) : null,
          promptTokens: settlement.promptTokens,
          completionTokens: settlement.completionTokens,
          latencyMs: settlement.latencyMs,
          channelCostMicros: settlement.costMicros,
        },
      });
    }
  } finally {
    await dbSession.endSession();
  }
}
