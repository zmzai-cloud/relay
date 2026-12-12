"use client";

import { useId, useState } from "react";
import { Icon } from "@zmzai/theme";
import Link from "next/link";
import { apiUrl } from "@/config/site-origin";
import { CreateKey, type KeyOption } from "./token-panel";

function permits(key: KeyOption, model: string) {
  return !key.allowedModels.length || key.allowedModels.includes(model);
}

export function callExample(model: string, language: "cURL" | "Python") {
  const base = apiUrl("/v1");
  if (language === "Python") return `import os
from openai import OpenAI

client = OpenAI(
    base_url="${base}",
    api_key=os.environ["RELAY_KEY"]
)
result = client.chat.completions.create(
    model="${model}",
    messages=[{"role": "user", "content": "你好"}]
)
print(result.choices[0].message.content)`;
  // 保留 Shell 续行符，避免生产构建将反斜杠和换行一起消去。
  return String.raw`curl "${base}/chat/completions" \
  -H "Authorization: Bearer $RELAY_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"${model}","messages":[{"role":"user","content":"你好"}]}'`;
}

function Copy({ text, label }: { text: string; label: string }) {
  const [result, setResult] = useState("");
  return <button type="button" className="ws-copy" aria-live="polite" onClick={async () => {
    try { await navigator.clipboard.writeText(text); setResult("已复制"); }
    catch { setResult("请手动复制"); }
    setTimeout(() => setResult(""), 2500);
  }}><Icon name={result === "已复制" ? "check" : "copy"} size={15}/>{result || label}</button>;
}

export function QuickStart({ models, initialKeys, initialModel, initialKeyId, expanded = false }: {
  models: string[]; initialKeys: KeyOption[]; initialModel?: string; initialKeyId?: string; expanded?: boolean;
}) {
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
  const code = callExample(model, language);
  return <>
    <section className="ws-panel ws-quick">
      <div className="ws-between"><h2>快速接入</h2><Link href="/docs" className="ws-link">接入文档 ↗</Link></div>
      <div><small>API 接入地址</small><div className="ws-endpoint"><code>{apiUrl("/v1")}</code>
        <Copy text={apiUrl("/v1")} label="复制" /></div></div>
      <div className="flex flex-wrap items-center gap-3">
        <CreateKey models={models} suggested={model || undefined} onCreated={record => {
          setKeys(prev => [record, ...prev]);
          setKeyId(record._id);
          if (!permits(record, model)) setModel(models.find(name => permits(record, name)) ?? model);
          setShow(true);
        }}/>
        {models.length ? <button className="ws-action" type="button" aria-expanded={show} aria-controls={id}
          onClick={() => setShow(!show)}>{show ? "收起示例" : "调用示例"}</button> :
          <span className="text-sm text-muted">暂无可用模型，<Link className="ws-link" href="/models">查看状态</Link></span>}
      </div>
    </section>
    {show && models.length > 0 && <section id={id} className="ws-panel ws-composer">
      <div className="ws-controls">
        <div className="ws-between"><h2>接入模型</h2><Link href="/models" className="ws-link">比较价格 ↗</Link></div>
        {initialModel && !models.includes(initialModel) && <small role="status">原模型暂不可用，请核对当前选择。</small>}
        <label>模型<select aria-label="接入模型" value={model} onChange={e => setModel(e.target.value)}>
          {models.map(name => <option key={name}>{name}</option>)}
        </select></label>
        {selected ? <label>API 密钥<select aria-label="API 密钥" value={selected._id} onChange={e => setKeyId(e.target.value)}>
          {usable.map(k => <option key={k._id} value={k._id}>{`${k.name} · ${k.prefix}…`}</option>)}
        </select></label> : <small role="status">此模型没有可用密钥，请先创建密钥或切换模型。</small>}
        {keyId && !usable.some(k => k._id === keyId) && selected && <small>指定密钥不适用于当前模型，已选用其他可用密钥。</small>}
      </div>
      <div className="ws-code">
        <div className="ws-between">
          <div className="ws-switch">{(["cURL","Python"] as const).map(lang =>
            <button key={lang} type="button" aria-pressed={language === lang} onClick={() => setLanguage(lang)}>{lang}</button>)}</div>
          <Copy key={code} text={code} label="复制示例" />
        </div>
        <pre tabIndex={0}>{code}</pre>
        <small>{selected ? `将「${selected.name}」的完整密钥保存到本地环境变量 RELAY_KEY。` : "将新密钥保存到本地环境变量 RELAY_KEY。"}</small>
      </div>
    </section>}
  </>;
}
