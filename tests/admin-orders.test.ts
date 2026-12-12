import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { UserModel } from "@zmzai/db";
import { GET } from "@/app/api/admin/orders/route";
import { getLocalUserModel } from "@/providers/auth/local/user-model";
import { WalletOrderModel } from "@/providers/database/mongodb/models/wallet-order";
import { useMongoReplica } from "./mongo-replica";

vi.mock("@/providers/database/mongodb/connection", () => ({ connectMongo: async () => mongoose }));
vi.mock("@/providers/auth/session", () => ({ requireAdmin: async () => ({ role: "admin" }) }));
vi.mock("@/config/env", () => ({ getServerEnv: () => ({ AUTH_PROVIDER: process.env.AUTH_PROVIDER }) }));

useMongoReplica();
afterEach(() => vi.unstubAllEnvs());

const userId = new mongoose.Types.ObjectId();
const order = {
  userId, productId: "starter", productName: "入门额度", creditMicros: 1_000_000,
  paymentAmountFen: 800, paymentProvider: "epay", paymentMethod: "alipay",
  orderNo: "ZMZLATE", status: "pending", expiresAt: new Date(0),
};

async function list(query = "") {
  const response = await GET(new NextRequest("https://example.com/api/admin/orders" + query));
  return (await response.json()).orders;
}

it.each(["local", "zmzai_sso"])("reads only the %s user's name and email for admin orders", async (provider) => {
  vi.stubEnv("AUTH_PROVIDER", provider);
  const local = await getLocalUserModel();
  await local.collection.insertOne({ _id: userId, name: "local", email: "local@example.com", passwordHash: "private" });
  await UserModel.collection.insertOne({ _id: userId, name: "zmzai_sso", email: "zmzai_sso@example.com" });
  await WalletOrderModel.create(order);
  const [row] = await list();
  expect(row.user).toEqual({ name: provider, email: provider + "@example.com" });
});

it("filters expired pending orders consistently without mutating orders before a delayed callback", async () => {
  vi.stubEnv("AUTH_PROVIDER", "local");
  await WalletOrderModel.create(order);
  await WalletOrderModel.create({ ...order, orderNo: "ZMZOPEN", expiresAt: new Date(Date.now() + 60_000) });
  await WalletOrderModel.create({ ...order, orderNo: "ZMZPAID", status: "completed" });
  expect(await list("?status=expired")).toMatchObject([{ orderNo: "ZMZLATE", status: "expired" }]);
  expect(await list("?status=pending")).toMatchObject([{ orderNo: "ZMZOPEN", status: "pending" }]);
  expect(await list("?status=completed")).toMatchObject([{ orderNo: "ZMZPAID", status: "completed" }]);
  expect((await WalletOrderModel.findOne({ orderNo: "ZMZLATE" }))?.status).toBe("pending");
});
