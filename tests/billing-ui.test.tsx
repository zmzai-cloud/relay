// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BillingPanel } from "@/components/billing-panel";
import { OrderAdminPanel } from "@/app/admin/orders/order-admin-panel";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
// Avoid loading the unrelated global CSS exports from the theme barrel in jsdom.
vi.mock("@zmzai/theme", async () => ({
  Button: (await import("@zmzai/theme/components/button")).Button,
  Badge: (await import("@zmzai/theme/components/badge")).Badge,
}));

const products = [{ id: "starter", name: "入门额度", creditMicros: 1_000_000, paymentAmountFen: 800 }];
const order = {
  _id: "a1", orderNo: "ZMZTEST", productName: products[0].name,
  creditMicros: 1_000_000, paymentAmountFen: 800, paymentMethod: "wechat" as const,
  createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 300_000).toISOString(),
  status: "pending", claimKey: "R7K2M9QX", reviewNote: null,
  payerName: null, screenshotUrl: null, paymentNote: null, submittedAt: null, user: null,
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("充值与订单", () => {
  it("keeps manual claim codes for legacy orders", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_: string, init?: RequestInit) =>
      init?.method === "POST" ? Response.json({ order }) : Response.json({ orders: [] })));
    render(<BillingPanel products={products} />);
    await screen.findByText(/暂无申请记录/);
    fireEvent.click(screen.getByRole("button", { name: "申请充值" }));
    await screen.findByText("你的申请码");
    expect(screen.getAllByText(order.claimKey).length).toBeGreaterThan(0);
    expect(screen.getByText("待管理员核对")).toBeTruthy();
  });

  it.each([
    ["epay", "alipay", "支付宝"],
    ["epay", "wechat", "微信支付"],
    ["stripe", "stripe", "Stripe"],
  ] as const)("sends %s / %s to checkout once", async (provider, method, label) => {
    const assign = vi.fn();
    vi.stubGlobal("location", { assign });
    const posted: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_: string, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json({ orders: [], paymentProvider: provider });
      posted.push(JSON.parse(String(init.body)));
      return Response.json({ order: { ...order, paymentProvider: provider, claimKey: null }, checkoutUrl: "https://pay.example.com/pay" });
    }));
    render(<BillingPanel products={products} paymentProvider={provider} />);
    await screen.findByText(/暂无充值记录/);
    if (provider === "epay") fireEvent.click(screen.getByLabelText(label));
    const pay = screen.getByRole("button", { name: /支付/ });
    fireEvent.click(pay);
    fireEvent.click(pay);
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://pay.example.com/pay"));
    expect(posted).toEqual([{ productId: "starter", paymentMethod: method }]);
    expect(screen.queryByText("你的申请码")).toBeNull();
  });

  it("shows only the matching returned order and refreshes balance when it settles", async () => {
    const pending = { ...order, paymentProvider: "stripe", paymentMethod: "stripe", claimKey: null };
    const other = { ...pending, _id: "a2", orderNo: "ZMZOTHER", status: "completed" };
    let status = "pending";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ orders: [other, { ...pending, status }] })));
    render(<BillingPanel products={products} paymentProvider="stripe" returnOrderNo={order.orderNo} cancelled />);
    expect((await screen.findByRole("status")).textContent).toContain("已取消本次支付");
    expect(router.refresh).not.toHaveBeenCalled();
    status = "completed";
    fireEvent.click(screen.getByRole("button", { name: "刷新订单" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("已到账"));
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("checks the account's returned order until its payment clears, then stops", async () => {
    const pending = { ...order, paymentProvider: "epay", claimKey: undefined };
    const requests: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      requests.push(url);
      return Response.json({ orders: [{ ...pending, status: requests.length === 1 ? "pending" : "completed" }] });
    }));
    vi.useFakeTimers();
    await act(async () => {
      render(<BillingPanel products={products} paymentProvider="epay" returnOrderNo={order.orderNo} />);
    });
    expect(screen.getByRole("status").textContent).toContain("待支付确认");
    expect(router.refresh).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(screen.getByRole("status").textContent).toContain("已到账");
    expect(router.refresh).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
    expect(requests).toEqual(["/api/me/orders?orderNo=ZMZTEST", "/api/me/orders?orderNo=ZMZTEST"]);
  });

  it("recovers a failed status check without claiming another user's order", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(Response.json({ orders: [] })));
    render(<BillingPanel products={products} paymentProvider="stripe" returnOrderNo="ZMZUNKNOWN" />);
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "刷新订单" }));
    expect((await screen.findByRole("status")).textContent).toContain("未找到对应的充值订单");
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("waits for asynchronous Stripe confirmation and displays a failed payment without crediting", async () => {
    const stripe = { ...order, paymentProvider: "stripe", paymentMethod: "stripe", claimKey: undefined };
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ orders: [{ ...stripe, status: "processing" }] }))
      .mockResolvedValueOnce(Response.json({ orders: [{ ...stripe, status: "failed" }] })));
    vi.useFakeTimers();
    await act(async () => {
      render(<BillingPanel products={products} paymentProvider="stripe" returnOrderNo={order.orderNo} />);
    });
    expect(screen.getByRole("status").textContent).toContain("支付处理中");
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(screen.getByRole("status").textContent).toContain("支付失败");
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("updates the balance on a manual refresh of a previously pending online order", async () => {
    const pending = { ...order, paymentProvider: "epay", claimKey: undefined };
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ orders: [pending] }))
      .mockResolvedValueOnce(Response.json({ orders: [{ ...pending, status: "completed" }] })));
    render(<BillingPanel products={products} paymentProvider="epay" />);
    await screen.findByText("待支付确认");
    fireEvent.click(screen.getByRole("button", { name: "刷新订单" }));
    await screen.findByText("已到账");
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("releases the submit button after network errors without showing a claim code", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_: string, init?: RequestInit) => {
      if (init?.method === "POST") throw new TypeError("offline");
      return Response.json({ orders: [], paymentProvider: "stripe" });
    }));
    render(<BillingPanel products={products} paymentProvider="stripe" />);
    await screen.findByText(/暂无充值记录/);
    const pay = screen.getByRole("button", { name: /支付/ }) as HTMLButtonElement;
    fireEvent.click(pay);
    await screen.findByRole("alert");
    expect(pay.disabled).toBe(false);
    expect(screen.queryByText("你的申请码")).toBeNull();
  });

  it("offers manual approval only for legacy and manual orders", () => {
    render(<OrderAdminPanel initialOrders={[
      order,
      { ...order, _id: "a2", orderNo: "ZMZEPAY", paymentProvider: "epay", claimKey: null },
      { ...order, _id: "a3", orderNo: "ZMZSTRIPE", paymentProvider: "stripe", paymentMethod: "stripe", claimKey: null },
      { ...order, _id: "a4", orderNo: "ZMZPROCESS", paymentProvider: "stripe", paymentMethod: "stripe", status: "processing", claimKey: null },
      { ...order, _id: "a5", orderNo: "ZMZFAILED", paymentProvider: "stripe", paymentMethod: "stripe", status: "failed", claimKey: null },
    ]} />);
    const [legacy, epay, stripe, processing, failed] = screen.getAllByRole("listitem");
    expect(within(legacy).getByRole("button", { name: "确认收款并开通" })).toBeTruthy();
    expect(epay.textContent).toContain("易支付");
    expect(stripe.textContent).toContain("Stripe");
    expect(processing.textContent).toContain("支付处理中");
    expect(failed.textContent).toContain("支付失败");
    for (const row of [epay, stripe, processing, failed]) {
      expect(within(row).queryByRole("button")).toBeNull();
      expect(row.textContent).not.toContain("申请码");
    }
  });

  it("lets an admin refresh an online order after a network failure", async () => {
    const online = { ...order, paymentProvider: "epay" as const, claimKey: undefined };
    vi.stubGlobal("fetch", vi.fn()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(Response.json({ orders: [{ ...online, status: "expired" }] })));
    render(<OrderAdminPanel initialOrders={[online]} />);
    const refresh = screen.getByRole("button", { name: "刷新订单" });
    fireEvent.click(refresh);
    await screen.findByText(/订单加载失败/);
    expect(screen.getByText("待支付确认")).toBeTruthy();
    fireEvent.click(refresh);
    await screen.findByText("已过期");
    expect(screen.queryByText(/订单加载失败/)).toBeNull();
  });
});
