import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  readOpenCodeUsageBlock, recordGoRate, parseGoRates, goRateView, goRateShortTag,
  PLAN_UNITS_PER_DOLLAR,
} from '@/lib/openCodeRates';

// Verbatim from workspace/opencode_probe/probe19_out.txt, a real gemini-4-argon
// turn through OpenCode on 2026-12-03 (15,132 in / 236 out). allowance/list =
// 0.02715096 / 0.00678774 = 4.0 exactly, which is the measured Argon rate after
// the 2026-12-01 change.
const REAL_ARGON_USAGE = {
  prompt_tokens: 15132, completion_tokens: 236, total_tokens: 15368,
  cost: 0,
  opencode: {
    billing_source: 'go-plus', list_cost: 0.00678774, allowance: 0.02715096,
    tokens: { input: 15132, output: 236, reasoning: 121, cache_read: 0 },
  },
};

test('reads billing_source / list_cost / allowance out of a real usage frame', () => {
  const obs = readOpenCodeUsageBlock(REAL_ARGON_USAGE);
  assert.ok(obs);
  assert.equal(obs!.plan, 'go-plus');
  assert.equal(obs!.listCost, 0.00678774);
  assert.equal(obs!.allowance, 0.02715096);
});

test('no opencode block → nothing recorded (every other provider is a no-op)', () => {
  // The same turn shape without the `opencode` key: a Google-direct Gemini call.
  assert.equal(readOpenCodeUsageBlock({ promptTokenCount: 38, candidatesTokenCount: 5 }), null);
  assert.equal(readOpenCodeUsageBlock(null), null);
  assert.equal(readOpenCodeUsageBlock({ opencode: {} }), null);
  // A zero list cost cannot carry a ratio — refuse rather than divide.
  assert.equal(readOpenCodeUsageBlock({ opencode: { billing_source: 'go', list_cost: 0, allowance: 1 } }), null);
});

test('go-plus: the measured Argon rate prices out as 33% off, matching 2026-12-04', () => {
  const f = recordGoRate(null, 'gemini-4-argon', readOpenCodeUsageBlock(REAL_ARGON_USAGE)!, '2026-12-04T05:00:00.000Z');
  const v = goRateView(f, 'gemini-4-argon');
  assert.ok(v);
  assert.equal(Math.round(v!.mult * 1000) / 1000, 4);
  assert.equal(v!.discountPct, 33);
  assert.equal(goRateShortTag(v), '-33%');
  // And the prefixed id resolves to the same row — the picker holds `opencode/…`.
  assert.equal(goRateView(f, 'opencode/gemini-4-argon')!.discountPct, 33);
});

test('go-plus: a glm-5.3-shaped rate prices out as 90% off', () => {
  // mult 0.6 = the catalog's monthly_usage 400 against the measured wallet 240.
  const obs = { plan: 'go-plus', listCost: 1, allowance: 0.6 };
  const v = goRateView(recordGoRate(null, 'glm-5.3', obs, 'x'), 'glm-5.3');
  assert.equal(v!.discountPct, 90);
  assert.equal(goRateShortTag(v), '-90%');
});

// 津代, 2026-12-04: "今さぁ go-plus だけどさぁ、来月から解約するか go に戻るか
// まだ迷ってんの。柔軟にできない？" — the rate is plan-specific, so a plan
// change must drop what was measured, not reinterpret it.
test('plan change drops every stored rate instead of carrying it over', () => {
  let f = recordGoRate(null, 'gemini-4-argon', { plan: 'go-plus', listCost: 1, allowance: 4 }, 'a');
  f = recordGoRate(f, 'glm-5.3', { plan: 'go-plus', listCost: 1, allowance: 0.6 }, 'b');
  assert.deepEqual(Object.keys(f.models).sort(), ['gemini-4-argon', 'glm-5.3']);
  // Back to `go`: the only surviving row is the one just observed there.
  f = recordGoRate(f, 'gemini-4-argon', { plan: 'go', listCost: 1, allowance: 8 }, 'c');
  assert.equal(f.plan, 'go');
  assert.deepEqual(Object.keys(f.models), ['gemini-4-argon']);
  assert.equal(goRateView(f, 'glm-5.3'), null);
  // Same plan accumulates; it does not replace.
  const g = recordGoRate(f, 'gemini-4-argon', { plan: 'go', listCost: 1, allowance: 8 }, 'd');
  assert.equal(g.models['gemini-4-argon'].samples, 2);
  assert.equal(g.models['gemini-4-argon'].listCost, 2);
  assert.equal(goRateView(g, 'gemini-4-argon')!.mult, 8); // ratio unchanged by accumulating
});

