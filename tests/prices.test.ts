import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PLAN,
  PLANS,
  contextWindow,
  discountFor,
  filterModels,
  formatMultiplier,
  goCredentialKey,
  hiddenFreeCount,
  isFree,
  isPlanId,
  money,
  parseModels,
  parseQuotaModels,
  parseUsage,
  planFee,
  priceView,
  primaryCost,
  resetRelative,
  tierLines,
  usageTone,
  type Model,
  type Quotas,
} from "../gui/prices.ts";

const fast: Model = {
  providerID: "opencode-go",
  modelID: "glm-5.3-fast",
  name: "GLM-5.3 Fast",
  limit: { context: 200000 },
  cost: [{ input: 2.8, output: 8.8, cache: { read: 0.52, write: 0.52 } }],
};

const tiered: Model = {
  providerID: "opencode-go",
  modelID: "glm-5.3",
  name: "GLM-5.3",
  limit: { context: 200000 },
  cost: [
    { input: 1.4, output: 4.4, cache: { read: 0.26, write: 0.26 } },
    {
      input: 2.8,
      output: 8.8,
      cache: { read: 0.52, write: 0.52 },
      tier: { size: 200000, type: "context" },
    },
  ],
};

const quotas: Quotas = {
  "glm-5.3-fast": { go: 20, "go-plus": 80, "go-teams": 25 },
  "glm-5.3": { go: 200, "go-plus": 400, "go-teams": 205 },
};

const modelA: Model = {
  providerID: "opencode-go",
  modelID: "a",
  name: "A Go",
  cost: [{ input: 4, output: 1, cache: { read: 0, write: 0 } }],
};
const modelB: Model = {
  providerID: "deepseek",
  modelID: "b",
  name: "B DeepSeek",
  cost: [{ input: 3, output: 2, cache: { read: 0, write: 0 } }],
};
const freeModel: Model = {
  providerID: "opencode-go",
  modelID: "free",
  name: "Free Model",
  cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
};
const disabledModel: Model = {
  providerID: "opencode-go",
  modelID: "disabled",
  name: "Disabled",
  enabled: false,
  cost: [{ input: 5, output: 5, cache: { read: 0, write: 0 } }],
};
const deprecatedModel: Model = {
  providerID: "opencode-go",
  modelID: "deprecated",
  name: "Deprecated",
  status: "deprecated",
  cost: [{ input: 5, output: 5, cache: { read: 0, write: 0 } }],
};

test("plans and formatting helpers", () => {
  assert.equal(DEFAULT_PLAN, "go");
  assert.deepEqual(PLANS.map((plan) => [plan.id, plan.fee]), [["go", 10], ["go-plus", 40], ["go-teams", 20]]);
  assert.equal(planFee("go"), 10);
  assert.equal(isPlanId("go-plus"), true);
  assert.equal(isPlanId("pro"), false);

  assert.equal(money(0), "$0");
  assert.equal(money(1.4), "$1.40");
  assert.equal(money(0.003), "$0.003");
  assert.equal(money(0.07), "$0.07");
  assert.equal(money(0.013), "$0.013");
  assert.equal(money(1234.5), "$1,234.50");
  assert.equal(money(undefined), "?");
  assert.equal(money(Number.NaN), "?");
  assert.equal(contextWindow(128000), "128K");
  assert.equal(contextWindow(1000000), "1M");
  assert.equal(contextWindow(1048576), "1M");
  assert.equal(contextWindow(999), "999");
  assert.equal(contextWindow(undefined), "?");
  assert.equal(formatMultiplier(0.05), "×0.05");
  assert.equal(formatMultiplier(0.5), "×0.5");
  assert.equal(formatMultiplier(2 / 3), "×0.6667");
});

test("primaryCost and isFree", () => {
  const tierFirst: Model = {
    providerID: "x",
    modelID: "x",
    name: "X",
    cost: [
      { input: 9, output: 9, tier: { size: 100000, type: "context" } },
      { input: 1, output: 2 },
    ],
  };
  assert.equal(primaryCost(tierFirst)?.input, 1);
  assert.equal(primaryCost({ providerID: "x", modelID: "x", name: "X", cost: [] }), undefined);
  assert.equal(primaryCost(fast)?.input, 2.8);

  assert.equal(isFree(freeModel), true);
  assert.equal(isFree(fast), false);
  assert.equal(isFree({ providerID: "x", modelID: "x", name: "X", cost: [] }), false);
});

