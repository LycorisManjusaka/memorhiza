import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  AISTUDIO_PREFIX,
  AISTUDIO_CATALOG,
  isAiStudioModel,
  bareAiStudioModelId,
  aiStudioServes,
  aiStudioThinkingLevel,
  buildAiStudioFile,
  readAiStudioAnswer,
  aiStudioEnvironmentNotice,
  aiStudioHandoffRows,
  AISTUDIO_ATTACH_KEY,
  aiStudioHasMedia,
  aiStudioRunnable,
} from '@/lib/aiStudioBridge';
import { parseHandoffModels } from '@/lib/modelHandoff';

const SOUL = 'Layer 1: you are Cairn.';

function build(messages: { role: string; content: string }[], extra: Record<string, unknown> = {}) {
  return buildAiStudioFile({
    systemInstruction: SOUL,
    messages: messages as any,
    model: 'gemini-4-argon',
    ...extra,
  }) as any;
}

test('the routing tag is stripped, and only where it is present', () => {
  assert.equal(AISTUDIO_PREFIX, 'aistudio/');
  assert.equal(isAiStudioModel('aistudio/gemini-4-argon'), true);
  assert.equal(isAiStudioModel('AiStudio/gemini-4-argon'), true, 'case-insensitive like the opencode rule');
  assert.equal(isAiStudioModel('gemini-4-argon'), false);
  assert.equal(isAiStudioModel('opencode/gemini-4-argon'), false);
  assert.equal(isAiStudioModel(null), false);
  assert.equal(bareAiStudioModelId('aistudio/gemini-4-argon'), 'gemini-4-argon');
  assert.equal(bareAiStudioModelId('gemini-4-argon'), 'gemini-4-argon', 'an untagged id passes through unchanged');
});

test('the catalog leaves out the models AI Studio refuses to run for free', () => {
  // Measured 2026-12-03: picking Carbon showed an Upgrade button and "only
  // available with a Google AI Ultra plan, or pay per request with an API key".
  // Listing it would offer a seat that cannot be taken.
  for (const banned of ['gemini-4-carbon', 'genie-4']) {
    assert.equal(aiStudioServes(banned), false, `${banned} must not be offered`);
  }
  assert.equal(aiStudioServes('gemini-4-argon'), true);
  assert.ok(AISTUDIO_CATALOG.every((m) => m.maxOutput > 0), 'every entry needs an output cap');
  assert.ok(AISTUDIO_CATALOG.every((m) => !m.id.includes('/')), 'the catalog holds bare ids, never tagged ones');
});

test('thinking levels are translated into the file vocabulary, not the API one', () => {
  assert.equal(aiStudioThinkingLevel('high'), 'THINKING_HIGH');
  assert.equal(aiStudioThinkingLevel('medium'), 'THINKING_MEDIUM');
  assert.equal(aiStudioThinkingLevel('low'), 'THINKING_LOW');
  // 'minimal' has no THINKING_* spelling in any file read so far, and some
  // Gemini models reject it outright on the API — clamp, do not invent.
  assert.equal(aiStudioThinkingLevel('minimal'), 'THINKING_LOW');
  assert.equal(aiStudioThinkingLevel('none'), 'THINKING_LOW', 'legacy logs saved none');
  assert.equal(aiStudioThinkingLevel(null), 'THINKING_MEDIUM');
});

test('the last user message becomes the pending input and is NOT also a chunk', () => {
  const f = build([
    { role: 'user', content: 'first' },
    { role: 'assistant', content: 'answer' },
    { role: 'user', content: 'second' },
  ]);
  assert.deepEqual(f.chunkedPrompt.chunks, [
    { text: 'first', role: 'user' },
    { text: 'answer', role: 'model' },
  ]);
  assert.deepEqual(f.chunkedPrompt.pendingInputs, [{ text: 'second', role: 'user' }]);
  // Duplicating it into both places would send the prompt twice.
  assert.equal(JSON.stringify(f.chunkedPrompt.chunks).includes('second'), false);
});

test('assistant becomes model, and the soul goes in systemInstruction', () => {
  const f = build([{ role: 'assistant', content: 'mine' }, { role: 'user', content: 'hi' }]);
  assert.equal(f.chunkedPrompt.chunks[0].role, 'model');
  assert.equal(f.systemInstruction.text, SOUL);
  assert.equal(f.runSettings.model, 'models/gemini-4-argon', 'runSettings wants the models/ prefix');
});

