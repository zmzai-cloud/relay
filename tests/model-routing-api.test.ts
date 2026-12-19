import {beforeEach,describe,it,expect,vi} from "vitest";
import {NextRequest} from "next/server";
const state=vi.hoisted(()=>({channels:[] as any[],health:[] as any[],calls:[] as string[],bodies:[] as any[],price:null as any,failures:[] as any[],successes:[] as any[],attempts:[] as any[],settlements:[] as any[],quotaFirst:false,invalidFirst:false,streamNoUsage:false,allowRecovery:false,claims:0,releases:0}));
vi.mock("@/providers/auth/session",()=>({getCurrentUser:async()=>({id:"user",name:"User"})}));
vi.mock("@/providers/database/mongodb/connection",()=>({connectMongo:async()=>{}}));
vi.mock("@/providers/database/mongodb/models/model-price",()=>({reasoningEfforts:["low","minimal"],ModelPriceModel:{findOne:()=>({lean:async()=>state.price})}}));
vi.mock("@/providers/database/mongodb/models/usage",()=>({UsageModel:{findOne:()=>({lean:async()=>null}),create:async()=>({_id:"usage"}),updateOne:async()=>({})}}));
vi.mock("@/providers/database/mongodb/models/channel",()=>({ChannelModel:{findOne:()=>({select:()=>({lean:async()=>state.channels[0]})}),find:()=>({select:()=>({sort:()=>({lean:async()=>state.channels})})})},resolveChannelCosts:()=>null}));
vi.mock("@/providers/database/mongodb/models/model-health",()=>({ModelHealthModel:{find:()=>({select:()=>({lean:async()=>state.health})})}}));
vi.mock("@/providers/database/mongodb/models/channel-attempt",()=>({ChannelAttemptModel:{find:({channelId}:any)=>({
  sort:()=>({limit:()=>({select:()=>({maxTimeMS:()=>({lean:async()=>
    channelId==="fast" ? Array(10).fill({status:"completed",latencyMs:100}) : []
  })})})})
}),create:async(v:any)=>{state.attempts.push(v)}}}));
vi.mock("@/providers/channels/model-health",()=>({isModelCooling:(h:any,f:string,now:Date)=>Boolean(h&&h.fingerprint===f&&new Date(h.cooldownUntil)>now),claimModelRecovery:async()=>{state.claims++;return state.allowRecovery?{token:"lease",expiresAt:new Date(Date.now()+60000)}:null},releaseModelRecovery:async()=>{state.releases++},startRecoveryHeartbeat:()=>({signal:new AbortController().signal,stop:()=>{}}),recordModelFailure:async(...v:any[])=>{state.failures.push(v)},recordModelSuccess:async(...v:any[])=>{state.successes.push(v)}}));
vi.mock("@/providers/billing/service",()=>({BillingError:class extends Error{},chargeMicros:()=>1,maximumChargeMicros:()=>1,reserveBalance:async()=>{},releaseReservation:async()=>{},settleReservation:async(...v:any[])=>{state.settlements.push(v)}}));
vi.mock("@/providers/network/safe-upstream-fetch",()=>({safeUpstreamFetch:async(url:string,init:{body?:string}={})=>{state.calls.push(url);state.bodies.push(init.body?JSON.parse(init.body):null);if(state.streamNoUsage)return new Response("data: [DONE]\n\n",{status:200,headers:{"Content-Type":"text/event-stream"}});if(state.invalidFirst)return new Response("invalid",{status:400});if(state.quotaFirst&&url.includes("one.example"))return new Response('{"error":{"code":"1310","message":"每周使用上限","secret":"do-not-log"}}',{status:429});return Response.json({choices:[{message:{role:"assistant",content:"ok"}}],usage:{prompt_tokens:1,completion_tokens:1}})}}));
import {probeFingerprint} from "@/providers/catalog/model-probe";
import {resetVisionAdaptationForTest} from "@/providers/channels/vision-adaptation";
import {POST} from "@/app/api/v1/chat/completions/route";
const channels=[{_id:"c1",baseUrl:"https://one.example",apiKey:"key",models:[{public:"m",upstream:"up"}],executeMultiplier:1,timeoutMs:1000},{_id:"c2",baseUrl:"https://two.example",apiKey:"key2",models:[{public:"m",upstream:"up"}],executeMultiplier:2,timeoutMs:1000}];
const req=()=>new NextRequest("http://localhost/api/v1/chat/completions",{method:"POST",body:JSON.stringify({model:"m",messages:[{role:"user",content:"hi"}]})});
const blocked=()=>({channelId:"c1",publicModel:"m",fingerprint:probeFingerprint({baseUrl:channels[0].baseUrl,apiKey:channels[0].apiKey,publicModel:"m",upstreamModel:"up"}),category:"quota_exhausted",cooldownUntil:new Date(Date.now()+3600000)});
beforeEach(()=>{state.channels=channels;state.health=[];state.calls=[];state.bodies=[];state.price={model:"m",enabled:true,allowedReasoningEfforts:["low"],maxOutputTokens:100,maxInputTokens:1000,inputPricePer1kMicros:100,outputPricePer1kMicros:200,cacheReadPricePer1kMicros:0,cacheWritePricePer1kMicros:0};state.failures=[];state.successes=[];state.attempts=[];state.settlements=[];state.quotaFirst=false;state.allowRecovery=false;state.invalidFirst=false;state.streamNoUsage=false;state.claims=0;state.releases=0;resetVisionAdaptationForTest()});
describe("调用链的模型级健康路由",()=>{
 it("跳过受限渠道，使用正常渠道并按其倍率结算",async()=>{state.health=[blocked()];const r=await POST(req());expect(r.status).toBe(200);expect(state.calls).toEqual(["https://two.example/chat/completions"]);expect(state.settlements[0][1].inputPricePer1kMicros).toBe(200)});
 it("分类额度错误后尝试下一个渠道，不记录原始敏感错误",async()=>{state.quotaFirst=true;const r=await POST(req());expect(r.status).toBe(200);expect(state.failures[0][1].category).toBe("quota_exhausted");expect(state.calls).toHaveLength(2);expect(JSON.stringify(state.attempts)).not.toContain("do-not-log")});
 it("所有渠道额度用尽时不再调用上游并提示稍后恢复",async()=>{state.channels=[channels[0]];state.health=[blocked()];const r=await POST(req());expect(r.status).toBe(503);expect((await r.json()).code).toBe("UPSTREAM_QUOTA_EXHAUSTED");expect(r.headers.get("retry-after")).toBeTruthy();expect(state.calls).toHaveLength(0)});
 it("只让取得恢复检测资格的请求重新探测到期模型",async()=>{state.channels=[channels[0]];state.health=[{...blocked(),cooldownUntil:new Date(Date.now()-1000)}];const r=await POST(req());expect(r.status).toBe(503);expect(state.claims).toBe(1);expect(state.calls).toHaveLength(0)});

 it("恢复检测遇到用户参数错误时释放检测锁，不惩罚其他请求",async()=>{state.channels=[channels[0]];state.health=[{...blocked(),cooldownUntil:new Date(Date.now()-1000)}];state.allowRecovery=true;state.invalidFirst=true;const r=await POST(req());expect(r.status).toBe(400);expect(state.releases).toBe(1);expect(state.failures).toHaveLength(0);expect(state.attempts[0].routingFingerprint).toBeUndefined()});

 it("流式恢复检测缺少用量时释放检测锁",async()=>{state.channels=[channels[0]];state.health=[{...blocked(),cooldownUntil:new Date(Date.now()-1000)}];state.allowRecovery=true;state.streamNoUsage=true;const r=await POST(new NextRequest("http://localhost/api/v1/chat/completions",{method:"POST",body:JSON.stringify({model:"m",stream:true,messages:[{role:"user",content:"hi"}]})}));await r.text();expect(state.releases).toBe(1);expect(state.attempts[0]).toMatchObject({status:"failed",routingFingerprint:blocked().fingerprint})});

});

