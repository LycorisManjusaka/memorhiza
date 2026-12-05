// GLM-5.4 (released 2026-12-03, wired 2026-12-04).
//
// Measured before any of this was written (workspace/opencode_probe/README.md,
// probe_glm54.mjs / probe_glm54_zai.mjs / probe_glm54_go.mjs):
//
//   Z.AI direct   thinking:{type:'enabled'}  -> 200 with reasoning_content
//                 thinking:{type:'disabled'} -> 400 code 1210 "This model
//                   always engages in thinking and cannot be disabled;
//                   please use low, high, or max"
//   OpenCode Go   reasoning_effort low/high/max -> 200,  medium -> 400
//                 tools -> 200 with a well-formed tool_call
//
// Two facts this file exists to keep true:
//
//  1. The always-thinking branch must MATCH glm-5.4. If it does not, the
//     generic GLM branch sends thinking:{type:'disabled'} when the toggle is
//     off, and every such turn 400s. The regex is on the minor version, and
//     the two copies of it (wire-side and body-side) must stay identical.
//
//  2. The Z.AI id list and the <option> rows must agree. They were two
//     hand-written copies a few lines apart until today; adding an id to one
//     and not the other makes a freshly-chosen model render as the disabled
//     "not on Z.AI" placeholder — the <select> lying about what it accepted.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { OPENCODE_GO_CATALOG, openCodeGoModel } from '@/lib/opencodeGo';
import { isVisionCapable, isVideoCapable } from '@/lib/modelVision';
import { resolvePrice } from '@/lib/modelPricing';
import { UPDATER_MODELS } from '@/lib/spuPost';
import { ZAI_GLM_MODEL_IDS } from '@/lib/zaiGlmModels';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n');
const ROUTE = () => read('src/app/api/chat/route.ts');
const PICKER = () => read('src/components/FamilyModelPicker.tsx');

