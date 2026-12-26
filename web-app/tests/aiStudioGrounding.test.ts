// What Google searched or read inside an AI Studio turn must land in the
// turn's tool history. Shapes below are the ones measured on real conversation
// files on 2026-12-05 (key names verbatim; the text is made up).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  readAiStudioAnswer,
  readAiStudioGrounding,
  aiStudioToolRecords,
  aiStudioCodeRecords,
  AISTUDIO_CODE_WHERE,
  aiStudioGroundingNotice,
  unwrapGoogleRedirect,
  isGroundingRedirect,
  applyResolvedSources,
} from '@/lib/aiStudioBridge';
import { resolveGroundingRedirects } from '@/lib/aiStudioRun';
import { normaliseToolCall, attachToolResult } from '@/lib/turnEvents';
import { recordToolResult } from '@/lib/toolResultRecord';
import { buildOpenAiToolReplay } from '@/lib/toolHistory';

const REDIR_1 = 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/AAAA';
const REDIR_2 = 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/BBBB';
const wrap = (u: string) => 'https://www.google.com/url?sa=E&q=' + encodeURIComponent(u);

// Japanese on purpose: `index` is a UTF-8 BYTE offset, and only non-ASCII text
// can tell that from a character offset.
const LINE_1 = '一行目は石の話（出典あり）';
const LINE_2 = '二行目は峠の話';
const TEXT = `${LINE_1}。\n${LINE_2}。\n終わり`;
const byteEnd = (upTo: string) => Buffer.byteLength(TEXT.slice(0, TEXT.indexOf(upTo) + upTo.length), 'utf8');

const searchChunk = {
  role: 'model',
  text: TEXT,
  grounding: {
    corroborationSegments: [
      { index: byteEnd(LINE_1), uri: wrap(REDIR_1), footnoteNumber: 1 },
      { index: byteEnd(LINE_2), uri: wrap(REDIR_1), footnoteNumber: 1 },
      { index: byteEnd(LINE_2), uri: wrap(REDIR_2), footnoteNumber: 2 },
    ],
    webSearchQueries: ['cairn stones'],
    groundingSources: [
      { referenceNumber: 1, uri: wrap(REDIR_1), title: 'example.org' },
      { referenceNumber: 2, uri: wrap(REDIR_2), title: 'example.net' },
    ],
  },
};

const browseChunk = {
  role: 'model',
  text: 'The page says hello.\nDone',
  grounding: {
    corroborationSegments: [{ index: 'The page says hello'.length, uri: wrap('https://example.com/page'), footnoteNumber: 1 }],
    groundingSources: [{ referenceNumber: 1, uri: wrap('https://example.com/page'), title: 'A page - Example' }],
  },
};

test('the outer google.com/url wrapper is removed, anything else is left alone', () => {
  assert.equal(unwrapGoogleRedirect(wrap(REDIR_1)), REDIR_1);
  assert.equal(unwrapGoogleRedirect('https://example.com/url?q=https://x.test'), 'https://example.com/url?q=https://x.test');
  assert.equal(unwrapGoogleRedirect('not a url'), 'not a url');
  // A wrapper around a non-http target is not unwrapped into something clickable.
  assert.equal(unwrapGoogleRedirect('https://www.google.com/url?q=javascript:alert(1)'), 'https://www.google.com/url?q=javascript:alert(1)');
});

test('search grounding: queries, numbered sources, and passages cut at BYTE offsets', () => {
  const g = readAiStudioGrounding(searchChunk)!;
  assert.deepEqual(g.queries, ['cairn stones']);
  assert.deepEqual(g.sources, [
    { number: 1, url: REDIR_1, title: 'example.org' },
    { number: 2, url: REDIR_2, title: 'example.net' },
  ]);
  // Read as character offsets these would land mid-line or past the end.
  assert.deepEqual(g.passages, [
    { number: 1, text: LINE_1 },
    { number: 1, text: LINE_2 },
    { number: 2, text: LINE_2 },
  ]);
  for (const p of g.passages) assert.ok(!p.text.includes('�'), 'no broken character recorded');
});

