import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  EMPTY_ROUTE_MEMORY, routeOfModel, rememberModelChoice, recallFamilyModel, recallRouteModel, sanitizeRouteMemory,
} from '@/lib/routeMemory';
import { modelBelongsToFamily } from '@/lib/beingVessel';

// 2026-12-05, 津代: "remember the last choice of road, the same idea as the
// last model inside a family — picking Google AI Studio every time is a chore."

const yes = () => true;

test('the road is read off the model id', () => {
  assert.equal(routeOfModel('Gemini', 'gemini-4-argon'), 'google');
  assert.equal(routeOfModel('Gemini', 'opencode/gemini-4-argon'), 'opencode');
  assert.equal(routeOfModel('Gemini', 'aistudio/gemini-4-argon'), 'aistudio');
  assert.equal(routeOfModel('GLM', 'glm-5.3'), 'zai');
  assert.equal(routeOfModel('GLM', 'digitalocean/glm-5.2'), 'digitalocean');
  assert.equal(routeOfModel('GLM', 'opencode/glm-5.3'), 'opencode');
  assert.equal(routeOfModel('Cohere', 'command-a'), '', 'a single-road family has no road name');
});

test('a pick is remembered for the family AND for the road it was made on', () => {
  let m = EMPTY_ROUTE_MEMORY;
  m = rememberModelChoice(m, 'Gemini', 'gemini-4-hydrogen');
  m = rememberModelChoice(m, 'Gemini', 'aistudio/gemini-4-neon');
  // Switching TO the family lands on the last pick, road included — this is
  // the chore: without it the family default (the metered API) came back.
  assert.equal(recallFamilyModel(m, 'Gemini', yes), 'aistudio/gemini-4-neon');
  // Switching road inside the family comes back to that road's own last model.
  assert.equal(recallRouteModel(m, 'Gemini', 'google', yes), 'gemini-4-hydrogen');
  assert.equal(recallRouteModel(m, 'Gemini', 'aistudio', yes), 'aistudio/gemini-4-neon');
  assert.equal(recallRouteModel(m, 'Gemini', 'opencode', yes), null, 'a road never picked has nothing to return');
  assert.equal(recallFamilyModel(m, 'GLM', yes), null, 'another family is untouched');
  assert.deepEqual(EMPTY_ROUTE_MEMORY, { family: {}, route: {} }, 'remembering returns a new object');
});

test('a remembered road that is no longer usable is not landed on', () => {
  const m = rememberModelChoice(EMPTY_ROUTE_MEMORY, 'Gemini', 'aistudio/gemini-4-argon');
  // The caller's check: e.g. the browser profile was cleared, so the road is gone.
  const aiStudioGone = (id: string) => routeOfModel('Gemini', id) !== 'aistudio';
  assert.equal(recallFamilyModel(m, 'Gemini', aiStudioGone), null);
  assert.equal(recallRouteModel(m, 'Gemini', 'aistudio', aiStudioGone), null);
});

test('an entry filed under the wrong road is ignored, and odd storage is not trusted', () => {
  const bad = sanitizeRouteMemory({ family: { Gemini: 7, GLM: ' glm-5.3 ' }, route: { 'Gemini|google': 'aistudio/gemini-4-argon' }, extra: 1 });
  assert.deepEqual(bad.family, { GLM: 'glm-5.3' });
  // Filed as the Google road but the id is on AI Studio: picking "Google" must
  // not switch to a different road than the one picked.
  assert.equal(recallRouteModel(bad, 'Gemini', 'google', yes), null);
  assert.deepEqual(sanitizeRouteMemory(null), { family: {}, route: {} });
  assert.deepEqual(sanitizeRouteMemory('x'), { family: {}, route: {} });
  assert.deepEqual(sanitizeRouteMemory([]), { family: {}, route: {} });
  // nothing honest to record
  assert.equal(rememberModelChoice(EMPTY_ROUTE_MEMORY, 'Gemini', ''), EMPTY_ROUTE_MEMORY);
  assert.equal(rememberModelChoice(EMPTY_ROUTE_MEMORY, '', 'gemini-4-argon'), EMPTY_ROUTE_MEMORY);
});

test('a routing tag does not change which family a model belongs to', () => {
  // Until 2026-12-05 only Gemini passed (it matches by `includes`), and Gemini
  // was the only id the tag tests used. Every prefix-matched family failed: a
  // Go model was "not GLM" and, by elimination, a LOCAL model — so the family
  // switch never remembered it.
  for (const [id, fam] of [
    ['opencode/glm-5.3', 'GLM'], ['opencode/deepseek-v4.1-flash', 'DeepSeek'], ['opencode/qwen4-max', 'Qwen'],
    ['opencode/grok-4.7', 'Grok'], ['opencode/gpt-6.2-sol', 'ChatGPT'], ['opencode/minimax-m3', 'Minimax'],
    ['opencode/gemini-4-argon', 'Gemini'], ['aistudio/gemini-4-argon', 'Gemini'], ['digitalocean/glm-5.2', 'GLM'],
  ] as const) {
    assert.equal(modelBelongsToFamily(id, fam), true, `${id} is ${fam}`);
    assert.equal(modelBelongsToFamily(id, 'Local'), false, `${id} is not a local model`);
  }
  // controls: the tag does not make a model belong somewhere it does not
  assert.equal(modelBelongsToFamily('opencode/glm-5.3', 'Gemini'), false);
  assert.equal(modelBelongsToFamily('google/gemma-4-27b', 'Local'), true, 'a real local slug is still local');
});

test('a Codex pick survives leaving ChatGPT and returning, with its route tag intact', () => {
  const codex = 'codex/gpt-6.2-sol';
  const go = 'opencode/gpt-6.2-sol';
  let mem = rememberModelChoice(EMPTY_ROUTE_MEMORY, 'ChatGPT', go);
  mem = rememberModelChoice(mem, 'ChatGPT', codex);
  mem = rememberModelChoice(mem, 'Gemini', 'gemini-4-argon');
  const belongsToChatGPT = (id: string) => modelBelongsToFamily(id, 'ChatGPT');
  assert.equal(recallFamilyModel(mem, 'ChatGPT', belongsToChatGPT), codex);
  assert.equal(recallRouteModel(mem, 'ChatGPT', 'codex', belongsToChatGPT), codex);
  assert.equal(recallRouteModel(mem, 'ChatGPT', 'opencode', belongsToChatGPT), go);
  assert.equal(modelBelongsToFamily(codex, 'Local'), false);
  assert.equal(modelBelongsToFamily(codex, 'Gemini'), false);
});

test('only a pick made in the Model tab is recorded, and the family switch asks the memory', () => {
  const src = readFileSync('src/components/ChatArea.tsx', 'utf8').replace(/\r\n/g, '\n');
  // Exactly one recorder: the Model tab's picker. change_model, folder
  // defaults and the anchor/subagent seats set a model without a person
  // choosing a road, and none of them may become "the last choice".
  assert.equal((src.match(/recordModelChoice\(/g) || []).length, 1);
  assert.match(src, /setSpecificModel\(m\);[\s\S]{0,260}recordModelChoice\(localAiName, m\)/);
  // The landing passes the remembered pick, and checks the road is reachable.
  assert.match(src, /recallFamilyModel\(readRouteMemory\(\), newAiName/);
  assert.match(src, /reachable\.includes\(routeOfModel\(newAiName, m\)\)/);
  assert.match(src, /modelOnFamilySwitch\(newAiName, familyModels, undefined, lastPicked\)/);
});
