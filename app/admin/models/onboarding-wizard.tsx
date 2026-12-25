"use client";
import {useEffect,useRef,useState} from "react";
import {useRouter} from "next/navigation";
import styles from "./models.module.css";
import { ChannelPresetSelect } from "@/app/admin/channel-preset-select";
import {healthLabels as label} from "@/providers/channels/health-labels";
import {microsToCnyYuan} from "@/providers/billing/currency";
import {OFFICIAL_PRICES} from "@/providers/catalog/official-prices";
import {perMillionToMicrosPerThousand,previewPrice} from "@/providers/catalog/price-preview";

type Price={inputPricePer1kMicros:number;outputPricePer1kMicros:number;cacheReadPricePer1kMicros:number;cacheWritePricePer1kMicros:number;maxInputTokens:number;maxOutputTokens:number;allowedReasoningEfforts:string[]};
type Channel={id:string;name:string;executeMultiplier:number};
type Existing={model:string}&Price;
type Row={factor:string;publicModel:string;upstreamModel:string;mode:"new"|"existing";input:string;output:string;cacheRead:string;cacheWrite:string;costInput:string;costOutput:string;costRead:string;costWrite:string;maxInput:string;maxOutput:string};
type Draft={id:string;revision:number;payload:{channel:{kind:"existing"|"new";id?:string;name?:string;baseUrl?:string};models:Array<{publicModel:string;upstreamModel:string;mode:"new"|"existing";price:Omit<Price,"inputPricePer1kMicros"|"outputPricePer1kMicros">&{inputPricePer1kMicros:number|null;outputPricePer1kMicros:number|null};cost:{inputCostPer1kTokensMicros:number;outputCostPer1kTokensMicros:number;cacheReadCostPer1kTokensMicros?:number;cacheWriteCostPer1kTokensMicros?:number}|null}>};probes?:Array<{model:string;ok:boolean;category:string|null;stale?:boolean}>};
type RebaseReview={token:string;channelChanged:boolean;currentChannel:{name:string;baseUrl:string;priority:number;executeMultiplier:number;enabled:boolean}|null;models:Array<{model:string;mode:string;draftPrice:Draft["payload"]["models"][number]["price"];currentPrice:Price|null;changed:boolean}>};
const yuan=(n:number|null|undefined)=>n==null?"":String(microsToCnyYuan(n*1000));
const field="w-full rounded border border-line bg-bg px-3 py-2 text-sm";
function newRow(name:string,existingModels:Existing[]):Row {const p=existingModels.find(x=>x.model===name);return {factor:"1",publicModel:name,upstreamModel:name,mode:p?"existing":"new",input:p?yuan(p.inputPricePer1kMicros):"",output:p?yuan(p.outputPricePer1kMicros):"",cacheRead:p?yuan(p.cacheReadPricePer1kMicros):"0",cacheWrite:p?yuan(p.cacheWritePricePer1kMicros):"0",costInput:"",costOutput:"",costRead:"",costWrite:"",maxInput:p?String(p.maxInputTokens):"128000",maxOutput:p?String(p.maxOutputTokens):"4096"}}
function restoreRow(m:Draft["payload"]["models"][number]):Row{return {factor:"1",publicModel:m.publicModel,upstreamModel:m.upstreamModel,mode:m.mode,input:yuan(m.price.inputPricePer1kMicros),output:yuan(m.price.outputPricePer1kMicros),cacheRead:yuan(m.price.cacheReadPricePer1kMicros),cacheWrite:yuan(m.price.cacheWritePricePer1kMicros),costInput:yuan(m.cost?.inputCostPer1kTokensMicros),costOutput:yuan(m.cost?.outputCostPer1kTokensMicros),costRead:yuan(m.cost?.cacheReadCostPer1kTokensMicros),costWrite:yuan(m.cost?.cacheWriteCostPer1kTokensMicros),maxInput:String(m.price.maxInputTokens),maxOutput:String(m.price.maxOutputTokens)}}
function makePayload(rows:Row[],channel:Draft["payload"]["channel"]&{apiKey?:string},existing:Existing[]){
 const value=(v:string)=>{if(v.trim()==="")throw new Error("请填写输入及输出价格");return perMillionToMicrosPerThousand(Number(v))};
 return {channel,models:rows.map(r=>{const existingPrice=existing.find(x=>x.model===r.publicModel);if(r.mode==="existing"&&!existingPrice)throw new Error("请选择已注册的模型");if((r.costInput==="")!==(r.costOutput===""))throw new Error("输入和输出成本需要同时填写");const price=r.mode==="existing"?existingPrice!:{inputPricePer1kMicros:r.input.trim()===""?null:value(r.input),outputPricePer1kMicros:r.output.trim()===""?null:value(r.output),cacheReadPricePer1kMicros:value(r.cacheRead),cacheWritePricePer1kMicros:value(r.cacheWrite),maxInputTokens:Number(r.maxInput),maxOutputTokens:Number(r.maxOutput),allowedReasoningEfforts:["low","medium","high","xhigh","max"]};
 const {inputPricePer1kMicros,outputPricePer1kMicros,cacheReadPricePer1kMicros,cacheWritePricePer1kMicros,maxInputTokens,maxOutputTokens,allowedReasoningEfforts}=price;
 return {publicModel:r.publicModel.trim(),upstreamModel:r.upstreamModel.trim(),mode:r.mode,price:{inputPricePer1kMicros,outputPricePer1kMicros,cacheReadPricePer1kMicros,cacheWritePricePer1kMicros,maxInputTokens,maxOutputTokens,allowedReasoningEfforts},cost:r.costInput===""?null:{inputCostPer1kTokensMicros:value(r.costInput),outputCostPer1kTokensMicros:value(r.costOutput),...(r.costRead!==""?{cacheReadCostPer1kTokensMicros:value(r.costRead)}:{}),...(r.costWrite!==""?{cacheWriteCostPer1kTokensMicros:value(r.costWrite)}:{})}};})};
}
export function OnboardingWizard({channels,existingModels}:{channels:Channel[];existingModels:Existing[]}) {
 const dialog = useRef<HTMLDialogElement>(null);
 const router = useRouter();
 const [knownModels,setKnownModels]=useState(existingModels),[review,setReview]=useState<RebaseReview|null>(null);
 const [open,setOpen]=useState(false),[channelId,setChannelId]=useState(channels[0]?.id??"new"),[name,setName]=useState(""),[baseUrl,setBaseUrl]=useState(""),[apiKey,setApiKey]=useState(""),[manual,setManual]=useState(""),[models,setModels]=useState<string[]>([]),[rows,setRows]=useState<Row[]>([]),[draft,setDraft]=useState<Draft|null>(null),[drafts,setDrafts]=useState<Draft[]>([]),[dirty,setDirty]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
 const multiplier=channels.find(c=>c.id===channelId)?.executeMultiplier??1;
 async function request(url:string,options?:RequestInit){const res=await fetch(url,options);const data=await res.json().catch(()=>({}));if(!res.ok)throw new Error(data.error||"操作失败，请重试");return data}
 async function refreshDrafts(){try{const data=await request("/api/admin/onboarding");setDrafts(data.drafts??[])}catch{}}
 useEffect(()=>{if(open)void refreshDrafts()},[open]);
 function mark(){setDirty(true);setMessage("");setReview(null)}
 const canKeepKey = draft?.payload.channel.kind === "new" && draft.payload.channel.baseUrl === baseUrl;
 const missingKey = channelId === "new" && !canKeepKey && !apiKey.trim();
 function changeUpstream(nextName: string, nextUrl: string) {
  setName(nextName);
  setBaseUrl(nextUrl);
  setApiKey("");
  setModels([]);
  setError("");
  mark();
 }
 function add(id:string){const trimmed=id.trim();if(!trimmed)return;if(rows.some(r=>r.upstreamModel===trimmed)){setError("该上游模型已添加");return}setRows(prev=>[...prev,newRow(trimmed,knownModels)]);setManual("");setError("");mark()}
 function fillOfficial(index:number){const row=rows[index],official=OFFICIAL_PRICES[row.publicModel],factor=Number(row.factor);if(!official||!Number.isFinite(factor)||factor<=0){setError("该模型没有可用的官方价或倍率无效，请手动填写");return}setRows(prev=>prev.map((r,j)=>j===index?{...r,input:String(official.inputCnyPer1M*factor),output:String(official.outputCnyPer1M*factor),cacheRead:String((official.cacheReadCnyPer1M??0)*factor),cacheWrite:String((official.cacheWriteCnyPer1M??0)*factor),maxInput:String(official.maxInputTokens),maxOutput:String(official.maxOutputTokens)}:r));setError("");mark()}
 function edit(index:number,key:keyof Row,value:string){setRows(prev=>prev.map((r,i)=>{if(i!==index)return r;if(key==="publicModel"&&r.mode==="existing"){const found=knownModels.find(p=>p.model===value);return found?{...r,publicModel:value,input:yuan(found.inputPricePer1kMicros),output:yuan(found.outputPricePer1kMicros),cacheRead:yuan(found.cacheReadPricePer1kMicros),cacheWrite:yuan(found.cacheWritePricePer1kMicros),maxInput:String(found.maxInputTokens),maxOutput:String(found.maxOutputTokens)}:{...r,publicModel:value,input:"",output:"",cacheRead:"",cacheWrite:""}}return {...r,[key]:value}}));mark()}
 async function discover() {
  if (missingKey) return setError("请填写当前上游的密钥");
  setBusy(true);
  setError("");
  try {
   if (channelId === "new" && draft && !apiKey && dirty) throw new Error("请先保存修改后的草稿再读取模型");
   const body = channelId !== "new" ? { kind: "existing", id: channelId }
    : draft && !apiKey ? { kind: "draft", id: draft.id }
    : { kind: "new", baseUrl, apiKey };
   const data = await request("/api/admin/onboarding/models", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
   });
   setModels(data.models);
   if (!data.models.length) setError("上游没有返回模型，请手动添加");
  } catch (e) {
   setError(e instanceof Error ? e.message : "无法读取，可以手动添加");
  } finally {
   setBusy(false);
  }
 }
 function restore(d:Draft){setDraft(d);setChannelId(d.payload.channel.kind==="new"?"new":d.payload.channel.id!);setName(d.payload.channel.name??"");setBaseUrl(d.payload.channel.baseUrl??"");setApiKey("");setModels([]);setRows(d.payload.models.map(restoreRow));setDirty(false);setError("");setMessage("已载入草稿");setOpen(true)}
 async function save() {
  if (missingKey) return setError("请填写当前上游的密钥");
  setBusy(true);
  setError("");
  try {
   const channel = channelId === "new" ? { kind: "new" as const, name, baseUrl, apiKey } : { kind: "existing" as const, id: channelId };
   const payload = makePayload(rows, channel, knownModels);
   const url = draft ? `/api/admin/onboarding/${draft.id}` : "/api/admin/onboarding";
   const data = await request(url, {
    method: draft ? "PATCH" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(draft ? { revision: draft.revision, input: payload } : payload),
   });
   setDraft({ ...data.draft, probes: [] });
   setApiKey("");
   setDirty(false);
   setMessage("草稿已保存，可以逐个测试模型");
   await refreshDrafts();
  } catch (e) {
   setError(e instanceof Error ? e.message : "保存失败");
  } finally {
   setBusy(false);
  }
 }
 async function test(model:string){if(!draft||dirty){setError("请先保存草稿，再测试模型");return}setBusy(true);setError("");try{const data=await request(`/api/admin/onboarding/${draft.id}/test`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({revision:draft.revision,model})});setDraft(prev=>prev?{...prev,probes:[...(prev.probes??[]).filter(p=>p.model!==model),{model,...data.result}]}:prev)}catch(e){setError(e instanceof Error?e.message:"测试失败")}finally{setBusy(false)}}
 async function inspect(){if(!draft)return;if(dirty&&!window.confirm("存在未保存的修改。检查线上变化将以已保存的草稿为准，继续吗？"))return;setBusy(true);setError("");try{const data=await request(`/api/admin/onboarding/${draft.id}/rebase?revision=${draft.revision}`);setReview(data.review)}catch(e){setError(e instanceof Error?e.message:"检查失败")}finally{setBusy(false)}}
 async function applyReview(){if(!draft||!review)return;setBusy(true);setError("");try{const data=await request(`/api/admin/onboarding/${draft.id}/rebase`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({revision:draft.revision,token:review.token,acknowledge:true})});setKnownModels(prev=>{const updates=review.models.filter(m=>m.currentPrice).map(m=>({model:m.model,...m.currentPrice!}));return [...prev.filter(p=>!updates.some(u=>u.model===p.model)),...updates]});restore({...data.draft,probes:[]});setReview(null);setMessage("已更新草稿，请检查价格并重新测试")}catch(e){setError(e instanceof Error?e.message:"更新失败")}finally{setBusy(false)}}
 async function publish(){if(!draft||dirty){setError("请先保存最新草稿");return}if(!rows.length){setError("请至少添加一个模型");return}if(rows.some(r=>r.input.trim()===""||r.output.trim()==="")){setError("请填写输入及输出价格");return}const untested=rows.filter(r=>!draft.probes?.some(p=>p.model===r.publicModel&&p.ok&&!p.stale));if(!window.confirm(untested.length?`以下模型尚未通过测试：${untested.map(r=>r.publicModel).join("、")}。仍要上线吗？`:`确认上线 ${rows.length} 个模型？`))return;setBusy(true);setError("");try{await request(`/api/admin/onboarding/${draft.id}/publish`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({revision:draft.revision,acceptUntested:untested.length>0})});setMessage("上线成功");router.refresh();setDraft(null);setRows([]);setDirty(true);await refreshDrafts()}catch(e){setError(e instanceof Error?e.message:"上线失败")}finally{setBusy(false)}}
 return <>
  <button type="button" className={styles.primaryButton} onClick={() => { dialog.current?.showModal(); setOpen(true); }}>接入模型</button>
  <dialog ref={dialog} className={`${styles.dialog} ${styles.wizardDialog}`} aria-labelledby="model-onboarding-title" onClose={() => setOpen(false)}>
   <header className={styles.dialogHeader}>
    <h2 id="model-onboarding-title">接入模型</h2>
    <button type="button" className={styles.secondaryButton} onClick={() => dialog.current?.close()}>关闭</button>
   </header>
 {open?<div className={`${styles.wizardBody} grid gap-4`}><div className="rounded-lg border border-line bg-bg p-4"><h3 className="font-semibold">渠道</h3>{drafts.length?<div className="mt-3"><label className="text-sm">恢复草稿 <select className={field} defaultValue="" onChange={e=>{const id=e.target.value;if(id)void request(`/api/admin/onboarding/${id}`).then(data=>restore(data.draft)).catch(e=>setError(e instanceof Error?e.message:"草稿读取失败"))}}><option value="">选择已有草稿</option>{drafts.map(d=><option key={d.id} value={d.id}>{d.payload.channel.name??channels.find(c=>c.id===d.payload.channel.id)?.name??"渠道"} · {d.payload.models.map(m=>m.publicModel).join(", ")}</option>)}</select></label></div>:null}
 <label className="mt-3 block text-sm">选择渠道<select aria-label="选择渠道" className={field} disabled={busy} value={channelId} onChange={e=>{setChannelId(e.target.value);setModels([]);setApiKey("");mark()}}>{channels.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}<option value="new">新增渠道</option></select></label>
 {channelId === "new" && (
  <div className="mt-3 grid gap-3 sm:grid-cols-2">
   <div className="sm:col-span-2">
    <ChannelPresetSelect name={name} baseUrl={baseUrl} disabled={busy} onApply={changeUpstream} />
   </div>
   <label className="text-sm">渠道名称
    <input aria-label="渠道名称" className={field} value={name} onChange={e=>{setName(e.target.value);mark()}} />
   </label>
   <label className="text-sm">上游地址
    <input aria-label="上游地址" className={field} value={baseUrl} disabled={busy} onChange={e=>changeUpstream(name,e.target.value)} placeholder="https://.../v1" />
   </label>
   <label className="text-sm sm:col-span-2">上游 API Key
    <input aria-label="上游 API Key" type="password" autoComplete="new-password" className={field} value={apiKey} disabled={busy} onChange={e=>{setApiKey(e.target.value);setModels([]);mark()}} placeholder={canKeepKey?"留空保留已保存的密钥":"输入上游密钥"} />
   </label>
  </div>
 )}</div>
 <div className="rounded-lg border border-line bg-bg p-4"><h3 className="font-semibold">添加模型</h3><div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={discover} className="rounded border border-line px-3 py-2 text-sm">读取上游模型</button><input aria-label="手动输入上游模型" className={`${field} max-w-xs`} value={manual} onChange={e=>setManual(e.target.value)} placeholder="输入上游模型 ID"/><button type="button" onClick={()=>add(manual)} className="rounded border border-line px-3 py-2 text-sm">添加</button></div>{models.length?<div className="mt-3 flex max-h-36 flex-wrap gap-2 overflow-auto">{models.map(m=><button key={m} type="button" onClick={()=>add(m)} className="rounded border border-line px-2 py-1 font-mono text-xs">+ {m}</button>)}</div>:null}</div>
 {rows.map((row,i)=>{let preview="";try{if(row.input!==""&&row.output!==""){const p=previewPrice({price:{inputPricePer1kMicros:perMillionToMicrosPerThousand(Number(row.input)),outputPricePer1kMicros:perMillionToMicrosPerThousand(Number(row.output)),cacheReadPricePer1kMicros:perMillionToMicrosPerThousand(Number(row.cacheRead||0)),cacheWritePricePer1kMicros:perMillionToMicrosPerThousand(Number(row.cacheWrite||0))},multiplier,cost:{inputCostPer1kTokensMicros:row.costInput===""?null:perMillionToMicrosPerThousand(Number(row.costInput)),outputCostPer1kTokensMicros:row.costOutput===""?null:perMillionToMicrosPerThousand(Number(row.costOutput)),cacheReadCostPer1kTokensMicros:row.costRead===""?null:perMillionToMicrosPerThousand(Number(row.costRead)),cacheWriteCostPer1kTokensMicros:row.costWrite===""?null:perMillionToMicrosPerThousand(Number(row.costWrite))}});const margin=(v:number|null)=>v===null?"未知":`${(v*100).toFixed(1)}%`;preview=`实际售价 / 百万：输入 ¥${yuan(p.prices.inputPricePer1kMicros)}（毛利 ${margin(p.margins.input)}）、输出 ¥${yuan(p.prices.outputPricePer1kMicros)}（毛利 ${margin(p.margins.output)}）、缓存读 ¥${yuan(p.cacheRead)}（毛利 ${margin(p.margins.cacheRead)}）、缓存写 ¥${yuan(p.cacheWrite)}（毛利 ${margin(p.margins.cacheWrite)}）`}}catch{}const probe=draft?.probes?.find(p=>p.model===row.publicModel);return <div key={i} className="rounded-lg border border-line bg-bg p-4"><div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">配置模型 {i+1}</h3><button type="button" onClick={()=>{setRows(prev=>prev.filter((_,j)=>j!==i));mark()}} className="text-sm text-muted underline">移除</button></div><div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="text-sm">上游模型 ID<input className={field} value={row.upstreamModel} onChange={e=>edit(i,"upstreamModel",e.target.value)}/></label><label className="text-sm">对外模型 ID<input className={field} value={row.publicModel} onChange={e=>edit(i,"publicModel",e.target.value)}/></label><label className="text-sm">模型类型<select className={field} value={row.mode} onChange={e=>{const mode=e.target.value as Row["mode"];const found=knownModels.find(p=>p.model===row.publicModel);setRows(prev=>prev.map((r,j)=>j===i&&mode==="existing"&&found?{...newRow(found.model,knownModels),upstreamModel:r.upstreamModel}:j===i?{...r,mode}:r));mark()}}><option value="new">新模型</option><option value="existing">使用已有模型价格</option></select></label></div>
 <div className="mt-4 flex flex-wrap items-end gap-2"><label className="text-xs text-muted">价格倍率<input aria-label="价格倍率" className={`${field} w-28`} type="number" min="0.01" step="0.01" value={row.factor} disabled={row.mode==="existing"} onChange={e=>edit(i,"factor",e.target.value)}/></label><button type="button" disabled={row.mode==="existing"} onClick={()=>fillOfficial(i)} className="rounded border border-line px-3 py-2 text-sm disabled:opacity-50">按官方价填充</button></div>
 <p className="mt-4 text-xs text-muted">价格单位：元 / 百万 token。已有模型使用当前价格；成本留空表示未知。</p><div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{([["input","输入售价"],["output","输出售价"],["cacheRead","缓存读售价"],["cacheWrite","缓存写售价"],["costInput","输入成本"],["costOutput","输出成本"],["costRead","缓存读成本"],["costWrite","缓存写成本"],["maxInput","输入上限"],["maxOutput","输出上限"]] as const).map(([key,title])=><label key={key} className="text-xs text-muted">{title}<input type="number" min="0" step={key.startsWith("max")?"1":"0.001"} disabled={row.mode==="existing"&&!key.startsWith("cost")} className={`${field} disabled:opacity-60`} value={row[key]} onChange={e=>edit(i,key,e.target.value)}/></label>)}</div>{preview?<p className="mt-3 text-xs text-muted">{preview}</p>:null}<div className="mt-3 flex items-center gap-3"><button type="button" disabled={busy||!draft||dirty} onClick={()=>test(row.publicModel)} className="rounded border border-line px-3 py-2 text-sm">测试此模型</button><span className="text-sm" aria-live="polite">{dirty?"修改后需重新保存和测试":probe?(probe.stale?"配置已更改，需重新测试":probe.ok?"测试通过":label[probe.category??"other"]??"测试失败"):"未测试"}</span></div></div>})}
 {review?<div className="rounded-lg border border-line bg-bg p-4"><h3 className="font-semibold">最新线上配置</h3><p className="mt-2 text-sm">{review.channelChanged?"渠道配置已变化（可能包括密钥）；请确认以下信息。":"渠道配置未变化。"}</p>{review.currentChannel?<p className="mt-2 text-xs text-muted">{review.currentChannel.name} · {review.currentChannel.baseUrl} · 优先级 {review.currentChannel.priority} · 执行倍率 {review.currentChannel.executeMultiplier}</p>:null}{review.models.map(m=><p key={m.model} className="mt-2 text-xs">{m.model}：{m.changed?"线上价格或状态已变化":"无变化"}；草稿输入 / 输出 ¥{yuan(m.draftPrice.inputPricePer1kMicros)} / ¥{yuan(m.draftPrice.outputPricePer1kMicros)}，线上 ¥{m.currentPrice?yuan(m.currentPrice.inputPricePer1kMicros):"不存在"} / ¥{m.currentPrice?yuan(m.currentPrice.outputPricePer1kMicros):"不存在"}（元/百万）</p>)}<p className="mt-2 text-xs text-muted">应用后会保留草稿，使用当前线上价格并清除旧测试结果。</p><button type="button" disabled={busy} onClick={applyReview} className="mt-3 rounded border border-line px-3 py-2 text-sm">确认使用最新配置</button></div>:null}
 <div className="flex flex-wrap items-center gap-3">{draft?<button type="button" disabled={busy} onClick={inspect} className="rounded border border-line px-4 py-2 text-sm">检查线上变化</button>:null}{draft?<button type="button" disabled={busy} onClick={()=>{setDraft(null);setRows([]);setModels([]);setApiKey("");setDirty(true);setError("");setMessage("已开始新草稿")}} className="rounded border border-line px-4 py-2 text-sm">新建草稿</button>:null}<button type="button" disabled={busy} onClick={save} className="rounded border border-line px-4 py-2 text-sm">保存草稿</button><button type="button" disabled={busy||!draft||dirty} onClick={publish} className="rounded bg-accent px-4 py-2 text-sm font-semibold text-bg">确认上线</button><span className="text-xs text-muted">测试会产生少量上游费用。</span></div>{error?<p role="alert" className="text-sm text-danger">{error}</p>:null}{message?<p role="status" className="text-sm text-accent">{message}</p>:null}</div>:null}</dialog></>;
}