test('a byte index inside a multi-byte character does not record a broken character', () => {
  const g = readAiStudioGrounding({
    text: TEXT,
    grounding: { corroborationSegments: [{ index: 4, uri: wrap(REDIR_1), footnoteNumber: 1 }], groundingSources: [{ referenceNumber: 1, uri: wrap(REDIR_1), title: 't' }] },
  })!;
  assert.deepEqual(g.passages, [{ number: 1, text: '一' }]);
});

test('no grounding, or an empty one, reads as null — never as an empty search', () => {
  assert.equal(readAiStudioGrounding({ text: 'x' }), null);
  assert.equal(readAiStudioGrounding({ text: 'x', grounding: {} }), null);
  assert.deepEqual(aiStudioToolRecords([]), []);
  assert.equal(aiStudioGroundingNotice('ja', []), null);
});

test('readAiStudioAnswer carries grounding, and the sources panel finally gets the real shape', () => {
  const a = readAiStudioAnswer({ chunkedPrompt: { chunks: [{ role: 'user', text: 'q' }, searchChunk, browseChunk] } }, 1);
  assert.equal(a.grounding.length, 2);
  // Before 2026-12-05 this list was always empty: the reader looked under
  // `groundingChunks[].web`, a key the files never had.
  assert.deepEqual(a.webSources.map((s) => s.url), [REDIR_1, REDIR_2, 'https://example.com/page']);
});

test('search becomes web_search with the query as input; URL context becomes web_fetch with the url', () => {
  const a = readAiStudioAnswer({ chunkedPrompt: { chunks: [searchChunk, browseChunk] } }, 0);
  const recs = aiStudioToolRecords(a.grounding);
  assert.deepEqual(recs.map((r) => [r.name, r.input]), [
    ['web_search', { query: 'cairn stones' }],
    ['web_fetch', { url: 'https://example.com/page' }],
  ]);
  assert.match(recs[0].result, /\[1\] example\.org — /);
  assert.ok(recs[0].result.includes(`[2] ${LINE_2}`));
  assert.match(recs[1].result, /Title: A page - Example/);
  assert.ok(recs[1].result.includes('- The page says hello'));
  // The record must not pass for a transcript of the pages.
  for (const r of recs) assert.match(r.result, /page contents were not kept/i);
});

test('several queries: one call each, the merged source list once, on the last', () => {
  const g = { ...readAiStudioGrounding(searchChunk)!, queries: ['a', 'b', 'c'] };
  const recs = aiStudioToolRecords([g]);
  assert.deepEqual(recs.map((r) => r.input.query), ['a', 'b', 'c']);
  assert.equal(recs.filter((r) => r.result.includes('Sources:')).length, 1);
  assert.ok(recs[2].result.includes('Sources:'));
});

