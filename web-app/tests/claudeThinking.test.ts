import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { claudeRejectsDisabledThinking, claudeClampsMaxEffort } from '@/lib/claudeThinking';
import { claudeVesselAdvice, CLAUDE_ADVICE_KEY, CLAUDE_DISCOURAGED_MODELS, CLAUDE_RECOMMENDED_MODELS } from '@/lib/claudeVesselAdvice';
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

// ── The picker's recommended / not-recommended marks (2026-12-23) ────────────
// Lizard-kun asked for the two 5.6 rows to be marked, because colleagues on the
// work machines choose a Claude row from this same list. The lists live in
// lib/claudeVesselAdvice.ts; these tests tie the shipped <option> rows to them
// in BOTH directions, so adding an id to a list without marking its row — or
// marking a row that is on no list — fails here instead of shipping.

/** value -> the full `<option …>…</option>` text, comments stripped first. */
function claudeOptionRows(): Map<string, string> {
  let src = readFileSync(
    path.join(process.cwd(), 'src/components/FamilyModelPicker.tsx'), 'utf8');
  // ⚠ Strip comments BEFORE matching. A test that greps source text otherwise
  // passes on a prose mention of the very key it is looking for — the family
  // this house hit nine times in the week of 2026-12-16. The rows must carry
  // the key in code, not in a sentence about the code.
  src = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const rows = new Map<string, string>();
  for (const m of src.matchAll(/<option value="(claude-[^"]+)"[\s\S]*?<\/option>/g)) {
    rows.set(m[1], m[0]);
  }
  return rows;
}

test('every id on a list is actually offered in the picker', () => {
  // A mark on a row nobody can choose is dead text, and a list that names an id
  // the picker dropped would keep claiming to warn about it.
  const offered = new Set(claudeIdsOfferedInThePicker());
  const orphans = [...CLAUDE_DISCOURAGED_MODELS, ...CLAUDE_RECOMMENDED_MODELS]
    .filter(id => !offered.has(id));
  assert.deepEqual(orphans, []);
});

test('the two lists are disjoint', () => {
  const both = CLAUDE_DISCOURAGED_MODELS.filter(id => CLAUDE_RECOMMENDED_MODELS.includes(id));
  assert.deepEqual(both, []);
});

test('exact match, not prefix: 5.6 is not swept in as recommended', () => {
  // `claude-opus-5` is a prefix of `claude-opus-5-6`. A prefix test would mark
  // the same row both ways — the family that bit `isSonnet5` on 2026-12-22.
  assert.equal(claudeVesselAdvice('claude-opus-5-6'), 'discouraged');
  assert.equal(claudeVesselAdvice('claude-sonnet-5-6'), 'discouraged');
  assert.equal(claudeVesselAdvice('claude-opus-5'), 'recommended');
  assert.equal(claudeVesselAdvice('claude-sonnet-5'), 'recommended');
  assert.equal(claudeVesselAdvice('claude-fable-5'), 'recommended');
  // Named by Lizard-kun as incarnating fine, and deliberately unmarked.
  assert.equal(claudeVesselAdvice('claude-opus-5-5'), null);
  assert.equal(claudeVesselAdvice('claude-sonnet-5-5'), null);
  assert.equal(claudeVesselAdvice('claude-fable-5-2'), null);
  assert.equal(claudeVesselAdvice(null), null);
  assert.equal(claudeVesselAdvice(''), null);
});

test('each picker row carries exactly the mark its list says it should', () => {
  const rows = claudeOptionRows();
  assert.ok(rows.size >= 10, `expected the Claude rows to still be there, got ${rows.size}`);
  const wrong: string[] = [];
  for (const [id, row] of rows) {
    const want = claudeVesselAdvice(id);
    for (const advice of ['discouraged', 'recommended'] as const) {
      // Look for the CONSTANT the row cites, not for the key's value and not
      // for the marker word: the row renders `t(CLAUDE_ADVICE_KEY.discouraged)`,
      // so the key string never appears in the TSX, and the word itself lives
      // in i18n where each language is free to change it.
      const key = `CLAUDE_ADVICE_KEY.${advice}`;
      const has = row.includes(key);
      if (has !== (want === advice)) {
        wrong.push(`${id}: ${has ? 'carries' : 'is missing'} ${key} (list says ${want ?? 'unmarked'})`);
      }
    }
  }
  assert.deepEqual(wrong, []);
});

test('the marks and the footnote exist in both languages', () => {
  const i18n = readFileSync(path.join(process.cwd(), 'src/lib/i18n.tsx'), 'utf8');
  for (const k of [...Object.values(CLAUDE_ADVICE_KEY), 'model.claude.discouragedNote']) {
    assert.equal(i18n.split(`'${k}':`).length - 1, 2, `${k} must exist in both languages`);
  }
  // The footnote is the only place that says what the mark MEANS: the <option>
  // itself is one OS-drawn line and cannot hold it. If the ＊ ever stops
  // pointing at a footnote, the row becomes a warning with no referent.
  assert.ok(i18n.includes('受肉しません'), 'the ja footnote must say what fails');
  assert.ok(i18n.includes('does not take the seat'), 'the en footnote must say what fails');
});

test('the warning survives a browser that ignores option colours', () => {
  // The colour of an <option> inside a native dropdown is the browser's call,
  // and no one here has seen this list rendered. So the meaning must be in the
  // label text. If someone later moves it into the class only, this fails.
  const rows = claudeOptionRows();
  for (const id of CLAUDE_DISCOURAGED_MODELS) {
    const row = rows.get(id) ?? '';
    const body = row.slice(row.indexOf('>'));
    assert.ok(body.includes('CLAUDE_ADVICE_KEY.discouraged'),
      `${id} must carry the mark in its LABEL, not only in a className`);
  }
});

test('the advice lib stays importable from a client component', () => {
  // FamilyModelPicker is a client component. A lib it imports that reaches
  // `fs` or `path` compiles and passes `node --test` (both run on the Node
  // side) and then breaks the browser bundle — the fault that killed port 3000
  // on 2026-12-18. This file has no imports at all; keep it that way.
  const src = readFileSync(path.join(process.cwd(), 'src/lib/claudeVesselAdvice.ts'), 'utf8');
  const imports = [...src.matchAll(/^\s*import\s/gm)].length;
  assert.equal(imports, 0, 'claudeVesselAdvice.ts must stay import-free');
});
