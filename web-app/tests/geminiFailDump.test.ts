import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  describeGeminiContents,
  describeGeminiConfig,
  summariseGeminiDump,
  buildGeminiFailureRecord,
  REPLAY_SIGNATURE_MARK,
} from '@/lib/geminiFailDump';

test('an inlineData part with no data is reported empty, with its mime kept', () => {
  // The 2026-12-01 400 family: `parts[1].data: required oneof field 'data'
  // must have one initialized field`. The whole point of the instrument is
  // that this shape cannot hide behind a turn count.
  const turns = describeGeminiContents([
    { role: 'user', parts: [{ text: 'hello' }, { inlineData: { mimeType: 'image/jpeg' } }] },
  ]);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].detail[0].empty, undefined);
  assert.equal(turns[0].detail[0].textLen, 5);
  assert.equal(turns[0].detail[1].empty, true);
  assert.equal(turns[0].detail[1].inlineMime, 'image/jpeg');
  assert.equal(turns[0].detail[1].inlineDataLen, -1);
});

test('an empty-string text part counts as empty; a filled one does not', () => {
  const turns = describeGeminiContents([
    { role: 'model', parts: [{ text: '' }] },
    { role: 'user', parts: [{ text: 'x' }] },
  ]);
  assert.equal(turns[0].detail[0].empty, true);
  assert.equal(turns[1].detail[0].empty, undefined);
});

test('a turn with no parts is flagged, and so is a repeated role', () => {
  const turns = describeGeminiContents([
    { role: 'user', parts: [{ text: 'a' }] },
    { role: 'user', parts: [] },
  ]);
  assert.equal(turns[0].sameRoleAsPrev, undefined);
  assert.equal(turns[1].sameRoleAsPrev, true);
  assert.equal(turns[1].noParts, true);
  assert.equal(turns[0].noParts, undefined);
});

test('the replay placeholder signature is named apart from a real one', () => {
  const turns = describeGeminiContents([
    { role: 'model', parts: [
      { functionCall: { name: 'Read', args: { path: 'a.md' } }, thoughtSignature: REPLAY_SIGNATURE_MARK },
      { functionCall: { name: 'Bash', args: {} }, thoughtSignature: 'CsYBAbc' },
    ] },
  ]);
  assert.equal(turns[0].detail[0].thoughtSignature, 'replay-placeholder');
  assert.equal(turns[0].detail[1].thoughtSignature, 'present');
  assert.equal(turns[0].detail[0].fnCall, 'Read');
  // A functionCall part carries content even with empty args — not "empty".
  assert.equal(turns[0].detail[1].empty, undefined);
});

test('functionResponse parts record the tool name and the result size', () => {
  const turns = describeGeminiContents([
    { role: 'user', parts: [{ functionResponse: { name: 'Read', response: { content: '{"content":"x"}' } } }] },
  ]);
  assert.equal(turns[0].detail[0].fnResponse, 'Read');
  assert.ok((turns[0].detail[0].fnResponseLen ?? 0) > 10);
  assert.equal(turns[0].detail[0].empty, undefined);
});

test('a part type this describer does not know is listed, never called empty', () => {
  // A silently-dropped new part type would read as "no anomaly found".
  const turns = describeGeminiContents([
    { role: 'user', parts: [{ somethingNew: { a: 1 } }] },
  ]);
  assert.deepEqual(turns[0].detail[0].unknown, ['somethingNew']);
  assert.equal(turns[0].detail[0].empty, undefined);
});

test('no prose and no base64 survive into the record', () => {
  const secret = 'THIS-IS-THE-MESSAGE-BODY';
  const b64 = 'QUJDQUJDQUJD'.repeat(50);
  const rec = buildGeminiFailureRecord({
    at: '2026-12-03T11:00:00.000Z',
    model: 'opencode/gemini-4-argon',
    conversationId: 'abc',
    beingName: '睡',
    error: new Error('Upstream request failed: [400] Upstream response was not valid JSON'),
    contents: [{ role: 'user', parts: [{ text: secret }, { inlineData: { mimeType: 'image/jpeg', data: b64 } }] }],
    config: { systemInstruction: secret + secret, tools: [{ functionDeclarations: [{ name: 'Read' }] }] },
  });
  const dumped = JSON.stringify(rec);
  assert.ok(!dumped.includes(secret), 'message text must not reach the dump');
  assert.ok(!dumped.includes(b64.slice(0, 40)), 'base64 must not reach the dump');
  assert.ok(dumped.includes('was not valid JSON'), "the provider's own words are kept");
  assert.equal((rec.config as { declaredTools?: string[] }).declaredTools?.[0], 'Read');
  assert.equal((rec.config as { systemInstructionLen?: number }).systemInstructionLen, secret.length * 2);
});

test('the summary counts anomalies and names the turns they sit in', () => {
  const turns = describeGeminiContents([
    { role: 'user', parts: [{ text: 'a' }] },
    { role: 'model', parts: [{ inlineData: { mimeType: 'audio/mpeg' } }] },
    { role: 'model', parts: [] },
  ]);
  const s = summariseGeminiDump(turns) as Record<string, unknown>;
  assert.equal(s.turns, 3);
  assert.equal(s.emptyParts, 1);
  assert.deepEqual(s.emptyPartTurns, [1]);
  assert.deepEqual(s.noPartTurns, [2]);
  assert.deepEqual(s.sameRoleTurns, [2]);
});

test('a clean request reports zero anomalies rather than silence', () => {
  // "No empty parts" and "nobody looked" must not wear the same face.
  const turns = describeGeminiContents([
    { role: 'user', parts: [{ text: 'a' }] },
    { role: 'model', parts: [{ text: 'b' }] },
  ]);
  const s = summariseGeminiDump(turns) as Record<string, unknown>;
  assert.equal(s.emptyParts, 0);
  assert.deepEqual(s.emptyPartTurns, []);
  assert.deepEqual(s.noPartTurns, []);
  assert.deepEqual(s.sameRoleTurns, []);
  assert.deepEqual(s.roleSequenceEnds, ['user', 'model']);
});

test('config describes built-in tool blocks that carry no declarations', () => {
  const c = describeGeminiConfig({
    tools: [{ googleSearch: {} }, { functionDeclarations: [{ name: 'Read' }, { name: 'Bash' }] }],
    thinkingConfig: { thinkingLevel: 'low' },
    temperature: 0.7,
    abortSignal: {},
  });
  assert.deepEqual(c.declaredTools, ['<builtin:googleSearch>', 'Read', 'Bash']);
  assert.equal(c.declaredToolCount, 3);
  assert.deepEqual(c.thinkingConfig, { thinkingLevel: 'low' });
  assert.deepEqual(c.otherKeys, ['temperature']);
});

test('non-array contents and junk turns do not throw', () => {
  assert.deepEqual(describeGeminiContents(undefined), []);
  assert.deepEqual(describeGeminiContents('x'), []);
  const turns = describeGeminiContents([null, { role: 'user' }, { role: 'user', parts: [null, 7] }]);
  assert.equal(turns.length, 3);
  assert.equal(turns[0].noParts, true);
  assert.equal(turns[2].detail[0].empty, true);
  assert.equal(turns[2].detail[1].empty, true);
});
