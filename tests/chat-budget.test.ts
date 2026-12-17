import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/v1/chat/completions/route";
import { BalanceAccountModel, BalanceLedgerModel } from "@/providers/database/mongodb/models/balance";
import { BalanceReservationModel } from "@/providers/database/mongodb/models/reservation";
import { UsageModel } from "@/providers/database/mongodb/models/usage";
import { useMongoReplica } from "./mongo-replica";

const upstream = vi.hoisted(() => vi.fn());
vi.mock("@/providers/network/safe-upstream-fetch", () => ({ safeUpstreamFetch: upstream }));
vi.mock("@/providers/auth/session", () => ({ getCurrentUser: async () => ({ id:String(userId), name:"test" }) }));
vi.mock("@/providers/database/mongodb/connection", () => ({ connectMongo: async () => {} }));
vi.mock("@/providers/telemetry", () => ({emitUsageRecorded:vi.fn()}));
vi.mock("@/providers/database/mongodb/models/model-price",()=>({
  reasoningEfforts:["low","high"], ModelPriceModel:{findOne:()=>({lean:async()=>({
    model:"astra",enabled:true,maxInputTokens:1050000,maxOutputTokens:128000,allowedReasoningEfforts:["low","high"],
    inputPricePer1kMicros:7000,outputPricePer1kMicros:35000,cacheReadPricePer1kMicros:350,cacheWritePricePer1kMicros:7000,
  })})},
}));
vi.mock("@/providers/database/mongodb/models/channel",()=>({
  ChannelModel:{find:()=>({select:()=>({sort:()=>({lean:async()=>[channel]})})})},resolveChannelCosts:()=>null
}));
const userId = new mongoose.Types.ObjectId();
const channel = {_id:new mongoose.Types.ObjectId(),baseUrl:"https://example.org",apiKey:"test",models:[{public:"astra",upstream:"up"}],executeMultiplier:1,timeoutMs:120000};
useMongoReplica();
const request=(extra:Record<string,unknown>={},signal?:AbortSignal)=>new NextRequest("https://relay.test/api/v1/chat/completions",{
  method:"POST",signal,body:JSON.stringify({model:"astra",stream:true,messages:[{role:"user",content:"hi"}],...extra}),
});
const ok=()=>new Response('data: {"usage":{"prompt_tokens":8,"completion_tokens":100}}\n\ndata: [DONE]\n\n');
beforeEach(async()=>{
  upstream.mockReset().mockImplementation(ok);
  await BalanceAccountModel.create({userId,balanceMicros:60_000_000,reservedMicros:0,welcomeGrantedAt:new Date()});
});
it("uses the same smaller output budget for the hold and upstream, and bills real usage",async()=>{
  const r=await POST(request({max_completion_tokens:128000}));
  await r.text();
  expect(r.status).toBe(200);
  const body=JSON.parse(upstream.mock.calls[0][1].body);
  expect(body.max_tokens).toBeLessThan(128000);
  expect(body.max_tokens).toBeGreaterThanOrEqual(4096);
  expect(body.max_completion_tokens).toBeUndefined();
  // 32 bytes of messages JSON -> 11 tokens at 7 micros each.
  expect(await BalanceReservationModel.findOne()).toMatchObject({status:"settled",amountMicros:77+35*body.max_tokens});
  expect(await BalanceLedgerModel.findOne()).toMatchObject({amountMicros:-3556});
  expect(await BalanceAccountModel.findOne()).toMatchObject({reservedMicros:0});
});
it("respects explicit small output limits and sends the fallback when omitted",async()=>{
  for(const extra of [{max_output_tokens:512},{}])await (await POST(request(extra))).text();
  expect(upstream.mock.calls.map(c=>JSON.parse(c[1].body).max_tokens)).toEqual([512,4096]);
});
it("does not reserve twice for an overlapping retry and allows a fresh call after cancellation",async()=>{
  const stop=new AbortController();
  const started=Promise.withResolvers<void>();
  const finish=Promise.withResolvers<Response>();
  upstream.mockImplementationOnce((_,init)=>{
    started.resolve();
    init.signal?.addEventListener("abort",()=>finish.reject(new Error("aborted")));
    return finish.promise;
  });
  const first=POST(request({max_tokens:128000},stop.signal));
  await started.promise;
  const second=await POST(request({max_tokens:128000}));
  await second.text();
  stop.abort();
  const timer=setTimeout(()=>finish.resolve(ok()),500);
  const ended=await first;
  await ended.text();
  clearTimeout(timer);
  expect(second.status).toBe(409);
  expect(ended.status).toBe(499);
  expect(upstream).toHaveBeenCalledTimes(1);
  expect(await BalanceReservationModel.countDocuments()).toBe(1);
  expect(await BalanceAccountModel.findOne()).toMatchObject({reservedMicros:0});
  expect(await UsageModel.countDocuments({status:"processing"})).toBe(0);
  expect(await BalanceLedgerModel.countDocuments()).toBe(0);
  const next=await POST(request({max_tokens:128000}));
  await next.text();
  expect(next.status).toBe(200);
});
it("distinguishes money temporarily held from actual insufficient balance",async()=>{
  for(const [balance,reserved,status,code] of [[500000,490000,409,"BALANCE_RESERVED"],[10000,0,402,"INSUFFICIENT_BALANCE"]] as const){
    await BalanceAccountModel.updateOne({userId},{balanceMicros:balance,reservedMicros:reserved});
    const r=await POST(request({max_tokens:4096}));
    expect(r.status).toBe(status);
    const data=await r.json();
    expect(data.code).toBe(code);
    expect(data.error).toContain("可用");
    expect(data.error).toContain("¥0.08");
    expect(data.error).toContain("预留");
  }
  expect(upstream).not.toHaveBeenCalled();
});
it("fits the session default into a small wallet without unbacked generation",async()=>{
  await BalanceAccountModel.updateOne({userId},{balanceMicros:125000});
  const r=await POST(request({max_tokens:128000}));
  await r.text();
  expect(r.status).toBe(200);
  const budget=JSON.parse(upstream.mock.calls[0][1].body).max_tokens;
  expect(budget).toBeGreaterThanOrEqual(1024);
  expect(budget).toBeLessThanOrEqual(3569);
  expect(await BalanceReservationModel.findOne()).toMatchObject({amountMicros:77+35*budget});
});
it("keeps a larger budget for demanding reasoning and does not shorten a chosen sub-limit",async()=>{
  for(const extra of [{max_tokens:128000,reasoning_effort:"low"},{max_tokens:128000,reasoning_effort:"high"},{max_tokens:48000}]){
    await (await POST(request(extra))).text();
  }
  const [low,high,chosen]=upstream.mock.calls.map(c=>JSON.parse(c[1].body).max_tokens);
  expect(high).toBeGreaterThan(low);
  expect(chosen).toBe(48000);
});

