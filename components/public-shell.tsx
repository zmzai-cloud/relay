"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import type { Locale } from "@/lib/i18n";
import { AppShell } from "./app-shell";
import { LangToggle } from "./lang-toggle";
import { RelayMark } from "./relay-mark";

export function PublicShell({ user, isAdminUser = false, locale = "zh", children }: {
  user?: { name: string } | null; isAdminUser?: boolean; locale?: Locale; children: ReactNode;
}) {
  const pathname = usePathname();
  const en = locale === "en";
  if (user && pathname !== "/") return <AppShell user={user} isAdminUser={isAdminUser} locale={locale}>{children}</AppShell>;
  return <>
    <header className="page-shell ws-public">
      <RelayMark />
      <nav aria-label={en ? "Public navigation" : "公开区"}>
        <Link href="/models" aria-current={pathname.startsWith("/models") ? "page" : undefined}>{en ? "Models" : "模型"}</Link>
        <Link href="/docs" aria-current={pathname === "/docs" ? "page" : undefined}>{en ? "Docs" : "文档"}</Link>
      </nav>
      <div className="ml-auto flex items-center gap-2.5">
        <LangToggle locale={locale} />
        <Link className="ws-primary" href={isAdminUser ? "/admin" : "/dashboard"}>
          {user ? (en ? "Console" : "工作台") : (en ? "Sign in" : "登录")}
        </Link>
      </div>
    </header>
    <main className="page-shell pb-20">{children}</main>
  </>;
}
