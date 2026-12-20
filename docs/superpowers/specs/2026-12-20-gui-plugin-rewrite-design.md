# opencode-model-prices：重写为 OpenCode Desktop GUI 插件（contract 1.22）

日期：2026-12-20

## 背景与目标

旧插件的全部功能（侧栏 Model prices 面板、会话标题栏价格徽章、`/prices` 命令、侧栏菜单入口）
都打包在 `dist/gui-experimental.cjs`（旧 Electron GUI 包）里。OpenCode Desktop 2.6.3 起不再加载
`.cjs` GUI 包（服务端日志：`legacy Electron .cjs GUI bundle is no longer supported; migrate to
Psychoscript plugin.toml`），插件在桌面端 2.6.6 上完全失效。

目标：在同一仓库里按新接口重写 GUI 部分，让现有功能在 OpenCode Desktop 2.6.6（contract 1.22）
上全部恢复，并按追加需求增加“实际价格”与“OpenCode Go 用量进度”。不改动服务端行为。

## 追加需求（2026-12-20 确认）

- 模型实际价格：OpenCode Go 模型按标价计费但受各模型“月度额度”约束，实际价格 =
  标价 × 套餐月费 ÷ 该模型月度额度。面板提供 **actual price** 开关（默认关，`Store.Value`
  持久化）；开启后面板列表与标题栏徽章都显示实际价格，排序按当前显示价格计算，悬停明细同时
  列出实际价与标价。非 `opencode-go` 模型、无额度数据的模型与免费模型按标价显示。
- 套餐：无法从官方接口读取用户订阅档位（`/api/experimental/usage/limits` 未登录 Console
  时返回 null，且其结构不含档位；`/zen/go/v1/usage` 只有用量；Console API v2 无订阅端点）。
  因此面板提供档位选择（Go $10 / Go Plus $40 / Go Teams $20），`Store.Value` 持久化，默认
  `go`（用户当前使用 Go $10）。
- 额度表：启动时及过期后拉取公开接口 `https://opencode.ai/inference/go/v1/models`，取
  `data[].go.monthly_usage.{go,go-plus,go-teams}` 按模型 id 建表；失败时回退标价并提示。
- Go 用量进度：读取本地 `GET /api/credential` 中活动的 `opencode-go` API key，用
  `Http.FetchAsync` 调 `https://opencode.ai/zen/go/v1/usage`（`Authorization: Bearer`），
  展示 rolling（5 小时）/ weekly / monthly 的百分比、进度条、限流状态与重置时间；每 60 秒、
  手动点 Refresh、面板聚焦、提交 prompt 后刷新。失败或无 key 时在用量区域显示提示并保留重试。
- 因此 `plugin.toml` 的 `capabilities = ["network"]`。

## 约束与事实

- 新 GUI 插件是一个文件夹：`plugin.toml` + `.ts` 源码，桌面端直接加载，无需构建。
- 第三方插件默认无特权；本插件用到的服务：
  - `Server.Resource("GET /api/model", …)`：GET 读请求，无需 `server-write`
  - `Composer.Model()` / `Composer.SetModel(providerId, modelId)`：切换模型，无需 capability
  - `Models.Changed`、`Layout`、`I18n`、`Sessions`
  - `Http.FetchAsync`（拉取 Go 模型额度表和用量接口）需要 `network`
  - 因此 `plugin.toml` 的 `capabilities = ["network"]`。
- 数据源：`GET /api/model` 在 2.6.6 实测返回 109 个模型，字段 `cost[]`（`input`/`output`/
  `cache.read`/`cache.write`/`tier`）、`limit.context`、`enabled`、`status`、`providerID`、
  `modelID`、`name` 都在，与旧代码读取的 `ModelInfo` 一致。
- `Models.List()` 返回的 `ModelEntry` 没有价格字段，所以价格仍从 `/api/model` 取。
- 移除旧产物与依赖：`server.js` 空壳、`src/gui.tsx`、`vite.config.ts`、`dist/gui-experimental.cjs`、
  `solid-js`、`vite`、`vite-plugin-solid`、`@opencode/plugin@2.2.7`。纯 GUI 插件，id 取包名
  `model-prices`，与旧插件 id 一致。
- devDependencies 仅用于类型检查和测试：`@opencode/plugin@2.6.6`、`typescript`。

## 新目录结构

```text
package.json              # exports: { "./gui-experimental": "./gui/plugin.toml" }, files: ["gui"]
README.md                 # 安装 / 使用说明（无构建步骤）
gui/
  plugin.toml             # id=model-prices, contract=1.22, entry=init.ts, capabilities=["network"]
  init.ts                 # plugin.defineWindow：面板 / 徽章 / 命令 / 菜单 + Go 用量与额度加载
  prices.ts               # 纯函数：价格折算 / 筛选排序 / 用量与额度解析 / 格式化
  tsconfig.json           # extends @opencode/plugin/gui-experimental/tsconfig.json
  locales/en.json         # 文案（旧 i18n 表 + 新功能文案）
tests/prices.test.ts      # node --test 单测纯函数
docs/superpowers/specs/2026-12-20-gui-plugin-rewrite-design.md
```

## 功能映射（旧 → 新）

