// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ChannelAdminPanel } from "@/app/admin/channels/channel-admin-panel";
import { OnboardingWizard } from "@/app/admin/models/onboarding-wizard";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
  configurable: true,
  value(this: HTMLDialogElement) { this.open = true; },
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function choosePreset(name: string) {
  const option = screen.getByRole<HTMLOptionElement>("option", { name });
  fireEvent.change(screen.getByLabelText("渠道预设"), { target: { value: option.value } });
}

it("fills the channel endpoint without carrying over credentials or overwriting custom mappings", () => {
  render(<ChannelAdminPanel initialChannels={[]} />);
  expect(screen.queryByLabelText("渠道预设")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "添加渠道" }));
  choosePreset("DeepSeek");
  const name = screen.getByLabelText<HTMLInputElement>("名称");
  const url = screen.getByLabelText<HTMLInputElement>("Base URL");
  const key = screen.getByLabelText<HTMLInputElement>("上游 Key");
  const mappings = screen.getByLabelText<HTMLInputElement>(/^模型映射/);
  expect(name.value).toBe("DeepSeek");
  expect(url.value).toBe("https://api.deepseek.com");
  fireEvent.change(name, { target: { value: "备用渠道" } });
  fireEvent.change(mappings, { target: { value: "my-model=upstream-id" } });
  fireEvent.change(key, { target: { value: "first-provider" } });
  choosePreset("OpenAI");
  expect(url.value).toBe("https://api.openai.com/v1");
  expect(name.value).toBe("备用渠道");
  expect(mappings.value).toBe("my-model=upstream-id");
  expect(key.value).toBe("");
  fireEvent.change(key, { target: { value: "second-provider" } });
  choosePreset("自定义");
  expect(url.value).toBe("");
  expect(key.value).toBe("");
  fireEvent.change(url, { target: { value: "https://example.com/v1" } });
  vi.stubGlobal("confirm", () => false);
  choosePreset("OpenAI");
  expect(url.value).toBe("https://example.com/v1");
});

it("uses the selected provider for discovery and drops obsolete suggestions without losing entered rows", async () => {
  let discovery;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/models")) {
      discovery = JSON.parse(String(init?.body));
      return Response.json({ models: ["discovered-model"] });
    }
    return Response.json({ drafts: [] });
  });
  render(<OnboardingWizard channels={[{ id: "old", name: "旧渠道", executeMultiplier: 1 }]} existingModels={[]} />);
  fireEvent.click(screen.getByRole("button", { name: "接入模型" }));
  expect(screen.queryByLabelText("渠道预设")).toBeNull();
  fireEvent.change(screen.getByLabelText("选择渠道"), { target: { value: "new" } });
  choosePreset("OpenAI");
  const key = screen.getByLabelText<HTMLInputElement>("上游 API Key");
  fireEvent.change(key, { target: { value: "openai-key" } });
  fireEvent.click(screen.getByRole("button", { name: "读取上游模型" }));
  await screen.findByRole("button", { name: "+ discovered-model" });
  expect(discovery).toEqual({ kind: "new", baseUrl: "https://api.openai.com/v1", apiKey: "openai-key" });
  fireEvent.change(screen.getByLabelText("手动输入上游模型"), { target: { value: "selected" } });
  fireEvent.click(screen.getByRole("button", { name: "添加" }));
  choosePreset("DeepSeek");
  expect(screen.getByLabelText<HTMLInputElement>("渠道名称").value).toBe("DeepSeek");
  expect(screen.getByLabelText<HTMLInputElement>("上游地址").value).toBe("https://api.deepseek.com");
  expect(key.value).toBe("");
  expect(screen.queryByRole("button", { name: "+ discovered-model" })).toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>("上游模型 ID").value).toBe("selected");
});

it("prompts for a new key before discovering or saving with a different provider on a restored draft", async () => {
  const saved = {
    id: "old-draft",
    revision: 1,
    payload: { channel: { kind: "new", name: "OpenAI", baseUrl: "https://api.openai.com/v1" }, models: [] },
  };
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init) requests.push(url);
    return Response.json(url.endsWith("old-draft") ? { draft: saved } : { drafts: [saved] });
  });
  render(<OnboardingWizard channels={[]} existingModels={[]} />);
  fireEvent.click(screen.getByRole("button", { name: "接入模型" }));
  fireEvent.change(await screen.findByLabelText("恢复草稿"), { target: { value: "old-draft" } });
  await screen.findByText("已载入草稿");
  choosePreset("Kimi");
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "确认上线" }).disabled).toBe(true);
  for (const name of ["读取上游模型", "保存草稿"]) {
    fireEvent.click(screen.getByRole("button", { name }));
    expect((await screen.findByRole("alert")).textContent).toContain("密钥");
  }
  expect(requests).toEqual([]);
});
