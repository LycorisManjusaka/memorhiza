import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { geminiToolRoundTurns } from '../src/lib/geminiToolRound';

const fr = (n: string) => ({ functionResponse: { name: 'Read', response: { report: n } } });
const media = (m: string) => ({ inlineData: { mimeType: m, data: 'AAAA' } });

test('function responses and media never share a user turn', () => {
  const turns = geminiToolRoundTurns([fr('a'), fr('b')], [media('audio/mpeg'), media('audio/mpeg')]);
  assert.equal(turns.length, 2);
  assert.ok(turns[0].parts.every((p) => p.functionResponse), 'first turn is responses only');
  assert.ok(turns[1].parts.every((p) => !p.functionResponse), 'second turn carries no response');
  assert.equal(turns[1].parts.length, 2);
  for (const t of turns) {
    const hasFr = t.parts.some((p) => p.functionResponse);
    const hasMedia = t.parts.some((p) => p.inlineData);
    assert.ok(!(hasFr && hasMedia), 'the mixed shape is the one OpenCode Go refused');
  }
});

test('a round without media stays one turn, unchanged', () => {
  const turns = geminiToolRoundTurns([fr('a')], []);
  assert.deepEqual(turns, [{ role: 'user', parts: [fr('a')] }]);
});

test('an interjection follows the media, in the second turn', () => {
  const turns = geminiToolRoundTurns([fr('a')], [media('image/png')], [{ text: 'partner says hi' }]);
  assert.equal(turns.length, 2);
  assert.deepEqual(turns[1].parts, [media('image/png'), { text: 'partner says hi' }]);
  const textOnly = geminiToolRoundTurns([fr('a')], [], [{ text: 'hi' }]);
  assert.equal(textOnly.length, 2);
  assert.deepEqual(textOnly[0].parts, [fr('a')]);
});

test('order of responses and of media is preserved', () => {
  const turns = geminiToolRoundTurns([fr('1'), fr('2'), fr('3')], [media('a/1'), media('a/2')]);
  assert.deepEqual(turns[0].parts.map((p) => p.functionResponse.response.report), ['1', '2', '3']);
  assert.deepEqual(turns[1].parts.map((p) => p.inlineData.mimeType), ['a/1', 'a/2']);
});

test('the request never ends without a user turn', () => {
  const turns = geminiToolRoundTurns([], []);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].role, 'user');
});

test('both Gemini tool loops build the round through the helper', () => {
  const route = fs.readFileSync(path.join(process.cwd(), 'src/app/api/chat/route.ts'), 'utf8');
  const sub = fs.readFileSync(path.join(process.cwd(), 'src/lib/subagent.ts'), 'utf8');
  assert.ok(route.includes('geminiToolRoundTurns(fnRespParts, extraInlineParts, injectParts)'));
  assert.ok(!route.includes('parts: [...fnRespParts, ...extraInlineParts, ...injectParts]'));
  assert.ok(sub.includes('geminiToolRoundTurns(respParts, inlineParts)'));
  assert.ok(!sub.includes('parts: [...respParts, ...inlineParts]'));
});