| 旧（Solid + `@opencode/plugin/gui`） | 新（Rune，contract 1.22） |
| --- | --- |
| `Plugin.define` + `Style` 注入 CSS | `plugin.defineWindow` + `ui.*` 节点 + 语义颜色 token |
| `Panel`（id `prices`，侧栏，宽 460，mobile menu，`fallback`） | `ctx.AddPanel({ id, title, icon: "models", width: 460, fallback: true, mobile, render })` |
| `Command`（group Model，section model，slash `/prices`） | `ctx.AddCommand({ id: "open", …, slash: { name: "prices" }, requiresSession: true, run: () => Layout.OpenPanel("prices", { mode: "select" }) })` |
| `MenuItem`（`session.panel`） | `ctx.AddMenuItem({ menu: "session.panel", id: "prices", title, icon: "models", order: 40, run: () => Layout.OpenPanel("prices") })` |
| `Slot`（`session.header`，`compact` 徽章） | `ctx.AddSlot({ id: "badge", at: "session.header", order: 20, render })` |
| `server.data.location.model.list()` | `Server.Resource("/api/model", catalogVersion.Version())`；`Models.Changed` → `Fire()` |
| `screen.composer.model()` / `setModel()` | `Composer.Model()` / `Composer.SetModel(providerId, modelId)` |
| 搜索框 | `ui.field` + `ctx.CreateEditor()`，`editor.Changed` → `Fire()` |
| 三个排序文字按钮 / 方向 / free 开关 | `ui.segmented`（input/output/name，`showLabels`）+ `ui.button` + `help` 提示 |
| CSS 行悬停/选中/边框 | `ui.col` 行：`hover`/`press`/`selected`/`radius`/`pad`，`border-weak`、`text-weak` 等 token |
| `ctx.t(...)` + 内嵌 i18n 对象 | `gui/locales/en.json` + `I18n.T(key, args)` |
| `ctx.toast.show({ variant: "error" })` | `Toast.Error(...)`（见下方"行为差异"） |

## 状态与渲染

- 闭包局部变量：`sort`、`direction`、`showFree`（配 `ctx.CreateSignal()` 触发重绘）。
- 搜索文本归宿主 `Editor` 所有；渲染读 `editor.Text()`，`editor.Version()` 进 memo 版本。
- 模型目录：`catalogVersion = ctx.CreateSignal()`，`Models.Changed.Connect(() => catalogVersion.Fire())`；
  渲染时 `Server.Resource("/api/model", catalogVersion.Version())`，`res.generation` 进 memo 版本。
- `Composer.Model()` 在渲染中直接读取，其 provider/model 进 memo 版本。
- 面板与徽章共用同一段目录读取和价格计算。
- 面板内容：工具栏（搜索框 + "USD per 1M tokens" 说明；actual price 开关 + 套餐 segmented；
  排序 segmented + 方向 + free 开关 + "N free hidden" 提示；额度表加载/失败提示）+ Go 用量区
  （三个窗口的百分比、进度条、限流状态、重置时间、Refresh）+ 可滚动列表（每行：名称、上下文窗口、
  输入/输出/缓存读写单价，actual 模式下显示实际价，tiered/current/折算倍率标签，悬停提示展示
  各计价档详情）+ 空/加载/等待状态文案。
- 徽章：当前模型有价格时显示；actual 模式下显示实际价，`props.compact` 为真时只显示 `$in / $out`。
- 状态：`actualPrice = Store.Value("actualPrice", false)`、`plan = Store.Value("plan", "go")`；
  Go 用量/额度状态为闭包局部变量 + `ctx.CreateSignal()`，启动后用 `task.spawn` 异步加载并每 60 秒
  刷新用量，面板 `onFocus` 与 `Composer.Submitted` 后也触发刷新。
- 列表用 `ui.col scrollY` + `ui.each`（按 `providerID/modelID` 作 key 做 memo）。

## 行为差异（builder 决定）

- `Composer.SetModel` 没有返回值；旧版在切换失败时弹错误 toast。新版点击行直接调用
  `SetModel`，以列表里的 current 标签和徽章更新作为反馈，不再有失败 toast。
- 旧版 `list` 实例 tab 的语义去掉，面板改为单 tab（key `model-prices:prices`），仍保持
  `fallback: true`、`mobile: { kind: "menu", icon: "models", order: 45 }`。

## 测试与验证

1. `npm install`（仅 devDeps）。
2. `npx tsc -p gui --noEmit`：用 contract 1.22 声明做全量类型检查。
3. `node --test tests/*.test.ts`：纯函数单测（money、contextWindow、isFree、价格折算、
   筛选/排序/搜索、额度与用量解析、凭据提取、进度条 tone、重置时间）。
4. 把新克隆目录加回 `~/.config/opencode/opencode.jsonc` 的 `plugins`，桌面端在
   Settings › Extensions › Plugins 里会请求启用（文件哈希绑定）；启用后人工确认：
   面板可从 + 菜单 / 命令面板 / `/prices` 打开，搜索/排序/隐藏免费/点击切模型正常，
   标题栏徽章正常，日志无报错。
5. 验证通过后提交并推送到 `origin main`。

## 遗留

- 旧本地克隆 `~/.config/opencode/opencode-model-prices` 保留原样（旧代码），是否删除由用户决定。
- `opencode plugin add git+https://…` 的 Git 直装路径本次不作为验收项（旧版本曾因
  npm git dep preparation 失败）；本地目录方式为验收路径。
