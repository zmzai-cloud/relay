"use client";

import type { Locale } from "@/lib/i18n";

export function LogoutButton({ compact = false, locale = "zh" }: { compact?: boolean; locale?: Locale }) {
  const en = locale === "en";
  return <button type="button" aria-label={en ? "Sign out" : "退出登录"} onClick={async () => {
    await fetch("/api/logout", { method: "POST" });
    window.location.assign("/");
  }} className="font-mono text-xs text-muted underline underline-offset-2 transition-colors hover:text-accent">
    {en ? (compact ? "Exit" : "Sign out") : (compact ? "退出" : "退出登录")}
  </button>;
}
