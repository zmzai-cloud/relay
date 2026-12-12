// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CreateKey } from "@/app/dashboard/token-panel";
import { QuickStart } from "@/app/dashboard/quick-start";
import { activeGroup, workspaceGroups } from "@/components/workspace-nav";

vi.mock("@zmzai/theme", () => ({ Icon: () => null, Button: "button", Dialog: ({children}:{children:React.ReactNode}) => children, DialogTitle:"h2", DialogContent:"div", DialogDescription:"p", DialogHeader:"header", Input:"input" }));
afterEach(cleanup);
it("两个工作区各有四个入口，所有页面仅选中一个分组", () => {
  for (const groups of [workspaceGroups.personal, workspaceGroups.admin]) {
    expect(groups).toHaveLength(4);
    for (const group of groups) for (const item of group.items) expect(activeGroup(groups, item.href)).toBe(group);
  }
  expect(activeGroup(workspaceGroups.personal,"/models/example")?.label).toBe("模型");
  expect(activeGroup(workspaceGroups.personal,"/admin/users")).toBeUndefined();
  expect(activeGroup(workspaceGroups.admin,"/admin/profit")?.label).toBe("运营分析");
});
it("切换模型仅保留授权密钥，示例仅引用环境变量", () => {
  const keys = [{ _id:"1", name:"dev", prefix:"zrk_123", allowedModels:["a"] }];
  const {container}=render(<QuickStart models={["a","b"]} initialKeys={keys} initialModel="a" expanded />);
  expect(screen.getByRole("option",{name:/dev/})).toBeTruthy();
  fireEvent.change(screen.getByLabelText("接入模型"),{target:{value:"b"}});
  expect(screen.queryByRole("option",{name:/dev/})).toBeNull();
  expect(screen.getByText(/没有可用密钥/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Python"}));
  const code=container.querySelector("pre")!.textContent;
  expect(code).toContain('model="b"');
  expect(code).toContain('RELAY_KEY');
  expect(code).not.toContain("zrk_");
});
it("没有可用模型时没有虚构的调用示例", () => {
  const { container }=render(<QuickStart models={[]} initialKeys={[]} expanded />);
  expect(container.querySelector("pre")).toBeNull();
  expect(screen.getByText(/暂无可用模型/)).toBeTruthy();
});

it("权限摘要合并手动输入和选中的模型并去重", () => {
  render(<CreateKey models={["example"]} onCreated={() => {}} />);
  fireEvent.click(screen.getByLabelText("example"));
  fireEvent.change(screen.getByLabelText("其他模型 ID"), {target:{value:"example，other,other"}});
  expect(screen.getByText("已选 2 个模型")).toBeTruthy();
});

it("从密钥列表直接打开示例时，首屏内容和浏览器渲染一致", async () => {
  const keys = [{ _id: "1", name: "本地开发", prefix: "zrk_test", allowedModels: ["example"] }];
  const content = <QuickStart models={["example"]} initialKeys={keys} initialModel="example" initialKeyId="1" expanded />;
  const container = document.createElement("div");
  container.innerHTML = renderToString(content);
  const code = container.querySelector("pre")?.textContent;
  expect(code?.split("\\\n")).toHaveLength(4);
  expect(code).not.toContain("zrk_test");
  const onRecoverableError = vi.fn();
  const root = await act(async () => hydrateRoot(container, content, { onRecoverableError }));
  await act(async () => root.unmount());
  expect(onRecoverableError).not.toHaveBeenCalled();
});
