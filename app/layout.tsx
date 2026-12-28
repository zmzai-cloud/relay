import type { Metadata, Viewport } from "next";
import { JetBrains_Mono } from "next/font/google";
import { getLocale } from "@/lib/i18n";
import "./globals.css";

// 中文主字体 MiSans 走 jsDelivr CDN @font-face（globals.css），不用 next/font 加载 CJK。
const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "700"], variable: "--font-mono", display: "swap" });

// 已部署的旧版示例配置沿用新默认值，其他自托管名称仍由部署者控制。
const customTitle = process.env.BRAND_SITE_TITLE?.trim();
const isDefaultTitle = !customTitle || customTitle === "Margin · zmzai.cloud" || customTitle === "Margin";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  if (locale === "en") {
    return {
      title: isDefaultTitle ? "Relay · AI Model Gateway" : customTitle,
      description: process.env.BRAND_TAGLINE || "OpenAI-compatible unified model API gateway · zmzai.cloud",
    };
  }
  return {
    title: isDefaultTitle ? "Relay · 模型网关" : customTitle,
    description: process.env.BRAND_TAGLINE || "OpenAI 兼容的统一模型 API 入口 · zmzai.cloud 子产品",
  };
}

export const viewport: Viewport = { themeColor: "#FFFFFF" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale === "en" ? "en" : "zh-CN"} className={mono.variable}>
      <body>{children}</body>
    </html>
  );
}
