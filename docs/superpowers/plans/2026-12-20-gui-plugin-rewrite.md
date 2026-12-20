# model-prices GUI 插件重写 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `model-prices` 重写为 OpenCode Desktop 2.6.6（contract 1.22）可直接加载的 Psychoscript 插件，恢复旧功能并增加 Go 实际价格与用量进度。

**Architecture:** 纯逻辑集中在 `gui/prices.ts`（价格折算、筛选排序、额度/用量解析、格式化），`node --test` 直接覆盖；`gui/init.ts` 只做 `plugin.defineWindow` 装配、状态和节点渲染。远端数据通过 `Http.FetchAsync`（`network` 能力）和 `Server.RequestAsync` 读取，设置用 `Store.Value` 持久化。

**Tech Stack:** TypeScript（桌面端直接加载，无构建）、`@opencode/plugin@2.6.6` contract 1.22、Node 26 `node --test`、`tsc --noEmit`。

**Spec:** `docs/superpowers/specs/2026-12-20-gui-plugin-rewrite-design.md`

## Global Constraints

- 插件 id `model-prices`，`plugin.toml`：`contract = "1.22"`、`entry = "init.ts"`、`capabilities = ["network"]`，stores：`actualPrice`、`plan`。
- 实际价格公式：`标价 × 套餐月费 ÷ 该模型月度额度`；套餐 `go=10`（默认）、`go-plus=40`、`go-teams=20`；只对 `providerID === "opencode-go"` 且有额度数据的模型折算。
- 额度表地址 `https://opencode.ai/inference/go/v1/models`（取 `data[].go.monthly_usage`）；用量地址 `https://opencode.ai/zen/go/v1/usage`（Bearer key 来自本地 `GET /api/credential` 中活动的 `opencode-go` key）。
- 所有 render 回调同步；`Server.Resource`、`Composer.Model`、Store/Signal 读取放在 `view.Memo` 版本键里；异步工作只在 `task.spawn` / 事件回调中做。
- 保持旧功能：侧栏面板、标题栏徽章（compact）、`/prices`、命令面板、`session.panel` 菜单、搜索、排序 input/output/name + 方向、默认隐藏免费并显示隐藏数量、点击行切模型、tiered/current 标签、悬停计价档明细。
- 移除 legacy 产物：`dist/`、`src/gui.tsx`、`vite.config.ts`、`server.js`、旧 `package-lock.json`；devDeps 仅 `@opencode/plugin@2.6.6`、`typescript`。

## Review Focus

- 远程额度表/用量接口返回非 JSON 或结构异常 → 不抛到 render，回退标价并在对应区域给出提示。
- `/api/credential` 无 `opencode-go` key 或非活动项 → 用量区显示无 key 提示，不影响价格列表。
- 实际价格模式下切换套餐、切换 actual 开关、模型目录刷新 → 面板、排序和标题栏徽章同步更新。
- 模型价格缺 `cache` 字段、免费模型无额度、`tier` 档位 → `money(undefined) === "?"`，不出现 NaN。
- 手动刷新与周期刷新并发 → 同一请求不重入，旧响应不覆盖新状态。

---

### Task 1: 纯逻辑 `gui/prices.ts` + 单测

**Files:**
- Create: `gui/prices.ts`
- Test: `tests/prices.test.ts`

**Interfaces:**
- Consumes: 无
- Produces: `PLANS`、`DEFAULT_PLAN`、`isPlanId`、`planFee`、`primaryCost`、`isFree`、`money`、`contextWindow`、`discountFor`、`priceView`、`filterModels`、`hiddenFreeCount`、`tierLines`、`formatMultiplier`、`parseModels`、`parseQuotaModels`、`goCredentialKey`、`parseUsage`、`usageTone`、`resetRelative`，以及类型 `PlanId`、`SortKey`、`Direction`、`Cost`、`Model`、`Price`、`Quotas`、`PriceView`、`UsageWindow`、`GoUsage`。

- [ ] **Step 1: 写失败测试 `tests/prices.test.ts`**

