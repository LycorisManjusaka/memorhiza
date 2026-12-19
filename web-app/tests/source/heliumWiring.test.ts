/**
 * Gemini Helium wiring (added 2026-12-19).
 *
 * Measured that day against the live API (ListModels + REST generateContent,
 * fc_probe/helium_senses.py and fc_probe/helium_senses_gemini-helium.json):
 *   - exists: in=1048576, out=65536, thinking=true, released 2026-12-18
 *   - thinkingLevel 'minimal' -> 200 with NO thoughtsTokenCount reported;
 *     'low' -> 200 (14 thought tokens); the new 'xhigh' -> 200 (27)
 *   - image: two PNGs carrying 4713 and 2856 -> both read back exactly
 *   - audio: the 2026-12-13 wav speaking 3249 -> '3249'
 *   - video: the 2026-12-13 mp4 showing 1197 then 8924 -> '1197, 8924'
 *   - function calling returns a functionCall part
 *   - total probe cost $0.0079
 *
 * This file mirrors hydrogenWiring.test.ts gate for gate, and gate 3 is the
 * one that differs: Hydrogen's load-bearing gate is that 'minimal' must be
 * clamped away, because without the clamp every turn 400s. Helium's is the
 * opposite — it accepts 'minimal', so it must NOT be in the clamp set, and the
 * gate below is what stops someone from "fixing" the apparent gap in a list
 * where its four Gemini 4 siblings all sit.
 *
 * ⚠ NOT measured on 2026-12-19: whether the AI Studio browser route's picker
 * offers this id. The 3001 serve held the Chromium profile all through the
 * attempt (ProcessSingleton), and the 12:00 wake was due, so the probe that
 * added six ids to AISTUDIO_CATALOG on 2026-12-12 could not be run. Helium is
 * therefore absent from that catalogue on purpose: an id the page may not be
 * able to select would be a sign pointing at a road that might not exist.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { resolvePrice } from '@/lib/modelPricing';
import { senseAccepts } from '@/lib/sensorModels';
import {
  VISION_CAPABLE_MODELS,
  AUDIO_CAPABLE_MODELS,
  VIDEO_CAPABLE_MODELS,
  resolveGeminiMinThinkingLevel,
} from '@/lib/modelVision';
import { AISTUDIO_CATALOG } from '@/lib/aiStudioBridge';

const read = (...p: string[]) => fs.readFileSync(path.join(process.cwd(), 'src', ...p), 'utf-8');
const picker = read('components', 'FamilyModelPicker.tsx');
const chatArea = read('components', 'ChatArea.tsx');
const ID = 'gemini-helium';
const ID4 = 'gemini-4-helium';

describe('Gemini Helium wiring', () => {
  it('1. is priced at the published rate — on BOTH id spellings, so neither vanishes from stats', () => {
    for (const id of [ID, ID4]) {
      const p = resolvePrice(id);
      assert.ok(p, `${id} has no price row (would be an invisible-zero hole)`);
      assert.equal(p!.input, 1.5);
      assert.equal(p!.output, 7.5);
      assert.equal(p!.cachedInput, 0.075);
    }
  });

  it('2. carries image, audio and video natively (bridges stay off)', () => {
    for (const id of [ID, ID4]) {
      assert.ok(VISION_CAPABLE_MODELS.has(id), `${id} missing from VISION_CAPABLE_MODELS`);
      assert.ok(AUDIO_CAPABLE_MODELS.has(id), `${id} missing from AUDIO_CAPABLE_MODELS`);
      assert.ok(VIDEO_CAPABLE_MODELS.has(id), `${id} missing from VIDEO_CAPABLE_MODELS`);
    }
  });

  it("3. keeps the true 'minimal' thinking level — measured 200, unlike its four Gemini 4 siblings", () => {
    assert.equal(resolveGeminiMinThinkingLevel(ID), 'minimal');
    assert.equal(resolveGeminiMinThinkingLevel(ID4), 'minimal');
    // The siblings are the contrast: if a later edit sweeps Helium into the
    // clamp set "for consistency", the two lines above fail and this one still
    // passes, which names what actually changed.
    assert.equal(resolveGeminiMinThinkingLevel('gemini-4-hydrogen'), 'low');
  });

  it('4. is offered in the Model tab picker and accepted by every sense seat', () => {
    assert.ok(picker.includes(`<option value="${ID}">`), 'FamilyModelPicker has no helium option');
    assert.equal(chatArea.split(`"${ID}"`).length - 1, 0, 'ChatArea must not carry its own copy of the id');
    for (const kind of ['eyes', 'ears', 'watcher'] as const) {
      assert.ok(senseAccepts(kind, 'Gemini', ID), `${kind} seat does not accept helium`);
    }
  });

  it('5. is NOT in the AI Studio catalogue — that route was never measured for this id', () => {
    const ids = AISTUDIO_CATALOG.map((m) => m.id);
    assert.ok(!ids.includes(ID), 'helium was added to AISTUDIO_CATALOG without the picker probe being run');
    assert.ok(!ids.includes(ID4));
  });
});
