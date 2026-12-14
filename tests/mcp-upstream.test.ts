import { it, expect, vi, afterEach } from "vitest";
import { invoke } from "@/providers/mcp/upstream";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it.each([false, true])(
  "MCP streamable HTTP discovery and tool errors (isError=%s)",
  async (fail) => {
    vi.stubEnv("BIGMODEL_API_KEY", "");
    vi.stubEnv("GLM_MCP_API_KEY", "fake-fixture-key");
    const methods: string[] = [];
    vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
      expect(String(url)).toBe(
        "https://open.bigmodel.cn/api/mcp/web_search_prime/mcp",
      );
      expect(new Headers(init.headers).get("Authorization")).toBe(
        "Bearer fake-fixture-key",
      );
      if (init.method !== "POST") return new Response(null, { status: 405 });
      const { method, id, params } = JSON.parse(String(init.body));
      methods.push(method);
      if (method === "notifications/initialized")
        return new Response(null, { status: 202 });
      if (method === "tools/call")
        expect(params).toMatchObject({
          name: "webSearchPrime",
          arguments: { searchQuery: "hello" },
        });
      const result =
        method === "initialize"
          ? {
              protocolVersion: params.protocolVersion,
              capabilities: { tools: {} },
              serverInfo: { name: "fixture", version: "1" },
            }
          : method === "tools/list"
            ? {
                tools: [
                  {
                    name: "webSearchPrime",
                    inputSchema: {
                      type: "object",
                      properties: { searchQuery: { type: "string" } },
                    },
                  },
                ],
              }
            : { isError: fail, content: [{ type: "text", text: "fixture" }] };
      return Response.json({ jsonrpc: "2.0", id, result });
    });
    const answer = invoke(
      "web_search",
      { search_query: "hello" },
      new AbortController().signal,
    );
    if (fail) await expect(answer).rejects.toThrow("TOOL_ERROR");
    else await expect(answer).resolves.toBe("fixture");
    expect(methods).toEqual([
      "initialize",
      "notifications/initialized",
      "tools/list",
      "tools/call",
    ]);
  },
);

it("Search-Pro uses only the standard API and returns citable sources", async () => {
  vi.stubEnv("BIGMODEL_API_KEY", "test-standard-key");
  vi.stubEnv("GLM_MCP_API_KEY", "other-key");
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toBe("https://open.bigmodel.cn/api/paas/v4/web_search");
    expect(new Headers(init.headers).get("authorization")).toBe(
      "Bearer test-standard-key",
    );
    expect(JSON.parse(String(init.body))).toMatchObject({
      search_engine: "search_pro",
      search_query: "测试",
    });
    return Response.json({
      search_result: [
        { title: "结果", link: "https://example.com", content: "正文" },
      ],
    });
  });
  const result = await invoke(
    "web_search",
    { search_query: "测试" },
    new AbortController().signal,
  );
  expect(result).toContain("https://example.com");
  expect(result).toContain("正文");
});

it.each([{ error: { code: "quota" } }, { search_result: [] }])(
  "invalid search responses cannot settle",
  async (body) => {
    vi.stubEnv("BIGMODEL_API_KEY", "test-standard-key");
    vi.stubGlobal("fetch", async () => Response.json(body));
    await expect(
      invoke(
        "web_search",
        { search_query: "test" },
        new AbortController().signal,
      ),
    ).rejects.toThrow("SEARCH_NO_RESULTS");
  },
);
