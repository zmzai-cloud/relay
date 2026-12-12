"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { AppShell } from "./app-shell";
import { RelayMark } from "./relay-mark";

export function PublicShell({ user, isAdminUser = false, children }: {
  user?: { name: string } | null; isAdminUser?: boolean; children: ReactNode;
}) {
  const pathname = usePathname();
  if (user && pathname !== "/") return <AppShell user={user} isAdminUser={isAdminUser}>{children}</AppShell>;
  return <>
    <header className="page-shell ws-public">
      <RelayMark />
      <nav aria-label="公开区">
        <Link href="/models" aria-current={pathname.startsWith("/models") ? "page" : undefined}>模型</Link>
        <Link href="/docs" aria-current={pathname === "/docs" ? "page" : undefined}>文档</Link>
      </nav>
      <Link className="ws-primary" href={isAdminUser ? "/admin" : "/dashboard"}>{user ? "工作台" : "登录"}</Link>
    </header>
    <main className="page-shell pb-20">{children}</main>
  </>;
}
