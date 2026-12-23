import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as prices from "../gui/prices.ts";

// Exercise the actual plugin window with a mocked Desktop runtime. No network
// requests, credentials, timers or real Desktop instance are used.
const source = readFileSync(new URL("../gui/init.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const locale = JSON.parse(readFileSync(new URL("../gui/locales/en.json", import.meta.url), "utf8"));
const model = { providerID: "opencode-go", modelID: "a", name: "A", cost: [{ input: 2, output: 4 }] };
const valid = (go: number) => ({ ok: true, json: { data: [{ id: "a", go: {
  monthly_usage: { go, "go-plus": 100, "go-teams": 75 },
} }] } });

function windowWithResponses(responses: unknown[]) {
  const jobs: (() => unknown)[] = [];
  const timers: (() => void)[] = [];
  let now = 10_000_000;
  let panel: any, badge: any;
  let reads = 0;
  const signal = () => { let version = 0; return {
    Connect() {}, Fire() { version++; }, Version() { return version; },
  }; };
  const ui = new Proxy({}, {
    get: (_, key) => key === "each"
      ? (rows: any[], _key: unknown, _version: unknown, render: (row: any) => unknown) => rows.map(render)
      : (...args: unknown[]) => ({ type: key, args }),
  });
  const ctx = {
    services: {
      Server: {
        Connected: signal(), Resource: () => ({ generation: 1, status: "ready", json: [model] }),
        RequestAsync: async () => ({ ok: true, json: [] }),
      },
      Composer: { Submitted: signal(), Model: () => ({ providerId: "opencode-go", modelId: "a" }) },
      Models: { Changed: signal(), SetGoUsage() {} },
      Layout: {},
      I18n: { Changed: signal(), T: (key: string, args: Record<string, any> = {}) =>
        (locale[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_: string, name: string) => String(args[name])) },
      Store: { Value: (name: string, initial: unknown) => ({
        Changed: signal(), Get: () => name === "actualPrice" ? true : initial, Version: () => 0,
      }) },
      Http: { FetchAsync: async () => {
        reads++;
        const result = responses.shift();
        if (result instanceof Error) throw result;
        assert.ok(result, "Unexpected quota request");
        return result;
      } },
    },
    CreateEditor: () => ({ Changed: signal(), Text: () => "", Version: () => 0 }),
    CreateSignal: signal, Disposing: signal(),
    AddPanel: (p: any) => { panel = p; },
    AddSlot: (s: any) => { badge = s; },
    AddCommand() {}, AddMenuItem() {},
  };
  const exports = {};
  const requireMock = (name: string) => {
    if (name === "@opencode/plugin") return { default: { defineWindow: (fn: (ctx: unknown) => void) => fn(ctx) } };
    if (name === "@opencode/ui") return { default: ui };
    if (name === "./prices") return prices;
    throw new Error("Unexpected import " + name);
  };
  new Function("require", "exports", "task", "Date", outputText)(
    requireMock, exports,
    { spawn: (fn: () => unknown) => jobs.push(fn), delay: (_: number, fn: () => void) => timers.push(fn) },
    { now: () => now },
  );
  const view = { Memo: (_key: string, _version: string, fn: () => unknown) => fn(), Handler: (fn: unknown) => fn };
  return {
    async flush() { while (jobs.length) await jobs.shift()!(); },
    async tick(ms: number) { now += ms; timers.shift()!(); await this.flush(); },
    panel: () => JSON.stringify(panel.render(view, {})),
    badge: () => badge.render(view, { compact: true }),
    reads: () => reads,
  };
}

test("quota fetch failure discards cached estimates and recovery restores them", async () => {
  const w = windowWithResponses([valid(50), { ok: false, status: 503 }, valid(100)]);
  await w.flush();
  assert.match(w.panel(), /input \$0\.40/);
  assert.equal(w.badge().args[0], "$0.40 / $0.80");

  await w.tick(6 * 60 * 60 * 1000);
  assert.match(w.panel(), /input \$2\.00/);
  assert.match(w.panel(), /Go monthly allowances unavailable/);
  assert.match(w.badge().args[0], /⚠/);
  assert.match(w.badge().args[0], /\$2\.00 \/ \$4\.00/);
  assert.match(w.badge().args[1].help, /Go monthly allowances unavailable/);

  await w.tick(60_000);
  assert.equal(w.reads(), 3);
  assert.match(w.panel(), /input \$0\.20/);
  assert.doesNotMatch(w.panel(), /Go monthly allowances unavailable/);
  assert.equal(w.badge().args[0], "$0.20 / $0.40");
  assert.doesNotMatch(w.badge().args[1].help, /Go monthly allowances unavailable/);
});

test("first-fetch failure and empty quota payload show list prices", async () => {
  const w = windowWithResponses([new Error("offline"), { ok: true, json: { data: [] } }, valid(50)]);
  await w.flush();
  assert.match(w.panel(), /Go monthly allowances unavailable/);
  assert.match(w.badge().args[0], /⚠/);
  assert.match(w.badge().args[0], /\$2\.00 \/ \$4\.00/);
  await w.tick(60_000);
  assert.match(w.panel(), /No Go allowance data/);
  assert.match(w.badge().args[0], /⚠/);
  assert.match(w.badge().args[0], /\$2\.00 \/ \$4\.00/);
  await w.tick(60_000);
  assert.equal(w.badge().args[0], "$0.40 / $0.80");
});
