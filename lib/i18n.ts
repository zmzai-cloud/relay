import { cookies, headers } from "next/headers";

export type Locale = "zh" | "en";

export const LANG_COOKIE = "zmzai_lang";

/** 服务端解析当前访问语言：优先跨子域 cookie，其次浏览器 Accept-Language。 */
export async function getLocale(): Promise<Locale> {
  try {
    const c = (await cookies()).get(LANG_COOKIE)?.value;
    if (c === "en" || c === "zh") return c;
  } catch {
    // 非请求上下文回退默认中文
  }
  try {
    const al = (await headers()).get("accept-language") ?? "";
    const first = al.split(",")[0]?.trim().toLowerCase() ?? "";
    if (first && !first.startsWith("zh")) return "en";
  } catch {
    // 忽略读取异常
  }
  return "zh";
}
