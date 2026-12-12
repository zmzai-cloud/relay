"use client";

export function LogoutButton({ compact = false }: { compact?: boolean }) {
  return <button type="button" aria-label="退出登录" onClick={async () => {
    await fetch("/api/logout", { method: "POST" });
    window.location.assign("/");
  }} className="font-mono text-xs text-muted underline underline-offset-2 transition-colors hover:text-accent">{compact ? "退出" : "退出登录"}</button>;
}
