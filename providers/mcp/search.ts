import { z } from "zod";

const sources = z.object({
  search_result: z
    .array(
      z.object({
        link: z
          .string()
          .url()
          .regex(/^https?:\/\//i),
        title: z.string(),
        content: z.string().optional(),
        publish_date: z.string().nullish(),
        media: z.string().nullish(),
      }),
    )
    .min(1),
});

// The paid public API uses separate credentials from a Coding Plan.
export async function searchPro(query: string, cancel: AbortSignal) {
  const key = process.env.BIGMODEL_API_KEY?.trim();
  if (!key) throw Error("SEARCH_UNAVAILABLE");
  const response = await fetch(
    "https://open.bigmodel.cn/api/paas/v4/web_search",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "content-type": "application/json",
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([cancel, AbortSignal.timeout(30000)]),
      body: JSON.stringify({
        search_engine: "search_pro",
        search_query: query,
        search_intent: false,
        count: 10,
      }),
    },
  );
  if (!response.ok) {
    await response.body?.cancel();
    throw Error("SEARCH_UPSTREAM_FAILED");
  }
  const data = await response.json();
  const result = sources.safeParse(data);
  if (data?.error || !result.success) throw Error("SEARCH_NO_RESULTS");
  const text = result.data.search_result
    .map(({ title, link, content, publish_date, media }, index) =>
      [String(index + 1) + ". " + title, link, media, publish_date, content]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
  if (text.includes(key)) throw Error("INVALID_RESULT");
  return text.slice(0, 100000);
}