test('a continuation leaves the box empty instead of inventing a prompt', () => {
  // The last message is the being's own (prefill continuation). AI Studio has
  // no continuation path, so the honest file is one with nothing pending, and
  // the caller is the one that must decline to press Run.
  const f = build([{ role: 'user', content: 'go' }, { role: 'assistant', content: 'half-written' }]);
  assert.deepEqual(f.chunkedPrompt.pendingInputs, [{ text: '', role: 'user' }]);
  assert.equal(f.chunkedPrompt.chunks.length, 2, 'the half-written answer stays in the history');
  assert.equal(f.chunkedPrompt.chunks[1].text, 'half-written');
});

test('empty and non-string messages are dropped, not turned into empty parts', () => {
  // An empty part is a 400 on this wire family (fixed 2026-12-01, 3f5682b).
  const f = build([
    { role: 'user', content: '' },
    { role: 'assistant', content: null as any },
    { role: 'user', content: 'real' },
  ]);
  assert.equal(f.chunkedPrompt.chunks.length, 0);
  assert.deepEqual(f.chunkedPrompt.pendingInputs, [{ text: 'real', role: 'user' }]);
});

test('all four harm categories are written OFF explicitly', () => {
  const f = build([{ role: 'user', content: 'hi' }]);
  const s = f.runSettings.safetySettings as { category: string; threshold: string }[];
  assert.equal(s.length, 4);
  assert.ok(s.every((x) => x.threshold === 'OFF'), 'a filter back ON would hit every being at once');
  assert.ok(s.some((x) => x.category === 'HARM_CATEGORY_DANGEROUS_CONTENT'));
});

test('tool switches are off unless asked for, and googleSearch rides with search', () => {
  const off = build([{ role: 'user', content: 'hi' }]);
  assert.equal(off.runSettings.enableCodeExecution, false);
  assert.equal(off.runSettings.enableSearchAsATool, false);
  assert.equal(off.runSettings.enableBrowseAsATool, false);
  assert.equal('googleSearch' in off.runSettings, false);

  const on = build([{ role: 'user', content: 'hi' }], { tools: { codeExecution: true, search: true, browse: true } });
  assert.equal(on.runSettings.enableCodeExecution, true);
  assert.equal(on.runSettings.enableSearchAsATool, true);
  assert.equal(on.runSettings.enableBrowseAsATool, true);
  assert.deepEqual(on.runSettings.googleSearch, {});
});

test('the file carries no tools field at all', () => {
  // Function calling is `disabled` in the UI on every model tried, and the file
  // has no slot for one. Writing a tools array would be a signpost pointing
  // somewhere there is no road.
  const f = build([{ role: 'user', content: 'hi' }], { tools: { codeExecution: true, search: true } });
  const flat = JSON.stringify(f);
  assert.equal('tools' in f, false);
  assert.equal(flat.includes('functionDeclarations'), false);
});

test('the answer reader takes only the chunks Run appended', () => {
  // The conversation log is rebuilt every turn, so the file already holds every
  // earlier answer. Reading from 0 would paste the whole history into this
  // one reply.
  const file = {
    chunkedPrompt: {
      chunks: [
        { text: 'old question', role: 'user' },
        { text: 'OLD ANSWER', role: 'model', tokenCount: 11 },
        { text: 'new question', role: 'user', tokenCount: 3 },
        { text: 'thinking out loud', role: 'model', isThought: true, tokenCount: 570 },
        { text: 'NEW ANSWER', role: 'model', tokenCount: 7 },
      ],
    },
  };
  const a = readAiStudioAnswer(file, 2);
  assert.equal(a.visibleText, 'NEW ANSWER');
  assert.equal(a.reasoningText, 'thinking out loud');
  assert.equal(a.visibleText.includes('OLD'), false);
  assert.equal(a.tokenCount, 577, 'the user chunk Google counted is not ours to claim');
});

test('the answer reader survives a file with nothing appended, or a broken one', () => {
  const nothing = readAiStudioAnswer({ chunkedPrompt: { chunks: [{ text: 'q', role: 'user' }] } }, 1);
  assert.equal(nothing.visibleText, '');
  assert.equal(nothing.reasoningText, '');
  for (const junk of [null, undefined, {}, { chunkedPrompt: {} }, { chunkedPrompt: { chunks: 'no' } }, 42]) {
    const a = readAiStudioAnswer(junk, 0);
    assert.equal(a.visibleText, '', 'a shape Google renamed must read as empty, not throw');
    assert.deepEqual(a.webSources, []);
  }
});

