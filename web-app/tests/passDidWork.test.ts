import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { passDidWork } from '@/lib/runTurnForQueue';
import { sameVessel } from '@/lib/modelHandoff';

// 2026-12-01: a handoff pass that thought and called tools, but had not written
// any text yet, was dropped unsaved when its next request failed — twice in one
// turn. "No visible text" is not "did nothing".

test('a pass with tool calls and no text did work', () => {
  assert.equal(passDidWork({ content: '', toolCalls: [{ name: 'Bash' }] }, false), true);
});

test('a pass with only a thought did work', () => {
  assert.equal(passDidWork({ content: '', thoughtProcess: 'reading the job file' }, false), true);
});

test('an empty shell did not', () => {
  assert.equal(passDidWork({ content: '', thoughtProcess: '  ', toolCalls: [] }, false), false);
  assert.equal(passDidWork(null, false), false);
});

test('visible text still counts on its own', () => {
  assert.equal(passDidWork({ content: '' }, true), true);
});

test('the runner keeps a failed later pass that did work', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/lib/runTurnForQueue.ts'), 'utf8');
  // the failure-report branch asks the new question, not `sawOutput` alone
  assert.match(src, /saved && plan\.vessel && !didWork && !reportedFailure/);
  // and the later-pass branch saves before it returns
  const tail = src.slice(src.indexOf('if (didWork) {'));
  assert.match(tail.slice(0, 900), /saveMessages\(\[\.\.\.plan\.keep, kept\]/);
});

test('change_model compares against the row id, prefix included', () => {
  // the vessel as the route must report it once the prefix is back on
  assert.equal(sameVessel({ family: 'Gemini', specificModel: 'opencode/gemini-4-argon' }, { specificModel: 'opencode/gemini-4-argon' }), true);
  // the bare wire id is a different row (Google direct) — this is what the route used to pass
  assert.equal(sameVessel({ family: 'Gemini', specificModel: 'gemini-4-argon' }, { specificModel: 'opencode/gemini-4-argon' }), false);
  const route = fs.readFileSync(path.join(process.cwd(), 'src/app/api/chat/route.ts'), 'utf8');
  assert.match(route, /curSpecific: .*useOpenCodeGo \? OPENCODE_PREFIX \+ String\(specificModel \|\| ''\)/);
});
