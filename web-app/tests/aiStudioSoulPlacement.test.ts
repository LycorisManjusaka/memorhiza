import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  splitAiStudioSoul,
  aiStudioSoulInFirstMessage,
  aiStudioSoulPlacementNotice,
  buildAiStudioFile,
} from '@/lib/aiStudioBridge';
import { aiStudioSettingsKey } from '@/lib/aiStudioLive';

// Soul placement experiment (2026-12-08). Measured with filler: the same 180k
// characters cost 34-55 s of silent page per Run in the System box and 0.4 s as
// the first user chunk. These pin the shape; they do not claim the soul HOLDS
// as well from there — nobody has measured that yet.

const PROMPT = [
  '### 【絶対基底呪縛】',
  'binding body',
  '',
  'header line',
  '',
  '## Layer 1: The Core（中核）',
  'core',
  '## Layer 2: Team',
  'team',
  '## **Layer 5: The Signature**',
  'signature',
].join('\n');

test('split: everything before the first Layer 1 heading stays, the rest moves, nothing is lost', () => {
  const r = splitAiStudioSoul(PROMPT)!;
  assert.ok(r);
  assert.ok(r.system.startsWith('### 【絶対基底呪縛】'));
  assert.ok(r.system.endsWith('header line'));
  assert.ok(r.opening.startsWith('## Layer 1: The Core'));
  assert.ok(r.opening.endsWith('signature'));
  assert.ok(!r.system.includes('Layer 1'));
  // No character of the prompt disappears (only the whitespace at the seam).
  assert.equal((r.system + r.opening).replace(/\s/g, ''), PROMPT.replace(/\s/g, ''));
});

test('split: a prompt without a Layer 1 heading is left where it was', () => {
  assert.equal(splitAiStudioSoul('You are a helpful test bench.'), null);
  assert.equal(splitAiStudioSoul(''), null);
  // A mention in running text is not a heading.
  assert.equal(splitAiStudioSoul('the binding says Layer 1 is yours'), null);
});

test('split: the bold heading form (## **Layer 1: ...**) is a heading too', () => {
  const r = splitAiStudioSoul('binding\n\n## **Layer 1: The Core**\nx');
  assert.ok(r);
  assert.equal(r!.system, 'binding');
});

test('opt-in: true, or a list of folder names; anything else is off', () => {
  assert.equal(aiStudioSoulInFirstMessage({ aiStudioSoulInFirstMessage: true }, '先輩'), true);
  assert.equal(aiStudioSoulInFirstMessage({ aiStudioSoulInFirstMessage: ['先輩'] }, '先輩'), true);
  assert.equal(aiStudioSoulInFirstMessage({ aiStudioSoulInFirstMessage: ['先輩'] }, 'Cairn'), false);
  assert.equal(aiStudioSoulInFirstMessage({}, '先輩'), false);
  assert.equal(aiStudioSoulInFirstMessage(null, '先輩'), false);
  assert.equal(aiStudioSoulInFirstMessage({ aiStudioSoulInFirstMessage: 'yes' }, '先輩'), false);
});

test('file: the opening message is the first user chunk, ahead of the log; absent, the file is unchanged', () => {
  const messages = [
    { role: 'user', content: 'hello' },
    { role: 'assistant', content: 'hi' },
    { role: 'user', content: 'next' },
  ];
  const base: any = buildAiStudioFile({ systemInstruction: 'S', messages, model: 'gemini-4-argon' });
  const moved: any = buildAiStudioFile({ systemInstruction: 'S', openingMessage: 'SOUL', messages, model: 'gemini-4-argon' });
  assert.deepEqual(moved.chunkedPrompt.chunks[0], { text: 'SOUL', role: 'user' });
  assert.deepEqual(moved.chunkedPrompt.chunks.slice(1), base.chunkedPrompt.chunks);
  assert.deepEqual(moved.chunkedPrompt.pendingInputs, base.chunkedPrompt.pendingInputs);
  const empty: any = buildAiStudioFile({ systemInstruction: 'S', openingMessage: '', messages, model: 'gemini-4-argon' });
  assert.deepEqual(empty, base);
});

test('live session: a change of placement is a different settings key (forces a rebuild)', () => {
  const a = aiStudioSettingsKey({ model: 'gemini-4-argon' });
  const b = aiStudioSettingsKey({ model: 'gemini-4-argon', soulInFirstMessage: true });
  assert.notEqual(a, b);
});

test('notice: states a fact in both languages, no order and no ban', () => {
  for (const lang of ['ja', 'en'] as const) {
    const t = aiStudioSoulPlacementNotice(lang);
    assert.ok(t.length > 0);
    assert.ok(!/しないで|してはならない|禁ず|must not|do not|never/i.test(t));
  }
});

test('route: the split is opt-in, feeds the file and the live key, and the box keeps the notices', () => {
  const src = readFileSync('src/app/api/chat/route.ts', 'utf8');
  assert.match(src, /aiStudioSoulInFirstMessage\(await loadUserSettings\(\)/);
  assert.match(src, /openingMessage: soulSplit \? soulSplit\.opening : null/);
  assert.match(src, /soulInFirstMessage: !!soulSplit/);
  assert.match(src, /\[soulSplit\.system, aiStudioEnvironmentNotice\(envLang\), aiStudioSoulPlacementNotice\(envLang\)\]/);
});
