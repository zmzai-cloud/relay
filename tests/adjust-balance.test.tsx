// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AdjustBalance } from "@/app/admin/users/adjust-balance";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh:vi.fn() }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it("从用户行核对目标和扣减额度，确认前不发送请求", async () => {
  const send = vi.fn(async () => Response.json({ balanceMicros: 875000 }));
  vi.stubGlobal("fetch",send);
  render(<AdjustBalance target={{id:"one",email:"one@example.test",name:"One",availableMicros:1000000}} />);
  fireEvent.click(screen.getByRole("button",{name:"调整余额"}));
  fireEvent.change(screen.getByLabelText("操作"),{target:{value:"debit"}});
  fireEvent.change(screen.getByLabelText("金额（元）"),{target:{value:"1"}});
  fireEvent.change(screen.getByLabelText("原因"),{target:{value:"重复充值"}});
  fireEvent.click(screen.getByText("核对变动"));
  expect(screen.getByText(/¥7.0000/)).toBeTruthy();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("确认扣减"));
  await waitFor(()=>expect(send).toHaveBeenCalledWith("/api/admin/balances",expect.objectContaining({
    body:JSON.stringify({ userId:"one",amountMicros:-125000,reason:"重复充值" })
  })));
});
