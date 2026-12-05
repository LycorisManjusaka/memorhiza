// MiniMax-M4 (2026-12-05), on MiniMax's own API and on OpenCode Go.
//
// Measured that day (workspace/opencode_probe/probe_m4*.mjs), both lanes:
// 200 with no thinking field, a well-formed tool call, the mirrored half-green
// image 4/4, and temperature / top_p / top_k accepted. Thinking cannot be
// switched off (the docs: `thinking: disabled` or effort `none` is a 400), which
// is why the one thing this wiring must never do is send MiniMax a thinking flag.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isVisionCapable, isVideoCapable, isAudioCapable } from '@/lib/modelVision';
import { resolvePrice } from '@/lib/modelPricing';
import { openCodeGoModel, OPENCODE_PREFIX } from '@/lib/opencodeGo';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n');

test('M4 sees images and video on both lanes, and is not sent audio', () => {
  for (const id of ['MiniMax-M4', OPENCODE_PREFIX + 'minimax-m4']) {
    assert.equal(isVisionCapable(id), true, id);
    // Video measured 2026-12-05 on both lanes (two clips, both orders right).
    assert.equal(isVideoCapable(id), true, id);
    // Audio: the Go lane answers 200 to `input_audio` and the model says
    // "Unknown." — accepted and billed, not heard. Stays out.
    assert.equal(isAudioCapable(id), false, id);
  }
});

test('M4 is priced from the first-party page, the same row under either spelling', () => {
  for (const id of ['MiniMax-M4', 'minimax-m4', OPENCODE_PREFIX + 'minimax-m4']) {
    const p = resolvePrice(id);
    assert.ok(p, id + ' has no price row: its turns would vanish from statistics');
    assert.equal(p!.input, 0.8);
    assert.equal(p!.cachedInput, 0.05);
    assert.equal(p!.output, 3.1);
  }
});

test('the Go catalog carries M4 with the output limit MiniMax itself enforces', () => {
  // api.minimax.io: max_tokens 512000 -> 400 "does not support max tokens > 262144".
  assert.equal(openCodeGoModel('opencode/minimax-m4')?.maxOutput, 262144);
  assert.equal(openCodeGoModel('minimax-m4')?.family, 'Minimax');
});

test('M4 can be chosen and handed off to: the picker option and the reference row both exist', () => {
  // Case-sensitive on MiniMax's wire: capital M's, lowercase i, hyphen.
  assert.match(read('src/components/FamilyModelPicker.tsx'), /<option value="MiniMax-M4">/);
  assert.match(read('src/components/ChatArea.tsx'), /\nMiniMax  \| MiniMax-M4 +\| on  \| MiniMax M4\n/);
});

test('MiniMax is still sent no thinking switch — M4 answers 400 to "disabled"', () => {
  const route = read('src/app/api/chat/route.ts');
  // The families that DO get a thinking field are listed by name; MiniMax must
  // not be among the branches that write one.
  assert.doesNotMatch(route, /isMinimax[^\n]*thinking\s*[:=]\s*\{\s*type:\s*'disabled'/);
  assert.doesNotMatch(route, /if \(isMinimax[^\n]*\)\s*\{?\s*requestBody\.(thinking|reasoning_effort)/);
  // And the turn is reported as a thinking turn regardless of the toggle.
  assert.match(route, /isMinimax\s+\? true :/);
});