test("discountFor uses plan fee divided by model monthly quota", () => {
  assert.equal(discountFor(fast, "go", quotas), 0.5);
  assert.equal(discountFor(fast, "go-plus", quotas), 0.5);
  assert.equal(discountFor(fast, "go-teams", quotas), 0.8);
  assert.equal(discountFor(tiered, "go", quotas), 0.05);
  assert.equal(discountFor(modelB, "go", quotas), 1);
  assert.equal(discountFor(fast, "go", null), 1);
  assert.equal(discountFor(fast, "go", { "glm-5.3-fast": { go: 0, "go-plus": 80, "go-teams": 25 } }), 1);
});

test("priceView converts every cost tier only when actual is on", () => {
  const actual = priceView(fast, true, "go", quotas);
  assert.equal(actual.multiplier, 0.5);
  assert.equal(actual.discounted, true);
  assert.equal(actual.primary?.input, 1.4);
  assert.equal(actual.primary?.output, 4.4);
  assert.equal(actual.primary?.cache.read, 0.26);
  assert.equal(actual.primary?.cache.write, 0.26);

  const list = priceView(fast, false, "go", quotas);
  assert.equal(list.multiplier, 1);
  assert.equal(list.discounted, false);
  assert.equal(list.primary?.input, 2.8);

  const noCache: Model = { providerID: "deepseek", modelID: "nc", name: "NC", cost: [{ input: 1, output: 2 }] };
  const nc = priceView(noCache, true, "go", quotas);
  assert.equal(nc.discounted, false);
  assert.equal(nc.primary?.input, 1);
  assert.equal(nc.primary?.cache.read, undefined);
  assert.equal(nc.primary?.cache.write, undefined);
});

test("filterModels filters, searches, hides free models, and sorts by displayed price", () => {
  const all = [modelA, modelB, freeModel, disabledModel, deprecatedModel];
  const base = { query: "", sort: "input" as const, direction: "asc" as const, showFree: false, actual: false, plan: "go" as const, quotas: { a: { go: 20, "go-plus": 80, "go-teams": 25 } } as Quotas };

  assert.deepEqual(filterModels(all, base).map((m) => m.modelID), ["b", "a"]);
  assert.deepEqual(filterModels(all, { ...base, showFree: true }).map((m) => m.modelID), ["free", "b", "a"]);
  assert.deepEqual(filterModels(all, { ...base, actual: true }).map((m) => m.modelID), ["a", "b"]);
  assert.deepEqual(filterModels(all, { ...base, actual: true, direction: "desc" }).map((m) => m.modelID), ["b", "a"]);
  assert.deepEqual(filterModels(all, { ...base, sort: "output", actual: true }).map((m) => m.modelID), ["a", "b"]);
  assert.deepEqual(filterModels(all, { ...base, sort: "output", actual: true, direction: "desc" }).map((m) => m.modelID), ["b", "a"]);
  assert.deepEqual(filterModels(all, { ...base, sort: "name" }).map((m) => m.modelID), ["a", "b"]);
  assert.deepEqual(filterModels(all, { ...base, query: "  DEEPSEEK " }).map((m) => m.modelID), ["b"]);
  assert.deepEqual(filterModels(all, { ...base, query: "opencode-go" }).map((m) => m.modelID), ["a"]);
  assert.deepEqual(filterModels(all, { ...base, query: "b" }).map((m) => m.modelID), ["b"]);
  assert.deepEqual(filterModels(all, { ...base, query: "zzz" }), []);

  assert.equal(hiddenFreeCount(all), 1);
  assert.equal(hiddenFreeCount([fast, modelB]), 0);
});

test("tierLines shows every tier and list prices when discounted", () => {
  const actual = priceView(tiered, true, "go", quotas);
  assert.deepEqual(tierLines(tiered, actual), [
    "base: in $0.07, out $0.22, cache $0.013 / $0.013 (list $1.40 / $4.40 / $0.26 / $0.26)",
    "> 200,000 tokens: in $0.14, out $0.44, cache $0.026 / $0.026 (list $2.80 / $8.80 / $0.52 / $0.52)",
  ]);

  const list = priceView(tiered, false, "go", quotas);
  assert.deepEqual(tierLines(tiered, list), [
    "base: in $1.40, out $4.40, cache $0.26 / $0.26",
    "> 200,000 tokens: in $2.80, out $8.80, cache $0.52 / $0.52",
  ]);
});

