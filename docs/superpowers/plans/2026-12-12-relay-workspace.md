# Relay 个人与管理工作台实施计划

按 [用户选定的组合方案](../specs/2026-12-12-relay-workspace-design.md) 在当前工作区实施。沿用 Next.js、React、MongoDB 和 @zmzai/theme，保留所有原有 URL、服务端授权与支付接口。

- [x] 在 tests/workspace.test.tsx 覆盖四项导航、分组路由、模型权限、示例切换和空态。在 components/app-shell.tsx 复用命令面板，桌面和移动共享导航，公开模型与文档对登录用户保留工作台。
- [x] 在 app/dashboard/page.tsx 组合余额、接入区和用量聚合，密钥创建复用 token-panel 的一次性显示逻辑。验证从详情页带入模型、没有兼容密钥、无模型、切换模型和复制代码。
- [x] 简化 app/page.tsx、公开导航及模型目录。余额充值选择与提交拆分，复用原支付逻辑，测试选中产品、支付回跳和人工核销。
- [x] 管理页保留功能，渠道配置按需展开，用户行可直接核对调整余额。检查窄屏操作和管理员入口隔离。
- [x] 运行 pnpm test、pnpm typecheck、隔离环境 pnpm build，浏览器核验新用户和常用任务。审阅最终差异，不推送或上线。

重点复核密钥明文边界、选中模型的权限、隐藏模型、扣款确认和历史链接。
