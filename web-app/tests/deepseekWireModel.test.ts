// DeepSeek's rolling Flash pointer, and the dated build names trackers print.
//
// Measured 2026-12-15 (workspace/fc_probe/deepseek_1214.mjs), after
// "DeepSeek V4.1 Flash 1214" appeared on third-party trackers:
//   - GET /models returns the SAME two ids as in September, and the flash entry
//     now names the build itself:
//       "client_metadata":{"deepseek-harness":{"badge":{"text":"1214",...}}}
//   - 'deepseek-v4.1-flash-1214' and 'deepseek-flash-1214' both HARD 400, with
//     DeepSeek enumerating its own catalog in the error body:
//       "The supported API model names are deepseek-flash, deepseek-v4-pro"
//   - 'deepseek-flash' answers 200.
//   - The official price table is unchanged (see _NOTE_deepseek-flash).
//
// So the dated name is not a second route and the route did not change. What
// this file protects is the CONSEQUENCE: someone who copies the dated spelling
// off a tracker must reach the live model, and a conversation saved under that
// spelling must not silently fall out of the cost statistics or lose its eyes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deepseekWireModel, DEEPSEEK_FLASH } from '@/lib/deepseekModels';
import { resolvePrice } from '@/lib/modelPricing';
import { isVisionCapable } from '@/lib/modelVision';

/** The only two ids api.deepseek.com names in its own 400 body. */
const LIVE_IDS = ['deepseek-flash', 'deepseek-v4-pro'];

/** Spellings that 400 upstream and must be normalised, by build. */
const DATED_SPELLINGS = [
  'deepseek-v4.1-flash-1017',
  'deepseek-v4-1-flash-1017',
  'deepseek-flash-1017',
  'deepseek-v4.1-flash-1214',
  'deepseek-v4-1-flash-1214',
  'deepseek-flash-1214',
];

test('dated Flash spellings reach the live rolling pointer, not a 400', () => {
  for (const id of DATED_SPELLINGS) {
    assert.equal(
      deepseekWireModel(id),
      DEEPSEEK_FLASH,
      `${id} would be sent to api.deepseek.com as-is and hard 400`,
    );
  }
});

test('ids DeepSeek still accepts are passed through untouched', () => {
  // deepseek-chat / deepseek-reasoner are documented legacy aliases that the
  // API still answers; remapping them would hand the caller a different model
  // than the one they named. The two live ids must obviously survive too.
  for (const id of ['deepseek-chat', 'deepseek-reasoner', ...LIVE_IDS]) {
    assert.equal(deepseekWireModel(id), id, id + ' must not be rewritten');
  }
});

test('whatever the mapper rewrites, it rewrites to an id the API accepts', () => {
  // Family-level guard: the failure this catches is a future alias added with a
  // plausible-looking but unserved target (e.g. 'deepseek-v4.1-flash'), which
  // would turn one 400 into a different 400 while looking fixed.
  const everySpelling = [
    ...DATED_SPELLINGS,
    'deepseek-v4-flash-0731',
    'deepseek-v4-flash',
    'deepseek-v4-flash-vision-exp',
    'deepseek-v4-flash-vision',
    'deepseek-v4.1-flash',
    'deepseek-v4-1-flash',
  ];
  for (const id of everySpelling) {
    assert.ok(
      LIVE_IDS.includes(deepseekWireModel(id)),
      `${id} maps to ${deepseekWireModel(id)}, which api.deepseek.com does not serve`,
    );
  }
});

test('the live id is priced and sighted — that is what the mapper delivers', () => {
  const p = resolvePrice(DEEPSEEK_FLASH);
  assert.ok(p, 'deepseek-flash has no price row: its turns would vanish from statistics');
  // Off-peak Flash rates, re-verified against the official table on 2026-12-15.
  assert.equal(p!.input, 0.15);
  assert.equal(p!.cachedInput, 0.003);
  assert.equal(p!.output, 0.6);
  assert.equal(isVisionCapable(DEEPSEEK_FLASH), true);
});

test('⚠ dated and Go spellings have NO price row and NO eyes — recorded, not fixed', () => {
  // This test exists to record a real gap and keep it visible, not to bless it.
  // It was found on 2026-12-15 while adding the 1214 aliases: the October 1017
  // work remapped the WIRE but never touched the price table or the vision
  // allowlist, so a conversation stored under a dated spelling would both fall
  // out of the cost statistics (null price is indistinguishable from zero) and
  // lose its eyes (images detour through the Eyes bridge, silently).
  //
  // NOT fixed the same day, on purpose, because the blast radius was measured
  // first: across every log and backup in local_data, the saved `model` field
  // is 'deepseek-flash' 2822 times and a dated spelling ZERO times — the picker
  // only ever offers the two live ids, so reaching this needs someone to type
  // the dated name by hand. (The 32 grep hits for those spellings are all prose
  // in my own notes and reports, not model fields.)
  //
  // The proper fix is probably not adding ~9 rows per build here: it is making
  // resolvePrice/isVisionCapable normalise the id the way the wire does. That
  // touches normalizeId, which every family runs through, and 'deepseek-v4.1-
  // flash' means TWO different things (a retired direct-API spelling AND a live
  // OpenCode Go catalog id, measured sighted on that lane 2026-11-27), so it is
  // not a mechanical rename. Left for a turn that can measure it.
  //
  // WHEN THAT FIX LANDS, THIS TEST SHOULD FAIL. Delete it then — do not relax it.
  for (const id of [...DATED_SPELLINGS, 'deepseek-v4.1-flash', 'deepseek-v4-flash-vision']) {
    assert.equal(resolvePrice(id), null, id + ' now HAS a price row — see the note above');
  }
  for (const id of DATED_SPELLINGS) {
    assert.equal(isVisionCapable(id), false, id + ' now HAS eyes — see the note above');
  }
});
