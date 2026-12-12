import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { PATCH as review } from "@/app/api/admin/orders/[id]/route";
import { POST as submit } from "@/app/api/me/orders/[id]/submit/route";
import { OrderSettlementError, settleOnlineOrder } from "@/providers/billing/payment/settle";
import { AdminAuditModel } from "@/providers/database/mongodb/models/admin-audit";
import { BalanceAccountModel, BalanceLedgerModel } from "@/providers/database/mongodb/models/balance";
import { PaymentReconciliationModel } from "@/providers/database/mongodb/models/payment-reconciliation";
import { WalletOrderModel } from "@/providers/database/mongodb/models/wallet-order";
import { useMongoReplica } from "./mongo-replica";

vi.mock("@/providers/database/mongodb/connection", () => ({ connectMongo: async () => mongoose }));
vi.mock("@/providers/auth/session", () => ({
  requireAdmin: async () => ({ id: String(adminId) }),
  getCurrentUser: async () => ({ id: String(userId) }),
}));

useMongoReplica();
const userId = new mongoose.Types.ObjectId();
const adminId = new mongoose.Types.ObjectId();
const order = {
  orderNo: "ZMZ111", userId, productId: "starter", productName: "Starter",
  paymentAmountFen: 800, creditMicros: 1_000_000, paymentMethod: "wechat" as const,
  expiresAt: new Date(Date.now() + 60_000), status: "pending" as const,
};

function reviewOrder(id: string, action: "approve" | "reject") {
  const request = new NextRequest("https://example.com/api/admin/orders/" + id, {
    method: "PATCH", body: JSON.stringify({ action }),
  });
  return review(request, { params: Promise.resolve({ id }) });
}

describe("wallet order settlement", () => {
  it("allows multiple orders without claim keys and keeps manual claim keys unique", async () => {
    await WalletOrderModel.create({ ...order, claimKey: null });
    await WalletOrderModel.create({ ...order, orderNo: "ZMZ222" });
    await WalletOrderModel.create({ ...order, orderNo: "ZMZ333", claimKey: "R1234444" });
    await expect(WalletOrderModel.create({ ...order, orderNo: "ZMZ444", claimKey: "R1234444" }))
      .rejects.toMatchObject({ code: 11000 });
  });

  it("blocks both admin review and the old payment submission flow for online orders", async () => {
    const inserted = await WalletOrderModel.collection.insertOne({ ...order, paymentProvider: "epay" });
    const id = String(inserted.insertedId);
    const request = new NextRequest("https://example.com/api/me/orders/" + id + "/submit", {
      method: "POST", body: JSON.stringify({ paymentMethod: "alipay", paidAmountFen: 800 }),
    });
    expect((await submit(request, { params: Promise.resolve({ id }) })).status).toBe(409);
    expect((await reviewOrder(id, "approve")).status).toBe(409);
    expect((await reviewOrder(id, "reject")).status).toBe(409);
    expect(await WalletOrderModel.findById(id)).toMatchObject({ status: "pending", paymentMethod: "wechat" });
    expect(await BalanceLedgerModel.countDocuments()).toBe(0);
  });

  it("still approves a legacy submitted order exactly once with the admin recorded", async () => {
    const { insertedId } = await WalletOrderModel.collection.insertOne({
      ...order, status: "submitted", expiresAt: new Date(0),
    });
    const id = String(insertedId);
    expect((await reviewOrder(id, "approve")).status).toBe(200);
    expect((await reviewOrder(id, "approve")).status).toBe(409);
    expect(await BalanceAccountModel.findOne({ userId })).toMatchObject({ balanceMicros: 1_000_000 });
    expect(await PaymentReconciliationModel.findOne({ orderId: insertedId })).toMatchObject({ reviewerId: adminId });
    expect(await AdminAuditModel.countDocuments({ operatorUserId: adminId, resourceId: id })).toBe(1);
  });

  it("submits a legacy pending order and records a rejection without granting credit", async () => {
    const { insertedId } = await WalletOrderModel.collection.insertOne({ ...order });
    const id = String(insertedId);
    const request = new NextRequest("https://example.com/api/me/orders/" + id + "/submit", {
      method: "POST", body: JSON.stringify({ paymentMethod: "alipay", paidAmountFen: 800 }),
    });
    expect((await submit(request, { params: Promise.resolve({ id }) })).status).toBe(200);
    expect(await WalletOrderModel.findById(id)).toMatchObject({ status: "submitted", paymentMethod: "alipay" });
    expect((await reviewOrder(id, "reject")).status).toBe(200);
    expect(await WalletOrderModel.findById(id)).toMatchObject({ status: "rejected", reviewedBy: adminId });
    expect(await BalanceLedgerModel.countDocuments()).toBe(0);
    expect(await AdminAuditModel.countDocuments({ operatorUserId: adminId, resourceId: id })).toBe(1);
  });

  it("persists an expired application instead of rolling back its state with the error", async () => {
    const expired = await WalletOrderModel.create({ ...order, expiresAt: new Date(0) });
    expect((await reviewOrder(String(expired._id), "approve")).status).toBe(409);
    expect(await WalletOrderModel.findById(expired._id)).toMatchObject({ status: "expired" });
    expect(await BalanceLedgerModel.countDocuments()).toBe(0);
  });
});

