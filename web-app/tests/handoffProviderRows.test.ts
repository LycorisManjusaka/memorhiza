// change_model and the provider: the same weights reached by two roads must be
// two different targets. The provider is the `opencode/` prefix of the id, and
// a handoff matches on the id alone — so nothing new is parsed. What these
// tests pin is that the reference window's rows really are usable rows, and
// that the two roads never collapse into one (ふわふわ, 2026-11-29).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  openCodeGoHandoffRows, openCodeGoModel, isOpenCodeModel, OPENCODE_GO_CATALOG,
} from '@/lib/opencodeGo';
import { parseHandoffModels, resolveHandoff, sameVessel } from '@/lib/modelHandoff';
import {
  UPDATER_MODELS, DEFAULT_UPDATER_MODEL_KEY, resolveSpuVessels,
  SUMMARY_MODELS, DEFAULT_SUMMARY_MODEL_KEY, SUMMARY_MIMO_MODEL, resolveSummaryModel,
} from '@/lib/spuPost';

test('every Go row in the reference window parses as an allow-list row', () => {
  const rows = openCodeGoHandoffRows();
  const parsed = parseHandoffModels(rows.join('\n'));
  assert.equal(parsed.length, rows.length);
  for (const m of parsed) {
    assert.ok(isOpenCodeModel(m.specificModel), m.specificModel);
    const go = openCodeGoModel(m.specificModel);
    assert.ok(go, `${m.specificModel} is not in the Go catalog`);
    // The family column is what the route branches on; it must be the catalog's.
    assert.equal(m.family, go!.family);
    assert.match(m.label, /OpenCode Go/);
  }
});

test('the window offers every Go model that has a picker, and not Claude', () => {
  const ids = parseHandoffModels(openCodeGoHandoffRows().join('\n')).map((m) => m.specificModel);
  const want = OPENCODE_GO_CATALOG.filter((m) => m.family !== 'Claude').map((m) => 'opencode/' + m.id);
  assert.deepEqual(ids, want);
  assert.ok(!ids.some((id) => /claude/.test(id)));
});

test('Google Argon and Go Argon are two targets, resolved separately', () => {
  const list = [
    'Gemini | gemini-4-argon | on | Gemini 4 Argon',
    'Gemini | opencode/gemini-4-argon | on | Gemini 4 Argon (OpenCode Go)',
  ].join('\n');
  const onGoogle = { family: 'Gemini', specificModel: 'gemini-4-argon' };
  const toGo = resolveHandoff(list, 'opencode/gemini-4-argon', onGoogle);
  assert.equal(toGo.kind, 'accept');
  assert.equal(toGo.kind === 'accept' && toGo.model.specificModel, 'opencode/gemini-4-argon');
  // Asking for the road you are already on is "already", not a switch.
  assert.equal(resolveHandoff(list, 'gemini-4-argon', onGoogle).kind, 'already');
  // And back again.
  const onGo = { family: 'Gemini', specificModel: 'opencode/gemini-4-argon' };
  assert.equal(resolveHandoff(list, 'gemini-4-argon', onGo).kind, 'accept');
  assert.equal(sameVessel(onGo, { specificModel: 'gemini-4-argon' }), false);
});

test('a list that grants only the Google road does not grant the Go road', () => {
  const r = resolveHandoff('Gemini | gemini-4-argon | on', 'opencode/gemini-4-argon',
    { family: 'Claude', specificModel: 'claude-opus-5' });
  assert.equal(r.kind, 'unknown');
});

test('the SPU shortlist offers the Go road without making it the default', () => {
  const go = UPDATER_MODELS.filter((m) => isOpenCodeModel(m.model));
  assert.ok(go.length >= 2);
  for (const m of go) {
    const entry = openCodeGoModel(m.model);
    assert.ok(entry, `${m.model} is not in the Go catalog`);
    assert.equal(m.aiName, entry!.family);
    assert.match(m.label, /OpenCode Go/);
  }
  assert.ok(!isOpenCodeModel(UPDATER_MODELS.find((m) => m.key === DEFAULT_UPDATER_MODEL_KEY)!.model));
  const v = resolveSpuVessels(
    { forceUpdaterModel: true, updaterModelKey: 'deepseek-v4-pro-opencode' },
    { aiName: 'Claude', specificModel: 'claude-opus-5' },
  );
  assert.deepEqual(v.update, { aiName: 'DeepSeek', specificModel: 'opencode/deepseek-v4-pro' });
});

// ── Layer 4: the summary writer's road to MiMo (トカゲくん, 2026-11-30) ──────
// DeepSeek's card was declined that day; Layers 1-3 could move to the Go plan,
// Layer 4 could not. These pin the two things that make the new shortlist safe:
// every Go entry it offers really exists over there, and a folder that saved the
// checkbox before the shortlist existed keeps the vessel it has been using.

test('the summary shortlist offers Go roads that exist, and defaults to metered', () => {
  const go = SUMMARY_MODELS.filter((m) => isOpenCodeModel(m.model));
  assert.ok(go.length >= 2);
  for (const m of go) {
    const entry = openCodeGoModel(m.model);
    assert.ok(entry, `${m.model} is not in the Go catalog`);
    assert.equal(m.aiName, entry!.family);
    assert.equal(m.aiName, 'MiMo');
    assert.match(m.label, /OpenCode Go/);
  }
  const def = SUMMARY_MODELS.find((m) => m.key === DEFAULT_SUMMARY_MODEL_KEY)!;
  assert.ok(!isOpenCodeModel(def.model));
  assert.equal(def.model, SUMMARY_MIMO_MODEL);
});

test('a folder saved before the shortlist keeps MiMo direct', () => {
  const convo = { aiName: 'Claude', specificModel: 'claude-opus-5' };
  // 先輩's folder: the boolean and nothing else.
  const old = resolveSpuVessels({ forceMimoForSummary: true }, convo);
  assert.deepEqual(old.summary, { aiName: 'MiMo', specificModel: SUMMARY_MIMO_MODEL });
  // An unknown key (hand-edited, or written by a newer install) falls back the
  // same way rather than pinning the call to a model that is not offered.
  const bogus = resolveSpuVessels({ forceMimoForSummary: true, summaryModelKey: 'mimo-v9' }, convo);
  assert.deepEqual(bogus.summary, { aiName: 'MiMo', specificModel: SUMMARY_MIMO_MODEL });
  assert.equal(resolveSummaryModel(undefined).key, DEFAULT_SUMMARY_MODEL_KEY);
});

test('the saved summary key picks the Go road, and only when the box is on', () => {
  const convo = { aiName: 'Claude', specificModel: 'claude-opus-5' };
  const onGo = resolveSpuVessels(
    { forceMimoForSummary: true, summaryModelKey: 'mimo-v2.6-pro-opencode' }, convo);
  assert.deepEqual(onGo.summary, { aiName: 'MiMo', specificModel: 'opencode/mimo-v2.6-pro' });
  const flash = resolveSpuVessels(
    { forceMimoForSummary: true, summaryModelKey: 'mimo-v2.6-flash-opencode' }, convo);
  assert.deepEqual(flash.summary, { aiName: 'MiMo', specificModel: 'opencode/mimo-v2.6-flash' });
  // Box off: the summary follows the update vessel, and the saved key is inert.
  const off = resolveSpuVessels({ summaryModelKey: 'mimo-v2.6-pro-opencode' }, convo);
  assert.deepEqual(off.summary, off.update);
  assert.deepEqual(off.summary, convo);
});
