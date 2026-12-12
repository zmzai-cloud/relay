// Relay appends /models and /chat/completions to the OpenAI-compatible base URL.
const presets = [
  { name: "DeepSeek", baseUrl: "https://api.deepseek.com" },
  { name: "智谱 AI", baseUrl: "https://open.bigmodel.cn/api/paas/v4" },
  { name: "Kimi", baseUrl: "https://api.moonshot.cn/v1" },
  { name: "硅基流动", baseUrl: "https://api.siliconflow.cn/v1" },
  { name: "OpenAI", baseUrl: "https://api.openai.com/v1" },
];

interface ChannelPresetSelectProps {
  name: string;
  baseUrl: string;
  disabled: boolean;
  onApply: (name: string, baseUrl: string) => void;
}

export function ChannelPresetSelect({ name, baseUrl, disabled, onApply }: ChannelPresetSelectProps) {
  const current = presets.find(preset => preset.baseUrl === baseUrl.replace(/\/$/, ""));

  function apply(url: string) {
    const selected = presets.find(preset => preset.baseUrl === url);
    if (!current && baseUrl.trim() && !window.confirm("使用预设会替换自定义上游地址并清空已输入的密钥，继续吗？")) return;
    const keepName = name.trim() && name !== current?.name;
    onApply(keepName ? name : selected?.name ?? "", url);
  }

  return (
    <label className="flex flex-col gap-1.5 text-xs text-muted">
      渠道预设
      <select
        aria-label="渠道预设"
        className="w-full rounded border border-line bg-bg px-3 py-2 text-sm text-ink"
        value={current?.baseUrl ?? ""}
        disabled={disabled}
        onChange={event => apply(event.target.value)}
      >
        <option value="">自定义</option>
        {presets.map(preset => <option key={preset.baseUrl} value={preset.baseUrl}>{preset.name}</option>)}
      </select>
    </label>
  );
}