覆盖断言（`node:test` + `node:assert/strict`）：
- `money(0) === "$0"`，`money(1.4) === "$1.40"`，`money(0.003) === "$0.003"`，`money(undefined) === "?"`；`contextWindow(128000) === "128K"`，`contextWindow(1000000) === "1M"`。
- `primaryCost` 跳过带 `tier` 的档位；`isFree` 所有 `input === 0` 为真、无 cost 为假。
- `discountFor({providerID:"opencode-go", modelID:"glm-5.3-fast"}, "go", { "glm-5.3-fast": {go:20,"go-plus":80,"go-teams":25} }) === 0.5`；同模型 `go-plus` 为 `0.5`、`go-teams` 为 `0.8`；非 `opencode-go`、无额度、额度 0 均为 1。
- `priceView(model, true, "go", quotas)`：`input/out/cache` 全部乘倍数，`discounted` 为真；`actual=false` 时 `multiplier === 1` 且 `discounted === false`；缺失 `cache` 字段时 price 的 cache 为 `undefined`。
- `filterModels`：过滤 `enabled === false`、`status === "deprecated"`；默认隐藏免费、`showFree: true` 显示；搜索匹配 `name/providerID/modelID`（忽略大小写与首尾空格）；按 input/output 排序时使用 actual 价格（构造两个列表价与折算价顺序相反的模型验证），方向 `desc` 反转，name 用 `localeCompare`；`hiddenFreeCount` 只数可用且免费的模型。
- `tierLines`：多档模型输出 `base: ...` 与 `> 200,000 tokens: ...`；折算时带 `(list ...)`；`formatMultiplier(0.05) === "×0.05"`，`formatMultiplier(0.5) === "×0.5"`。
- `parseModels([]) === []`、`parseModels({data:[...]})`、`parseModels(null) === undefined`。
- `parseQuotaModels({data:[{id:"a",go:{monthly_usage:{go:20,"go-plus":80,"go-teams":25}}},{id:"b"}]})` 仅保留 `a` 三档完整数据；`parseQuotaModels(null)` 返回 `{}`。
- `goCredentialKey` 取活动 `opencode-go` key；跳过 `active:false`、其他 provider、非 key 类型；无匹配返回 `null`。
- `parseUsage` 解析样例（rolling 100 rate-limited、weekly 90 ok、monthly 69 ok）为 `percent/limited/resetsAt` 毫秒；结构异常抛 `Invalid usage response`。
- `usageTone(100,true) === "danger"`，`usageTone(90,false) === "warning"`，`usageTone(69,false) === "accent"`。
- `resetRelative(resetsAt, resetsAt - 90_000)` 为 `{value:2, unit:"minute"}`（或四舍五入断言），`-5h` 为 `{value:5, unit:"hour"}`，过去时间返回 `null`。

- [ ] **Step 2: 运行测试确认失败（模块不存在）**

Run: `node --test tests/prices.test.ts`
Expected: FAIL `ERR_MODULE_NOT_FOUND` for `../gui/prices.ts`

- [ ] **Step 3: 实现 `gui/prices.ts`**

按 Interfaces 导出全部函数与类型；`money`/`contextWindow` 使用 `en-US` 的 `Intl.NumberFormat`；所有解析函数对未知输入做类型守卫；`parseUsage` 异常消息固定 `"Invalid usage response"`。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test tests/prices.test.ts`
Expected: 全部 PASS

- [ ] **Step 5: 提交**

```bash
git add gui/prices.ts tests/prices.test.ts
git commit -m "feat: add pure pricing and usage helpers"
```

---

### Task 2: 插件清单、类型配置与文案

**Files:**
- Create: `gui/plugin.toml`、`gui/tsconfig.json`、`gui/locales/en.json`
- Modify: `package.json`
- Delete: `dist/`、`src/gui.tsx`、`vite.config.ts`、`server.js`、`package-lock.json`
- Test: `npm install` + `npx tsc -p gui --noEmit`（在 Task 3 创建 `init.ts` 后通过）

**Interfaces:**
- Consumes: `@opencode/plugin@2.6.6` 类型
- Produces: `plugin.toml` 元数据、`gui/locales/en.json` 全部文案 key、`npm test`/`npm run typecheck` 脚本

- [ ] **Step 1: 重写 `package.json`**

`name: "model-prices"`、`version: "0.2.0"`、`private: true`、`type: "module"`、`exports: { "./gui-experimental": "./gui/plugin.toml" }`、`files: ["gui"]`、`scripts: { typecheck: "tsc -p gui --noEmit", test: "node --test tests/*.test.ts" }`、devDependencies `@opencode/plugin: "2.6.6"` 和 `typescript: "^5.9.3"`。

- [ ] **Step 2: 写 `gui/plugin.toml`、`gui/tsconfig.json`、`gui/locales/en.json`**

`plugin.toml`：`#:schema ../node_modules/@opencode/plugin/gui-experimental/plugin.schema.json`、`id="model-prices"`、`name="Model prices"`、`version="0.2.0"`、`contract="1.22"`、`entry="init.ts"`、`capabilities=["network"]`、两条 `[[stores]]`（`actualPrice`、`plan`）。`tsconfig.json` extends `@opencode/plugin/gui-experimental/tsconfig.json` 且 include `gui` 下的 `.ts`。locale 覆盖旧 key + 新 key（`panel.actualPrice`、`panel.actualPriceHint`、`panel.planOption`、`panel.actualNote`、`panel.quotasLoading`、`panel.quotasError`、`panel.quotasStale`、`panel.loadError`、`usage.title`、`usage.refresh`、`usage.plan`、`usage.rolling`、`usage.weekly`、`usage.monthly`、`usage.loading`、`usage.noKey`、`usage.offline`、`usage.failed`、`usage.resets`、`usage.resetting`、`usage.limited`）。

