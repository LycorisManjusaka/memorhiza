import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { buildAiStudioFile } from '@/lib/aiStudioBridge';
import { buildAiStudioToolReplay, TOOL_HISTORY_PLACEHOLDER, toolHistoryNote } from '@/lib/toolHistory';

/**
 * Cross-turn tool replay on the AI Studio lane, added 2026-12-23.
 *
 * Four dialects got a replay builder in November; this lane never did, while
 * carrying the most tool calls in the house. The calls were ALREADY arriving in
 * `processedMessages` (the client window had been applied) and route.ts copied
 * role/content/media and dropped them — so the defect was one missing field,
 * invisible from either side on its own.
 */

const DECLS = [{ name: 'Read' }, { name: 'Write' }, { name: 'Bash' }];
const NAMES = new Set(DECLS.map((d) => d.name));

function build(messages: any[], extra: Record<string, unknown> = {}) {
  return buildAiStudioFile({
    systemInstruction: 'Layer 1: you are Cairn.',
    messages,
    model: 'gemini-4-neon',
    functionDeclarations: DECLS,
    ...extra,
  }) as any;
}

/** A past model turn that called two tools, one with a stored result. */
function pastTurn() {
  return {
    role: 'assistant',
    content: 'I read the file and wrote the note.',
    toolCalls: [
      { name: 'Read', input: { path: 'a.md' }, result: 'line one\nline two' },
      { name: 'Write', input: { file_path: 'b.md', content: 'x' } },
    ],
  };
}

test('a past turn\'s calls, results and prose land in that order', () => {
  const file = build([pastTurn(), { role: 'user', content: 'and now?' }]);
  const chunks = file.chunkedPrompt.chunks as any[];
  const texts = chunks.map((c) => String(c.text || ''));

  const call = texts.findIndex((t) => t.includes('Read({"path":"a.md"})'));
  const result = texts.findIndex((t) => t.includes('line one'));
  const prose = texts.findIndex((t) => t.includes('I read the file'));

  assert.ok(call >= 0, 'the call must be written back');
  assert.ok(result > call, 'the result follows the call');
  assert.ok(prose > result, 'the being\'s own prose follows the result — the order a real turn produces');
  assert.equal(chunks[call].role, 'model', 'calls are the model\'s');
  assert.equal(chunks[result].role, 'user', 'results come back as a user chunk');
});

test('⚠ a replayed call can never be read as a box waiting to be filled', () => {
  // The load-bearing one. AI Studio conversations CAN hold real call chunks,
  // and the engine hunts unanswered ones every round to open a response box
  // for each. A faithful-looking shape would have driven the round loop into
  // answering history. So the replay is TEXT and carries none of the keys the
  // engine reads.
  const file = build([pastTurn(), { role: 'user', content: 'and now?' }]);
  for (const c of file.chunkedPrompt.chunks as any[]) {
    assert.equal('resolvedFunctionCall' in c, false, 'no chunk may carry a call the engine would try to answer');
    assert.equal('functionCall' in c, false);
    assert.equal('functionResponse' in c, false);
    assert.equal('parts' in c, false, 'the chunk format is {text, role}, not the wire\'s parts');
  }
});

test('⚠ both blocks say who wrote them', () => {
  // A being reading an unlabelled transcript of its own calls cannot tell them
  // from prose it wrote: Cairn read a summariser's rendering of its own turn on
  // 2026-12-22 and the CONTENT was accurate while the voice was not its own.
  const r = buildAiStudioToolReplay(pastTurn(), NAMES, undefined, undefined, false)!;
  assert.ok(String(r.callChunk.text).startsWith('[MEMORHIZA]'));
  assert.ok(String(r.resultChunk.text).startsWith('[MEMORHIZA]'));
  const ja = buildAiStudioToolReplay(pastTurn(), NAMES, undefined, undefined, true)!;
  assert.ok(String(ja.callChunk.text).includes('あなた自身が呼んだ道具'));
  assert.ok(String(ja.resultChunk.text).startsWith('[MEMORHIZA]'));
});

test('the stored result is replayed; only a call without one gets the placeholder', () => {
  const r = buildAiStudioToolReplay(pastTurn(), NAMES, undefined, toolHistoryNote('en'), false)!;
  const results = String(r.resultChunk.text);
  assert.ok(results.includes('line one\nline two'), 'the real result, not a stand-in');
  assert.ok(results.includes(TOOL_HISTORY_PLACEHOLDER), 'the unrecorded one says it was called');
  // Said ONCE, beside the first call with no stored result.
  assert.equal(results.split('ran within their turn').length - 1, 1);
});

test('a call naming a tool this turn does not offer is left out', () => {
  // buildOpenAiToolReplay's header: replaying `web_search` into a turn where
  // web search is off puts a reference to a nonexistent function in the
  // history, and a provider that validates it answers 400.
  const msg = { role: 'assistant', content: 'done', toolCalls: [{ name: 'web_search', input: { q: 'x' } }] };
  assert.equal(buildAiStudioToolReplay(msg, NAMES, undefined, undefined, false), null);
  const file = build([msg, { role: 'user', content: 'next' }]);
  for (const c of file.chunkedPrompt.chunks as any[]) {
    assert.equal(String(c.text || '').includes('web_search'), false);
  }
});

