# Model Onboarding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在管理后台安全接入、逐个验证和发布模型，并独立控制公开展示与调用。

**Architecture:** 在现有 ModelPrice 上增加向后兼容的展示开关；将上游探测、价格预览和独立草稿发布实现为服务端模块，向导通过管理员 API 调用。发布在 MongoDB 事务中校验快照和合并配置；现有计费和路由继续是唯一事实源。

**Tech Stack:** Next.js 15、React 19、TypeScript、Mongoose 8、MongoDB、Zod、Vitest。

**Spec:** `docs/superpowers/specs/2026-11-04-model-onboarding-design.md`

## Global Constraints

- 不改变现有模型 ID、调用协议、渠道优先级、计费、冷却和历史数据；现有记录缺失展示字段时默认展示。
- 管理员接口必须鉴权，网络访问使用 `safeUpstreamFetch`；密钥和上游原始响应不能泄露到浏览器、日志或审计。
- 真实测试可能收费，显示提示；不增加定时探测或自动同步官方价格。
- 价格界面使用元/百万 token，数据库沿用微元/千 token；成本未知不得当作零。
- 草稿与线上数据隔离；发布用事务及并发检测，失败保留草稿，不能产生部分线上配置。

## Review Focus

- 旧模型缺失展示字段时继续可发现；隐藏后已知 ID 仍能调用。
- 给在线模型新增渠道时不得改变它的价格、开关或现有映射。
- 修改地址、密钥或映射后旧测试结果立即失效。
- 并发修改或事务失败不得覆盖其他管理员配置或部分上线。
- 价格精度、缓存回退及执行倍率与实际扣费一致，未知成本不显示为零利润。

---

### Task 1: 模型展示与调用独立控制

**Files:** Modify `providers/database/mongodb/models/model-price.ts`, `providers/catalog/public-models.ts`, `app/api/admin/prices/route.ts`, `app/admin/models/page.tsx`, `app/admin/models/models-panel.tsx`, `app/api/v1/models/route.ts`; create `tests/model-visibility.test.ts` and test setup in `package.json`.

**Interfaces:** `ModelPriceRecord.publicVisible: boolean` defaults to true. Admin price API accepts optional `publicVisible`, preserving the previous value when omitted. Public catalog filters `publicVisible !== false`; chat completions continue using only `enabled`.

- [x] Add Vitest and a `test` script; write tests asserting missing `publicVisible` is visible, false is omitted from every user-facing catalog/selector and model discovery, but does not reject a direct call by ID; `enabled: false` rejects direct calls and is not listed.
- [x] Run `pnpm test -- tests/model-visibility.test.ts`; verify the new cases fail before implementation.
- [x] Implement the field and catalog filtering; expose separate “公开展示” and “开放调用” controls in the admin form and row, including both values in updates so toggling one cannot reset the other. Preserve backward compatibility for old admin clients that omit the new field.
- [x] Run the targeted tests and `pnpm typecheck`; verify they pass. Confirm admin lists hidden models and model detail cannot reveal them.
- [x] Commit the scoped files with `git commit -m 'feat: separate model visibility from availability'`.

### Task 2: 单模型探测与计费预览

**Files:** Create `providers/catalog/model-probe.ts`, `providers/catalog/price-preview.ts`, `providers/database/mongodb/models/model-probe.ts`, `app/api/admin/model-probes/route.ts`, `tests/model-probe.test.ts`, `tests/price-preview.test.ts`; modify `app/api/v1/chat/completions/route.ts` only as needed to share pure pricing helpers without changing behavior; modify `app/admin/models/page.tsx` and `models-panel.tsx` for per-mapping test status.

**Interfaces:** `probeModel(input: {baseUrl: string; apiKey: string; upstreamModel: string}): Promise<ProbeResult>` returns status, timestamp, latency and sanitized category `auth | balance | rate_limit | upstream | timeout | other`; model-list success never counts as inference success. `previewPrice(input)` returns effective prices and per-token-type margin using the same rounding and cache fallback as actual billing. Store latest probe by channel ID and public/upstream mapping with a fingerprint of address, secret version and mapping, never the secret itself.

- [x] Write tests for HTTP 401/403, 402, 429, 503, timeout and successful completion; verify 200 with invalid/missing choices is not successful, secrets are absent from persisted/result payloads, and changing address, key or mapping invalidates the prior result.
- [x] Write price tests asserting ¥1/1M converts to 1000 micros/1K, nonrepresentable values are rejected, zero cache price uses the same input-price fallback as billing, execution multiplier rounds as billing does, and unknown cost / zero sale gives an unavailable margin.
- [x] Run `pnpm test -- tests/model-probe.test.ts tests/price-preview.test.ts`; verify expected failures. Implement the shared price helper, probing service and authenticated route; tests do not mutate channel-wide cooldown or another model's status; the later model-health integration intentionally updates the tested model's health and cooldown. Tests of saved channels must resolve keys only server-side and validate requested model belongs to that channel.
- [x] Add per-model test action and last-result display to the model admin view; distinguish untested, stale and failed. Run targeted tests and `pnpm typecheck`.
- [x] Commit the scoped files with `git commit -m 'feat: add per-model probes and price preview'`.

