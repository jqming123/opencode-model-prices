# model-prices

[中文](./README.md) | English

An OpenCode Desktop GUI plugin (Psychoscript, contract 1.22) that shows model prices in the session side panel, including estimated OpenCode Go plan prices and usage progress.

Repository: <https://github.com/jqming123/opencode-model-prices>

Requires OpenCode Desktop 2.6.x with Psychoscript `plugin.toml` support (verified on 2.6.6).

## Install

Recommended (install directly from Git):

```bash
opencode plugin add git+https://github.com/jqming123/opencode-model-prices.git
```

Or add it manually to the global `~/.config/opencode/opencode.jsonc` under `plugins`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["git+https://github.com/jqming123/opencode-model-prices.git"],
}
```

If the array already contains other plugins, append this entry instead of replacing the existing config.

When loading a third-party plugin for the first time, Desktop will ask you to approve it in **Settings › Extensions › Plugins** and show the requested capabilities (this plugin requires `network`). You will be asked to approve again after plugin files change.

This repository has no build step: Desktop loads `gui/plugin.toml` and the `.ts` source files directly.

## Local development

```bash
git clone https://github.com/jqming123/opencode-model-prices.git ~/opencode-model-prices
```

Add the repository path to `plugins` in `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/Users/you/opencode-model-prices"],
}
```

The plugin id comes from `gui/plugin.toml` and is fixed to `model-prices` (independent of the repo or directory name).

For development, you can launch Desktop with `--plugin-dir` (no approval prompt, useful for debugging):

```bash
/Applications/OpenCode.app/Contents/MacOS/OpenCode --plugin-dir ~/opencode-model-prices --plugin-index
```

`--plugin-index` prints the plugin path, status, and contributions. After editing the source, reload the plugin in Desktop.

Checks:

```bash
npm install
npm test          # node --test, pure-function tests
npm run typecheck # tsc -p gui --noEmit
```

## Features

- **Model prices** side panel: lists available models with context window, input/output/cache read/write prices (USD per 1M tokens). Supports search, sorting by input price / output price / name with ascending/descending toggle, and clicking a row to switch the current model.
- Free models (all pricing tiers have input price 0) are hidden by default. Click **Free** (on the same row as **Estimated plan price**) to show them temporarily; a count of hidden free models is displayed.
- Session header badge: shows the current model's input/output price (compact `$in / $out` when header space is limited).
- **Plan** dropdown (always visible): select **Go $10** (default) / **Go Plus $40** / **Go Teams $20**. The selection is persisted.
- **Estimated plan price** toggle: estimates unit prices assuming standard monthly billing and full use of that model’s monthly allowance, and persists the setting:
  - Formula: `estimated plan price = list price × monthly plan fee ÷ model monthly allowance`.
  - Applies only to `opencode-go` models that have monthly allowance data. Non-Go models, free models and models without allowance data show list prices. If an allowance fetch fails, the plugin clears cached allowances, falls back to list prices, and displays a warning in the panel and Go model header badge. Estimated plan prices return automatically after a successful retry.
  - When enabled, list prices, sorting, tier tooltips, and the header badge all use estimated plan prices. Discounted models show a `×multiplier` badge, and tooltips include the original list prices.
- **OpenCode Go usage** card: shows 5-hour rolling / weekly / monthly usage percentage, progress bars, rate-limited status, and reset countdowns. **Refresh** updates manually; usage also refreshes when the panel gains focus and after a message is submitted, and auto-refreshes every 60 seconds in the background. The same usage data is synced to the model picker header (`Models.SetGoUsage`). If there is no local Go API key, or the request is offline/fails, a notice is shown without affecting the price list.
- Entry points: session side panel **+** menu → **Model prices**; `Ctrl+P` → **Model prices**; or type `/prices`.
- Plugin toggle/approval: Desktop **Settings › Extensions › Plugins**.

## Data sources & privacy

- Model catalog: current OpenCode server `GET /api/model`.
- Go monthly allowances: public endpoint `GET https://opencode.ai/inference/go/v1/models`, field `go.monthly_usage` (`go` / `go-plus` / `go-teams`, USD). Cached in memory for 6 hours; retries after 60 seconds on failure.
- Go usage: reads the active `opencode-go` API key from the local OpenCode server `GET /api/credential`, then requests `GET https://opencode.ai/zen/go/v1/usage`.
- The API key is only sent in the `Authorization` header to `opencode.ai`; it is not written to logs, Store, or this repository.
- The subscription plan cannot be read from an official API, so it is selected manually in the panel and saved in plugin Store (`actualPrice`, `plan`).

## Structure

```text
gui/
├── plugin.toml          # Plugin manifest: id=model-prices, contract=1.22, capabilities=["network"]
├── init.ts              # plugin.defineWindow: panel / badge / command / menu + remote data refresh
├── prices.ts            # Pure functions: price conversion, filtering/sorting, quota/usage parsing, formatting
├── locales/en.json      # UI strings
└── tsconfig.json        # Extends @opencode/plugin/gui-experimental/tsconfig.json
tests/
└── prices.test.ts       # node --test unit tests
```

`package.json` exports `./gui-experimental` → `./gui/plugin.toml`, and `files` includes only `gui/`.

## Known limitations

- Estimated Go plan prices depend on monthly allowance data from `inference/go/v1/models`; if retrieval fails, cached allowances are cleared and list prices are shown until a successful refresh.
- The plan is selected manually (there is no public official API for reading the current subscription plan); default is Go $10.
- Go usage requires an active local `opencode-go` API key; otherwise the usage section shows a no-key notice.
- The GUI plugin API is currently experimental (contract 1.22). Desktop upgrades may require plugin updates if the API changes.
