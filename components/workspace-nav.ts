import type { IconName } from "@zmzai/theme";
import type { Locale } from "@/lib/i18n";

type Group = { label: string; icon: IconName; items: { label: string; href: string; keywords?: string }[] };
export const workspaceGroups: Record<"personal" | "admin", Group[]> = {
  personal: [
    { label: "概览", icon: "home", items: [{ label: "个人概览", href: "/dashboard" }] },
    { label: "模型", icon: "grid", items: [{ label: "模型目录", href: "/models", keywords: "模型广场 models" }] },
    { label: "API 密钥", icon: "key", items: [{ label: "API 密钥", href: "/dashboard/keys", keywords: "keys token" }] },
    { label: "用量与余额", icon: "wallet", items: [
      { label: "调用用量", href: "/dashboard/activity" },
      { label: "收支明细", href: "/dashboard/ledger", keywords: "账单" },
      { label: "充值", href: "/dashboard/billing" },
    ] },
  ],
  admin: [
    { label: "运营概览", icon: "gauge", items: [{ label: "运营概览", href: "/admin" }] },
    { label: "模型与渠道", icon: "layers", items: [
      { label: "模型与价格", href: "/admin/models" },
      { label: "MCP 工具与计费", href: "/admin/mcp" },
      { label: "渠道与路由", href: "/admin/channels" },
      { label: "运营调整", href: "/admin/operations" },
    ] },
    { label: "用户与订单", icon: "users", items: [
      { label: "用户与余额", href: "/admin/users" },
      { label: "充值订单", href: "/admin/orders" },
      { label: "额度管理", href: "/admin/wallet", keywords: "授信 划拨 资金池" },
      { label: "全部密钥", href: "/admin/keys", keywords: "Token" },
    ] },
    { label: "运营分析", icon: "trend-up", items: [
      { label: "运营分析", href: "/admin/profit", keywords: "profit 毛利报表 成本 留存" },
      { label: "调用与账本", href: "/admin/activity" },
    ] },
  ],
};

const personalGroupsEn: Group[] = [
  { label: "Overview", icon: "home", items: [{ label: "Overview", href: "/dashboard", keywords: "overview home" }] },
  { label: "Models", icon: "grid", items: [{ label: "Model Catalog", href: "/models", keywords: "models pricing catalog" }] },
  { label: "API Keys", icon: "key", items: [{ label: "API Keys", href: "/dashboard/keys", keywords: "keys token" }] },
  { label: "Usage & Credits", icon: "wallet", items: [
    { label: "Usage", href: "/dashboard/activity", keywords: "usage calls logs" },
    { label: "Ledger", href: "/dashboard/ledger", keywords: "billing ledger history" },
    { label: "Credits", href: "/dashboard/billing", keywords: "billing topup credits" },
  ] },
];

export function getWorkspaceGroups(locale: Locale = "zh"): Record<"personal" | "admin", Group[]> {
  if (locale === "en") {
    return { personal: personalGroupsEn, admin: workspaceGroups.admin };
  }
  return workspaceGroups;
}

export function activeGroup(groups: Group[], pathname: string) {
  return groups.find(group => group.items.some(item =>
    item.href === pathname || (item.href === "/models" && pathname.startsWith("/models/"))));
}