> 2026-12-11 复核：Task 1、Task 2 已分别由提交 `84a598c`、`504f044` 实现，后续模型健康管理改为同步更新被测模型的健康及冷却状态；这是相对原计划的行为变更，保留现有实现。旧版客户端省略展示字段时保留原值，旧记录默认展示。当前复核执行全量测试（109 项通过）和类型检查通过；公开详情及管理员列表通过代码路径核对。

### Task 3: 隔离草稿与事务发布

**Files:** Create `providers/database/mongodb/models/onboarding-draft.ts`, `providers/catalog/onboarding.ts`, `app/api/admin/onboarding/route.ts`, `app/api/admin/onboarding/[id]/route.ts`, `app/api/admin/onboarding/[id]/publish/route.ts`, `tests/onboarding.test.ts`.

**Interfaces:** `saveDraft(adminId, draft)` stores validated draft separately with a revision and snapshots of affected channel/model versions; `publishDraft(adminId, draftId, expectedRevision, acceptUntested)` returns published IDs or conflict. Draft GET responses omit secrets; updating a secret preserves the previous value when omitted and replaces it when supplied. Draft probe results are bound to the exact configuration fingerprint.

- [x] Write integration tests using an isolated MongoDB replica set: saving an incomplete draft does not change public catalog, live channels, prices, or callability; adding a channel to an existing model preserves existing price and flags; duplicate public names require explicit selection or rename.
- [x] Add tests for mismatched revisions, changed channel/model snapshots, changed credentials after test, duplicate publication, invalid pricing and injected transaction failure. All conflicts retain the draft, report a useful error, and leave live configuration unchanged; untested publish requires explicit `acceptUntested`.
- [x] Implement strict Zod validation, separate draft persistence and transactional publication with conditional updates/version checks, idempotency guard and audit records excluding secrets. Merge new mappings rather than replacing concurrent data; verify against the test replica set.
- [x] Verify onboarding integration tests and `pnpm typecheck` pass. Verify unauthenticated and non-admin users cannot read, test, save or publish drafts.
- [x] Commit scoped files with `git commit -m 'feat: add isolated model onboarding drafts'`.

### Task 4: 管理后台模型接入向导

**Files:** Create `app/admin/models/onboarding-wizard.tsx`, `app/api/admin/onboarding/models/route.ts`, `tests/onboarding-ui.test.tsx`; modify `app/admin/models/page.tsx`, `app/page.tsx`, `app/docs/page.tsx`, `app/dashboard/token-panel.tsx`.

**Interfaces:** `OnboardingWizard({channels, existingModels})` uses Task 2 probe/preview and Task 3 draft APIs. Model discovery uses authenticated safe upstream requests, returns a bounded list of IDs, and offers manual entry on failure. New-channel credentials are kept server-side in the draft and never echoed.

- [x] Write UI tests for choosing an existing channel or adding a channel, discovery failure followed by manual entry, multiple models with partial probe failure, price validation, draft resumption, stale test indication and conflict response. Assert labels and controls are usable on narrow screens; test no secret is rendered after saving.
- [x] Implement and verify channel/model selection, per-model pricing and preview, per-model test, explicit publish confirmation and draft resume. Default new public names to upstream names; show existing model prices and require separate confirmation before price changes.
- [x] Replace the hardcoded DeepSeek examples in public docs and token panel with a currently available model or neutral clearly editable placeholder; do not claim disabled models are available.
- [x] Run `pnpm test`, `pnpm typecheck` and `pnpm build`; verify the desktop and mobile flows, unavailable model-list fallback, and admin/user discovery behavior using a disposable test database and mock upstream (never production data). Record results and limitations.
- [x] Commit scoped files with `git commit -m 'feat: add model onboarding wizard'`.

> 2026-12-11 复核：Task 3、Task 4 主要实现已在 `23cd032`、`13a7347` 及后续修复中合并。本次核对中，临时 MongoDB 副本集的草稿隔离、回滚、并发变更和密钥失效测试，以及向导的手动输入、价格、草稿恢复和部分失败测试通过；测试权限覆盖草稿操作。公开文档示例已有中性模型 ID，Key 表单占位文字已改为中性描述。后续已补充窄屏及过期状态用例，并完成临时环境浏览器验证，见下。

> 2026-12-11 补充验证：使用临时 MongoDB 副本集及仅限测试进程的模拟上游，在 1440px 和 375px 浏览器视口检查模型列表失败后的手动输入、价格、保存草稿、密钥清空、推理测试、确认上线和公开目录；两种视口均无页面横向溢出。普通用户可发现已上线模型、访问管理员草稿接口返回 403。新增 UI 测试覆盖 375px 控件流程和过期探测的提示、上线确认及修改后的禁用状态；jsdom 不计算真实布局，布局通过浏览器检查。上游 HTTPS 传输在测试进程中重定向至本地模拟服务，本次不验证真实 TLS 或生产渠道。全量测试 111 项、类型检查及构建通过。

> 本次复核补充副本集测试：不完整草稿不改变公开目录或线上配置、同名模型须明确选择或改名、线上价格并发变化保留草稿及配置、密钥省略时保留且不进入响应或审计。原先计划中的实现前失败步骤属于历史实施过程，本次未重演；现有实现已由 `23cd032`、`13a7347` 合并。已有模型的价格在向导中只读，需通过独立价格管理操作修改。
