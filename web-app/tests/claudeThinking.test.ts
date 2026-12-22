import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { claudeRejectsDisabledThinking, claudeClampsMaxEffort } from '@/lib/claudeThinking';
import PRICES from '@/lib/modelPricing.json';
import { VISION_CAPABLE_MODELS } from '@/lib/modelVision';

// Every row here is a LIVE MEASUREMENT against api.anthropic.com, not a reading
// of the docs. Date is the day the request was sent. `disabled` = what
// thinking:{type:'disabled'} returned; 400 means the model cannot turn thinking
// off and must be on the deny-list, 200 means it can and must NOT be.
const DISABLED_THINKING: Array<[string, 400 | 200, string]> = [
  ['claude-opus-5-6',   400, '2026-12-22'],
  ['claude-sonnet-5-6', 400, '2026-12-22'],
  ['claude-opus-5-5',   400, '2026-10-01'],
  ['claude-sonnet-5-5', 400, '2026-10-21'],
  ['claude-opus-5',     200, '2026-10-01'],
  ['claude-haiku-5-5',  200, '2026-10-21'],
  ['claude-opus-4-8',   200, '2026-10-01'],
  ['claude-opus-4-7',   200, '2026-10-01'],
  ['claude-sonnet-5',   200, '2026-10-01'],
];

test('the deny-list matches every live measurement of thinking:{disabled}', () => {
  const wrong: string[] = [];
  for (const [id, code, when] of DISABLED_THINKING) {
    const onList = claudeRejectsDisabledThinking(id);
    const shouldBe = code === 400;
    if (onList !== shouldBe) {
      wrong.push(`${id}: measured ${code} on ${when}, predicate says ${onList ? 'rejects' : 'accepts'}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('an unmeasured next generation is not assumed to reject disabled', () => {
  // The deny-list is deliberately NOT widened to /opus-5[-.]\d/: a model nobody
  // has sent a request to must not be guessed at in either direction. If 5.7
  // ships and really rejects `disabled`, this test is what has to be updated,
  // after the measurement — and the update is cheap on purpose.
  assert.equal(claudeRejectsDisabledThinking('claude-opus-5-7'), false);
  assert.equal(claudeRejectsDisabledThinking('claude-sonnet-5-7'), false);
});

test('Sonnet 5.6 keeps effort max; Sonnet 5 and 5.5 are still clamped', () => {
  // All three answered effort:'max' with 200 on 2026-12-22. Only 5.6 acts on
  // that measurement here — changing 5/5.5 alters a control on models in daily
  // use and is a separate step. This test pins which half was done.
  assert.equal(claudeClampsMaxEffort('claude-sonnet-5-6'), false);
  assert.equal(claudeClampsMaxEffort('claude-sonnet-5-5'), true);
  assert.equal(claudeClampsMaxEffort('claude-sonnet-5'), true);
  // Opus and Fable were never clamped — their top tier has always been 'max'.
  assert.equal(claudeClampsMaxEffort('claude-opus-5-6'), false);
  assert.equal(claudeClampsMaxEffort('claude-opus-5-5'), false);
  assert.equal(claudeClampsMaxEffort('claude-fable-5-2'), false);
});

test('both predicates survive the route tags a real id carries', () => {
  // Ids reach these functions with suffixes bolted on ('[1m]' for the long
  // context beta, the oauth/aistudio prefixes). A predicate that only matched
  // the bare id would quietly flip behaviour for a tagged one.
  assert.ok(claudeRejectsDisabledThinking('claude-opus-5-6[1m]'));
  assert.ok(claudeRejectsDisabledThinking('CLAUDE-OPUS-5-6'));
  assert.equal(claudeClampsMaxEffort('claude-sonnet-5-6[1m]'), false);
});

// ── Instruments: a model offered in the picker must be complete ──────────────
// A Claude id can be chosen in the UI and still be missing from the price table
// (every turn on it then vanishes from the cost statistics — the 16-model hole
// found 2026-11-09, where a null cost is indistinguishable from zero) or from
// the vision table (the model is treated as blind and images are withheld —
// found 2026-11-14 on haiku-4-5-20251001). Neither is visible from a turn that
// otherwise works, so both are pinned here rather than left to be noticed.
function claudeIdsOfferedInThePicker(): string[] {
  const src = readFileSync(
    path.join(process.cwd(), 'src/components/FamilyModelPicker.tsx'), 'utf8');
  // The Claude <select> is the one holding the fable ids; take option values
  // from the whole file and keep the claude-* ones. Reading the shipped values
  // rather than restating them is the point: a list typed here could agree with
  // itself forever while the picker drifted.
  const ids = [...src.matchAll(/<option value="(claude-[^"]+)"/g)].map(m => m[1]);
  assert.ok(ids.length >= 10, `expected the Claude picker to still be there, got ${ids.length}`);
  return ids;
}

test('every Claude model the picker offers has a price row', () => {
  const prices = PRICES as Record<string, unknown>;
  const missing = claudeIdsOfferedInThePicker().filter(id => !prices[id]);
  assert.deepEqual(missing, []);
});

test('every Claude model the picker offers is in the vision table', () => {
  const missing = claudeIdsOfferedInThePicker().filter(id => !VISION_CAPABLE_MODELS.has(id));
  assert.deepEqual(missing, []);
});

test('the 5.6 price rows carry the 0.05x cache-read multiplier', () => {
  // Read verbatim off the overview pages 2026-12-22. The multiplier is the
  // thing most likely to be "fixed" back to the standard 0.1x by someone
  // tidying up, so it is stated as a ratio, which is what the docs assert.
  // `as unknown as` because the JSON also holds `_README` and `_NOTE_*` string
  // keys alongside the price objects; the cast is to the shape of the rows only.
  const p = PRICES as unknown as Record<string, { input: number; cachedInput: number; output: number }>;
  for (const id of ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-sonnet-5-5']) {
    assert.equal(p[id].cachedInput, p[id].input * 0.05, `${id} cache read should be 5% of input`);
  }
  assert.equal(p['claude-opus-5-6'].input, 4);
  assert.equal(p['claude-opus-5-6'].output, 20);
  assert.equal(p['claude-sonnet-5-6'].input, 2);
  assert.equal(p['claude-sonnet-5-6'].output, 10);
});