test("parseModels accepts array or { data } and rejects other shapes", () => {
  assert.deepEqual(parseModels([fast]), [fast]);
  assert.deepEqual(parseModels({ data: [fast] }), [fast]);
  assert.equal(parseModels(null), undefined);
  assert.equal(parseModels({ data: "nope" }), undefined);
});

test("parseQuotaModels keeps only complete three-plan quota rows", () => {
  const parsed = parseQuotaModels({
    data: [
      { id: "ok", go: { monthly_usage: { go: 20, "go-plus": 80, "go-teams": 25 } } },
      { id: "partial", go: { monthly_usage: { go: 20, "go-plus": 80 } } },
      { id: "none" },
      { id: "bad", go: { monthly_usage: { go: "20", "go-plus": 80, "go-teams": 25 } } },
      null,
    ],
  });
  assert.deepEqual(parsed, { ok: { go: 20, "go-plus": 80, "go-teams": 25 } });
  assert.deepEqual(parseQuotaModels(null), {});
  assert.deepEqual(parseQuotaModels({ data: [] }), {});
});

test("goCredentialKey picks the active opencode-go key", () => {
  assert.equal(
    goCredentialKey({
      data: [
        { integrationID: "deepseek", active: true, value: { type: "key", key: "other" } },
        { integrationID: "opencode-go", active: false, value: { type: "key", key: "old" } },
        { integrationID: "opencode-go", active: true, value: { type: "key", key: "oc_sk_live" } },
      ],
    }),
    "oc_sk_live",
  );
  assert.equal(goCredentialKey({ data: [{ integrationID: "opencode-go", active: true, value: { type: "oauth", key: "k" } }] }), null);
  assert.equal(goCredentialKey({ data: [{ integrationID: "opencode-go", active: true, value: { type: "key", key: "" } }] }), null);
  assert.equal(goCredentialKey(null), null);
});

test("parseUsage parses the Go usage endpoint and rejects malformed bodies", () => {
  const raw = {
    usage: {
      rolling: { status: "rate-limited", percent: 100, resetsAt: "2026-12-20T13:08:02.000Z" },
      weekly: { status: "ok", percent: 90, resetsAt: "2026-12-21T00:00:00.000Z" },
      monthly: { status: "ok", percent: 69, resetsAt: "2026-12-22T08:56:04.000Z" },
    },
  };
  const usage = parseUsage(raw);
  assert.deepEqual(usage.rolling, {
    percent: 100,
    limited: true,
    resetsAt: Date.parse("2026-12-20T13:08:02.000Z"),
  });
  assert.deepEqual(usage.weekly, {
    percent: 90,
    limited: false,
    resetsAt: Date.parse("2026-12-21T00:00:00.000Z"),
  });
  assert.equal(usage.monthly.percent, 69);

  assert.throws(() => parseUsage(null), /Invalid usage response/);
  assert.throws(() => parseUsage({ usage: {} }), /Invalid usage response/);
  assert.throws(
    () =>
      parseUsage({
        usage: {
          rolling: { status: "ok", percent: "100", resetsAt: "2026-12-20T13:08:02.000Z" },
          weekly: { status: "ok", percent: 90, resetsAt: "2026-12-21T00:00:00.000Z" },
          monthly: { status: "ok", percent: 69, resetsAt: "not-a-date" },
        },
      }),
    /Invalid usage response/,
  );
});

test("usageTone and resetRelative", () => {
  assert.equal(usageTone(100, false), "danger");
  assert.equal(usageTone(30, true), "danger");
  assert.equal(usageTone(90, false), "warning");
  assert.equal(usageTone(89.9, false), "accent");

  const now = Date.parse("2026-12-20T12:00:00.000Z");
  assert.deepEqual(resetRelative(now + 90_000, now), { value: 2, unit: "minute" });
  assert.deepEqual(resetRelative(now + 5 * 3600_000, now), { value: 5, unit: "hour" });
  assert.deepEqual(resetRelative(now + 30 * 3600_000, now), { value: 1, unit: "day" });
  assert.equal(resetRelative(now - 1000, now), null);
  assert.equal(resetRelative(now, now), null);
});
