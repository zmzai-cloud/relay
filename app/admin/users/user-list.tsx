"use client";

import { useState } from "react";
import { cnyMicrosLabel } from "@/providers/billing/currency";
import { AdjustBalance, type Target } from "./adjust-balance";

export function UserList({ users }: { users: Array<Target & { activeKeys: number }> }) {
  const [query, setQuery] = useState("");
  const visible = users.filter(u => (u.name+" "+u.email).toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="ws-panel">
    <div className="ws-between flex-wrap">
      <h2>用户 · {visible.length}</h2>
      <input type="search" className="ws-filter" placeholder="搜索昵称或邮箱" aria-label="搜索昵称或邮箱"
        value={query} onChange={e=>setQuery(e.target.value)} />
    </div>
    {visible.map(user => <div className="ws-list-row" key={user.id}>
      <div className="min-w-0 flex-1 break-all">
        <b>{user.name}</b><small>{user.email}</small>
        <small>可用 {cnyMicrosLabel(user.availableMicros)} · {user.activeKeys} 个活跃密钥</small>
      </div>
      <AdjustBalance target={user}/>
    </div>)}
    {!visible.length && <div className="ws-empty">未找到用户</div>}
  </section>;
}
