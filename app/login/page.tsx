import { redirect } from "next/navigation";
import Link from "next/link";

import { getServerEnv } from "@/config/env";
import { getLocale } from "@/lib/i18n";
import { getCurrentUser } from "@/providers/auth/session";
import { loginUrl } from "@/config/site-origin";
import { LangToggle } from "@/components/lang-toggle";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Relay · Sign in" };

/**
 * 登录页（开源化批次 2）：
 * - local 模式：本站邮箱密码表单；
 * - zmzai_sso 模式：直接 307 到共享 SSO（页面本身不渲染）。
 */
export default async function LoginPage({ searchParams }: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const env = getServerEnv();
  if (env.AUTH_PROVIDER !== "local") {
    redirect(loginUrl("/dashboard"));
  }
  const { next } = await searchParams;
  // 仅接受充值页或模型详情生成的站内回跳路径，忽略任意外部链接或额外参数。
  const returnTo = typeof next === "string" && (
    /^\/dashboard\/billing(?:\?orderNo=[A-Za-z0-9_-]{1,40}(?:&cancelled=1)?)?$/.test(next) ||
    /^\/dashboard\?model=[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/.test(next)
  ) ? next
    : undefined;
  const user = await getCurrentUser();
  if (user) redirect(returnTo ?? (user.role === "admin" ? "/admin" : "/dashboard"));
  const locale = await getLocale();
  const en = locale === "en";
  return (
    <main className="flex min-h-dvh items-center justify-center px-6">
      <div className="w-full max-w-sm">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{en ? "Sign in to Console" : "登录到控制台"}</h1>
          <LangToggle locale={locale} />
        </div>
        <p className="mt-2 text-sm text-ink-2">
          {en ? "Sign in with an admin-created account, or contact the administrator to request access." : "使用管理员创建的账号，或注册邮箱联系管理员开通。"}
        </p>
        <LoginForm returnTo={returnTo} locale={locale} />
        <p className="mt-6 text-xs text-ink-3">
          <Link href="/" className="hover:text-ink-2">{en ? "← Back to Home" : "← 返回首页"}</Link>
        </p>
      </div>
    </main>
  );
}