// The wallet total is measured for go-plus only. Inventing one for `go` would
// turn a real rate into a fake percentage, and a percentage is exactly what
// nobody re-derives (workspace/claims-with-no-expiry.md).
test('a plan with no measured wallet total shows the raw rate and NO percentage', () => {
  assert.deepEqual(Object.keys(PLAN_UNITS_PER_DOLLAR), ['go-plus']);
  const f = recordGoRate(null, 'gemini-4-argon', { plan: 'go', listCost: 1, allowance: 8 }, 'a');
  const v = goRateView(f, 'gemini-4-argon');
  assert.equal(v!.shareOfList, null);
  assert.equal(v!.discountPct, null);
  assert.equal(goRateShortTag(v), 'x8.00');
  // Lower must read as cheaper in BOTH forms, or a reader scanning the dropdown
  // learns the wrong direction.
  const cheap = goRateView(recordGoRate(null, 'glm-5.3', { plan: 'go', listCost: 1, allowance: 0.5 }, 'a'), 'glm-5.3');
  assert.equal(goRateShortTag(cheap), 'x0.50');
});

test('an unrun model, an empty file and junk all yield no tag (never a zero)', () => {
  const f = recordGoRate(null, 'glm-5.3', { plan: 'go-plus', listCost: 1, allowance: 0.6 }, 'a');
  assert.equal(goRateView(f, 'kimi-k3'), null);
  assert.equal(goRateShortTag(goRateView(f, 'kimi-k3')), null);
  assert.equal(goRateView(null, 'glm-5.3'), null);
  assert.equal(parseGoRates(null), null);
  assert.equal(parseGoRates({ models: {} }), null);        // no plan → not a file
  assert.equal(parseGoRates({ plan: 'go-plus' }), null);   // no models → not a file
  // A row with a zero/garbage list cost is dropped on read, not divided by.
  const p = parseGoRates({ plan: 'go-plus', models: { a: { listCost: 0, allowance: 1 }, b: { listCost: 1, allowance: 2, samples: 3 } } });
  assert.deepEqual(Object.keys(p!.models), ['b']);
});

test('the file round-trips through JSON unchanged', () => {
  const f = recordGoRate(null, 'gemini-4-argon', readOpenCodeUsageBlock(REAL_ARGON_USAGE)!, '2026-12-04T05:00:00.000Z');
  assert.deepEqual(parseGoRates(JSON.parse(JSON.stringify(f))), f);
});

// Both provider loops must record, or the rate silently exists for one half of
// the Go catalog: Gemini goes through the Google-shaped branch and the other 18
// models through the OpenAI-compatible one. This defect would be invisible from
// inside a conversation — the dropdown would simply have no tag.
test('route records the opencode usage block in BOTH provider loops', () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), 'src/app/api/chat/route.ts'), 'utf8');
  const calls = src.match(/recordOpenCodeUsage\(/g) || [];
  assert.equal(calls.length, 2, 'expected exactly two call sites (the import has no parens)');
  assert.match(src, /import \{ recordOpenCodeUsage \} from '@\/lib\/openCodeRatesStore'/);
  assert.match(src, /cumGeminiUsage\.cachedContentTokenCount[^]*?recordOpenCodeUsage\(usageMetadata,/,
    'the Gemini loop must record from usageMetadata');
  assert.match(src, /cumOaiUsage\.prompt_cache_miss_tokens[^]*?recordOpenCodeUsage\(usage,/,
    'the OpenAI-compatible loop must record from usage');
});

// The settings help and the Model-tab note both used to say the allowance was
// "counted per model". That was false (measured 2026-12-03: one shared wallet),
// and 先輩 built a plan on the false reading. Nothing may reintroduce it.
test('no surface claims the Go allowance is per-model', () => {
  const i18n = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/i18n.tsx'), 'utf8');
  assert.equal(/counted per model/i.test(i18n), false);
  assert.equal(i18n.includes('器ごとに別々'), false);
  const go = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/opencodeGo.ts'), 'utf8');
  // The retraction note in opencodeGo.ts quotes the phrase on purpose, so this
  // one is checked for the live claim shape only.
  assert.equal(/allowance is PER MODEL/.test(go.replace(/called "PER MODEL"/g, '')), false);
});