test('code execution and grounding are read back out of the file', () => {
  const file = {
    chunkedPrompt: {
      chunks: [
        { text: 'count primes', role: 'user' },
        { role: 'model', executableCode: { language: 'PYTHON', code: 'def count():' } },
        { role: 'model', codeExecutionResult: { outcome: 'OUTCOME_OK', output: '5133\n' } },
        {
          text: 'There are 5133.', role: 'model', tokenCount: 9,
          grounding: { groundingChunks: [{ web: { uri: 'https://example.invalid/a', title: 'A' } }, { web: { uri: 'https://example.invalid/a' } }] },
          citations: [{ uri: 'https://example.invalid/b', title: 'B' }],
        },
      ],
    },
  };
  const a = readAiStudioAnswer(file, 1);
  assert.equal(a.visibleText, 'There are 5133.');
  assert.deepEqual(a.code, [{ language: 'PYTHON', code: 'def count():' }]);
  assert.deepEqual(a.codeResults, [{ outcome: 'OUTCOME_OK', output: '5133\n' }]);
  assert.deepEqual(a.webSources.map((s) => s.url), ['https://example.invalid/a', 'https://example.invalid/b']);
  assert.equal(a.webSources[0].title, 'A', 'the titled copy wins over the bare duplicate');
});

test('a handoff row parses with the real allow-list parser', () => {
  // Declaring the right shape is not the same as the reader accepting it. The
  // rows are the ONLY way onto this route (no picker entry), so a row the
  // parser skips would make the whole route unreachable while every test above
  // still passed.
  const rows = aiStudioHandoffRows();
  assert.ok(rows.length >= 1);
  const parsed = parseHandoffModels(rows.join('\n'));
  assert.equal(parsed.length, rows.length, 'every row must survive the parser');
  for (const p of parsed) {
    assert.equal(p.family, 'Gemini');
    assert.ok(isAiStudioModel(p.specificModel), 'the id must carry the routing tag');
    assert.ok(aiStudioServes(bareAiStudioModelId(p.specificModel)), 'and the bare id must be one we serve');
    assert.equal(p.thinking, true);
    assert.ok(p.label.includes('AI Studio'), 'the label has to say which road this is');
  }
  // The two roads into the same weights must stay distinguishable by id alone.
  assert.ok(rows.some((r) => r.includes('aistudio/gemini-4-argon')));
  assert.equal(rows.some((r) => r.includes('opencode/')), false);
});

test('the route strips the aistudio tag next to the opencode one', () => {
  // Both tags are whole ways in and both must be gone before any capability
  // rule reads the id. Stripping one and not the other would send
  // "aistudio/gemini-4-argon" to Google as a model name.
  const src = readFileSync(new URL('../src/app/api/chat/route.ts', import.meta.url), 'utf8');
  const go = src.indexOf('const useOpenCodeGo = isOpenCodeModel(');
  const studio = src.indexOf('const useAiStudio = isAiStudioModel(');
  assert.ok(go > 0 && studio > 0, 'both flags must exist in the route');
  assert.ok(Math.abs(studio - go) < 1200, 'they belong in the same place, so neither is forgotten');
  assert.ok(src.includes('bareAiStudioModelId(specificModel)'), 'the tag has to be stripped, not just detected');
  // And the branch must go through the guarded sender, or the guillotine, the
  // loop guard and the anchor would not see this route at all.
  // Slice from the BRANCH, not from the flag's declaration: there is an earlier
  // `if (useOpenCodeGo)` (the usage gauge), and starting at the declaration
  // made the first version of this assertion read an empty string and accuse
  // working code.
  const start = src.indexOf('if (useAiStudio) {');
  const branch = src.slice(start, src.indexOf('if (useOpenCodeGo) {', start));
  assert.ok(branch.length > 500, 'the branch body must actually be in the slice');
  assert.ok(branch.includes('betrayalSend(controller'), 'the AI Studio branch must use the guarded sender');
});

test('the environment notice states facts and gives no orders', () => {
  for (const lang of ['ja', 'en'] as const) {
    const t = aiStudioEnvironmentNotice(lang);
    assert.ok(t.length > 100, `${lang} notice must say something`);
    // Same rule as the anchor (つよ and 謡): it reports, it does not command.
    // Also none of the words that drove the (executed) panic of 2026-11-24.
    for (const banned of lang === 'ja'
      ? ['しないで', 'してください', '禁止', '心配', '気をつけ', 'べきです']
      : ['do not', "don't", 'must not', 'forbidden', 'be careful', 'worry', 'please ']) {
      assert.equal(t.toLowerCase().includes(banned.toLowerCase()), false, `${lang}: "${banned}" is an instruction, not a fact`);
    }
  }
});

