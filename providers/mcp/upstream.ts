import { searchPro } from "./search";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { Tool } from "./catalog";

const routes = {
  web_search: ["web_search_prime", "webSearchPrime"],
  web_reader: ["web_reader", "webReader"],
  search_doc: ["zread", "search_doc"],
  get_repo_structure: ["zread", "get_repo_structure"],
  read_file: ["zread", "read_file"],
  analyze_image: ["local", "analyze_image"],
} as const;

export async function invoke(
  name: Tool,
  params: Record<string, unknown>,
  cancel: AbortSignal,
) {
  if (name === "web_search" && process.env.BIGMODEL_API_KEY?.trim()) {
    return searchPro(String(params.search_query), cancel);
  }
  const key = process.env.GLM_MCP_API_KEY!.trim();
  const [server, method] = routes[name];
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(45000)]);
  const client = new Client({ name: "zmzai-relay", version: "1.0.0" });
  const transport =
    server === "local"
      ? new StdioClientTransport({
          command: process.execPath,
          args: [process.env.GLM_VISION_MCP_ENTRY!],
          env: { Z_AI_API_KEY: key, Z_AI_MODE: "ZHIPU" },
          stderr: "ignore",
        })
      : new StreamableHTTPClientTransport(
          new URL("https://open.bigmodel.cn/api/mcp/" + server + "/mcp"),
          {
            requestInit: { headers: { Authorization: "Bearer " + key } },
            fetch: (url, init) =>
              fetch(url, {
                ...init,
                redirect: "error",
                cache: "no-store",
                signal: init?.signal
                  ? AbortSignal.any([init.signal, signal])
                  : signal,
              }),
          },
        );
  try {
    await client.connect(transport, { signal });
    const { tools } = await client.listTools(undefined, { signal });
    const found = tools.find(
      (t) =>
        t.name === method ||
        (name === "analyze_image" && t.name === "image_analysis"),
    );
    if (!found) throw Error("TOOL_UNAVAILABLE");
    const fields = found.inputSchema.properties ?? {};
    const input = Object.fromEntries(
      Object.entries(params).map(([k, v]) => {
        const camel = k.replace(/_(.)/g, (_, c) => c.toUpperCase());
        return [k in fields ? k : camel in fields ? camel : k, v];
      }),
    );
    const result = await client.callTool(
      { name: found.name, arguments: input },
      undefined,
      { signal },
    );
    if (result.isError || !Array.isArray(result.content))
      throw Error("TOOL_ERROR");
    const text = result.content
      .filter((c) => c.type === "text")
      .map((c) => c.text)
      .join("\n")
      .trim();
    if (!text || /^Error:/i.test(text) || text.includes(key))
      throw Error("INVALID_RESULT");
    return text.slice(0, 100000);
  } finally {
    await client.close().catch(() => {});
  }
}