it("自动路由选稳定低延迟通道，指定渠道时绕过重排", async () => {
  state.channels = [channels[0], { ...channels[1], _id: "fast" }];
  expect((await POST(req())).status).toBe(200);
  expect(state.calls).toEqual(["https://two.example/chat/completions"]);
  expect(state.attempts[0].routingFingerprint).toBeTypeOf("string");
  const pinned = new NextRequest("http://localhost/api/v1/chat/completions", {
    method: "POST", body: JSON.stringify({model:"m",channel:"first",messages:[{role:"user",content:"hi"}]}),
  });
  expect((await POST(pinned)).status).toBe(200);
  expect(state.calls[1]).toBe("https://one.example/chat/completions");
});

describe("网关层识图", () => {
  const imageRequest = () => new NextRequest("http://localhost/api/v1/chat/completions", {
    method: "POST", body: JSON.stringify({
      model: "m",
      messages: [{ role: "user", content: [
        { type: "text", text: "这是什么" },
        { type: "image_url", image_url: { url: "data:image/png;base64,ROUTE" } },
      ] }],
    }),
  });

  it("文本模型收到图片块：先经智谱识图链转文字，上游只见文本", async () => {
    const response = await POST(imageRequest());
    expect(response.status).toBe(200);
    // 先识图（OCR 端点），再走正常模型路由（同级健康按优先序选 one.example）
    expect(state.calls).toEqual(["https://open.bigmodel.cn/api/paas/v4/layout_parsing", "https://one.example/chat/completions"]);
    expect(state.bodies[0]).toMatchObject({ model: "glm-ocr", file: "data:image/png;base64,ROUTE" });
    const upstreamBody = JSON.stringify(state.bodies[1]);
    expect(upstreamBody).toContain("[图片 1 内容]");
    expect(upstreamBody).not.toContain("image_url");
    expect(upstreamBody).not.toContain("base64,ROUTE");
  });

  it("多模态模型不进识图链，图片块原样透传", async () => {
    state.price = { ...state.price, inputModalities: ["text", "image"] };
    const response = await POST(imageRequest());
    expect(response.status).toBe(200);
    expect(state.calls).toEqual(["https://one.example/chat/completions"]);
    const upstreamBody = JSON.stringify(state.bodies[0]);
    expect(upstreamBody).toContain("image_url");
    expect(upstreamBody).toContain("base64,ROUTE");
  });
});

