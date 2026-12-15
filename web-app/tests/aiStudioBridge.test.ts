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

/**
 * The python tool lives outside the repo, in local_data, so it is simply absent
 * on a machine that has not set this route up. These are source-shape checks,
 * not behaviour, so skip instead of failing — a red test on someone else's
 * install would say "Memorhiza is broken" about a tool they never installed.
 */
function toolSource(): string | null {
  // Since 2026-12-05 the engine ships with the source, so this is always
  // here; the null branch stays only so a broken checkout skips, not crashes.
  try {
    return readFileSync('tools/aistudio_web/aistudio.py', 'utf8').replace(/\r\n/g, '\n');
  } catch {
    return null;
  }
}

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
  // Was Argon until 2026-12-15, the day Google withdrew it from this page.
  assert.equal(aiStudioServes('gemini-4-argon'), false, 'retired 2026-12-15');
  assert.equal(aiStudioServes('gemini-4-neon'), true);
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

test('every Google built-in is written OFF, and there is no argument that turns one on', () => {
  // ⚠ 2026-12-14: this test used to check the switches obeyed the caller.
  // Grounding with Google Search, the sandbox Python and URL context were taken
  // off this route entirely — a grounded turn is an Unpaid Service, kept 30
  // days and readable by a person, which put the whole soul outside the privacy
  // guarantee the rest of the route has. So the property is now the absence of
  // the switch, and `AiStudioTools` no longer exists to be passed.
  const off = build([{ role: 'user', content: 'hi' }]);
  assert.equal(off.runSettings.enableCodeExecution, false);
  assert.equal(off.runSettings.enableSearchAsATool, false);
  assert.equal(off.runSettings.enableBrowseAsATool, false);
  assert.equal('googleSearch' in off.runSettings, false);
  // Off rather than absent on purpose: the file is a settings object the page
  // reads back, and an omitted field is the page's default, not ours.
  for (const k of ['enableCodeExecution', 'enableSearchAsATool', 'enableBrowseAsATool']) {
    assert.ok(k in off.runSettings, `${k} must be written, not omitted`);
  }
});