it("closes an idle upstream stream on client abort and frees the held balance",async()=>{
  const stop=new AbortController();
  let cancelled=false;
  upstream.mockImplementationOnce(()=>new Response(new ReadableStream({
    cancel(){cancelled=true;}
  })));
  const response=await POST(request({max_tokens:128000},stop.signal));
  stop.abort();
  const reader=response.body!.getReader();
  try {
    await vi.waitFor(()=>expect(cancelled).toBe(true),{timeout:800});
    await vi.waitFor(async()=>expect(await BalanceAccountModel.findOne()).toMatchObject({reservedMicros:0}));
    expect(await BalanceLedgerModel.countDocuments()).toBe(0);
  } finally {
    await reader.cancel();
  }
});
it("allows different streams while accepting just one of two simultaneous identical calls",async()=>{
  const finish=Promise.withResolvers<void>();
  upstream.mockImplementation(()=>new Response(new ReadableStream({
    async start(controller){await finish.promise;controller.enqueue(new TextEncoder().encode(await ok().text()));controller.close();}
  })));
  const responses=await Promise.all([POST(request()),POST(request()),POST(request({messages:[{role:"user",content:"another task"}]}))]);
  try {
    expect(responses.map(r=>r.status).sort()).toEqual([200,200,409]);
  } finally {
    finish.resolve();
    await Promise.all(responses.map(r=>r.text()));
  }
});

it("propagates cancellation through the Responses adapter before the first byte",async()=>{
  const {POST:responses}=await import("@/app/api/responses/route");
  const stop=new AbortController();
  const started=Promise.withResolvers<void>();
  const pending=Promise.withResolvers<Response>();
  upstream.mockImplementationOnce((_,init)=>{
    started.resolve();
    init.signal.addEventListener("abort",()=>pending.reject(new Error("cancelled")));
    return pending.promise;
  });
  const result=responses(new NextRequest("https://relay.test/v1/responses",{
    method:"POST",signal:stop.signal,body:JSON.stringify({model:"astra",input:"hi"}),
  }));
  await started.promise;
  stop.abort();
  const timer=setTimeout(()=>pending.resolve(Response.json({})),300);
  const r=await result;
  clearTimeout(timer);
  expect(r.status).toBe(499);
  expect(await BalanceAccountModel.findOne()).toMatchObject({reservedMicros:0});
});
it("identifies a first-byte timeout and releases the hold before returning an error",async()=>{
  upstream.mockRejectedValueOnce(new Error("UPSTREAM_CONNECT_TIMEOUT"));
  const r=await POST(request({max_tokens:128000}));
  expect(r.status).toBe(503);
  expect((await r.json()).error).toContain("超时");
  expect(await BalanceAccountModel.findOne()).toMatchObject({reservedMicros:0});
  expect(await BalanceLedgerModel.countDocuments()).toBe(0);
});