describe("渠道级推理档位映射", () => {
  const effortRequest = (effort: string) => new NextRequest("http://localhost/api/v1/chat/completions", {
    method: "POST", body: JSON.stringify({ model: "m", messages: [{ role: "user", content: "hi" }], reasoning_effort: effort }),
  });

  it("渠道配置 reasoningEffortMap 时按映射改写，未映射的档位原样透传", async () => {
    state.channels = [{ ...channels[0], reasoningEffortMap: { minimal: "low" } }];
    state.price = { ...state.price, allowedReasoningEfforts: ["low", "minimal"] };
    expect((await POST(effortRequest("minimal"))).status).toBe(200);
    expect(state.bodies[0]).toMatchObject({ model: "up", reasoning_effort: "low" });
    // 未在映射里的档位不改写
    expect((await POST(effortRequest("low"))).status).toBe(200);
    expect(state.bodies[1]).toMatchObject({ model: "up", reasoning_effort: "low" });
  });

  it("未配置映射或映射为空对象时不改写", async () => {
    state.channels = [channels[0]];
    state.price = { ...state.price, allowedReasoningEfforts: ["low"] };
    expect((await POST(effortRequest("low"))).status).toBe(200);
    expect(state.bodies[0]).toMatchObject({ model: "up", reasoning_effort: "low" });
  });
});
describe("流式 SSE 心跳：上游静默期保持客户端连接", () => {
  it("上游慢首字节期间转发 SSE 注释心跳，请求正常完成并计费", async () => {
    vi.stubEnv("RELAY_SSE_HEARTBEAT_MS", "40");
    vi.stubEnv("RELAY_STREAM_IDLE_TIMEOUT_MS", "500");
    try {
      // 上游 160ms 后才出首字节（跨多个心跳周期、小于硬 idle），模拟 glm-5.4 大上下文思考期
      const encoder = new TextEncoder();
      const slowUpstream = new ReadableStream<Uint8Array>({
        async start(controller) {
          await new Promise(resolve => setTimeout(resolve, 160));
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"OK"}}],"usage":{"prompt_tokens":5,"completion_tokens":1}}\n\n'));
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        },
      });
      // 替换 safeUpstreamFetch mock：流式请求返回慢上游流
      vi.spyOn(await import("@/providers/network/safe-upstream-fetch"), "safeUpstreamFetch").mockImplementation(async () => new Response(slowUpstream, { status: 200, headers: { "Content-Type": "text/event-stream" } }));
      const response = await POST(new NextRequest("http://localhost/api/v1/chat/completions", { method: "POST", body: JSON.stringify({ model: "m", stream: true, messages: [{ role: "user", content: "hi" }] }) }));
      expect(response.status).toBe(200);
      const text = await response.text();
      // 心跳注释行存在（客户端空闲计时器因此不触发）
      expect((text.match(/: keepalive/g) ?? []).length).toBeGreaterThanOrEqual(2);
      // 真实数据与终止帧不受影响
      expect(text).toContain('"content":"OK"');
      expect(text).toContain("[DONE]");
      // 正常结算（usage 已解析）
      expect(state.settlements.length).toBe(1);
    } finally { vi.unstubAllEnvs(); vi.restoreAllMocks(); }
  });

  it("上游真死流（超过硬 idle 无数据）仍被判死并走失败路径", async () => {
    vi.stubEnv("RELAY_SSE_HEARTBEAT_MS", "30");
    vi.stubEnv("RELAY_STREAM_IDLE_TIMEOUT_MS", "120");
    try {
      vi.spyOn(await import("@/providers/network/safe-upstream-fetch"), "safeUpstreamFetch").mockImplementation(async () => new Response(new ReadableStream<Uint8Array>({ start() { /* 永不出数据：每次调用新流 */ } }), { status: 200, headers: { "Content-Type": "text/event-stream" } }));
      const response = await POST(new NextRequest("http://localhost/api/v1/chat/completions", { method: "POST", body: JSON.stringify({ model: "m", stream: true, messages: [{ role: "user", content: "hi" }] }) }));
      // 死流：响应流以 idle 错误终止（text() 拒绝属预期）
      await response.text().catch(() => null);
      // 两个渠道都死流 → 全部失败，记录失败样本且不结算
      expect(state.settlements.length).toBe(0);
      expect(state.attempts.filter(a => a.status === "failed").length).toBeGreaterThanOrEqual(1);
    } finally { vi.unstubAllEnvs(); vi.restoreAllMocks(); }
  });
});