- [ ] **Step 3: 删除 legacy 文件并安装依赖**

Run: `git rm -r dist src/gui.tsx vite.config.ts server.js package-lock.json && npm install`
Expected: `node_modules/@opencode/plugin/gui-experimental/opencode.d.ts` 存在

- [ ] **Step 4: 提交**

```bash
git add -A && git commit -m "chore: switch package to Psychoscript GUI plugin"
```

---

### Task 3: `gui/init.ts` 面板、徽章、命令、实际价格、Go 用量

**Files:**
- Create: `gui/init.ts`
- Test: `npx tsc -p gui --noEmit`

**Interfaces:**
- Consumes: Task 1 全部纯函数与类型；Task 2 的 `plugin.toml`/locale。
- Produces: `export default plugin.defineWindow((ctx) => ...)`；Panel `prices`、Slot `badge`、Command `open`、MenuItem `prices`。

- [ ] **Step 1: 实现状态与远端加载**

- `const { Server, Models, Composer, Layout, I18n, Store, Http } = ctx.services;`
- 本地状态：`sort = "input"`、`direction = "asc"`、`showFree = false`、`query = ctx.CreateEditor()`；信号 `catalogChanged`、`localChanged`、`remoteChanged`。
- Store：`actualPrice = Store.Value("actualPrice", false)`、`planValue = Store.Value("plan", DEFAULT_PLAN)`；`plan()` 用 `isPlanId` 校验回退 `DEFAULT_PLAN`。
- 远端状态：`quotas: Quotas | null`、`quotasError: string | null`、`quotasLoading`、`usage: GoUsage | null`、`usageErrorKind: "no-key" | "offline" | "failed" | null`、`usageErrorDetail`、`usageLoading`、`refreshingUsage`、`disposed`。
- `refreshQuotas(force)`：`Http.FetchAsync({ url: GO_MODELS_URL, headers: { Accept: "application/json" }, timeout: 20 })` → `parseQuotaModels(res.json ?? JSON.parse(res.text))`；保留旧 `quotas`，失败设 `quotasError`；成功后 6 小时内不重复拉取（`force` 除外）。
- `refreshUsage(force)`：`Server.RequestAsync("GET", "/api/credential")` → `goCredentialKey` → 无 key 设 `usageErrorKind = "no-key"`；`Http.FetchAsync({ url: GO_USAGE_URL, headers: { Authorization: "Bearer " + key, Accept: "application/json" }, timeout: 20 })` → `parseUsage`；失败分类 `offline`/`failed`；重入保护 + 5 秒节流（force 除外）。
- 启动：`task.spawn` 并发执行 `refreshQuotas(true)`、`refreshUsage(true)`；`Server.Connected` 为 true 时刷新；`Composer.Submitted` 后 `task.delay(5, () => refreshUsage(true))`；`task.spawn` 每 60 秒 `refreshUsage(false)` 并按需 `refreshQuotas(false)`；`ctx.Disposing` 设 `disposed = true`。
- `Models.Changed.Connect(() => catalogChanged.Fire())`；`query.Changed.Connect(() => localChanged.Fire())`。

- [ ] **Step 2: 实现面板渲染 `renderPanel(view, props)`**

