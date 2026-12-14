import { z } from "zod";
import { cnyYuanToMicros } from "@/providers/billing/currency";

export const names = [
  "web_search",
  "web_reader",
  "search_doc",
  "get_repo_structure",
  "read_file",
  "analyze_image",
] as const;
export type Tool = (typeof names)[number];
export const labels: Record<Tool, string> = {
  web_search: "联网搜索",
  web_reader: "网页深度读取",
  search_doc: "开源仓库文档搜索",
  get_repo_structure: "开源仓库目录",
  read_file: "开源仓库文件",
  analyze_image: "图片分析",
};
const amount = z.number().int().min(0).max(125_000_000);
const rate = z
  .object({ enabled: z.boolean(), priceMicros: amount, costMicros: amount })
  .strict()
  .refine((v) => !v.enabled || v.priceMicros > 0, "启用前请设置单价");
export const policySchema = z
  .object({
    enabled: z.boolean(),
    rates: z
      .record(z.enum(names), rate)
      .refine((r) => names.every((n) => !!r[n])),
  })
  .strict();
export type Policy = {
  enabled: boolean;
  rates: Record<Tool, z.infer<typeof rate>>;
};
// https://docs.bigmodel.cn/cn/guide/start/pricing · Search-Pro
const searchRate = cnyYuanToMicros(0.03);
export const defaults = {
  enabled: false,
  rates: Object.fromEntries(
    names.map((n) => {
      const price = n === "web_search" ? searchRate : 0;
      return [n, { enabled: false, priceMicros: price, costMicros: price }];
    }),
  ),
} as Policy;
const repo = z
  .string()
  .max(160)
  .regex(/^[\w.-]+\/[\w.-]+$/);
const text = z.string().trim().min(1).max(2000);
const path = z
  .string()
  .min(1)
  .max(500)
  .refine((p) => !p.includes("..") && !p.includes("\\"));
const url = z
  .string()
  .url()
  .max(2048)
  .refine((s) => {
    if (!URL.canParse(s)) return false;
    const u = new URL(s);
    return (
      ["https:", "http:"].includes(u.protocol) &&
      !u.username &&
      !u.password &&
      u.hostname.includes(".") &&
      !/^(localhost|0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(
        u.hostname,
      )
    );
  });
export const args = {
  web_search: z.object({ search_query: text }).strict(),
  web_reader: z.object({ url }).strict(),
  search_doc: z.object({ repo_name: repo, query: text }).strict(),
  get_repo_structure: z
    .object({ repo_name: repo, dir_path: path.optional() })
    .strict(),
  read_file: z.object({ repo_name: repo, file_path: path }).strict(),
  analyze_image: z
    .object({
      image_source: url.refine((s) => s.startsWith("https://")),
      prompt: text,
    })
    .strict(),
};
export const callSchema = z
  .object({
    name: z.enum(names),
    requestId: z.string().uuid(),
    priceMicros: amount,
    arguments: z.record(z.unknown()),
  })
  .strict();
