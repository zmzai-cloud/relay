import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/internal/agent/chat/route";

vi.mock("@/config/env", () => ({ getServerEnv: () => ({
  ENABLE_ZMZAI_INTERNAL: true, RELAY_INTERNAL_ORIGIN: "http://localhost", RELAY_AGENT_SERVICE_SECRET_CURRENT: "test",
}) }));
afterEach(() => vi.unstubAllGlobals());

function request(effort?: string) {
  return new NextRequest("http://localhost/api/internal/agent/chat", {
    method: "POST", headers: { authorization: "Bearer test" },
    body: JSON.stringify({
      userId: "user", taskRunId: "run", requestId: "request", model: "glm-5.3",
      messages: [{ role: "tool", tool_call_id: "call", content: "ok" }], reasoning_effort: effort,
    }),
  });
}

it.each(["minimal", "high", undefined])("forwards reasoning effort %s unchanged", async effort => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("data: [DONE]\n\n"));
  vi.stubGlobal("fetch", fetcher);
  const response = await POST(request(effort));
  expect(response.status).toBe(200);
  const body = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
  expect(body.reasoning_effort).toBe(effort);
  expect(body.stream).toBe(true);
  expect(body.messages[0].tool_call_id).toBe("call");
});

it("rejects unknown reasoning levels before forwarding", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  expect((await POST(request("invalid"))).status).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
});

it("forwards multimodal image blocks unchanged for vision models", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("data: [DONE]\n\n"));
  vi.stubGlobal("fetch", fetcher);
  const imageRequest = new NextRequest("http://localhost/api/internal/agent/chat", {
    method: "POST", headers: { authorization: "Bearer test" },
    body: JSON.stringify({
      userId: "user", taskRunId: "run", requestId: "request", model: "glm-5.3-flash",
      messages: [{
        role: "user",
        content: [
          { type: "text", text: "识别图片内容" },
          { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
        ],
      }],
    }),
  });
  const response = await POST(imageRequest);
  expect(response.status).toBe(200);
  const body = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
  expect(body.model).toBe("glm-5.3-flash");
  expect(body.messages[0].content).toEqual([
    { type: "text", text: "识别图片内容" },
    { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
  ]);
});
