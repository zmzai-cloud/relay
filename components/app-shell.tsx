"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { CommandPalette, Icon, type AppPaletteItem } from "@zmzai/theme";
import { apiUrl } from "@/config/site-origin";
import type { Locale } from "@/lib/i18n";
import { LangToggle } from "./lang-toggle";
import { LogoutButton } from "./logout-button";
import { RelayMark } from "./relay-mark";
import { activeGroup, getWorkspaceGroups } from "./workspace-nav";

export function AppShell({ user, isAdminUser = false, locale = "zh", children }: {
  user: { name: string }; isAdminUser?: boolean; locale?: Locale; children: ReactNode;
}) {
  const path = usePathname();
  const router = useRouter();
  const en = locale === "en";
  const allGroups = getWorkspaceGroups(locale);
  const admin = isAdminUser && (path === "/admin" || path.startsWith("/admin/"));
  const groups = admin ? allGroups.admin : allGroups.personal;
  const current = activeGroup(groups, path);
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && !document.querySelector('[role="dialog"],dialog[open]')) {
        e.preventDefault();
        setOpen(true);
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetch("/api/v1/models", { signal: controller.signal }).then(r => r.ok ? r.json() : null)
      .then(data => setModels(data?.models?.map((item: { model: string }) => item.model) ?? []))
      .catch(() => {});
    return () => controller.abort();
  }, [open]);
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(""), 3000);
    return () => clearTimeout(timer);
  }, [feedback]);

  const pages = [...allGroups.personal, ...(isAdminUser ? allGroups.admin : [])];
  const items: AppPaletteItem[] = [
    ...pages.flatMap(g => g.items.map(item => ({
      label: item.label, hint: g.label, group: en ? "Pages" : "页面", icon: g.icon, keywords: item.keywords,
      run: () => router.push(item.href),
    }))),
    { label: en ? "API Docs" : "接入文档", group: en ? "Help" : "帮助", icon: "book", run: () => router.push("/docs") },
    { label: en ? "Copy API Base URL" : "复制 API Base URL", group: en ? "Actions" : "操作", icon: "copy", run: async () => {
      try { await navigator.clipboard.writeText(apiUrl("/v1")); setFeedback(en ? "Base URL copied" : "接入地址已复制"); }
      catch { setFeedback(apiUrl("/v1")); }
    } },
    ...models.map(name => ({ label: name, group: en ? "Models" : "模型", run: () => router.push("/models/" + encodeURIComponent(name)) })),
  ];

  return (
    <div className="workspace">
      <aside className="ws-rail">
        <div className="ws-brand"><RelayMark /></div>
        {isAdminUser && <nav aria-label={en ? "Workspace" : "工作空间"} className="ws-switch">
          <Link aria-current={!admin ? "true" : undefined} href="/dashboard">{en ? "Personal" : "个人"}</Link>
          <Link aria-current={admin ? "true" : undefined} href="/admin">{en ? "Admin" : "管理"}</Link>
        </nav>}
        <nav aria-label={en ? "Main navigation" : "主导航"} className="ws-main-nav">
          {groups.map(group => <Link key={group.label} href={group.items[0].href} aria-current={group === current ? "page" : undefined}>
            <Icon name={group.icon} size={19} />{group.label}
          </Link>)}
        </nav>
        <Link href="/docs" className="ws-docs"><Icon name="book" size={18}/> {en ? "API Docs" : "接入文档"}</Link>
        <div className="ws-profile">
          <span className="ws-avatar">{user.name.slice(0,1)}</span>
          <span className="truncate">{user.name}</span><LogoutButton locale={locale} />
        </div>
      </aside>
      <main className="ws-content">
        <div className="ws-tools">
          <button type="button" className="ws-search" onClick={() => setOpen(true)} aria-label={en ? "Search pages and actions" : "搜索页面和操作"}>
            <Icon name="search" size={16}/><span>{en ? "Search" : "搜索操作"}</span><kbd>⌘ K</kbd>
          </button>
          <LangToggle locale={locale} />
          <Link href="/docs" aria-label={en ? "API Docs" : "接入文档"}><Icon name="book" size={18}/></Link>
          <div className="ws-exit"><LogoutButton compact locale={locale} /></div>
        </div>
        {current && current.items.length > 1 && <nav className="ws-tabs" aria-label={current.label}>
          {current.items.map(item => <Link key={item.href} href={item.href} aria-current={item.href === path ? "page" : undefined}>{item.label}</Link>)}
        </nav>}
        {children}
      </main>
      <CommandPalette open={open} onClose={() => setOpen(false)} items={items} />
      {feedback && <div role="status" className="ws-toast">{feedback}</div>}
    </div>
  );
}