test('the record text states facts only — no instruction to the reader', () => {
  const a = readAiStudioAnswer({ chunkedPrompt: { chunks: [searchChunk, browseChunk] } }, 0);
  for (const r of aiStudioToolRecords(a.grounding)) {
    assert.doesNotMatch(r.result, /\b(do not|don't|must|should|never|please)\b/i);
  }
});

test('end to end: the events the route emits become a saved call WITH a result, and replay on another vessel shows it', () => {
  const a = readAiStudioAnswer({ chunkedPrompt: { chunks: [searchChunk] } }, 0);
  const toolCalls: Array<Record<string, unknown>> = [];
  for (const rec of aiStudioToolRecords(a.grounding)) {
    const call = normaliseToolCall({ type: 'tool_call', call: { name: rec.name, input: rec.input, at: 1 } } as any, 0);
    toolCalls.push(call!);
    assert.equal(attachToolResult(toolCalls, { type: 'tool_result', name: rec.name, result: recordToolResult(rec.result, []) } as any), true);
  }
  assert.equal(toolCalls.length, 1);
  assert.ok(String(toolCalls[0].result).includes('example.org'), 'the saved call holds what came back, not a placeholder');

  const replay = buildOpenAiToolReplay({ id: 'm1', toolCalls }, 'the reply', new Set(['web_search', 'web_fetch']));
  assert.ok(replay, 'a vessel with web tools replays it');
  const wire = JSON.stringify(replay);
  assert.ok(wire.includes('cairn stones'));
  assert.ok(wire.includes('example.org'));
  // The honest limit: a turn whose web tools are off cannot name the call.
  assert.equal(buildOpenAiToolReplay({ id: 'm1', toolCalls }, 'the reply', new Set(['Read'])), null);
});

test('the administrator notice names the queries and counts the sources, without listing URLs', () => {
  const a = readAiStudioAnswer({ chunkedPrompt: { chunks: [searchChunk, browseChunk] } }, 0);
  const ja = aiStudioGroundingNotice('ja', a.grounding)!;
  const en = aiStudioGroundingNotice('en', a.grounding)!;
  for (const n of [ja, en]) {
    assert.ok(n.includes('「cairn stones」'));
    assert.ok(n.includes('web_search'));
    // The URLs belong to the source chips and the tool history. A 22-source
    // turn once made this notice 2,458 characters long (measured 2026-12-05).
    assert.equal(/https?:\/\//.test(n), false);
  }
  assert.ok(ja.includes('Google 検索'));
});

test('only the exact grounding redirect is ever asked', () => {
  assert.equal(isGroundingRedirect(REDIR_1), true);
  assert.equal(isGroundingRedirect('http://vertexaisearch.cloud.google.com/grounding-api-redirect/A'), false);
  assert.equal(isGroundingRedirect('https://vertexaisearch.cloud.google.com/other/A'), false);
  assert.equal(isGroundingRedirect('https://vertexaisearch.cloud.google.com.evil.test/grounding-api-redirect/A'), false);
  assert.equal(isGroundingRedirect('https://example.com/page'), false);
});

test('redirects resolve without being followed; a failure keeps the redirect URL', async () => {
  const asked: Array<{ url: string; init: any }> = [];
  const fake = (async (url: string, init: any) => {
    asked.push({ url, init });
    if (url === REDIR_1) return { status: 302, headers: new Headers({ location: 'https://real.example/a' }) };
    if (url === REDIR_2) throw new Error('timeout');
    return { status: 200, headers: new Headers() };
  }) as unknown as typeof fetch;
  const resolved = await resolveGroundingRedirects([REDIR_1, REDIR_2, REDIR_1, 'https://example.com/page'], isGroundingRedirect, 50, fake);
  assert.deepEqual([...resolved], [[REDIR_1, 'https://real.example/a']]);
  assert.deepEqual(asked.map((a) => a.url).sort(), [REDIR_1, REDIR_2], 'each redirect once; the plain URL never fetched');
  for (const a of asked) { assert.equal(a.init.redirect, 'manual'); assert.equal(a.init.method, 'HEAD'); }

  const g = applyResolvedSources([readAiStudioGrounding(searchChunk)!], resolved);
  assert.deepEqual(g[0].sources.map((s) => s.url), ['https://real.example/a', REDIR_2]);
});

test('a Location that is not http(s) is refused', async () => {
  const fake = (async () => ({ status: 302, headers: new Headers({ location: 'javascript:alert(1)' }) })) as unknown as typeof fetch;
  assert.equal((await resolveGroundingRedirects([REDIR_1], isGroundingRedirect, 50, fake)).size, 0);
});

test('route.ts: the AI Studio branch records the calls before the text and resolves the redirects', () => {
  const src = readFileSync('src/app/api/chat/route.ts', 'utf8').replace(/\r\n/g, '\n');
  const start = src.indexOf('const answer = readAiStudioAnswer(');
  assert.ok(start > 0);
  // Slice to the turn's structural end, not a fixed byte count — a fixed
  // 4,000-char window broke when three lines of honest `arrived` accounting
  // were added above and pushed `aiStudioGroundingNotice` past the byte cap.
  const end = src.indexOf('controller.enqueue(`data: [DONE]\\n\\n`);', start);
  assert.ok(end > start, 'the AI Studio turn must end with a [DONE] frame');
  const branch = src.slice(start, end);
  const iResolve = branch.indexOf('resolveGroundingRedirects(');
  const iCall = branch.indexOf('aiStudioToolRecords(answer.grounding)');
  assert.ok(branch.includes('aiStudioCodeRecords(answer.code, answer.codeResults)'), 'the sandbox Python is recorded in the same loop');
  const iResult = branch.indexOf('await emitToolResult(enqueue, rec.name, rec.result)');
  const iText = branch.indexOf("enqueue({ type: 'text', content: answer.visibleText })");
  assert.ok(iResolve > 0 && iCall > iResolve, 'addresses are resolved before they are recorded');
  assert.ok(iResult > iCall && iText > iResult, 'call and result are announced before the text');
  assert.ok(branch.includes('aiStudioGroundingNotice('));
});

// ── Python in Google's sandbox (code execution) ────────────────────────────
// Chunk shape measured on a real conversation file, 2026-12-08: two
// executableCode chunks, each followed by its codeExecutionResult chunk.
const codeChunks = [
  { role: 'model', text: 'thinking', isThought: true },
  { role: 'model', executableCode: { language: 'PYTHON', code: 'print(7*13*19)' } },
  { role: 'model', codeExecutionResult: { outcome: 'OUTCOME_OK', output: '1729\n' } },
  { role: 'model', executableCode: { language: 'PYTHON', code: 'print("second")' } },
  { role: 'model', codeExecutionResult: { outcome: 'OUTCOME_OK', output: 'second\n' } },
  { role: 'model', text: 'the answer is 1729' },
];

test('sandbox Python: one record per block, paired with its own result, and it says where it ran', () => {
  const a = readAiStudioAnswer({ chunkedPrompt: { chunks: codeChunks } }, 0);
  const recs = aiStudioCodeRecords(a.code, a.codeResults);
  assert.equal(recs.length, 2);
  assert.ok(recs[0].input.command.includes('print(7*13*19)'));
  assert.ok(recs[0].result.includes('1729') && !recs[0].result.includes('second'));
  assert.ok(recs[1].result.includes('second'));
  for (const r of recs) {
    assert.equal(r.name, 'Bash');
    // The name alone would claim this machine's shell. Both halves correct it.
    assert.ok(r.input.command.split('\n')[0].includes(AISTUDIO_CODE_WHERE));
    assert.ok(r.result.split('\n')[0].includes(AISTUDIO_CODE_WHERE));
    assert.doesNotMatch(r.result, /\b(do not|don't|must|should|never|please)\b/i);
  }
});

test('sandbox Python: a block with no result says so and borrows nothing', () => {
  const recs = aiStudioCodeRecords([{ language: 'PYTHON', code: 'a' }, { language: 'PYTHON', code: 'b' }], [{ outcome: 'OUTCOME_OK', output: 'only-one' }]);
  assert.ok(recs[0].result.includes('only-one'));
  assert.ok(recs[1].result.includes('holds no result'));
  assert.equal(recs[1].result.includes('only-one'), false);
});

test('sandbox Python: saved with its result, replayed on a vessel that has Bash, dropped on one that does not', () => {
  const a = readAiStudioAnswer({ chunkedPrompt: { chunks: codeChunks } }, 0);
  const toolCalls: Array<Record<string, unknown>> = [];
  for (const rec of aiStudioCodeRecords(a.code, a.codeResults)) {
    toolCalls.push(normaliseToolCall({ type: 'tool_call', call: { name: rec.name, input: rec.input, at: 1 } } as any, 0)!);
    assert.equal(attachToolResult(toolCalls, { type: 'tool_result', name: rec.name, result: recordToolResult(rec.result, []) } as any), true);
  }
  assert.ok(String(toolCalls[0].result).includes('1729'));
  assert.ok(String(toolCalls[1].result).includes('second'), 'the second result landed on the second call');
  const wire = JSON.stringify(buildOpenAiToolReplay({ id: 'm1', toolCalls }, 'the reply', new Set(['Bash'])));
  assert.ok(wire.includes('1729') && wire.includes('print(7*13*19)'));
  assert.equal(buildOpenAiToolReplay({ id: 'm1', toolCalls }, 'the reply', new Set(['Read'])), null);
});
