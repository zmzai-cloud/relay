import Link from "next/link";
import type { Locale } from "@/lib/i18n";

export function Pagination({
  page,
  totalPages,
  basePath,
  query = "",
  locale = "zh",
}: {
  page: number;
  totalPages: number;
  basePath: string;
  /** 附加查询串（如 status 筛选），含前导 & 或空。 */
  query?: string;
  locale?: Locale;
}) {
  if (totalPages <= 1) return null;
  const en = locale === "en";
  const href = (p: number) => `${basePath}?page=${p}${query}`;
  const prevDisabled = page <= 1;
  const nextDisabled = page >= totalPages;
  return (
    <nav className="mt-6 flex items-center justify-center gap-3 text-sm">
      {prevDisabled ? (
        <span className="rounded-md border border-line px-3 py-1.5 text-ink-3">{en ? "Previous" : "上一页"}</span>
      ) : (
        <Link
          href={href(page - 1)}
          className="rounded-lg border border-line px-3 py-1.5 text-muted transition-colors hover:border-line-strong hover:text-ink"
        >
          {en ? "Previous" : "上一页"}
        </Link>
      )}
      <span className="font-mono text-xs text-muted">
        {en ? `Page ${page} / ${totalPages}` : `第 ${page} / ${totalPages} 页`}
      </span>
      {nextDisabled ? (
        <span className="rounded-lg border border-line px-3 py-1.5 text-muted/50">{en ? "Next" : "下一页"}</span>
      ) : (
        <Link
          href={href(page + 1)}
          className="rounded-lg border border-line px-3 py-1.5 text-muted transition-colors hover:border-line-strong hover:text-ink"
        >
          {en ? "Next" : "下一页"}
        </Link>
      )}
    </nav>
  );
}
