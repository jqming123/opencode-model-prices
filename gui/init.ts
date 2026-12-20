import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import {
  DEFAULT_PLAN,
  PLANS,
  contextWindow,
  filterModels,
  formatMultiplier,
  goCredentialKey,
  hiddenFreeCount,
  isPlanId,
  money,
  parseModels,
  parseQuotaModels,
  parseUsage,
  priceView,
  resetRelative,
  tierLines,
  usageTone,
  type Direction,
  type GoUsage,
  type Model,
  type PlanId,
  type Quotas,
  type SortKey,
  type UsageWindow,
} from "./prices"

const GO_MODELS_URL = "https://opencode.ai/inference/go/v1/models"
const GO_USAGE_URL = "https://opencode.ai/zen/go/v1/usage"
const QUOTA_TTL_MS = 6 * 60 * 60 * 1000
const QUOTA_FAILURE_COOLDOWN_MS = 60 * 1000
const USAGE_MIN_INTERVAL_MS = 5 * 1000
const USAGE_TICK_SECONDS = 60
const SUBMIT_REFRESH_SECONDS = 5

type UsageErrorKind = "no-key" | "offline" | "failed"

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === "string") return error
  return "unknown error"
}

function isOfflineError(message: string): boolean {
  return /fetch failed|network|offline|timed? ?out|timeout|failed to fetch|dns|socket|connect/i.test(message)
}

function readJson(body: { json?: any; text?: string }): unknown {
  if (body.json !== undefined && body.json !== null) return body.json
  if (typeof body.text === "string" && body.text.trim().length > 0) return JSON.parse(body.text)
  return undefined
}

