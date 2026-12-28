"use client";

import type { Locale } from "@/lib/i18n";

/** 跨子域语言切换按钮，与 auth.zmzai.cloud 共享 zmzai_lang Cookie。 */
export function LangToggle({ locale }: { locale: Locale }) {
  const next: Locale = locale === "en" ? "zh" : "en";

  function handleSwitch() {
    const host = window.location.hostname;
    const domain =
      host === "zmzai.cloud" || host.endsWith(".zmzai.cloud")
        ? "; domain=.zmzai.cloud"
        : "";
    document.cookie = `zmzai_lang=${next}; path=/${domain}; max-age=31536000; samesite=lax`;
    window.location.reload();
  }

  return (
    <button
      type="button"
      onClick={handleSwitch}
      aria-label={locale === "en" ? "切换到中文" : "Switch to English"}
      className="rounded-md border border-line bg-bg px-2.5 py-1 font-mono text-xs text-ink-2 transition-colors hover:border-line-strong hover:text-ink"
    >
      {locale === "en" ? "中文" : "EN"}
    </button>
  );
}