在 `view.Memo("panel", version, ...)` 外读取：`catalog = Server.Resource("/api/model", catalogChanged.Version())`、`currentRef = Composer.Model()`、Store 的 `Version()`、三个信号 `Version()`、`query.Version()`，组成 version（含 `catalog.generation`）。memo 内：
- `models = parseModels(catalog.json)`。
- 工具栏 1：`ui.field({ editor: query, placeholder, size: "small", grow: 1, minW: 120, clearable: true })` + `ui.text("USD per 1M tokens")`。
- 工具栏 2：排序 `ui.segmented`（input/output/name，`showLabels: true`）+ 方向 `ui.button`（`↑`/`↓`）+ free toggle `ui.button({ icon: showFree ? "check" : undefined })` + 隐藏数量文案。
- 工具栏 3：actual toggle `ui.button({ icon: actual ? "check" : undefined })`；开启时显示套餐 `ui.segmented`（`PLANS`，`showLabels: true`，label 用 `panel.planOption`）+ 说明/错误/加载文案。
- Go 用量卡：标题 + 当前套餐 + Refresh `ui.button`（`loading: usageLoading`）；有 `usage` 时渲染 3 个 meter 行（label、`NN%`、`ui.progressBar({ value: percent, max: 100, tone: usageTone(...) })`、限流 badge、重置时间 `I18n.RelativeTime(resetRelative(...))` 或 `usage.resetting`）；无数据按 `usageErrorKind` 显示 `usage.noKey` / `usage.offline` / `usage.failed` / `usage.loading`。
- 列表：`ui.col({ grow: 1, minH: 0, scrollY: true })` + `ui.each(rows, key, rowsVersion, build)`；行 `ui.col({ onPress: () => Composer.SetModel(...), selected: active, hover: "surface-hover", press: "surface-press", ... })` 显示名称、context、input/output/cache 价格、`tiered`、折算倍率（`pv.discounted`）、`current`；`help` 为 `tierLines(model, pv).join("\n")`。空/加载/错误状态用对应文案。

- [ ] **Step 3: 实现徽章渲染 `renderBadge(view, props)`**

同样在 memo 外读取 `Server.Resource("/api/model", ...)`、`Composer.Model()`、Store 版本、`remoteChanged.Version()`；memo 内找到当前模型，`priceView` 后 `ui.text(compact ? "$in / $out" : "input $in · output $out", { tabular: true, noWrap: true, help: 详细 tooltip })`；current 不在目录时返回 `null`。

- [ ] **Step 4: 注册贡献**

- `ctx.AddPanel({ id: "prices", title: t("panel.title"), icon: "models", width: 460, fallback: true, mobile: { title: t("panel.title"), order: 45, kind: "menu", icon: "models" }, render: renderPanel, onFocus: () => { refreshUsage(false); refreshQuotas(false); } })`
- `ctx.AddCommand({ id: "open", title, description, group, section: "model", slash: { name: "prices" }, requiresSession: true, run: () => Layout.OpenPanel("prices", { mode: "select" }) })`
- `ctx.AddMenuItem({ menu: "session.panel", id: "prices", title, icon: "models", order: 40, run: (target) => Layout.OpenPanel("prices", { sessionId: typeof target === "string" ? target : undefined }) })`
- `ctx.AddSlot({ id: "badge", at: "session.header", order: 20, render: renderBadge })`

- [ ] **Step 5: 类型检查并修复**

Run: `npx tsc -p gui --noEmit`
Expected: 0 errors（若 `files`/ambient 类型未继承，在 `gui/tsconfig.json` 显式补 `files` 或 `include` 修正）

- [ ] **Step 6: 提交**

```bash
git add gui/init.ts && git commit -m "feat: rewrite GUI plugin with actual prices and Go usage"
```

---

### Task 4: README、安装验证与推送

**Files:**
- Modify: `README.md`
- Modify: 本机 `~/.config/opencode/opencode.jsonc`（重新加入插件路径，仅验证用）

**Interfaces:**
- Consumes: Task 1–3 产物
- Produces: 更新后的用户文档；本机 OpenCode 加载日志；推送 `origin main`

- [ ] **Step 1: 重写 README**

说明：无需构建、目录结构、侧栏 + 菜单/`/prices`/命令面板打开、搜索/排序/free/点击切模型、标题栏徽章、actual price 开关与三档套餐（默认 Go）、实际价格公式与限制（仅 `opencode-go` 且有额度数据）、Go 用量区及需要 `network` 能力、数据来源与 key 仅发往 `opencode.ai`、安装方式（`opencode plugin add git+https://github.com/jqming123/opencode-model-prices.git` 或手动加入 `plugins` 本地目录）、Desktop 首次需在 Settings › Extensions › Plugins 批准。

- [ ] **Step 2: 全量验证**

Run: `npm test && npm run typecheck`
Expected: 测试全 PASS，tsc 0 error。

- [ ] **Step 3: 本机接入并检查日志**

在 `~/.config/opencode/opencode.jsonc` 的 `plugins` 加入 `"/Users/gaoxiaojing/coding/opencode-model-prices"`；查看 `~/.local/share/opencode/log/opencode.log` 加载日志与错误。若桌面端请求审批，提示用户在 Settings › Extensions › Plugins 启用并手动验证面板/徽章/`/prices`/actual/用量进度。

- [ ] **Step 4: 提交文档并推送**

```bash
git add -A && git commit -m "docs: document Psychoscript plugin and actual price usage"
git push origin main
```

Expected: `git status` 干净，`origin/main` 指向最新提交。