export default plugin.defineWindow((ctx) => {
  const { Server, Composer, Models, Layout, I18n, Store, Http } = ctx.services
  const t = (key: string, args?: Record<string, any>) => I18n.T(key, args)

  const query = ctx.CreateEditor()
  const catalogChanged = ctx.CreateSignal()
  const localChanged = ctx.CreateSignal()
  const remoteChanged = ctx.CreateSignal()

  const actualStore = Store.Value<boolean>("actualPrice", false)
  const planStore = Store.Value<string>("plan", DEFAULT_PLAN)

  function currentPlan(): PlanId {
    const saved = planStore.Get()
    return isPlanId(saved) ? saved : DEFAULT_PLAN
  }

  let sort: SortKey = "input"
  let direction: Direction = "asc"
  let showFree = false

  let quotas: Quotas | null = null
  let quotasAt = 0
  let quotasAttemptAt = 0
  let quotasLoading = false
  let quotasRefreshing = false
  let quotasError: string | null = null

  let usage: GoUsage | null = null
  let usageAt = 0
  let usageAttemptAt = 0
  let usageLoading = false
  let usageRefreshing = false
  let usageErrorKind: UsageErrorKind | null = null
  let usageErrorDetail: string | null = null

  let disposed = false

  function planLabel(plan: PlanId): string {
    const entry = PLANS.find((item) => item.id === plan) ?? PLANS[0]
    return t("panel.planOption", { plan: entry.label, fee: entry.fee })
  }

  function failUsage(kind: UsageErrorKind, detail: string | null) {
    usageErrorKind = kind
    usageErrorDetail = detail
  }

  async function refreshQuotas(force: boolean) {
    if (disposed || quotasRefreshing) return
    const now = Date.now()
    if (!force) {
      if (quotas && !quotasError && now - quotasAt < QUOTA_TTL_MS) return
      if (now - quotasAttemptAt < QUOTA_FAILURE_COOLDOWN_MS) return
    }

    quotasRefreshing = true
    quotasAttemptAt = now
    quotasLoading = true
    remoteChanged.Fire()

    try {
      const response = await Http.FetchAsync({
        url: GO_MODELS_URL,
        headers: { Accept: "application/json" },
        timeout: 20,
      })
      if (disposed) return
      if (!response.ok) throw new Error(response.error ?? `HTTP ${response.status}`)
      const next = parseQuotaModels(readJson(response))
      if (Object.keys(next).length === 0) throw new Error("No Go allowance data")
      if (disposed) return
      quotas = next
      quotasAt = Date.now()
      quotasError = null
    } catch (error) {
      if (!disposed) quotasError = errorMessage(error)
    } finally {
      quotasRefreshing = false
      quotasLoading = false
      if (!disposed) remoteChanged.Fire()
    }
  }

  async function refreshUsage(force: boolean) {
    if (disposed || usageRefreshing) return
    const now = Date.now()
    if (!force) {
      if (usage && now - usageAt < USAGE_MIN_INTERVAL_MS) return
      if (now - usageAttemptAt < USAGE_MIN_INTERVAL_MS) return
    }

    usageRefreshing = true
    usageAttemptAt = now
    usageLoading = true
    remoteChanged.Fire()

    try {
      const credential = await Server.RequestAsync("GET", "/api/credential", undefined, { timeout: 10 })
      if (disposed) return
      if (!credential.ok) {
        failUsage(
          credential.status === 0 ? "offline" : "failed",
          credential.error ?? (credential.status > 0 ? `HTTP ${credential.status}` : "network error"),
        )
        return
      }
      const key = goCredentialKey(readJson(credential))
      if (!key) {
        usage = null
        failUsage("no-key", null)
        Models.SetGoUsage(undefined)
        return
      }

      const response = await Http.FetchAsync({
        url: GO_USAGE_URL,
        headers: {
          Authorization: `Bearer ${key}`,
          Accept: "application/json",
        },
        timeout: 20,
      })
      if (disposed) return
      if (!response.ok) {
        const detail = response.error ?? (response.status > 0 ? `HTTP ${response.status}` : "network error")
        failUsage(response.status === 0 ? "offline" : "failed", detail)
        return
      }

      const next = parseUsage(readJson(response))
      if (disposed) return
      usage = next
      usageAt = Date.now()
      usageErrorKind = null
      usageErrorDetail = null
      Models.SetGoUsage(next)
    } catch (error) {
      if (!disposed) {
        const message = errorMessage(error)
        failUsage(isOfflineError(message) ? "offline" : "failed", message)
      }
    } finally {
      usageRefreshing = false
      usageLoading = false
      if (!disposed) remoteChanged.Fire()
    }
  }

  function scheduleTick() {
    if (disposed) return
    task.delay(USAGE_TICK_SECONDS, () => {
      if (disposed) return
      task.spawn(() => refreshUsage(false))
      task.spawn(() => refreshQuotas(false))
      scheduleTick()
    })
  }

  Models.Changed.Connect(() => catalogChanged.Fire())
  query.Changed.Connect(() => localChanged.Fire())
  I18n.Changed.Connect(() => localChanged.Fire())
  actualStore.Changed.Connect(() => localChanged.Fire())
  planStore.Changed.Connect(() => localChanged.Fire())
  Server.Connected.Connect((connected) => {
    if (!connected) return
    task.spawn(() => refreshUsage(true))
    task.spawn(() => refreshQuotas(false))
  })
  Composer.Submitted.Connect(() => {
    task.delay(SUBMIT_REFRESH_SECONDS, () => {
      if (disposed) return
      task.spawn(() => refreshUsage(true))
    })
  })
  ctx.Disposing.Connect(() => {
    disposed = true
    try {
      Models.SetGoUsage(undefined)
    } catch {
      // The window may already be tearing down.
    }
  })

  task.spawn(() => refreshUsage(true))
  task.spawn(() => refreshQuotas(true))
  scheduleTick()

  function usageRow(view: View, key: string, label: string, window: UsageWindow): UiNode {
    const percent = Math.max(0, Math.min(100, window.percent))
    const tone = usageTone(window.percent, window.limited)
    const reset = resetRelative(window.resetsAt, Date.now())
    const percentText = I18n.Number(window.percent / 100, { style: "percent" })
    const percentColor =
      tone === "danger" ? "status-danger" : tone === "warning" ? "status-warning" : "text-base"
    return ui.col({ key, gap: 3 }, [
      ui.row({ gap: 6, align: "center" }, [
        ui.text(label, { size: 12, grow: 1 }),
        ...(window.limited ? [ui.badge({ text: t("usage.limited"), variant: "danger" })] : []),
        ui.text(percentText, { size: 12, weight: "semibold", tabular: true, color: percentColor }),
      ]),
      ui.progressBar({
        value: percent,
        max: 100,
        tone,
        height: 6,
        label: `${label} ${percentText}`,
      }),
      ui.text(
        reset ? t("usage.resets", { time: I18n.RelativeTime(reset.value, reset.unit) }) : t("usage.resetting"),
        { size: 11, color: "text-weaker" },
      ),
    ])
  }

  function renderUsageSection(view: View): UiNode {
    const planId = currentPlan()
    const rows: UiNode[] = []
    if (usage) {
      rows.push(usageRow(view, "rolling", t("usage.rolling"), usage.rolling))
      rows.push(usageRow(view, "weekly", t("usage.weekly"), usage.weekly))
      rows.push(usageRow(view, "monthly", t("usage.monthly"), usage.monthly))
    }

    let notice: string | null = null
    let noticeColor: "text-weaker" | "status-danger" = "text-weaker"
    if (usageErrorKind === "no-key") {
      notice = t("usage.noKey")
    } else if (usageErrorKind === "offline") {
      notice = t("usage.offline")
      noticeColor = "status-danger"
    } else if (usageErrorKind === "failed") {
      notice = t("usage.failed", { error: usageErrorDetail ?? "unknown error" })
      noticeColor = "status-danger"
    } else if (!usage) {
      notice = t("usage.loading")
      noticeColor = "text-weaker"
    }
    if (notice && (!usage || usageErrorKind)) {
      rows.push(ui.text(notice, { size: 11, color: noticeColor }))
    }

    return ui.col({ gap: 6, pad: 8, radius: 8, fill: "surface-1", border: "border-weak" }, [
      ui.row({ gap: 6, align: "center" }, [
        ui.text(t("usage.title"), { size: 12, weight: "semibold", grow: 1 }),
        ui.text(t("usage.plan", { plan: planLabel(planId) }), { size: 11, color: "text-weaker" }),
        ui.button({
          text: t("usage.refresh"),
          size: "small",
          variant: "ghost",
          icon: "refresh",
          loading: usageLoading,
          onPress: view.Handler(() => {
            task.spawn(async () => {
              await refreshUsage(true)
              await refreshQuotas(!quotas || !!quotasError)
            })
          }),
        }),
      ]),
      ...rows,
    ])
  }

  function buildRow(view: View, model: Model, actual: boolean, planId: PlanId, currentKey: string): UiNode {
    const pv = priceView(model, actual, planId, quotas)
    const price = pv.primary
    const active = currentKey === `${model.providerID}/${model.modelID}`
    const cacheText = `${t("panel.cache")} ${money(price?.cache?.read)} / ${money(price?.cache?.write)}`
    const tierText = tierLines(model, pv).join("\n")
    return ui.col(
      {
        gap: 2,
        px: 8,
        py: 6,
        radius: 6,
        role: "button",
        cursor: "pointer",
        hover: "surface-hover",
        press: "surface-press",
        selected: active,
        help: tierText.length > 0 ? tierText : undefined,
        onPress: view.Handler(() => {
          Composer.SetModel(model.providerID, model.modelID)
        }),
      },
      [
        ui.row({ gap: 8, align: "center" }, [
          ui.text(model.name, { size: 13, weight: "medium", grow: 1, truncate: true, noWrap: true }),
          ui.text(contextWindow(model.limit?.context), {
            size: 11,
            color: "text-weaker",
            tabular: true,
            noWrap: true,
          }),
        ]),
        ui.row({ gap: 10, align: "center", wrap: true }, [
          ui.text(`${t("panel.input")} ${money(price?.input)}`, {
            size: 11,
            color: "text-weak",
            tabular: true,
          }),
          ui.text(`${t("panel.output")} ${money(price?.output)}`, {
            size: 11,
            color: "text-weak",
            tabular: true,
          }),
          ui.text(cacheText, { size: 11, color: "text-weak", tabular: true }),
          ...(model.cost.length > 1 ? [ui.badge({ text: t("panel.tiered"), variant: "subtle" })] : []),
          ...(pv.discounted ? [ui.badge({ text: formatMultiplier(pv.multiplier), variant: "accent" })] : []),
          ...(active ? [ui.badge({ text: t("panel.current"), variant: "accent" })] : []),
        ]),
      ],
    )
  }

  function buildPanel(view: View, catalog: Resource, currentRef: ComposerModel | null): UiNode {
    const models = parseModels(catalog.json)
    const actual = actualStore.Get()
    const planId = currentPlan()

    const searchRow = ui.row({ gap: 8, align: "center", wrap: true }, [
      ui.field({
        editor: query,
        placeholder: t("panel.search"),
        size: "small",
        grow: 1,
        minW: 120,
        icon: "magnifying-glass",
        clearable: query.Text().length > 0,
      }),
      ui.text(t("panel.note"), { size: 11, color: "text-weaker", noWrap: true }),
    ])

    const hiddenFree = models ? hiddenFreeCount(models) : 0
    const sortRow = ui.row({ gap: 6, align: "center", wrap: true }, [
      ui.text(t("panel.sort"), { size: 11, color: "text-weaker" }),
      ui.segmented({
        items: [
          { id: "input", label: t("panel.input") },
          { id: "output", label: t("panel.output") },
          { id: "name", label: t("panel.name") },
        ],
        value: sort,
        showLabels: true,
        onChange: view.Handler((event) => {
          const value = event.value
          if (value === "input" || value === "output" || value === "name") {
            sort = value
            localChanged.Fire()
          }
        }),
      }),
      ui.button({
        text: direction === "asc" ? "↑" : "↓",
        size: "small",
        variant: "ghost-muted",
        help: direction === "asc" ? t("panel.ascending") : t("panel.descending"),
        onPress: view.Handler(() => {
          direction = direction === "asc" ? "desc" : "asc"
          localChanged.Fire()
        }),
      }),
      ui.button({
        text: t("panel.free"),
        size: "small",
        variant: showFree ? "neutral" : "ghost",
        icon: showFree ? "check" : undefined,
        help: t("panel.freeHint"),
        onPress: view.Handler(() => {
          showFree = !showFree
          localChanged.Fire()
        }),
      }),
      ...(!showFree && hiddenFree > 0
        ? [ui.text(t("panel.freeHidden", { count: hiddenFree }), { size: 11, color: "text-weaker" })]
        : []),
    ])

    const actualChildren: UiNode[] = [
      ui.button({
        text: t("panel.actualPrice"),
        size: "small",
        variant: actual ? "neutral" : "ghost",
        icon: actual ? "check" : undefined,
        help: t("panel.actualPriceHint"),
        onPress: view.Handler(() => {
          actualStore.Set(!actualStore.Get())
        }),
      }),
    ]
    if (actual) {
      actualChildren.push(
        ui.segmented({
          items: PLANS.map((entry) => ({
            id: entry.id,
            label: t("panel.planOption", { plan: entry.label, fee: entry.fee }),
          })),
          value: planId,
          showLabels: true,
          onChange: view.Handler((event) => {
            if (isPlanId(event.value)) planStore.Set(event.value)
          }),
        }),
      )
    }
    const actualRow = ui.row({ gap: 6, align: "center", wrap: true }, actualChildren)

    const statusChildren: UiNode[] = []
    if (actual) {
      statusChildren.push(ui.text(t("panel.actualNote"), { size: 11, color: "text-weaker" }))
      if (quotasLoading && !quotas) {
        statusChildren.push(ui.text(t("panel.quotasLoading"), { size: 11, color: "text-weaker" }))
      } else if (quotasError) {
        statusChildren.push(
          ui.text(
            quotas
              ? t("panel.quotasStale", { error: quotasError })
              : t("panel.quotasError", { error: quotasError }),
            { size: 11, color: "status-danger" },
          ),
        )
      }
    }

    let listArea: UiNode
    if (!models) {
      const failed = catalog.status === "error" || (catalog.status === "ready" && catalog.json !== undefined)
      listArea = ui.text(
        failed
          ? t("panel.loadError", { error: catalog.error ?? "invalid model catalog" })
          : t("panel.loading"),
        { size: 12, color: failed ? "status-danger" : "text-weaker", pad: 8 },
      )
    } else {
      const rows = filterModels(models, {
        query: query.Text(),
        sort,
        direction,
        showFree,
        actual,
        plan: planId,
        quotas,
      })
      if (rows.length === 0) {
        listArea = ui.text(t("panel.empty"), { size: 12, color: "text-weaker", pad: 8, key: "empty" })
      } else {
        const currentKey = currentRef ? `${currentRef.providerId}/${currentRef.modelId}` : ""
        const rowBaseVersion = [
          catalog.generation,
          view.dark ? "dark" : "light",
          localChanged.Version(),
          actual ? "1" : "0",
          planId,
        ].join("|")
        listArea = ui.col(
          { grow: 1, minH: 0, scrollY: true, gap: 2 },
          ui.each(
            rows,
            (model) => `${model.providerID}/${model.modelID}`,
            (model) => {
              const quota = quotas?.[model.modelID]
              const rowCurrent = currentKey === `${model.providerID}/${model.modelID}`
              return [
                rowBaseVersion,
                quota ? `${quota.go}/${quota["go-plus"]}/${quota["go-teams"]}` : "",
                rowCurrent ? "current" : "",
              ].join("|")
            },
            (model) => buildRow(view, model, actual, planId, currentKey),
          ),
        )
      }
    }

    return ui.col({ w: "full", h: "full", minH: 0, gap: 8, pad: 10, fill: "bg-base", color: "text-base" }, [
      searchRow,
      sortRow,
      actualRow,
      ...(statusChildren.length > 0 ? [ui.col({ gap: 2 }, statusChildren)] : []),
      renderUsageSection(view),
      listArea,
    ])
  }

  function renderPanel(view: View, _props: PanelProps): UiNode | null {
    const catalog = Server.Resource("/api/model", catalogChanged.Version())
    const currentRef = Composer.Model()
    const version = [
      "panel",
      view.dark ? "dark" : "light",
      catalog.generation,
      catalog.status,
      catalogChanged.Version(),
      localChanged.Version(),
      remoteChanged.Version(),
      actualStore.Version(),
      planStore.Version(),
      query.Version(),
      currentRef ? `${currentRef.providerId}/${currentRef.modelId}` : "",
    ].join("|")
    return view.Memo("model-prices:panel", version, () => buildPanel(view, catalog, currentRef))
  }

  function buildBadge(
    catalog: Resource,
    currentRef: ComposerModel | null,
    props: SlotProps,
  ): UiNode | null {
    if (!currentRef) return null
    const models = parseModels(catalog.json)
    if (!models) return null
    const model = models.find(
      (entry) => entry.providerID === currentRef.providerId && entry.modelID === currentRef.modelId,
    )
    if (!model) return null
    const pv = priceView(model, actualStore.Get(), currentPlan(), quotas)
    const price = pv.primary
    const content =
      props.compact === true
        ? `${money(price?.input)} / ${money(price?.output)}`
        : `${t("panel.input")} ${money(price?.input)} · ${t("panel.output")} ${money(price?.output)}`
    const helpLines = [
      `${model.name} · ${t("panel.input")} ${money(price?.input)} · ${t("panel.output")} ${money(price?.output)} ${t("panel.perMillion")}`,
    ]
    if (pv.discounted) helpLines.push(`${t("panel.actualNote")} (${formatMultiplier(pv.multiplier)})`)
    return ui.text(content, {
      size: 13,
      weight: "medium",
      color: "text-weak",
      tabular: true,
      noWrap: true,
      help: helpLines.join("\n"),
    })
  }

  function renderBadge(view: View, props: SlotProps): UiNode | null {
    if (props.active === false) return null
    const catalog = Server.Resource("/api/model", catalogChanged.Version())
    const currentRef = Composer.Model()
    const version = [
      "badge",
      view.dark ? "dark" : "light",
      catalog.generation,
      catalog.status,
      catalogChanged.Version(),
      localChanged.Version(),
      remoteChanged.Version(),
      actualStore.Version(),
      planStore.Version(),
      props.compact ? "compact" : "full",
      currentRef ? `${currentRef.providerId}/${currentRef.modelId}` : "",
    ].join("|")
    return view.Memo("model-prices:badge", version, () => buildBadge(catalog, currentRef, props))
  }

  function refreshOnFocus() {
    task.spawn(() => refreshUsage(false))
    task.spawn(() => refreshQuotas(false))
  }

  ctx.AddPanel({
    id: "prices",
    title: t("panel.title"),
    icon: "models",
    width: 460,
    fallback: true,
    mobile: {
      title: t("panel.title"),
      order: 45,
      kind: "menu",
      icon: "models",
    },
    render: renderPanel,
    onFocus: refreshOnFocus,
  })

  ctx.AddCommand({
    id: "open",
    title: t("command.open"),
    description: t("command.description"),
    group: t("command.group"),
    section: "model",
    slash: { name: "prices" },
    requiresSession: true,
    run: () => {
      Layout.OpenPanel("prices", { mode: "select" })
    },
  })

  ctx.AddMenuItem({
    menu: "session.panel",
    id: "prices",
    title: t("panel.title"),
    icon: "models",
    order: 40,
    run: (target) => {
      const sessionId = typeof target === "string" && target.length > 0 ? target : undefined
      Layout.OpenPanel("prices", sessionId ? { sessionId, mode: "open" } : { mode: "open" })
    },
  })

  ctx.AddSlot({
    id: "badge",
    at: "session.header",
    order: 20,
    render: renderBadge,
  })
})