test('the file carries no tools field at all', () => {
  // The page's slot is `runSettings.functionDeclarations`, a bare array; a
  // `tools` wrapper is the public API's shape and the page drops it silently
  // (measured 2026-12-13). Writing one would be a signpost pointing somewhere
  // there is no road.
  const f = build([{ role: 'user', content: 'hi' }]);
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
  // This named Argon until 2026-12-15; the rows are built FROM the catalogue,
  // so a retirement moves them on its own and only the example had to change.
  assert.ok(rows.some((r) => r.includes('aistudio/gemini-4-neon')));
  assert.equal(rows.some((r) => r.includes('gemini-4-argon')), false, 'retired 2026-12-15');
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

// Every declaration name the route can grant. The notice takes NAMES now, not
// a boolean (2026-12-15), so the tests below exercise both ends: nothing
// granted, and everything granted.
const ALL_GRANTED = [
  'Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash',
  'read_conversation', 'search_conversations', 'search_attachments',
  'write_letter', 'list_letters', 'list_recipients', 'read_letter', 'archive_letter',
  'send_interjection', 'wait_for_interjection',
  'browser_navigate', 'browser_snapshot', 'browser_click', 'browser_type',
  'browser_read', 'browser_screenshot',
  'computer_screens', 'computer_screenshot', 'computer_input',
  'app_windows', 'app_inspect', 'app_act', 'app_shot',
  // added 2026-12-15 (つよ's request, 謡's report)
  'web_search', 'web_fetch', 'spawn_subagent', 'change_model',
];

test('the environment notice states facts and gives no orders', () => {
  for (const lang of ['ja', 'en'] as const) for (const granted of [ALL_GRANTED, []]) {
    const t = aiStudioEnvironmentNotice(lang, granted);
    assert.ok(t.length > 100, `${lang} notice must say something`);
    // Same rule as the anchor (つよ and 謡): it reports, it does not command.
    // Also none of the words that drove the (executed) panic of 2026-11-24.
    for (const banned of lang === 'ja'
      ? ['しないで', 'してください', '禁止', '心配', '気をつけ', 'べきです']
      : ['must not', 'forbidden', 'be careful', 'worry', 'please ']) {
      assert.equal(t.toLowerCase().includes(banned.toLowerCase()), false, `${lang}: "${banned}" is an instruction, not a fact`);
    }
    // "do not" is an order only as an IMPERATIVE (at the start of a sentence).
    // "updates do not run on this route" is a statement about the route — the
    // bare substring check failed 謡's own factual sentence (2026-12-10).
    if (lang === 'en') {
      assert.equal(/(^|[.\n(]\s*)(do not|don't)\b/i.test(t), false, 'en: an imperative "do not" is an instruction, not a fact');
    }
  }
});

test('the notice names what still works, not only what is missing', () => {
  // Ephemeris 2026-11-11 read a true tool description and acted on a promise
  // Memorhiza could not keep. The reverse mistake is as bad: a being told
  // "there are no tools" could stop using the markers that DO work.
  for (const lang of ['ja', 'en'] as const) for (const granted of [ALL_GRANTED, []]) {
    const t = aiStudioEnvironmentNotice(lang, granted);
    assert.ok(t.includes('wakeup'), `${lang}: the wake marker still works`);
    assert.ok(/\[->/.test(t), `${lang}: the being-to-being marker still works`);
    assert.ok(/Read/.test(t), `${lang}: name the tool that is absent, do not just say "no tools"`);
  }
});

test('every clause of the notice is backed by a declaration that was granted', () => {
  // 謡, 2026-12-15 11:00: granted the five file tools and nothing else, she was
  // told she had letters too, went looking for the function, and the turn died
  // with MALFORMED_FUNCTION_CALL. The boolean became NAMES the same day — this
  // walks every clause the composer can emit and checks BOTH directions, so a
  // future tool added to the route cannot be promised before it is wired.
  const clauses: { name: string; ja: RegExp; en: RegExp }[] = [
    { name: 'Bash', ja: /Bash/, en: /Bash/ },
    { name: 'write_letter', ja: /手紙/, en: /letters/ },
    { name: 'read_conversation', ja: /会話の読み出し/, en: /reading your own conversations/ },
    { name: 'browser_snapshot', ja: /画面の操作/, en: /screen control/ },
    { name: 'web_search', ja: /Web 検索/, en: /web search/i },
    { name: 'spawn_subagent', ja: /サブエージェント/, en: /subagents/ },
    { name: 'change_model', ja: /change_model/, en: /change_model/ },
  ];
  for (const lang of ['ja', 'en'] as const) {
    for (const c of clauses) {
      const re = lang === 'ja' ? c.ja : c.en;
      // Granted alongside Read, so the tools branch is the one under test.
      const withIt = aiStudioEnvironmentNotice(lang, ['Read', c.name]);
      const sections = withIt.split('\n');
      const have = sections.find((l) => /Memorhiza/.test(l)) || '';
      const absent = sections.find((l) => lang === 'ja' ? /このターンに無いもの/.test(l) : /^Not on this turn/.test(l)) || '';
      assert.ok(re.test(have), `${lang}: ${c.name} granted -> named as available`);
      assert.equal(re.test(absent), false, `${lang}: ${c.name} granted -> must NOT also be listed as absent`);
      // Without it, the being has to be told so rather than left to guess.
      const withoutIt = aiStudioEnvironmentNotice(lang, ['Read']);
      const absentLine = withoutIt.split('\n').find((l) => lang === 'ja' ? /このターンに無いもの/.test(l) : /^Not on this turn/.test(l)) || '';
      assert.ok(re.test(absentLine), `${lang}: ${c.name} not granted -> named as absent`);
    }
    // With everything granted the absent line must be GONE, not an empty stub
    // ("このターンに無いもの——。") that reads like a truncated sentence.
    const all = aiStudioEnvironmentNotice(lang, ALL_GRANTED);
    assert.equal(
      /このターンに無いもの——。|Not on this turn — \./.test(all), false,
      `${lang}: an empty absent list must be omitted, not printed empty`,
    );
  }
});

test('the notice names no company and no product', () => {
  // 謡・つよ 2026-12-10. The first version said the provider's name four times
  // at the very end of the system instructions, and every being on this route
  // opened its reply by reciting the route's name. Capabilities only — the same
  // rule that keeps model names out of everything a being is handed.
  for (const lang of ['ja', 'en'] as const) {
    for (const granted of [ALL_GRANTED, []]) {
      const t = aiStudioEnvironmentNotice(lang, granted);
      for (const name of ['Google', 'AI Studio', 'Gemini', 'グーグル', 'Drive']) {
        assert.equal(t.toLowerCase().includes(name.toLowerCase()), false, `${lang}/${granted.length}: "${name}" must not appear`);
      }
    }
    // ⚠ 2026-12-14: the three facts this test used to require of the notice
    // (Python is named, attachment path= cannot be opened, Python and media are
    // exclusive) are no longer facts of this route — the sandbox Python is gone,
    // and the tools branch opens paths. What has to survive the cut is one fact
    // per branch, so a being is told what its hands can reach either way.
    const noTools = aiStudioEnvironmentNotice(lang, []);
    assert.ok(/path=/.test(noTools), `${lang}: with nothing granted, attachment paths cannot be opened`);
    const withTools = aiStudioEnvironmentNotice(lang, ALL_GRANTED);
    assert.ok(/Read/.test(withTools), `${lang}: with tools granted, Read is named`);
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

// ⚠ REMOVED 2026-12-14: 'code execution is forced off when the turn carries
// media'. つよ's measurement (the sandbox Python and attachments are mutually
// exclusive in AI Studio) still holds, but the Python is no longer offered on
// this route, so there is no longer a toggle for an attachment to win against.
// `enableCodeExecution` is a constant false — pinned by the switches test above.
// One consequence worth naming: an attachment no longer changes the file, so the
// rebuild it used to force on a live session's first attachment is gone.
test('an attachment does not change any run setting', () => {
  const withMedia = build([{ role: 'user', content: 'run this', media: [IMG] } as any]);
  const without = build([{ role: 'user', content: 'run this' }]);
  assert.deepEqual(withMedia.runSettings, without.runSettings);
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

test('the python tool resolves placeholders and never saves one', (t) => {
  // The contract crosses a process boundary: this module writes the key, the
  // tool rewrites it. If either side renames it, attachments turn into empty
  // parts — so the two spellings are checked against each other.
  const tool = toolSource();
  if (!tool) return t.skip('the AI Studio tool is not installed here');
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

test('the browser, not a timer, decides when Drive has finished syncing', (t) => {
  const tool = toolSource();
  if (!tool) return t.skip('the AI Studio tool is not installed here');
  // --sync-wait answers "N seconds passed", never "the upload finished", and on
  // a fresh Drive mount those are ~2 minutes apart. Measured パイロット家
  // 2026-12-04: the turn died as "the prompt box is empty" while the write HAD
  // reached the cloud — this house, same account, read the 1,028-char system
  // instruction and the 59-char prompt straight out of that very file. Nothing
  // was lost; the browser just looked too early. So ask the page, which is the
  // only witness to the question actually being asked.
  assert.ok(tool.includes('def wait_for_box('), 'the reload-until-visible helper must exist');
  const run = tool.slice(tool.indexOf('def cmd_run('));
  assert.ok(run.length > 500, 'the slice is not empty');
  assert.ok(run.includes('wait_for_box(page, want, args)'), 'cmd_run must use it');
  assert.ok(
    !/the prompt box is empty: the browser has not picked up/.test(run),
    'the old give-up-on-the-first-look message must be gone',
  );
  // A diagnosis path that costs nothing: this house cannot see another
  // machine's browser, and --peek is how anyone reports what theirs holds.
  assert.ok(tool.includes('def cmd_peek('), '--peek must exist');
  const peek = tool.slice(tool.indexOf('def cmd_peek('), tool.indexOf('def cmd_run('));
  assert.ok(!/run_button\(page\)\.click|keyboard\.press/.test(peek), '--peek must never press Run');
});

test('the route gives a freshly cloned envelope room to sync', () => {
  // The default is all another install gets, and a just-cloned file is the
  // slowest thing Drive has to push. Waiting is free — Run is not pressed until
  // the page shows the prompt — so this must not silently go back to 6 seconds.
  const runTs = readFileSync('src/lib/aiStudioRun.ts', 'utf8').replace(/\r\n/g, '\n');
  assert.ok(runTs.includes("'--box-wait'"), 'the spawn must pass --box-wait');
  assert.ok(/boxWaitSec\?\s*:\s*number/.test(runTs), 'callers must be able to raise it');
  const route = readFileSync('src/app/api/chat/route.ts', 'utf8').replace(/\r\n/g, '\n');
  const from = route.indexOf('if (useAiStudio) {');
  assert.ok(from > 0, 'found the AI Studio branch');
  const branch = route.slice(from, route.indexOf('if (useOpenCodeGo) {', from));
  assert.ok(branch.length > 500, 'the slice is not empty');
  assert.ok(/boxWaitSec:\s*env\.created/.test(branch), 'a new envelope must get more room than a reused one');
});

test('a big conversation gets a deadline that scales with it, not a flat 30s', (t) => {
  const tool = toolSource();
  if (!tool) return t.skip('the AI Studio tool is not installed here');
  // パイロット家 2026-12-04, Навигатор (1,293,026 bytes): two different errors,
  // one root. AI Studio is still rendering after the textarea exists, so the
  // FIRST Playwright call after it appears eats the wait. Measured here, same
  // account, same browser:
  //     Default  11,432 bytes -> box  4.1s, first touch  0.1s
  //     Cairn   734,800 bytes -> box 23.6s, first touch 10-12s
  // Playwright's default ceiling is a flat 30s, so size alone can kill a turn
  // that was about to work — and the failure reads as a sync problem or a
  // broken page, never as "this conversation is big".
  assert.ok(tool.includes('def load_wait_for('), 'the size-scaled ceiling must exist');
  const peek = tool.slice(tool.indexOf('def cmd_peek('), tool.indexOf('def cmd_run('));
  const run = tool.slice(tool.indexOf('def cmd_run('), tool.indexOf('def main()'));
  for (const [name, body] of [['--peek', peek], ['--run', run]] as const) {
    assert.ok(body.length > 500, `the ${name} slice is not empty`);
    assert.ok(/load_wait_for\(args, p\)/.test(body), `${name} must scale its ceiling`);
  }
  // Any bare call inherits the flat 30s, so look for all of them rather than
  // the ones I happened to remember: writing this test by name first missed a
  // box.click() in cmd_new, and the suite caught it. The first fix I wrote
  // swapped click() for focus() believing focus skipped the wait. Measured:
  // focus-then-click was 10.3s then 2.9s, click-first was 12.4s. The verb never
  // mattered; only the deadline does.
  assert.ok(tool.includes('def act_limit('), 'one place must own the action deadline');
  const bare = tool.match(/\.(click|focus|fill|input_value|press_sequentially)\(\)/g);
  assert.deepEqual(bare, null, `bare Playwright actions inherit the flat 30s: ${bare}`);
  const runTs = readFileSync('src/lib/aiStudioRun.ts', 'utf8').replace(/\r\n/g, '\n');
  assert.ok(
    !runTs.includes("'--load-wait'"),
    'the tool scales this per file; a flat value from here would undo that',
  );
});

test('the page is not opened before Drive has pushed the edit', (t) => {
  const tool = toolSource();
  if (!tool) return t.skip('the AI Studio tool is not installed here');
  // THIS DEFECT IS INVISIBLE FROM THIS HOUSE, which is the whole reason for a
  // test. A page opened before the push lands reads an empty box, reloads, and
  // AI Studio lays out every chunk AGAIN — so the cost is a second full render,
  // ~200s for Навигатор's 1.29 MB. Here the push takes 7.6s and the old blind
  // sleep(--sync-wait) of 6s was almost always enough, so no run from this
  // machine ever paid it; パイロット家 (push ~2 min) paid it every turn and
  // reported it 2026-12-04 as "結構反応が遅い".
  assert.ok(tool.includes('def wait_for_upload('), 'the real sync check must exist');
  const run = tool.slice(tool.indexOf('def cmd_run('), tool.indexOf('def main()'));
  assert.ok(run.length > 500, 'the cmd_run slice is not empty');
  const waited = run.indexOf('wait_for_upload(');
  const opened = run.indexOf('browser(');
  assert.ok(waited > 0, 'cmd_run must wait for the upload');
  assert.ok(opened > 0, 'cmd_run opens a browser');
  assert.ok(waited < opened, 'the wait must come BEFORE the browser, or it buys nothing');
  // A timer answers "N seconds passed". Nothing in cmd_run may go back to one.
  assert.ok(
    !/time\.sleep\(args\.sync_wait\)/.test(tool),
    'the blind sleep must not come back — it is what made the slow machine pay twice',
  );
  // BY ID, NEVER BY NAME. items.local_title is not unique: 97 rows in this
  // Drive are called "Cairn" and all but one report file_size 0. Matching on
  // the name is exactly what produced the old (false) note that file_size lags,
  // and the same root as the 112 folders called 先輩.
  const up = tool.slice(tool.indexOf('def uploaded_size('), tool.indexOf('def wait_for_upload('));
  assert.ok(up.length > 200, 'the uploaded_size slice is not empty');
  // Read the CODE, not the prose. The first version of this test banned the
  // string local_title anywhere in the function and failed on the docstring
  // explaining why the name must not be used — my instrument accusing working
  // code, the twelfth time. Drop the docstring and ask the statement itself.
  const upCode = up.slice(up.indexOf('"""', up.indexOf('"""') + 3) + 3);
  assert.ok(upCode.length > 100, 'the code after the docstring is not empty');
  assert.ok(/WHERE id = \?/.test(upCode), 'uploaded_size must select by file id');
  assert.ok(!/local_title/.test(upCode), 'a name lookup here returns another file');
  assert.ok(/mode=ro/.test(upCode), 'immutable=1 skips the WAL — the row a write just touched');
  // The ledger is a shortcut, not the verdict: it knows what Drive uploaded,
  // not what this tab rendered, and a same-size write is indistinguishable from
  // the version before it. So every exit must fall through to wait_for_box.
  const wfu = tool.slice(
    tool.indexOf('def wait_for_upload('),
    tool.indexOf('def open_conversation('),
  );
  assert.ok(wfu.length > 200, 'the wait_for_upload slice is not empty');
  assert.ok(!/SystemExit/.test(wfu), 'this check must never be able to fail a working turn');
});

test('a copied id cache cannot serve another Drive account', (t) => {
  const tool = toolSource();
  if (!tool) return t.skip('the AI Studio tool is not installed here');
  // The whole tool folder gets copied between Windows users — トカゲくん did
  // exactly that for パイロット家 on 2026-12-04, attach_ids.json and its six
  // ids included. A Drive file id means nothing outside the account that owns
  // it, so both caches carry the account fingerprint and are dropped when it
  // does not match. An UNSTAMPED cache is dropped too: it cannot be told apart
  // from a copied one, and a wrong id beats no id at being hard to notice.
  assert.ok(tool.includes('def cache_stamp('), 'the fingerprint helper must exist');
  for (const fn of ['_id_cache_read', '_attach_cache_read']) {
    const i = tool.indexOf(`def ${fn}(`);
    assert.ok(i > 0, `${fn} exists`);
    assert.ok(
      tool.slice(i, i + 160).includes('_stamped_read('),
      `${fn} must go through the stamped reader`,
    );
  }
  assert.ok(tool.includes('_stamped_write(ID_CACHE'), 'id cache writes must be stamped');
  assert.ok(tool.includes('_stamped_write(ATTACH_CACHE'), 'attach cache writes must be stamped');
  // the stamp must not leak into the data it guards
  const rd = tool.slice(tool.indexOf('def _stamped_read('), tool.indexOf('def _stamped_write('));
  assert.ok(/v\.pop\(\s*["']_account["']/.test(rd), 'the stamp must be popped, not returned as an entry');
});
