# model-prices

OpenCode Desktop GUI 插件（Psychoscript，contract 1.22）：在会话侧栏对比模型价格，显示 OpenCode Go 实际价格与用量进度。

仓库：<https://github.com/jqming123/opencode-model-prices>

需要支持 Psychoscript `plugin.toml` 的 OpenCode Desktop 2.6.x（已在 2.6.6 验证）。

## 安装

推荐用 Git 直装：

```bash
opencode plugin add git+https://github.com/jqming123/opencode-model-prices.git
```

也可以在全局 `~/.config/opencode/opencode.jsonc` 的 `plugins` 里手动添加：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["git+https://github.com/jqming123/opencode-model-prices.git"],
}
```

数组里已有其他插件就追加一项，不要覆盖原来的配置。

首次加载第三方插件时，Desktop 会在 **Settings › Extensions › Plugins** 询问是否启用并列出所需能力（本插件需要 `network`）。插件文件发生变化后需要重新确认。

本仓库没有构建步骤：Desktop 直接加载 `gui/plugin.toml` 和 `.ts` 源码。

## 本地开发

```bash
git clone https://github.com/jqming123/opencode-model-prices.git ~/coding/opencode-model-prices
```

把仓库路径加到 `~/.config/opencode/opencode.jsonc` 的 `plugins`：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/Users/you/coding/opencode-model-prices"],
}
```

插件 id 来自 `gui/plugin.toml`，固定为 `model-prices`，与仓库名、克隆目录名无关。

开发时可直接用 Desktop 的 `--plugin-dir` 启动（免审批，适合调试）：

```bash
/Applications/OpenCode.app/Contents/MacOS/OpenCode --plugin-dir ~/coding/opencode-model-prices --plugin-index
```

`--plugin-index` 会列出插件路径、状态和贡献项；修改源码后在 Desktop 中 Reload 插件即可。

检查：

```bash
npm install
npm test          # node --test，纯函数单测
npm run typecheck # tsc -p gui --noEmit
```

## 功能

- 侧边栏 **Model prices** 面板：列出当前可用模型，显示上下文窗口、输入 / 输出 / 缓存读写单价（USD / 1M tokens）；支持搜索、按输入价 / 输出价 / 名称排序并切换正序 / 倒序；点击行直接切换当前模型。
- 默认隐藏免费模型（所有计价档 input 均为 0），点 **Actual price** 同行的 **Free** 可临时显示，并提示隐藏了多少个。
- 会话标题栏徽章：显示当前模型的输入 / 输出单价（标题栏空间不足时显示紧凑的 `$in / $out`）。
- **Plan** 下拉框常驻工具栏，可选 **Go $10**（默认）/ **Go Plus $40** / **Go Teams $20**，选择会持久化。
- **Actual price** 开关：按套餐月费与模型月度额度折算实际价格，并持久化：
  - 公式：`实际价格 = 标价 × 套餐月费 ÷ 该模型月度额度`。
  - 只对 `opencode-go` 提供商且有月度额度数据的模型生效；非 Go 模型、免费模型、缺少额度数据或额度表加载失败时回退显示标价并给出提示。
  - 开启后列表价格、排序、悬停的计价档明细和标题栏徽章都按所选套餐的实际价格显示；折算模型带 `×倍率` 标签，悬停明细同时列出标价。
- **OpenCode Go usage** 用量卡片：显示 5 小时滚动（rolling）/ 每周（weekly）/ 每月（monthly）三个窗口的已用百分比、进度条、限流（rate-limited）状态与重置倒计时；点 **Refresh** 手动刷新，面板获得焦点和提交消息后也会刷新，后台每 60 秒自动刷新。同一份用量还会同步到模型选择器头部（`Models.SetGoUsage`）。没有本地 Go API key、离线或接口失败时显示对应提示，不影响价格列表。
- 打开方式：会话侧栏 **+** 菜单 → **Model prices**；`Ctrl+P` → **Model prices**；或输入 `/prices`。
- 插件开关与审批：Desktop **Settings › Extensions › Plugins**。

## 数据来源与隐私

- 模型目录：当前 OpenCode 服务 `GET /api/model`。
- Go 各模型月度额度：公开接口 `GET https://opencode.ai/inference/go/v1/models` 的 `go.monthly_usage`（字段 `go` / `go-plus` / `go-teams`，单位美元），内存缓存 6 小时，失败后 60 秒可重试。
- Go 用量：从本机 OpenCode 服务 `GET /api/credential` 读取活动的 `opencode-go` API key，然后请求 `GET https://opencode.ai/zen/go/v1/usage`。
- API key 只放在发往 `opencode.ai` 的 `Authorization` 请求头里，不写入日志、Store 或仓库。
- 订阅档位无法从官方接口读取，所以由面板手动选择并保存在插件 Store（`actualPrice`、`plan`）中。

## 目录

```text
gui/
├── plugin.toml          # 插件清单：id=model-prices, contract=1.22, capabilities=["network"]
├── init.ts              # plugin.defineWindow：面板 / 徽章 / 命令 / 菜单 + 远端数据刷新
├── prices.ts            # 纯函数：价格折算、筛选排序、额度/用量解析、格式化
├── locales/en.json      # 界面文案
└── tsconfig.json        # 继承 @opencode/plugin/gui-experimental/tsconfig.json
tests/
└── prices.test.ts       # node --test 单测
```

`package.json` 的 `exports["./gui-experimental"]` 指向 `./gui/plugin.toml`，`files` 只包含 `gui/`。

## 已知限制

- Go 实际价格依赖 `inference/go/v1/models` 返回的月度额度；额度缺失或接口不可用时按标价显示。
- 套餐档位是手动选择的（官方没有读取当前订阅档位的公开接口），默认 Go $10。
- Go 用量需要本机存在活动的 `opencode-go` API key；没有时用量区会提示无 key。
- GUI 插件接口目前是 experimental（contract 1.22），桌面端升级后如果接口有变化，需要跟着调整。

## Git 仓库

本目录是一个独立的 Git 仓库，默认分支为 `main`，`node_modules/` 已被忽略。远程 `origin` 指向 <https://github.com/jqming123/opencode-model-prices>。

修改后推送：

```bash
git add .
git commit -m "Update model prices plugin"
git push
```
