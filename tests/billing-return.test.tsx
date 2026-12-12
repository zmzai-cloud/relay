// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import BillingPage from "@/app/dashboard/billing/page";
import LoginPage from "@/app/login/page";
import { loginUrl } from "@/config/site-origin";

const state = vi.hoisted(() => ({
  provider: "local",
  user: null as { role: string } | null,
  router: { push: vi.fn(), refresh: vi.fn() },
}));
vi.mock("@/config/env", () => ({ getServerEnv: () => ({ AUTH_PROVIDER: state.provider }) }));
vi.mock("@/providers/auth/session", () => ({ getCurrentUser: async () => state.user }));
vi.mock("next/navigation", () => ({
  redirect: (target: string) => { throw new Error(target); },
  useRouter: () => state.router,
}));
vi.mock("@/components/relay-shell", () => ({}));
vi.mock("@/components/billing-panel", () => ({}));
vi.mock("@/providers/billing/onboarding", () => ({}));
vi.mock("@/providers/database/mongodb/connection", () => ({}));
vi.mock("@/providers/database/mongodb/models/balance", () => ({}));

afterEach(() => {
  cleanup();
  state.provider = "local";
  state.user = null;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const params = { orderNo: "ZMZ123", cancelled: "1" };
const next = "/dashboard/billing?orderNo=ZMZ123&cancelled=1";

it("keeps the order and cancellation state through local sign-in, including for an admin", async () => {
  await expect(BillingPage({ searchParams: Promise.resolve(params) }))
    .rejects.toThrow(new Error("/login?next=" + encodeURIComponent(next)));
  vi.stubGlobal("fetch", async () => Response.json({ user: { role: "admin" } }));
  render(await LoginPage({ searchParams: Promise.resolve({ next }) }));
  fireEvent.change(screen.getByLabelText("邮箱"), { target: { value: "user@example.com" } });
  fireEvent.change(screen.getByLabelText("密码"), { target: { value: "password" } });
  fireEvent.click(screen.getByRole("button", { name: "登录" }));
  await waitFor(() => expect(state.router.push).toHaveBeenCalledWith(next));
});

it("returns an already signed-in user to the order but ignores unrelated login targets", async () => {
  state.user = { role: "user" };
  const target = "/dashboard/billing?orderNo=ZMZ123";
  await expect(LoginPage({ searchParams: Promise.resolve({ next: target }) })).rejects.toThrow(new Error(target));
  for (const value of [undefined, "//other.example", "/dashboard/billing?orderNo=A&extra=B", [target, target]]) {
    await expect(LoginPage({ searchParams: Promise.resolve({ next: value }) })).rejects.toThrow(new Error("/dashboard"));
  }
  state.user = { role: "admin" };
  await expect(LoginPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(new Error("/admin"));
});

it("preserves the shared SSO redirects", async () => {
  state.provider = "zmzai_sso";
  await expect(BillingPage({ searchParams: Promise.resolve(params) })).rejects.toThrow(new Error(loginUrl(next)));
  await expect(LoginPage({ searchParams: Promise.resolve({ next }) })).rejects.toThrow(new Error(loginUrl("/dashboard")));
});

it("从模型详情登录后保留模型，只接受单个合法模型 ID", async () => {
  state.user = { role: "admin" };
  const target = "/dashboard?model=example-v2.1";
  await expect(LoginPage({ searchParams: Promise.resolve({ next: target }) })).rejects.toThrow(new Error(target));
  for (const value of [target + "&extra=1", "/dashboard?model=//other.example"]) {
    await expect(LoginPage({ searchParams: Promise.resolve({ next: value }) })).rejects.toThrow(new Error("/admin"));
  }
});