const payment = {
  provider: "epay" as const, orderNo: order.orderNo, amountFen: 800,
  transactionId: "epay_1", paymentMethod: "wechat" as const,
};

describe("online settlement", () => {
  it("credits once for concurrent and repeated callbacks, including a delayed payment", async () => {
    const saved = await WalletOrderModel.create({ ...order, paymentProvider: "epay", expiresAt: new Date(0) });
    await Promise.all([settleOnlineOrder(payment), settleOnlineOrder(payment)]);
    await settleOnlineOrder(payment);
    const completed = await WalletOrderModel.findById(saved._id).lean();
    expect(completed).toMatchObject({ status: "completed", providerTransactionId: "epay_1", reviewedBy: null });
    expect(await BalanceAccountModel.findOne({ userId })).toMatchObject({ balanceMicros: 1_000_000 });
    expect(await BalanceLedgerModel.countDocuments()).toBe(1);
    expect(await BalanceLedgerModel.findById(completed?.fulfillmentId)).toMatchObject({
      amountMicros: 1_000_000, balanceBeforeMicros: 0, balanceAfterMicros: 1_000_000, operatorUserId: null,
    });
    expect(await PaymentReconciliationModel.findOne({ orderId: saved._id })).toMatchObject({
      paidAmountFen: 800, reviewerId: null, providerTransactionId: "epay_1",
    });
    expect(await AdminAuditModel.countDocuments({ resourceId: String(saved._id), operatorUserId: null })).toBe(1);
    await expect(settleOnlineOrder({ ...payment, transactionId: "epay_2" })).rejects.toThrow();
    await expect(settleOnlineOrder({ ...payment, amountFen: 1 })).rejects.toThrow();
  });

  it("rejects wrong amount, method, provider and session even when the order number is valid", async () => {
    await WalletOrderModel.create({ ...order, paymentProvider: "stripe", paymentMethod: "stripe", checkoutSessionId: "cs_1" });
    const stripe = {
      ...payment, provider: "stripe" as const, transactionId: "pi_1",
      paymentMethod: "stripe" as const, checkoutSessionId: "cs_1",
    };
    for (const change of [
      { amountFen: 801 }, { provider: "epay" as const }, { paymentMethod: "wechat" as const },
      { checkoutSessionId: undefined }, { checkoutSessionId: "cs_other" }, { transactionId: "" },
    ]) {
      await expect(settleOnlineOrder({ ...stripe, ...change })).rejects.toThrow();
    }
    expect(await BalanceLedgerModel.countDocuments()).toBe(0);
    await settleOnlineOrder(stripe);
    expect(await WalletOrderModel.findOne({ orderNo: order.orderNo })).toMatchObject({ status: "completed" });
  });

  it("rejects payment for a manual order or a rejected order", async () => {
    await WalletOrderModel.create(order);
    await expect(settleOnlineOrder(payment)).rejects.toThrow();
    await WalletOrderModel.create({ ...order, orderNo: "ZMZ222", paymentProvider: "epay", status: "rejected" });
    await expect(settleOnlineOrder({ ...payment, orderNo: "ZMZ222" })).rejects.toThrow();
    expect(await BalanceLedgerModel.countDocuments()).toBe(0);
  });

  it("never credits a second order with the same provider transaction", async () => {
    await WalletOrderModel.create({ ...order, paymentProvider: "epay" });
    await WalletOrderModel.create({ ...order, orderNo: "ZMZ222", paymentProvider: "epay" });
    await settleOnlineOrder(payment);
    await expect(settleOnlineOrder({ ...payment, orderNo: "ZMZ222" })).rejects.toThrow(OrderSettlementError);
    expect(await WalletOrderModel.findOne({ orderNo: "ZMZ222" })).toMatchObject({ status: "pending" });
    expect(await BalanceLedgerModel.countDocuments()).toBe(1);
    expect(await BalanceAccountModel.findOne({ userId })).toMatchObject({ balanceMicros: 1_000_000 });
  });

  it("preserves the user's existing balance and reservations for simultaneous distinct payments", async () => {
    await BalanceAccountModel.create({ userId, balanceMicros: 900, reservedMicros: 500 });
    await WalletOrderModel.create({ ...order, paymentProvider: "epay" });
    await WalletOrderModel.create({ ...order, orderNo: "ZMZ222", paymentProvider: "epay" });
    await Promise.all([
      settleOnlineOrder(payment),
      settleOnlineOrder({ ...payment, orderNo: "ZMZ222", transactionId: "epay_2" }),
    ]);
    expect(await BalanceAccountModel.findOne({ userId })).toMatchObject({ balanceMicros: 2_000_900, reservedMicros: 500 });
    const entries = await BalanceLedgerModel.find({ userId }).sort({ balanceBeforeMicros: 1 }).lean();
    expect(entries.map((item) => [item.balanceBeforeMicros, item.balanceAfterMicros])).toEqual([
      [900, 1_000_900], [1_000_900, 2_000_900],
    ]);
  });

  it("acknowledges replays after a refund without restoring the order or granting credit", async () => {
    await WalletOrderModel.create({
      ...order, paymentProvider: "epay", status: "refunded", providerTransactionId: payment.transactionId,
    });
    await settleOnlineOrder(payment);
    expect(await WalletOrderModel.findOne()).toMatchObject({ status: "refunded" });
    expect(await BalanceLedgerModel.countDocuments()).toBe(0);
  });

  it("rolls back all writes if audit recording fails, then accepts a retry", async () => {
    await WalletOrderModel.create({ ...order, paymentProvider: "epay" });
    const audit = vi.spyOn(AdminAuditModel, "create").mockRejectedValueOnce(new Error("audit failure"));
    try {
      await expect(settleOnlineOrder(payment)).rejects.toThrow("audit failure");
    } finally {
      audit.mockRestore();
    }
    expect(await WalletOrderModel.findOne()).toMatchObject({ status: "pending" });
    expect(await BalanceAccountModel.countDocuments()).toBe(0);
    expect(await BalanceLedgerModel.countDocuments()).toBe(0);
    expect(await PaymentReconciliationModel.countDocuments()).toBe(0);
    await settleOnlineOrder(payment);
    expect(await BalanceLedgerModel.countDocuments()).toBe(1);
  });
});

it("人工复核显式填写的实收金额不符时不发放余额", async () => {
  const id = String((await WalletOrderModel.create(order))._id);
  const request = new NextRequest("https://example.com/api/admin/orders/" + id, {
    method: "PATCH", body: JSON.stringify({ action: "approve", paidAmountFen: 1 }),
  });
  const response = await review(request, { params: Promise.resolve({ id }) });
  expect(response.status).toBe(409);
  expect(await BalanceLedgerModel.countDocuments()).toBe(0);
  expect(await WalletOrderModel.findById(id)).toMatchObject({ status: "pending" });
});
