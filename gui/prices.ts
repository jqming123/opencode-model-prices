export type SortKey = "input" | "output" | "name"
export type Direction = "asc" | "desc"

export interface CostTier {
  size: number
  type?: string
}

export interface Cost {
  input: number
  output: number
  cache?: {
    read?: number
    write?: number
  }
  tier?: CostTier
}

export interface Model {
  providerID: string
  modelID: string
  name: string
  cost: Cost[]
  enabled?: boolean
  status?: string
  limit?: {
    context?: number
  }
  [key: string]: unknown
}

export type PlanId = "go" | "go-plus" | "go-teams"

export const PLANS: ReadonlyArray<{ id: PlanId; label: string; fee: number }> = [
  { id: "go", label: "Go", fee: 10 },
  { id: "go-plus", label: "Go Plus", fee: 40 },
  { id: "go-teams", label: "Go Teams", fee: 20 },
]

export const DEFAULT_PLAN: PlanId = "go"

export type Quotas = Record<string, Record<PlanId, number>>

export interface PriceView {
  /** List price for the primary tier, before conversion. */
  listPrimary: Cost | undefined
  /** Displayed price for the primary tier. */
  primary: Cost | undefined
  /** Displayed prices for every tier, in order. */
  costs: Cost[]
  /** Fee / monthly quota, or 1 when not converted. */
  multiplier: number
  discounted: boolean
  actual: boolean
}

export interface UsageWindow {
  percent: number
  limited: boolean
  resetsAt: number
}

export interface GoUsage {
  rolling: UsageWindow
  weekly: UsageWindow
  monthly: UsageWindow
}

export interface ResetRelative {
  value: number
  unit: "second" | "minute" | "hour" | "day"
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value)

function compareText(left: string, right: string): number {
  const a = left.toLowerCase()
  const b = right.toLowerCase()
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === "string" && PLANS.some((plan) => plan.id === value)
}

export function planFee(plan: PlanId): number {
  return PLANS.find((entry) => entry.id === plan)?.fee ?? PLANS[0].fee
}

export function primaryCost(model: Model): Cost | undefined {
  const costs = Array.isArray(model.cost) ? model.cost : []
  return costs.find((cost) => !cost?.tier) ?? costs[0]
}

export function isFree(model: Model): boolean {
  const costs = Array.isArray(model.cost) ? model.cost : []
  return costs.length > 0 && costs.every((cost) => cost?.input === 0)
}

function groupInteger(text: string): string {
  let result = ""
  for (let index = 0; index < text.length; index += 1) {
    if (index > 0 && (text.length - index) % 3 === 0) result += ","
    result += text[index]
  }
  return result
}

export function money(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return "?"
  if (value === 0) return "$0"
  const negative = value < 0
  const digits = Math.abs(value) < 1 ? 4 : 2
  let text = Math.abs(value).toFixed(digits)
  if (digits === 4) {
    while (text.endsWith("0") && text.length - text.indexOf(".") - 1 > 2) text = text.slice(0, -1)
  }
  const dot = text.indexOf(".")
  const integer = dot < 0 ? text : text.slice(0, dot)
  const fraction = dot < 0 ? "" : text.slice(dot + 1)
  return `${negative ? "-" : ""}$${groupInteger(integer)}${fraction ? `.${fraction}` : ""}`
}

function compactNumber(value: number): string {
  const units: Array<[number, string]> = [
    [1_000_000_000, "B"],
    [1_000_000, "M"],
    [1_000, "K"],
  ]
  for (const [size, suffix] of units) {
    if (value >= size) return `${Math.round(value / size)}${suffix}`
  }
  return String(Math.round(value))
}

export function contextWindow(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return "?"
  return compactNumber(value)
}

export function formatMultiplier(multiplier: number): string {
  return `×${Number(multiplier.toFixed(4))}`
}

export function discountFor(model: Model, plan: PlanId, quotas: Quotas | null | undefined): number {
  if (model.providerID !== "opencode-go") return 1
  const quota = quotas?.[model.modelID]?.[plan]
  if (!isFiniteNumber(quota) || quota <= 0) return 1
  return planFee(plan) / quota
}

function convertCost(cost: Cost, multiplier: number): Cost {
  const scale = (value: number | undefined) => (isFiniteNumber(value) ? value * multiplier : undefined)
  return {
    input: scale(cost.input) ?? 0,
    output: scale(cost.output) ?? 0,
    cache: {
      read: scale(cost.cache?.read),
      write: scale(cost.cache?.write),
    },
    ...(cost.tier ? { tier: cost.tier } : {}),
  }
}

export function priceView(
  model: Model,
  actual: boolean,
  plan: PlanId,
  quotas: Quotas | null | undefined,
): PriceView {
  const multiplier = actual ? discountFor(model, plan, quotas) : 1
  const rawCosts = Array.isArray(model.cost) ? model.cost : []
  const listPrimary = primaryCost(model)
  return {
    listPrimary,
    primary: listPrimary ? convertCost(listPrimary, multiplier) : undefined,
    costs: rawCosts.map((cost) => convertCost(cost, multiplier)),
    multiplier,
    discounted: actual && multiplier !== 1,
    actual,
  }
}

export interface FilterOptions {
  query: string
  sort: SortKey
  direction: Direction
  showFree: boolean
  actual: boolean
  plan: PlanId
  quotas: Quotas | null | undefined
}