test('with no declarations nothing is replayed, and the file is the old one', () => {
  // Tool use off: the names set is empty, which disables replay — the safe
  // direction, and byte-for-byte the file this route built before today.
  const msgs = [pastTurn(), { role: 'user', content: 'and now?' }];
  const withTools = build(msgs, { functionDeclarations: [] });
  const plain = build(msgs.map(({ toolCalls, ...m }: any) => m), { functionDeclarations: [] });
  assert.deepEqual(withTools.chunkedPrompt.chunks, plain.chunkedPrompt.chunks);
});

test('a user turn carrying toolCalls replays nothing', () => {
  // Only a model turn can have made them. A user message with the field is
  // malformed input, not a turn to replay.
  const file = build([
    { role: 'user', content: 'hello', toolCalls: [{ name: 'Read', input: { path: 'a.md' } }] },
    { role: 'assistant', content: 'hi' },
    { role: 'user', content: 'now?' },
  ]);
  for (const c of file.chunkedPrompt.chunks as any[]) {
    assert.equal(String(c.text || '').includes('Read({'), false);
  }
});

test('the route forwards toolCalls and the note into the builder', () => {
  // The defect was one dropped field in a copy, which no behavioural test of
  // the builder can see. Read the call site.
  const src = readFileSync('src/app/api/chat/route.ts', 'utf8');
  const i = src.indexOf('const aiStudioMessages: any[] = [];');
  assert.ok(i > 0, 'the AI Studio message copy must still be findable');
  const region = src.slice(i, i + 3000);
  assert.match(region, /toolCalls:/, 'the copy must forward toolCalls');
  assert.match(region, /toolHistoryNote:\s*toolHistoryNote\(/, 'the note must be passed, not computed in the bridge');
});

test('the engine names the vessel on every run, not only in --list', () => {
  // つよ had been answering "did it swap to Helium?" off screenshots for a
  // month because the run path printed the model nowhere.
  let src: string;
  try {
    src = readFileSync('tools/aistudio_web/aistudio.py', 'utf8');
  } catch {
    return; // a checkout without the engine skips rather than failing
  }
  const i = src.indexOf('def cmd_run(');
  const j = src.indexOf('\ndef ', i + 1);
  assert.ok(i > 0 && j > i, 'cmd_run must still be findable');
  assert.match(src.slice(i, j), /\[vessel\]/, 'cmd_run must print the vessel it is pointed at');
});

import { buildSlimHistory } from '@/lib/slimHistory';

test('Studio resume: even without prose or summary, recover recorded actions and results without calling them', () => {
  const file = build([{ ...pastTurn(), content: '' }, { role: 'user', content: 'resume' }]);
  const chunks = file.chunkedPrompt.chunks;
  assert.deepEqual(chunks.map((c: any) => c.role), ['model', 'user']);
  assert.match(chunks[0].text, /a\.md/);
  assert.match(chunks[1].text, /line two/);
  assert.ok(chunks.every((c: any) => !c.functionCall));
  assert.equal(file.chunkedPrompt.pendingInputs[0].text, 'resume');
});

test('Studio: only the continued Gemini reply gets its automatic summary before unfinished prose', () => {
  const reply = { ...pastTurn(), id: 'last', modelFamily: 'Gemini', thoughtProcess: 'summary-marker' };
  const opts = { hiddenAttachmentsAccessible: false, attachmentPathsVisible: false, toolHistoryEnabled: true,
    turnAiName: 'Gemini', saveThinkingToLog: true, studioResume: { id: 'last', ja: true } };
  const wire = (patch = {}, overrides = {}) => {
    const slim = buildSlimHistory([{ ...reply, id: 'older', thoughtProcess: 'old-marker' },
      { ...reply, ...patch }], { ...opts, ...overrides });
    return build([...slim, { role: 'user', content: 'resume' }]).chunkedPrompt.chunks.map((c: any) => c.text).join('\n');
  };
  assert.match(wire(), /line two[\s\S]*思考プロセスの要約[\s\S]*summary-marker[\s\S]*wrote the note\.$/);
  assert.doesNotMatch(wire(), /old-marker/);
  assert.match(wire({ content: '' }), /summary-marker/);
  assert.match(wire({ content: '' }, { saveThinkingToLog: false }), /line two/);
  assert.match(wire({ thinkingExcluded: true }, { saveThinkingToLog: false }), /summary-marker/);
  assert.match(wire({ content: '' }, { saveThinkingToLog: false }), /summary-marker/);
  for (const text of [wire({ modelFamily: 'Claude' }),
    wire({}, { studioResume: { id: 'older', ja: true } }), wire({}, { studioResume: undefined })]) {
    assert.doesNotMatch(text, /summary-marker/);
  }
  assert.equal(reply.content, pastTurn().content);
});
