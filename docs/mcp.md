# ZMZAI Code 的 Relay MCP

```mermaid
flowchart LR
  A[Code 登录] --> B[获取可用工具和报价]
  B --> C[本机 MCP 网关]
  C --> D{Relay 校验会话、开关、单价与请求 ID}
  D -->|拒绝| E[不调用、不收费]
  D -->|通过| F[预留钱包余额]
  F -->|不足| E
  F -->|足够| G[智谱 MCP]
  G -->|错误或取消| H[释放预留]
  G -->|成功| I[事务扣款、用量明细、账本]
  I --> J[返回工具结果]
```

## 开通

1. 正式联网搜索使用服务端 BIGMODEL_API_KEY，来自智谱标准 API 控制台，调用 Search-Pro。默认售价和成本均为 ¥0.03/次（3750 micros），按[官方公开定价](https://docs.bigmodel.cn/cn/guide/start/pricing)设置，非自动跟价。空结果、上游异常不扣用户款。仅在另有部署授权时使用 GLM_MCP_API_KEY 对接专属 MCP，不可将个人套餐用于多人共享。两种密钥同时存在时搜索优先使用标准 API。参见[套餐使用规则](https://docs.bigmodel.cn/cn/coding-plan/faq)与[积分抵扣说明](https://docs.bigmodel.cn/cn/coding-plan/overview)。
2. 可选图片分析需在 Relay 主机单独部署智谱官方 @z_ai/mcp-server，GLM_VISION_MCP_ENTRY 指向经核验版本的 build/index.js 绝对路径。服务端通过 Node 和 stdio 启动，只接受公开 HTTPS 图片链接。部署使用普通用户权限。未安装时其他工具仍可用。
3. 重启服务后进入 /admin/mcp，逐项填写每次成功调用的售价、成本，勾选工具和总开关，填写变更原因并保存。默认全部关闭。配置状态仅反映环境配置，首次开放前用授权测试账号验证额度与结果。关闭总开关即可阻止新调用，已受理请求仍按原报价结算。
4. 重启 Code 获取工具和价格。当前开放给使用 Relay 登录会话的活跃用户，不对普通模型 API Key 开放。每用户每分钟最多 30 次。模型可能一轮调用多次，每次单独收费。

## 计费与排查

Code 登录时通过带 X-ZMZAI-Code-Tools 头的 /api/v1/models 发现工具。GET /api/v1/mcp 可核对可用项。POST /api/v1/mcp 只接受白名单里的工具名、参数、UUID 请求号和报价 priceMicros。1 元等于 125000 micros。上游凭据、工具输入和返回正文都不写入用量账本。

用量页以 mcp/工具名显示，计量单位为请求，不消耗模型 Token 配额。工具成本按管理员填写的成本快照统计。基础 web_fetch、普通模型推理和本地附件的 Flash 辅助识图保持原来计费方式。ZRead 仅面向公开仓库。

同一用户相同 UUID 重交返回 409，不重复扣费或重放结果。价格变更需刷新，勿自动重试未知结果。客户端收到响应前断网仍有可能已经结算，先查用量。结算异常检查 unsettled 和余额预留，进程异常中止后需核对 processing 与到期 held 记录。管理员修改配置会记录变更前后值和操作原因。

## 验证

确认 `mongod` 在 PATH 中后运行 `pnpm test --maxWorkers=1 tests/mcp-billing.test.ts`。测试自动启动和清理临时副本集，使用模拟智谱响应，不接受外部数据库端口。Code 仓库运行 WEB_SMOKE=1 npm test 验证真实工作台注册和工具回传。
