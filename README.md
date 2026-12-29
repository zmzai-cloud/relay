# Relay

**自托管的 LLM API 中转站** —— OpenAI 兼容入口、多渠道路由、按 token 计费。

[![deploy](https://github.com/zmzai-cloud/relay/actions/workflows/deploy.yml/badge.svg)](https://github.com/zmzai-cloud/relay/actions/workflows/deploy.yml)
[![docker](https://github.com/zmzai-cloud/relay/actions/workflows/docker.yml/badge.svg)](https://github.com/zmzai-cloud/relay/actions/workflows/docker.yml)
[![release](https://github.com/zmzai-cloud/relay/actions/workflows/release.yml/badge.svg)](https://github.com/zmzai-cloud/relay/actions/workflows/release.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)

> Self-hosted LLM API relay: an OpenAI-compatible gateway with multi-channel
> routing, token-level billing and a first-boot setup wizard.
> [English summary](#english-summary) at the end.

## 它是什么

把多个上游模型渠道收敛成**一个 OpenAI 兼容端点**：

```
OpenAI SDK / zcode / codex / 任何 OpenAI 协议客户端
        │  baseURL 换成 https://your-domain/v1
        ▼
┌──────────────────────────────────────────────┐
│ Relay：鉴权 · 余额预占 · 自动路由 · 按 token 结算 │
└──────────────────────────────────────────────┘
        │ 按优先级故障切换
        ▼
   上游渠道（任意 OpenAI 兼容服务）
```

任何说 OpenAI 协议的工具，改一行 baseURL 即可接入；你在 Relay 侧决定
有哪些模型、多少钱、走哪条渠道。

## 特性

- **OpenAI 双兼容**：`/v1/chat/completions`（含 SSE 流式）与 `/v1/responses`
  兼容层；`GET /v1/models` 按调用者权限返回可用模型
- **多渠道路由**：优先级排序、失败自动切换；渠道-模型级健康隔离
  （单个模型失败不暂停同渠道其他模型）、冷却与恢复探测
- **按 token 计费**：输入/输出/缓存读分列计价；调用前预占、结束按实际
  用量结算；余额账本与毛利报表（收入/上游成本/毛利率，按模型与渠道聚合）
- **API Key 管理**：`zrk_` 前缀 Key、模型范围、限速、月消费上限、随时吊销
- **额度充值**支持 5 分钟申请码人工核销、易支付 V2 和 Stripe Checkout。
  在线支付通过验签的异步通知自动入账，重复通知只入账一次。
- **渠道预设**可在新增渠道或模型接入向导中填入 DeepSeek、智谱 AI、Kimi、
  硅基流动或 OpenAI 的名称和地址。更换上游后请重新填写密钥。
- **首启安装向导**：`docker compose up` 后 `/setup` 五步完成
  管理员/品牌/首条渠道；白标（站点名/域名/点睛色）
- **双认证档**：`local`（argon2id + 无状态 HMAC 会话）或对接外部 SSO
- **运维台账**：全链路审计日志、渠道双段探测（连通 + 真实推理）、
  待核查成本对账

## 快速开始

```bash
git clone https://github.com/zmzai-cloud/relay.git && cd relay
cp .env.example .env        # 至少改 AUTH_SECRET（32+ 随机串）
docker compose up -d
```

浏览器打开 `http://localhost:3000/setup`：创建管理员 → 设置站点品牌 →
（完成安装后）用「添加模型引导」接入第一条上游渠道并定价。

然后即可调用：

```bash
curl http://localhost:3000/v1/chat/completions \
  -H "Authorization: Bearer zrk_你的Key" \
  -H "Content-Type: application/json" \
  -d '{"model":"你的模型名","messages":[{"role":"user","content":"你好"}]}'
```

> `docker compose up` 默认拉取预构建镜像 `ghcr.io/zmzai-cloud/relay:latest`
> （公开，无需登录）。想用本地代码构建：`docker compose up --build`。
> 注意 compose 里的 MongoDB 以单节点副本集运行——计费核销与
> 渠道发布走事务，需要 replSet。

## 部署形态（Deploy Profile）

| 维度 | 选项 | 说明 |
| --- | --- | --- |
| 认证 | `local`（默认）/ 外部 SSO | local=本站账号密码；SSO 适配器模式见 `providers/auth/` |
| 支付 | `manual`（默认）/ `epay` / `stripe` | 人工核销、易支付 V2 或 Stripe Checkout |
| 品牌 | `BRAND_SITE_TITLE` 等 | 站点名/描述/对外域名/点睛色全配置驱动 |
| 数据 | MongoDB | 自带 compose；也可用外部实例（需支持事务） |

全部环境变量见 [.env.example](.env.example)，架构与接缝设计见
[docs/open-product-architecture.md](docs/open-product-architecture.md)。

### 配置在线充值

在服务端环境中将 `APP_URL` 设为本站公网 HTTPS 地址，例如 `https://relay.example.com`。
修改 `PAYMENT_PROVIDER` 选择新订单的收款渠道，配置对应凭据后重启服务。

- **易支付**使用 `PAYMENT_PROVIDER=epay`。填入网关根地址 `EPAY_GATEWAY`、商户号
  `EPAY_PID`、商户私钥 `EPAY_PRIVATE_KEY` 和平台公钥 `EPAY_PUBLIC_KEY`。
  使用 RSA PEM 密钥，支持用字面量 `\n` 分行。网关须支持 V2 的
  `/api/pay/submit`、微信支付或支付宝，回调使用 `GET /api/payments/epay/notify`。
- **Stripe** 使用 `PAYMENT_PROVIDER=stripe`。填入 `STRIPE_SECRET_KEY`，
  在 Stripe 后台添加 `POST /api/payments/stripe/webhook` 对应的公网端点，
  将该端点的签名密钥填入 `STRIPE_WEBHOOK_SECRET`。订阅 `checkout.session.completed`、
  `checkout.session.async_payment_succeeded`、`checkout.session.async_payment_failed`
  和 `checkout.session.expired`。测试和正式收款请使用各自对应的密钥与数据库。

订单以人民币分计价。用户支付后返回充值页查看结果，服务端核对签名、订单和实付金额后，
将余额、账本、对账和审计写入同一事务。更换收款渠道时，请保留原渠道凭据和回调端点，
直到在途订单处理完毕。

### 到账核对

没有支付商户时保留默认的 `PAYMENT_PROVIDER=manual`。管理员先在微信或支付宝中核实实收金额，
再到 `/admin/orders` 按申请码核销。页面对列表内已完成的订单批量比对收款记录、入账流水和余额增量。
在线订单还会核对平台交易号。内部对账不查询支付平台的结算账单，发现差异请先核对原始交易，避免重复加款。

### 智能调度

在 `/admin/channels` 为同一个公开模型添加多个启用渠道。指定渠道的请求仍然直连，
自动路由先排除冷却渠道，按优先级数字从小到大尝试。将可相互替换的渠道设为相同优先级即可参与智能调度。

- 评分权重为成功率 65%、成功请求平均耗时 20%、预计成本 15%。每个渠道和模型使用最近一小时内至多 100 次尝试。
  新渠道以 5 次、成功率 90%、平均耗时 3 秒作为初始估计。客户端参数错误不计入失败样本。
- 统计缓存 30 秒，读取失败时沿用原顺序。更换密钥、上游地址或模型映射后重新积累样本。
- 按请求预估输入量、输出上限和有效成本报价比较成本，模型报价优先。未配置成本的渠道不获得成本加分。
  仍按候选渠道最高执行倍率预留，按实际命中渠道和真实用量结算。

### 运营分析

管理员在 `/admin/profit` 查看用户留存、每日模型毛利和渠道成本排行。近 7 天或 30 天按北京时间自然日计算，含今天截至当前的调用。
留存率为上一等长周期中本期再次调用的用户数除以上期活跃用户数。活跃要求至少一次已结算调用。
成本未知的调用保留收入和用量，毛利及毛利率仅使用成本已知的调用。排行中的成本是累计上游成本。

## 与 one-api / new-api 的差异

同类开源项目（one-api / new-api）已验证这个品类；Relay 的不同点：

1. **现代栈与台账设计**：Next.js 15 + React 19，运营后台是高密度工程台账
   （等宽数字、渠道健康度、毛利口径明示）
2. **工程细节**：OpenAI Responses API 兼容层、渠道双段探测、
   渠道-模型级健康隔离、待核查成本对账、操作审计
3. **AI Coding 友好**：`reasoning_effort` 透传、长上下文模型支持、
   zcode/codex 等编码工具换 baseURL 即用

## 开发

```bash
corepack pnpm install
corepack pnpm dev        # 本地开发（需 MONGODB_URI/AUTH_SECRET）
corepack pnpm test --maxWorkers=1  # 发布前全量回归（Node 26，PATH 中需有 mongod）
corepack pnpm typecheck
```

需要事务的测试各自启动临时单节点副本集，使用独立目录和随机回环端口，核对进程 PID 后再初始化。Vitest 不读取 `.env*`，也不使用外部 `MONGODB_URI`。无需启动数据库服务。

部署和 GHCR 镜像发布各自调用一次[回归工作流](.github/workflows/regression.yml)，测试与上传使用同一提交 SHA。每条流程只在自己的回归通过后才上传。一条流程的回归失败或取消，只会阻止该流程上传，不影响另一条流程。

[Docker 冒烟检查](.github/workflows/docker.yml) 仍独立验证镜像构建、副本集、首启安装、登录和内部接口门控。

## Roadmap

- [x] 在线支付（易支付 V2 / Stripe Checkout）
- [x] 同优先级渠道智能调度与运营分析
- [ ] 邮件通知（余额告警 / 订单）
- [ ] 多管理员 RBAC
- [x] 上游渠道预设库（常用供应商一键模板）

## License

[Apache-2.0](LICENSE)

---

## English Summary

**Relay** is a self-hosted LLM API relay/gateway:

- **OpenAI-compatible**: `/v1/chat/completions` (SSE streaming) and a
  `/v1/responses` compatibility layer — point any OpenAI SDK at it.
- **Multi-channel routing**: priority-based failover with per-model health
  isolation, cooldowns, recovery probes and same-priority ranking by success rate, latency and cost.
- **Token-level billing**: reservation → settlement, per-model pricing,
  ledger and margin reports (revenue / upstream cost / margin).
- **API keys**: scoping, rate limits, monthly spend caps, revocation.
- **First-boot wizard**: `docker compose up`, open `/setup`, done.
  White-label site name / domain / accent color.
- **Auth profiles**: built-in local auth (argon2id + stateless HMAC
  sessions) or adapt an external SSO.

Quick start:

```bash
cp .env.example .env   # set AUTH_SECRET (32+ random chars)
docker compose up -d
# open http://localhost:3000/setup
```

Requires a MongoDB replica set for transactional settlement (the bundled
compose handles this). Apache-2.0 licensed.

[Relay MCP 开关、计费和验证](docs/mcp.md)