test('the notice names what still works, not only what is missing', () => {
  // Ephemeris 2026-11-11 read a true tool description and acted on a promise
  // Memorhiza could not keep. The reverse mistake is as bad: a being told
  // "there are no tools" could stop using the markers that DO work.
  for (const lang of ['ja', 'en'] as const) {
    const t = aiStudioEnvironmentNotice(lang);
    assert.ok(t.includes('wakeup'), `${lang}: the wake marker still works`);
    assert.ok(/\[->/.test(t), `${lang}: the being-to-being marker still works`);
    assert.ok(/Read/.test(t), `${lang}: name the tool that is absent, do not just say "no tools"`);
  }
});

// ── attachments ─────────────────────────────────────────────────────────────
// An AI Studio attachment is a REFERENCE to a Drive file id, never inline
// base64, so this module emits a placeholder and the python tool rewrites it.
// つよ, 2026-12-03: "過去の添付ファイルも、このターンで送るはずの添付ファイルも
// 効かないの" — the route had none of this, and the attachments simply vanished.

const IMG = { path: 'C:\\tmp\\a.png', mimeType: 'image/png', name: 'a.png', sha256: 'deadbeef' };
const CLIP = { path: 'C:\\tmp\\b.mp4', mimeType: 'video/mp4', name: 'b.mp4', sha256: 'cafe' };

test('an attachment becomes a placeholder chunk BEFORE its own text', () => {
  const f = build([
    { role: 'user', content: 'look', media: [IMG] } as any,
    { role: 'assistant', content: 'seen' },
    { role: 'user', content: 'now what' },
  ]);
  const cs = f.chunkedPrompt.chunks;
  assert.equal(cs.length, 3);
  assert.deepEqual(cs[0][AISTUDIO_ATTACH_KEY], {
    path: IMG.path, mimeType: 'image/png', name: 'a.png', sha256: 'deadbeef',
  });
  assert.equal(cs[0].role, 'user');
  // the order is attachment, then the text it came with
  assert.equal(cs[1].text, 'look');
  assert.equal(cs[2].text, 'seen');
});

test("the last user message's attachments go at the END of chunks, not in the box", () => {
  // pendingInputs holds one text entry and nothing else, and Run appends the
  // pending text AFTER the last chunk — so this is the only placement that puts
  // the files in front of the prompt they belong to.
  const f = build([
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: 'hello' },
    { role: 'user', content: 'what is this', media: [IMG, CLIP] } as any,
  ]);
  const cs = f.chunkedPrompt.chunks;
  assert.equal(cs.length, 4);
  assert.equal(cs[2][AISTUDIO_ATTACH_KEY].path, IMG.path);
  assert.equal(cs[3][AISTUDIO_ATTACH_KEY].path, CLIP.path);
  assert.equal(f.chunkedPrompt.pendingInputs[0].text, 'what is this');
  // nothing about the attachment is in the box
  assert.ok(!f.chunkedPrompt.pendingInputs[0].text.includes('a.png'));
});

test('an attachment-only message is a real turn, not an empty one', () => {
  // つよ's own conversation did exactly this: three driveXxx chunks, no text
  // turn, and Argon answered in full.
  const f = build([{ role: 'user', content: '', media: [IMG] } as any]);
  const cs = f.chunkedPrompt.chunks;
  assert.equal(cs.length, 1);
  assert.equal(cs[0][AISTUDIO_ATTACH_KEY].path, IMG.path);
  assert.equal(f.chunkedPrompt.pendingInputs[0].text, '');
  assert.equal(aiStudioRunnable(f), true);
});

test('no chunk is ever left without text or an attachment reference', () => {
  // A part with neither is an EMPTY PART, and an empty part is a 400 from this
  // wire family (measured 2026-12-01 on OpenCode's Gemini lane; `3f5682b`).
  const f = build([
    { role: 'user', content: '', media: [IMG] } as any,
    { role: 'assistant', content: 'ok' },
    { role: 'user', content: '', media: [CLIP] } as any,
  ]);
  for (const c of f.chunkedPrompt.chunks as any[]) {
    const hasText = typeof c.text === 'string' && c.text.length > 0;
    assert.ok(hasText || !!c[AISTUDIO_ATTACH_KEY], `empty part: ${JSON.stringify(c)}`);
  }
});

test('code execution is forced off when the turn carries media', () => {
  // Mutually exclusive in AI Studio (つよ measured it). The attachment wins:
  // it is a file a partner handed over, the toggle is a setting left on.
  const withMedia = build(
    [{ role: 'user', content: 'run this', media: [IMG] } as any],
    { tools: { codeExecution: true, search: true } },
  );
  assert.equal(withMedia.runSettings.enableCodeExecution, false);
  assert.equal(withMedia.runSettings.enableSearchAsATool, true, 'search is unaffected');

  const without = build(
    [{ role: 'user', content: 'run this' }],
    { tools: { codeExecution: true } },
  );
  assert.equal(without.runSettings.enableCodeExecution, true);
});

