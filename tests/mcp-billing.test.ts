import { randomUUID } from "node:crypto";
import { it, expect, vi, beforeAll, afterAll, describe } from "vitest";
import mongoose from "mongoose";
import { defaults, policySchema, args } from "@/providers/mcp/catalog";
import { McpSettings } from "@/providers/mcp/settings";
import { UsageModel } from "@/providers/database/mongodb/models/usage";
import {
  BalanceLedgerModel,
  BalanceAccountModel,
} from "@/providers/database/mongodb/models/balance";
import { BalanceReservationModel } from "@/providers/database/mongodb/models/reservation";
import { RateLimitBucketModel } from "@/providers/database/mongodb/models/rate-limit";
import { AdminAuditModel } from "@/providers/database/mongodb/models/admin-audit";
import { GET, POST } from "@/app/api/v1/mcp/route";
import { POST as update } from "@/app/api/admin/mcp/route";
const mock = vi.hoisted(() => ({ call: vi.fn(), user: vi.fn() }));
vi.mock("@/providers/auth/session", () => ({
  getCurrentUser: mock.user,
  requireAdmin: mock.user,
  AdminRequiredError: class extends Error {},
}));
vi.mock("@/providers/database/mongodb/connection", () => ({
  connectMongo: async () => {},
}));
vi.mock("@/providers/telemetry", () => ({ emitUsageRecorded: vi.fn() }));
vi.mock("@/providers/mcp/upstream", () => ({ invoke: mock.call }));

it("no paid tools by default, reject unpriced tools, private paths and arbitrary arguments", () => {
  expect(defaults.enabled).toBe(false);
  const p = structuredClone(defaults);
  expect(p.rates.web_search).toEqual({
    enabled: false,
    priceMicros: 3750,
    costMicros: 3750,
  });
  p.rates.web_search.priceMicros = 0;
  p.rates.web_search.enabled = true;
  expect(policySchema.safeParse(p).success).toBe(false);
  expect(
    args.analyze_image.safeParse({
      image_source: "/etc/sample",
      prompt: "read",
    }).success,
  ).toBe(false);
  expect(args.web_reader.safeParse({ url: "http://127.0.0.1/" }).success).toBe(
    false,
  );
  expect(
    args.web_search.safeParse({ search_query: "test", endpoint: "other" })
      .success,
  ).toBe(false);
});

const port = process.env.MCP_TEST_MONGO_PORT;
describe.skipIf(!port)("isolated replica set", () => {
  const userId = new mongoose.Types.ObjectId().toString();
  beforeAll(async () => {
    if (!/^\d{4,5}$/.test(port!)) throw Error("local test port required");
    vi.stubEnv("GLM_MCP_API_KEY", "");
    vi.stubEnv("BIGMODEL_API_KEY", "test-only");
    await mongoose.connect(
      "mongodb://127.0.0.1:" +
        port +
        "/mcp_test_" +
        userId +
        "?directConnection=true",
    );
    await Promise.all([
      UsageModel.init(),
      BalanceLedgerModel.init(),
      BalanceAccountModel.init(),
      BalanceReservationModel.init(),
      RateLimitBucketModel.init(),
      McpSettings.init(),
      AdminAuditModel.init(),
    ]);
  });
  afterAll(async () => {
    if (mongoose.connection.name === "mcp_test_" + userId)
      await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    vi.unstubAllEnvs();
  });
  const request = (body: unknown) =>
    new Request("http://localhost/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const call = (requestId = randomUUID(), priceMicros = 1250) =>
    POST(
      request({
        requestId,
        priceMicros,
        name: "web_search",
        arguments: { search_query: "meeting" },
      }),
    );
  it("admin audit, switch, price lock, concurrent duplicates, refunds, insufficient funds", async () => {
    mock.user.mockResolvedValue(null);
    expect((await call()).status).toBe(401);
    mock.user.mockResolvedValue({
      id: userId,
      status: "active",
      role: "admin",
    });
    expect((await call()).status).toBe(403);
    const policy = structuredClone(defaults);
    policy.enabled = true;
    policy.rates.web_search = {
      enabled: true,
      priceMicros: 1250,
      costMicros: 200,
    };
    const save = async () =>
      expect(
        (await update(request({ policy, reason: "fixture" }))).status,
      ).toBe(200);
    await save();
    expect((await (await GET()).json()).tools).toEqual([
      { name: "web_search", priceMicros: 1250 },
    ]);
    expect((await call(randomUUID(), 1)).status).toBe(409);
    await BalanceAccountModel.create({
      userId,
      balanceMicros: 2500,
      reservedMicros: 0,
      welcomeGrantedAt: new Date(),
    });
    mock.call.mockResolvedValue("result");
    const id = randomUUID();
    expect(
      (await Promise.all([call(id), call(id)])).map((r) => r.status).sort(),
    ).toEqual([200, 409]);
    expect(mock.call).toHaveBeenCalledTimes(1);
    expect(
      await UsageModel.findOne({ status: "completed" }).lean(),
    ).toMatchObject({
      model: "mcp/web_search",
      chargedMicros: 1250,
      grossProfitMicros: 1050,
      totalTokens: 0,
    });
    mock.call.mockRejectedValueOnce(Error("private upstream error"));
    expect((await call()).status).toBe(502);
    expect(await BalanceAccountModel.findOne({ userId }).lean()).toMatchObject({
      balanceMicros: 1250,
      reservedMicros: 0,
    });
    expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(402);
    expect(mock.call).toHaveBeenCalledTimes(3);
    expect(
      await BalanceLedgerModel.countDocuments({ kind: "usage_charge" }),
    ).toBe(2);
    expect(
      await BalanceReservationModel.countDocuments({ status: "held" }),
    ).toBe(0);
    policy.enabled = false;
    await save();
    expect((await call()).status).toBe(403);
    expect(await AdminAuditModel.countDocuments({ resourceType: "mcp" })).toBe(
      2,
    );
  });
});