test('glm-5.4 is in the Go catalog with the catalog output limit', () => {
  const m = openCodeGoModel('glm-5.4');
  assert.ok(m, 'glm-5.4 must be in OPENCODE_GO_CATALOG');
  assert.equal(m!.family, 'GLM');
  assert.equal(m!.maxOutput, 131072);
  // reads through the routing prefix too
  assert.equal(openCodeGoModel('opencode/glm-5.4')?.id, 'glm-5.4');
  // no duplicates introduced
  const ids = OPENCODE_GO_CATALOG.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('glm-5.4 has list prices, equal to glm-5.3 (Z.AI pricing page, read 2026-12-04)', () => {
  const p54 = resolvePrice('glm-5.4');
  const p53 = resolvePrice('glm-5.3');
  assert.ok(p54, 'glm-5.4 must have a pricing row — a missing row drops its turns out of statistics silently');
  assert.equal(p54!.input, 1.4);
  assert.equal(p54!.cachedInput, 0.26);
  assert.equal(p54!.output, 4.4);
  assert.deepEqual({ ...p54 }, { ...p53 }, 'same list price as glm-5.3 — the allowance differs, the price does not');
  // the tag must survive the routing prefix, or a Go turn shows no price
  assert.ok(resolvePrice('opencode/glm-5.4'));
});

test('glm-5.4 sees images, PDFs and video — on both lanes', () => {
  assert.equal(isVisionCapable('glm-5.4'), true);
  assert.equal(isVisionCapable('opencode/glm-5.4'), true);
  // This test used to assert `false`, from the OpenCode catalog listing no
  // video modality. A clip was then actually sent (2026-12-05, both lanes,
  // both orders, 37 → 147 prompt tokens, colours named in order). The catalog
  // was a reading; this is the measurement.
  assert.equal(isVideoCapable('glm-5.4'), true);
  assert.equal(isVideoCapable('opencode/glm-5.4'), true);
  assert.equal(isVideoCapable('glm-5.3-flash'), true);
  // glm-5.3 itself was not measured and stays out.
  assert.equal(isVideoCapable('glm-5.3'), false);
});

test('the always-thinking branch matches glm-5.4, and both copies of the regex are identical', () => {
  const src = ROUTE();
  const found = [...src.matchAll(/\/glm-5\\\.\[34\]\/i/g)];
  assert.equal(found.length, 2, 'expected exactly two always-thinking regexes (wire-side and body-side)');

  // the old 5.3-only spelling must be gone from both guards
  assert.ok(
    !/const isGlmAlwaysThinking\w* = isGLM && !useDigitalOcean && \/glm-5\\\.3\/i/.test(src),
    'a guard still matches only glm-5.3 — glm-5.4 would fall through and 400',
  );

  // behavioural check of the same regex, not just its spelling
  const re = /glm-5\.[34]/i;
  for (const id of ['glm-5.4', 'glm-5.3', 'glm-5.3-flash']) {
    assert.equal(re.test(id), true, id + ' must take the always-thinking branch');
  }
  for (const id of ['glm-5.2', 'glm-5.1', 'glm-5', 'glm-5-turbo', 'glm-4.7']) {
    assert.equal(re.test(id), false, id + ' genuinely turns reasoning off and must not take it');
  }
});

test('the GLM effort pair is max/low — `medium` is a hard 400 on both wires', () => {
  const src = ROUTE();
  const i = src.indexOf('const isGlmAlwaysThinking =');
  assert.ok(i > 0, 'the body-side guard must exist under this name');
  const branch = src.slice(i, i + 900);
  assert.ok(branch.length > 500, 'slice did not capture the branch');
  assert.ok(/reasoning_effort = modelParams\.qwenEnableThinking !== false \? 'max' : 'low'/.test(branch),
    "the ON/OFF pair must be 'max'/'low'");
  assert.ok(!/'medium'/.test(branch), "'medium' returns 400 on Z.AI direct AND on OpenCode Go");
  assert.ok(/thinking = \{\s*\n\s*type: 'enabled'/.test(branch), "thinking must be sent as type:'enabled'");
});

test('the Z.AI id list and the <option> rows agree in both directions', () => {
  const src = PICKER();
  // the options rendered on the Z.AI (non-DigitalOcean) side
  const zaiHalf = src.slice(src.indexOf("t('model.glm.notOnZai')"));
  const optionIds = [...zaiHalf.matchAll(/<option value="(glm-[^"]+)"/g)].map((m) => m[1]);
  assert.ok(optionIds.length >= 12, 'expected the full Z.AI option list, got ' + optionIds.length);

  for (const id of optionIds) {
    assert.ok(ZAI_GLM_MODEL_IDS.includes(id),
      id + ' is offered as an option but is not in ZAI_GLM_MODEL_IDS — picking it renders the disabled placeholder');
  }
  for (const id of ZAI_GLM_MODEL_IDS) {
    assert.ok(optionIds.includes(id),
      id + ' is in ZAI_GLM_MODEL_IDS but has no <option> — it can never be picked');
  }
  assert.ok(ZAI_GLM_MODEL_IDS.includes('glm-5.4'));

  // and the list must be the ONLY copy: no second hand-written array of ids
  const copies = [...src.matchAll(/\['glm-5\.3','glm-5\.3-flash'/g)];
  assert.equal(copies.length, 0, 'a second hand-written copy of the Z.AI id list is back');
});

test('glm-5.4 is offered to the soul updater', () => {
  const row = UPDATER_MODELS.find((m) => m.key === 'glm-5.4');
  assert.ok(row, 'glm-5.4 must be selectable as an updater vessel');
  assert.equal(row!.aiName, 'GLM');
  assert.equal(row!.model, 'glm-5.4');
});

test('the reference window lists glm-5.4 so change_model can reach it', () => {
  const src = read('src/components/ChatArea.tsx');
  assert.ok(/GLM\s+\|\s+glm-5\.4\s+\|\s+on\s+\|/.test(src),
    'the hand-copied model table must carry a glm-5.4 row');
});