function availableModels(models: Model[]): Model[] {
  return models.filter((model) => model.enabled !== false && model.status !== "deprecated")
}

export function filterModels(models: Model[], options: FilterOptions): Model[] {
  const needle = options.query.trim().toLowerCase()
  return availableModels(models)
    .filter((model) => options.showFree || !isFree(model))
    .filter((model) => {
      if (!needle) return true
      return `${model.name} ${model.providerID} ${model.modelID}`.toLowerCase().includes(needle)
    })
    .slice()
    .sort((left, right) => {
      let compare: number
      if (options.sort === "name") {
        compare = compareText(left.name, right.name)
      } else {
        const field = options.sort
        const leftPrice =
          priceView(left, options.actual, options.plan, options.quotas).primary?.[field] ??
          Number.POSITIVE_INFINITY
        const rightPrice =
          priceView(right, options.actual, options.plan, options.quotas).primary?.[field] ??
          Number.POSITIVE_INFINITY
        compare = leftPrice - rightPrice || compareText(left.name, right.name)
      }
      return options.direction === "asc" ? compare : -compare
    })
}

export function hiddenFreeCount(models: Model[]): number {
  return availableModels(models).filter(isFree).length
}

export function tierLines(model: Model, view: PriceView): string[] {
  const rawCosts = Array.isArray(model.cost) ? model.cost : []
  return view.costs.map((cost, index) => {
    const raw = rawCosts[index]
    const tier = raw?.tier ? `> ${groupInteger(String(Math.round(raw.tier.size)))} tokens` : "base"
    const shown = `${tier}: in ${money(cost.input)}, out ${money(cost.output)}, cache ${money(cost.cache?.read)} / ${money(cost.cache?.write)}`
    if (!view.discounted || !raw) return shown
    const list = ` (list ${money(raw.input)} / ${money(raw.output)} / ${money(raw.cache?.read)} / ${money(raw.cache?.write)})`
    return `${shown}${list}`
  })
}

export function parseModels(raw: unknown): Model[] | undefined {
  const list = Array.isArray(raw) ? raw : isRecord(raw) && Array.isArray(raw.data) ? raw.data : undefined
  if (!list) return undefined
  return list.filter(
    (item): item is Model =>
      isRecord(item) &&
      typeof item.providerID === "string" &&
      typeof item.modelID === "string" &&
      typeof item.name === "string" &&
      Array.isArray(item.cost),
  )
}

export function parseQuotaModels(raw: unknown): Quotas {
  const quotas: Quotas = {}
  const list = isRecord(raw) && Array.isArray(raw.data) ? raw.data : []
  for (const item of list) {
    if (!isRecord(item) || typeof item.id !== "string") continue
    const go = isRecord(item.go) ? item.go : undefined
    const usage = isRecord(go?.monthly_usage) ? go.monthly_usage : undefined
    if (!usage) continue
    const goQuota = usage.go
    const plusQuota = usage["go-plus"]
    const teamsQuota = usage["go-teams"]
    if (!isFiniteNumber(goQuota) || !isFiniteNumber(plusQuota) || !isFiniteNumber(teamsQuota)) continue
    quotas[item.id] = { go: goQuota, "go-plus": plusQuota, "go-teams": teamsQuota }
  }
  return quotas
}

export function goCredentialKey(raw: unknown): string | null {
  const list = isRecord(raw) && Array.isArray(raw.data) ? raw.data : []
  for (const item of list) {
    if (!isRecord(item)) continue
    if (item.integrationID !== "opencode-go") continue
    if (item.active === false) continue
    const value = isRecord(item.value) ? item.value : undefined
    if (!value || value.type !== "key") continue
    if (typeof value.key === "string" && value.key.length > 0) return value.key
  }
  return null
}

function parseUsageWindow(raw: unknown): UsageWindow {
  if (!isRecord(raw)) throw new Error("Invalid usage response")
  const percent = raw.percent
  const status = raw.status
  const resetsAt = typeof raw.resetsAt === "string" ? Date.parse(raw.resetsAt) : Number.NaN
  if (!isFiniteNumber(percent) || typeof status !== "string" || !Number.isFinite(resetsAt)) {
    throw new Error("Invalid usage response")
  }
  return { percent, limited: status === "rate-limited", resetsAt }
}

export function parseUsage(raw: unknown): GoUsage {
  if (!isRecord(raw) || !isRecord(raw.usage)) throw new Error("Invalid usage response")
  return {
    rolling: parseUsageWindow(raw.usage.rolling),
    weekly: parseUsageWindow(raw.usage.weekly),
    monthly: parseUsageWindow(raw.usage.monthly),
  }
}

export function usageTone(percent: number, limited: boolean): "danger" | "warning" | "accent" {
  if (limited || percent >= 100) return "danger"
  if (percent >= 90) return "warning"
  return "accent"
}

export function resetRelative(resetsAt: number, now: number): ResetRelative | null {
  const diff = resetsAt - now
  if (!Number.isFinite(diff) || diff <= 0) return null
  if (diff < 60_000) return { value: Math.max(1, Math.round(diff / 1000)), unit: "second" }
  if (diff < 3_600_000) return { value: Math.round(diff / 60_000), unit: "minute" }
  if (diff < 86_400_000) return { value: Math.round(diff / 3_600_000), unit: "hour" }
  return { value: Math.round(diff / 86_400_000), unit: "day" }
}
