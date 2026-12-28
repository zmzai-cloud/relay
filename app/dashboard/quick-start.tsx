"use client";

import { useId, useState } from "react";
import { Icon } from "@zmzai/theme";
import Link from "next/link";
import { apiUrl } from "@/config/site-origin";
import type { Locale } from "@/lib/i18n";
import { CreateKey, type KeyOption } from "./token-panel";

function permits(key: KeyOption, model: string) {
  return !key.allowedModels.length || key.allowedModels.includes(model);
}

export function callExample(model: string, language: "cURL" | "Python", locale: Locale = "zh") {
  const base = apiUrl("/v1");
  const hello = locale === "en" ? "Hello" : "你好";
  if (language === "Python") return `import os
from openai import OpenAI

client = OpenAI(
    base_url="${base}",
    api_key=os.environ["RELAY_KEY"]
)
result = client.chat.completions.create(
    model="${model}",
    messages=[{"role": "user", "content": "${hello}"}]
)
print(result.choices[0].message.content)`;
  // 保留 Shell 续行符，避免生产构建将反斜杠和换行一起消去。
  return String.raw`curl "${base}/chat/completions" \
  -H "Authorization: Bearer $RELAY_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"${model}","messages":[{"role":"user","content":"${hello}"}]}'`;
}

function Copy({ text, label, locale = "zh" }: { text: string; label: string; locale?: Locale }) {
  const en = locale === "en";
  const [result, setResult] = useState("");
  const copiedText = en ? "Copied" : "已复制";
  return <button type="button" className="ws-copy" aria-live="polite" onClick={async () => {
    try { await navigator.clipboard.writeText(text); setResult(copiedText); }
    catch { setResult(en ? "Copy manually" : "请手动复制"); }
    setTimeout(() => setResult(""), 2500);
  }}><Icon name={result === copiedText ? "check" : "copy"} size={15}/>{result || label}</button>;
}

export function QuickStart({ models, initialKeys, initialModel, initialKeyId, expanded = false, locale = "zh" }: {
  models: string[]; initialKeys: KeyOption[]; initialModel?: string; initialKeyId?: string; expanded?: boolean; locale?: Locale;
}) {
  const en = locale === "en";
  const [keys, setKeys] = useState(initialKeys);
  const initial = keys.find(k => k._id === initialKeyId);
  const [model, setModel] = useState(initialModel && models.includes(initialModel) ? initialModel :
    models.find(id => !initial || permits(initial, id)) ?? models[0] ?? "");
  const [keyId, setKeyId] = useState(initialKeyId);
  const [show, setShow] = useState(expanded);
  const [language, setLanguage] = useState<"cURL" | "Python">("cURL");
  const id = useId();
  const usable = keys.filter(k => permits(k, model));
  const selected = usable.find(k => k._id === keyId) ?? usable[0];
  const code = callExample(model, language, locale);
  return <>
    <section className="ws-panel ws-quick">
      <div className="ws-between"><h2>{en ? "Quick start" : "快速接入"}</h2><Link href="/docs" className="ws-link">{en ? "API Docs ↗" : "接入文档 ↗"}</Link></div>
      <div><small>{en ? "API Base URL" : "API 接入地址"}</small><div className="ws-endpoint"><code>{apiUrl("/v1")}</code>
        <Copy text={apiUrl("/v1")} label={en ? "Copy" : "复制"} locale={locale} /></div></div>
      <div className="flex flex-wrap items-center gap-3">
        <CreateKey models={models} suggested={model || undefined} locale={locale} onCreated={record => {
          setKeys(prev => [record, ...prev]);
          setKeyId(record._id);
          if (!permits(record, model)) setModel(models.find(name => permits(record, name)) ?? model);
          setShow(true);
        }}/>
        {models.length ? <button className="ws-action" type="button" aria-expanded={show} aria-controls={id}
          onClick={() => setShow(!show)}>{show ? (en ? "Hide example" : "收起示例") : (en ? "Code example" : "调用示例")}</button> :
          <span className="text-sm text-muted">
            {en ? <>No available models, <Link className="ws-link" href="/models">check status</Link></> : <>暂无可用模型，<Link className="ws-link" href="/models">查看状态</Link></>}
          </span>}
      </div>
    </section>
    {show && models.length > 0 && <section id={id} className="ws-panel ws-composer">
      <div className="ws-controls">
        <div className="ws-between"><h2>{en ? "Select model" : "接入模型"}</h2><Link href="/models" className="ws-link">{en ? "Compare pricing ↗" : "比较价格 ↗"}</Link></div>
        {initialModel && !models.includes(initialModel) && <small role="status">{en ? "Selected model is currently unavailable. Please verify your selection." : "原模型暂不可用，请核对当前选择。"}</small>}
        <label>{en ? "Model" : "模型"}<select aria-label={en ? "Select model" : "接入模型"} value={model} onChange={e => setModel(e.target.value)}>
          {models.map(name => <option key={name}>{name}</option>)}
        </select></label>
        {selected ? <label>{en ? "API Key" : "API 密钥"}<select aria-label={en ? "API Key" : "API 密钥"} value={selected._id} onChange={e => setKeyId(e.target.value)}>
          {usable.map(k => <option key={k._id} value={k._id}>{`${k.name} · ${k.prefix}…`}</option>)}
        </select></label> : <small role="status">{en ? "No API key is authorized for this model. Create a key or switch models." : "此模型没有可用密钥，请先创建密钥或切换模型。"}</small>}
        {keyId && !usable.some(k => k._id === keyId) && selected && <small>{en ? "The requested key cannot call this model; switched to another eligible key." : "指定密钥不适用于当前模型，已选用其他可用密钥。"}</small>}
      </div>
      <div className="ws-code">
        <div className="ws-between">
          <div className="ws-switch">{(["cURL","Python"] as const).map(lang =>
            <button key={lang} type="button" aria-pressed={language === lang} onClick={() => setLanguage(lang)}>{lang}</button>)}</div>
          <Copy key={code} text={code} label={en ? "Copy snippet" : "复制示例"} locale={locale} />
        </div>
        <pre tabIndex={0}>{code}</pre>
        <small>
          {selected
            ? (en ? `Save the full secret for "${selected.name}" into your RELAY_KEY environment variable.` : `将「${selected.name}」的完整密钥保存到本地环境变量 RELAY_KEY。`)
            : (en ? "Save your new key into the RELAY_KEY environment variable." : "将新密钥保存到本地环境变量 RELAY_KEY。")}
        </small>
      </div>
    </section>}
  </>;
}