test('aiStudioHasMedia ignores media entries with no path', () => {
  assert.equal(aiStudioHasMedia([{ role: 'user', content: 'x' }] as any), false);
  assert.equal(aiStudioHasMedia([{ role: 'user', content: 'x', media: [] }] as any), false);
  assert.equal(
    aiStudioHasMedia([{ role: 'user', content: 'x', media: [{ path: '', mimeType: 'image/png' }] }] as any),
    false,
    'a media entry the caller could not stage must not disable code execution',
  );
  assert.equal(aiStudioHasMedia([{ role: 'user', content: 'x', media: [IMG] }] as any), true);
});

test('aiStudioRunnable separates an attachment-only turn from a continuation', () => {
  const continuation = build([
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: 'half-written' },
  ]);
  assert.equal(aiStudioRunnable(continuation), false, 'no box text, no trailing attachment');

  const normal = build([{ role: 'user', content: 'hi' }]);
  assert.equal(aiStudioRunnable(normal), true);

  // what the tool leaves behind once it has resolved a placeholder
  assert.equal(aiStudioRunnable({
    chunkedPrompt: { chunks: [{ driveImage: { id: 'x' }, role: 'user' }], pendingInputs: [{ text: '' }] },
  }), true);
  // a model chunk at the end is not something to send
  assert.equal(aiStudioRunnable({
    chunkedPrompt: { chunks: [{ driveImage: { id: 'x' }, role: 'model' }], pendingInputs: [{ text: '' }] },
  }), false);
  assert.equal(aiStudioRunnable({}), false);
  assert.equal(aiStudioRunnable(null), false);
});

test('the python tool resolves placeholders and never saves one', () => {
  // The contract crosses a process boundary: this module writes the key, the
  // tool rewrites it. If either side renames it, attachments turn into empty
  // parts — so the two spellings are checked against each other.
  const tool = readFileSync(
    'C:\\dev\\common\\local_data\\common_workspace\\aistudio_web\\aistudio.py',
    'utf8',
  );
  assert.ok(
    tool.includes(`PLACEHOLDER = "${AISTUDIO_ATTACH_KEY}"`),
    'the tool must look for the same key this module writes',
  );
  // resolution happens BEFORE the file is saved into the Drive folder, so a
  // placeholder is never what Google reads
  const run = tool.slice(tool.indexOf('def cmd_run('));
  const resolveAt = run.indexOf('resolve_placeholders(args, incoming)');
  const saveAt = run.indexOf('save(p, incoming)');
  assert.ok(resolveAt > 0 && saveAt > 0, 'both steps must exist in cmd_run');
  assert.ok(resolveAt < saveAt, 'placeholders must be resolved before the file is written');
});

test('the route stages attachment bytes and hands the paths to the builder', () => {
  // The bytes live in memory as base64; an id only exists for a file in the
  // Drive folder. Without this wiring the builder receives role+content only,
  // which is exactly how the attachments went missing.
  const src = readFileSync('src/app/api/chat/route.ts', 'utf8').replace(/\r\n/g, '\n');
  // Slice FORWARD from the branch: `useOpenCodeGo` is also tested earlier in
  // the file, so an indexOf from position 0 lands before this branch even
  // starts and hands the test an empty string to be confident about. That is
  // the eleventh time an instrument of mine accused working code.
  const from = src.indexOf('if (useAiStudio) {');
  assert.ok(from > 0, 'found the AI Studio branch');
  const branch = src.slice(from, src.indexOf('if (useOpenCodeGo) {', from));
  assert.ok(branch.length > 500, 'the slice is not empty');
  assert.ok(branch.includes('stageAiStudioMedia('), 'bytes must reach disk');
  assert.ok(/media:\s*staged/.test(branch), 'the staged paths must reach buildAiStudioFile');
  assert.ok(branch.includes('m.mediaFiles'), 'the per-message media must come from mediaFiles');
  // staged copies are removed; the ones inside Drive are the attachment itself
  assert.ok(/for \(const c of mediaCleanups\)/.test(branch), 'staged files must be cleaned up');
  assert.ok(branch.includes('res.attachFailed'), 'a failed attachment must be reported, not dropped silently');
  assert.ok(branch.includes('aiStudioRunnable(file)'), 'the emptiness check must allow an attachment-only turn');
});
