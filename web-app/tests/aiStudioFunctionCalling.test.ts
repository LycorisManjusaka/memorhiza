// Memorhiza's own tools on the Google AI Studio route (つよ, 2026-12-13).
//
// The way OUT is the file: declarations in `runSettings.functionDeclarations`
// are enough to make the model call. The way BACK is a click in the page that
// asked. What this file pins is the data half of that and the wiring, not the
// browser — the browser half is measured by hand (workspace/fc_probe).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  aiStudioEnvironmentNotice,
  buildAiStudioFile,
  readAiStudioFunctionCalls,
} from '../src/lib/aiStudioBridge';
import {
  geminiFileToolDeclarations,
  geminiConversationToolDeclarations,
  geminiLetterToolDeclarations,
} from '../src/lib/geminiToolDeclarations';
import { aiStudioSettingsKey } from '../src/lib/aiStudioLive';
import { aiStudioMediaCarrier, aiStudioDroppedCallNotice, aiStudioResultsMessage, type AiStudioCarryKind } from '../src/lib/aiStudioMediaHandoff';
import { mergeAiStudioRoundResults, describeAiStudioRoundFailure } from '../src/lib/aiStudioRoundResults';
import { turnInputFromLog } from '../src/lib/turnInputFromLog';
import { buildTurnRequestBody } from '../src/lib/turnRequestBody';

const src = (p: string) => readFileSync(`src/${p}`, 'utf8');

test('declarations go in as a BARE array under runSettings, not the API wrapper', () => {
  const decls = geminiFileToolDeclarations({
    I: { toolWriteDesc: 'w', toolEditDesc: 'e', toolGlobDesc: 'g', toolGrepDesc: 'r', toolBashDesc: 'b' },
    readDescription: 'read it',
    pathDesc: 'a path',
  });
  const file: any = buildAiStudioFile({
    systemInstruction: 's',
    messages: [{ role: 'user', content: 'hi' }],
    model: 'gemini-4-argon',
    functionDeclarations: decls,
  });
  // Measured shape: the array itself. Written as `tools: [{functionDeclarations}]`
  // the page dropped the whole field on its next save.
  assert.ok(Array.isArray(file.runSettings.functionDeclarations));
  assert.equal(file.runSettings.functionDeclarations.length, decls.length);
  assert.equal(file.runSettings.tools, undefined);
  assert.deepEqual(
    file.runSettings.functionDeclarations.map((d: any) => d.name),
    ['Read', 'Write', 'Edit', 'Glob', 'Grep'],
  );
});

// ⚠ 2026-12-14: these two used to check that the built-ins went off only when
// the house's own declarations were present — the page could not hold both, so
// the caller chose. The built-ins are now off on this route unconditionally
// (privacy: a grounded turn is an Unpaid Service, kept 30 days, readable by a
// person). The thing worth pinning is no longer "the switch works" but "there
// is no switch": there must be no way to build a file for this route with any
// of Google's three turned on, including with no declarations at all.
test('no file built for this route can carry any Google built-in', () => {
  for (const decls of [
    undefined,
    [],
    [{ name: 'Read', description: 'd', parameters: { type: 'OBJECT', properties: {} } }],
  ]) {
    const file: any = buildAiStudioFile({
      systemInstruction: 's',
      messages: [{ role: 'user', content: 'hi' }],
      model: 'gemini-4-argon',
      ...(decls === undefined ? {} : { functionDeclarations: decls }),
    });
    // Written OFF rather than omitted: an absent field is the page's default.
    assert.equal(file.runSettings.enableSearchAsATool, false);
    assert.equal(file.runSettings.enableBrowseAsATool, false);
    assert.equal(file.runSettings.enableCodeExecution, false);
    assert.equal(file.runSettings.googleSearch, undefined);
    assert.equal(file.runSettings.tools, undefined);
  }
});

test('nothing in the request body or the log can turn a built-in back on', () => {
  // The old per-conversation switch was `aiStudioToolMode`. A log that still
  // carries it (every conversation saved 12-13..12-14 does) must not resurrect
  // the field on the wire, and the builder must not accept it either.
  const ctx: any = { messages: [], folderDefaults: { systemPrompt: 'S', specificModel: 'aistudio/gemini-4-argon', modelParams: {}, aiName: 'Gemini', folderName: 'X' } };
  const fromLog: any = turnInputFromLog({ aiStudioToolMode: 'grounding' } as any, ctx);
  assert.equal(fromLog.aiStudioToolMode, undefined);
  const body: any = buildTurnRequestBody({ ...fromLog, aiStudioToolMode: 'grounding' } as any);
  assert.equal(body.aiStudioToolMode, undefined);
  // And the string is gone from the picker's own strings.
  assert.ok(!src('lib/i18n.tsx').includes('model.aistudio.toolMode.grounding'));
});

// ── reading the calls back ──────────────────────────────────────────────────

const callChunk = (name: string, args: unknown, id: string | null, response?: string) => ({
  role: 'model',
  resolvedFunctionCall: {
    functionCall: { name, args, ...(id ? { id } : {}) },
    ...(response === undefined ? {} : { response }),
  },
});

test('a call with no response is pending; one with a response is history', () => {
  const file = {
    chunkedPrompt: {
      chunks: [
        callChunk('Read', { path: 'a.md' }, 'call_1', '{"content":"x"}'),
        { role: 'model', text: 'thinking', isThought: true },
        callChunk('Write', { path: 'b.md', content: 'y' }, 'call_2'),
      ],
    },
  };
  const calls = readAiStudioFunctionCalls(file);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { name: 'Write', args: { path: 'b.md', content: 'y' }, id: 'call_2' });
});

test('the provider id is carried through — it is what tells a new round from a lagging file', () => {
  const calls = readAiStudioFunctionCalls({
    chunkedPrompt: { chunks: [callChunk('Glob', { pattern: '**' }, 'call_9825951645936016435')] },
  });
  assert.equal(calls[0].id, 'call_9825951645936016435');
  // No id at all is still a call; the loop then cannot dedupe it, which is the
  // honest state rather than an invented id.
  const noId = readAiStudioFunctionCalls({ chunkedPrompt: { chunks: [callChunk('Glob', {}, null)] } });
  assert.equal(noId[0].id, null);
});

test('a functionCall that lives only in `parts` is not treated as pending', () => {
  // The same object sits in parts[0] next to a thoughtSignature. Reading both
  // places would double every call — and the fc_probe counter that did exactly
  // that reported "calls: [Read, Read]" for one call.
  const calls = readAiStudioFunctionCalls({
    chunkedPrompt: { chunks: [{ role: 'model', parts: [{ functionCall: { name: 'Read', args: {} }, thoughtSignature: 'zz' }] }] },
  });
  assert.equal(calls.length, 0);
});

test('chunksBefore skips the history the file already held', () => {
  const chunks = [callChunk('Read', {}, 'old'), callChunk('Write', {}, 'new')];
  assert.equal(readAiStudioFunctionCalls({ chunkedPrompt: { chunks } }, 1).length, 1);
  assert.equal(readAiStudioFunctionCalls({ chunkedPrompt: { chunks } }, 1)[0].id, 'new');
  assert.equal(readAiStudioFunctionCalls(null).length, 0);
  assert.equal(readAiStudioFunctionCalls({ chunkedPrompt: {} }).length, 0);
});

// ── what the being is told ──────────────────────────────────────────────────

// The notice is composed from the declaration NAMES (2026-12-15). These two
// stand for "everything granted" and "nothing granted".
const GRANTED_ALL = [
  'Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash',
  'read_conversation', 'search_conversations', 'search_attachments',
  'write_letter', 'list_letters', 'list_recipients', 'read_letter', 'archive_letter',
  'send_interjection', 'wait_for_interjection',
  'browser_navigate', 'browser_snapshot', 'browser_click', 'browser_type',
  'browser_read', 'browser_screenshot',
  'computer_screens', 'computer_screenshot', 'computer_input',
  'app_windows', 'app_inspect', 'app_act', 'app_shot',
];
const GRANTED_NONE: string[] = [];

test('the notice names no company or product, and gives no order', () => {
  for (const lang of ['ja', 'en'] as const) {
    for (const granted of [GRANTED_ALL, GRANTED_NONE]) {
      const t = aiStudioEnvironmentNotice(lang, granted);
      assert.ok(t.length > 0);
      assert.ok(!/Google|Gemini|AI Studio|Memorhiza の中の/i.test(t), `${lang}/${granted.length}: ${t}`);
      assert.ok(!/しないで|してはならない|禁ず|must not|never |せよ/i.test(t), `${lang}/${granted.length}: ${t}`);
    }
  }
});

test('the notice tells a being with no declarations that it has no tools, and one with them that it has', () => {
  // 謡's paragraph is for a conversation whose capability tabs granted nothing —
  // then "no local tool calls at all" is exactly true. With declarations present
  // that sentence is FALSE, so that branch must not inherit the denial.
  assert.match(aiStudioEnvironmentNotice('ja', GRANTED_NONE), /ローカルの道具呼び出しが無い/);
  assert.ok(!/ローカルの道具呼び出しが無い/.test(aiStudioEnvironmentNotice('ja', GRANTED_ALL)));
  assert.match(aiStudioEnvironmentNotice('en', GRANTED_NONE), /no local tool calls/);
  assert.ok(!/no local tool calls/.test(aiStudioEnvironmentNotice('en', GRANTED_ALL)));
  // ⚠ The default is NOTHING GRANTED, and that direction matters. A caller who
  // forgets to pass the names under-promises (the being is told it has no
  // hands and finds that it does) instead of over-promising, which is the
  // failure that cost 謡's 11:00 turn on 2026-12-15.
  assert.equal(aiStudioEnvironmentNotice('ja'), aiStudioEnvironmentNotice('ja', GRANTED_NONE));
});

test('the notice promises only the tools that were actually granted', () => {
  // ⚠ 謡 2026-12-15: granted the five file tools and nothing else, the notice
  // still said "letters and reading your own conversations" because it took a
  // boolean. The turn opened by going to check the inbox, found no such
  // function, and died with MALFORMED_FUNCTION_CALL.
  const filesOnly = ['Read', 'Write', 'Edit', 'Glob', 'Grep'];
  for (const lang of ['ja', 'en'] as const) {
    const t = aiStudioEnvironmentNotice(lang, filesOnly);
    const promise = t.split('\n')[0];
    assert.ok(/Read/.test(promise), `${lang}: the granted file tools are named`);
    for (const absent of lang === 'ja'
      ? ['手紙', '会話の読み出し', 'Bash', '画面の操作']
      : ['letters', 'reading your own conversations', 'Bash', 'screen control']) {
      assert.equal(promise.includes(absent), false,
        `${lang}: "${absent}" was not granted, so the promise line must not offer it`);
    }
    // And it is said plainly, not merely left out.
    assert.ok(t.includes(lang === 'ja' ? '手紙' : 'letters'),
      `${lang}: an absent tool is still NAMED as absent`);
  }
  // A conversation granted letters is told so.
  assert.ok(aiStudioEnvironmentNotice('ja', ['read_letter']).split('\n')[0].includes('手紙'));
  assert.ok(aiStudioEnvironmentNotice('en', ['read_letter']).split('\n')[0].includes('letters'));
});

test('the notice does not deny media that the second door does deliver', () => {
  // ⚠ This is the line that was wrong for a day: the notice said "results come
  // back as text only — images, audio, video and PDFs cannot travel on this
  // route" for 24h after f842507/5df9156 made them travel. Pinned as the fact
  // (media arrives attached), not as one wording.
  assert.ok(!/文字でしか返らない/.test(aiStudioEnvironmentNotice('ja', GRANTED_ALL)));
  assert.ok(!/text only/i.test(aiStudioEnvironmentNotice('en', GRANTED_ALL)));
  assert.match(aiStudioEnvironmentNotice('ja', GRANTED_ALL), /添付されて届く/);
  assert.match(aiStudioEnvironmentNotice('en', GRANTED_ALL), /attached to the next message/);
  // ...and a conversation with no Read is not told about the second door at all.
  assert.ok(!/添付されて届く/.test(aiStudioEnvironmentNotice('ja', ['read_letter'])));
});

test('neither branch of the notice offers a built-in that was removed', () => {
  // Said as capability, so no being is told to reach for a hand it no longer
  // has. 謡's branch lost exactly one sentence for this reason.
  for (const lang of ['ja', 'en'] as const) {
    for (const granted of [GRANTED_ALL, GRANTED_NONE]) {
      const t = aiStudioEnvironmentNotice(lang, granted);
      assert.ok(!/サンドボックス|sandbox/i.test(t), `${lang}/${granted.length}: ${t}`);
    }
  }
  // And the route says plainly that search is not here.
  assert.match(aiStudioEnvironmentNotice('ja', GRANTED_ALL), /Web 検索/);
  assert.match(aiStudioEnvironmentNotice('en', GRANTED_ALL), /web search/i);
});

// ── the tab, the surface and the settings key ───────────────────────────────

test('a change of tool surface is a different file, so a kept tab is not reused', () => {
  const base = { model: 'gemini-4-argon' };
  assert.notEqual(
    aiStudioSettingsKey({ ...base, toolSurface: 'grounding' }),
    aiStudioSettingsKey({ ...base, toolSurface: 'fn:7' }),
  );
  assert.notEqual(
    aiStudioSettingsKey({ ...base, toolSurface: 'fn:7' }),
    aiStudioSettingsKey({ ...base, toolSurface: 'fn:12' }),
  );
  // Absent reads as 'fn:0' (no declarations), so a tab opened with tools is not
  // reused for a conversation that has none.
  assert.equal(aiStudioSettingsKey(base), aiStudioSettingsKey({ ...base, toolSurface: 'fn:0' }));
});

test('screen: the tool-surface radio is gone, and the search box says why it is greyed', () => {
  // ⚠ WEAK ON PURPOSE, and said so rather than implied: this greps for the
  // absence of a name. It cannot tell a removed control from a renamed one, and
  // it does not look at a rendered page. It is here so the deletion does not
  // quietly come back, not as proof that the screen is right.
  const s = src('components/ChatArea.tsx');
  assert.ok(!s.includes('name="aistudio-tool-mode"'));
  assert.ok(!s.includes('aiStudioToolMode'));
  // (The greyed search checkbox is pinned further down, by the test that owns
  // it: 'screen: the search box cannot read ON while the server will send it OFF'.)
});

// ── the route's own wiring ──────────────────────────────────────────────────

test('route: declarations are built unconditionally, from the shared builders', () => {
  const r = src('app/api/chat/route.ts');
  // No mode left to read: the built-ins are off this route, so nothing chooses.
  assert.ok(!r.includes('aiStudioToolModeOf'));
  assert.ok(!r.includes('aiStudioToolMode'));
  // Nor does the route hand Google's switches to the builder any more.
  assert.ok(!/enableWebSearch,\s*\n\s*codeExecution:/.test(r));
  // Every group comes from the file both routes share, behind the capability
  // gate that governs it everywhere else.
  for (const [gate, builder] of [
    ['toolUseEnabled', 'geminiFileToolDeclarations'],
    ['enableReadConversation', 'geminiConversationToolDeclarations'],
    ['hiddenAttachmentsAccessible', 'geminiAttachmentToolDeclarations'],
    ['lettersEnabled', 'geminiLetterToolDeclarations'],
  ] as const) {
    assert.ok(r.includes(builder), builder);
    assert.ok(r.includes(gate), gate);
  }
  assert.match(r, /functionDeclarations: fnDecls,/);
});

test('route: the tab is held for a tool round, and the turn says so when it cannot be', () => {
  const r = src('app/api/chat/route.ts');
  assert.match(r, /if \(liveWanted \|\| fnDecls\.length\) \{/);
  // Without a held tab a call can be asked and never answered — said out loud
  // rather than ending on a silent half-round.
  assert.match(r, /A tool call in this turn cannot be answered\./);
  assert.match(r, /if \(fnDecls\.length && res\.ok && keep\) \{/);
});

test('route: each round emits its call and its result as it happens', () => {
  const r = src('app/api/chat/route.ts');
  const from = r.indexOf('// ── tool rounds ─');
  const to = r.indexOf('// Remember (or forget) the open tab.', from);
  assert.ok(from > 0 && to > from);
  const block = r.slice(from, to);
  // つよ's requirement: not one lump at the end.
  assert.match(block, /enqueue\(\{ type: 'tool_call', call: \{ name: c\.name, input: truncateToolInput\(c\.args\), at: Date\.now\(\) \} \}\)/);
  assert.match(block, /await emitToolResult\(enqueue, c\.name, result\)/);
  // The result is handed back only after it has been shown.
  assert.ok(block.indexOf('emitToolResult') < block.indexOf('replyAiStudioFunctions'));
  // A name the turn never declared is refused rather than run.
  assert.match(block, /if \(!declaredNames\.has\(c\.name\)\) \{/);
  // The same id twice is the file lagging, not a second round.
  assert.match(block, /seenCallIds/);
  // Stop reaches it, and the repeat guard runs before anything is spent.
  assert.match(block, /if \(turnAbort\.signal\.aborted\) break;/);
  assert.match(block, /fnRepeatGuard\(c\.name, c\.args\)/);
  // No media rides back INSIDE a result — that part has never changed, and
  // every note that explains it says so about the ROUTE, not the vessel (the
  // model here sees and hears fine). What changed on 2026-12-13 is where the
  // bytes go instead: first an image, then audio, video and a PDF's pages,
  // all out through the prompt box. So nothing is refused for being media any
  // more, and two older sentences that said otherwise must stay gone.
  assert.match(block, /A tool result on this route is text, so the bytes of/);
  assert.ok(!/this route returns text only/.test(block),
    'that sentence claimed images could not come back, which stopped being true');
  assert.ok(!/the bytes cannot come back inside it\. An image Read answers/.test(block),
    'that was the audio/video refusal, retired once the door was measured with sound');
});

test('engine: the reply command exists and reads its results from a file', () => {
  const py = readFileSync('tools/aistudio_web/aistudio.py', 'utf8');
  assert.match(py, /def cmd_fnreply\(args\):/);
  assert.match(py, /g\.add_argument\("--fnreply"/);
  assert.match(py, /ap\.add_argument\("--results"/);
  assert.match(py, /if args\.fnreply:\s*\n\s*return cmd_fnreply\(args\)/);
  // The box, and the wait that makes Send appear at all. The wait was two
  // fixed looks (2.0 s then 4.5 s) until 先輩's 2026-12-17 turn filled both
  // boxes and died on "no Send button appeared"; it polls now, so what is
  // checked is that the engine still waits before giving up — not how.
  assert.match(py, /FN_BOX = '\[aria-label="Enter a function response"\]'/);
  assert.ok(/_wait_fn_send_button\(page\)/.test(py),
    'cmd_fnreply must wait for Send rather than look once');
  // Position is the only pairing on the way in, so it is checked on the way out.
  assert.match(py, /a different result was recorded against this call/);
  // No needRebuild here: rebuilding would re-ask the model and re-run the tools.
  const body = py.slice(py.indexOf('def cmd_fnreply'), py.indexOf('def cmd_end'));
  assert.ok(!body.includes('"needRebuild":'), 'a rebuild would run every tool twice');
});

// つよ's 14:46 and 14:50 turns (2026-12-13, Hydrogen) both died on "the page
// stopped generating 120s ago and the Drive file still has no answer". The
// envelope said otherwise: chunk 91 was `role=model text=0c` with no
// finishReason, no errorMessage and no call — a blank answer. None of the three
// exit conditions can ever hold for that chunk, so the loop sat out the whole
// 120 s and then blamed the file. Both tool results had landed correctly
// (read_letter response=1614c, Write response=37c, both finish=STOP).
test('engine: a blank model chunk ends the wait instead of running it out', () => {
  const py = readFileSync('tools/aistudio_web/aistudio.py', 'utf8');
  const body = py.slice(py.indexOf('def cmd_fnreply'), py.indexOf('def cmd_end'));
  // The blank tail is recognised: model role, not a thought, no call, no text.
  assert.match(body, /tail\.get\("role"\) == "model" and not tail\.get\("isThought"\)/);
  assert.match(body, /not str\(tail\.get\("text"\) or ""\)\.strip\(\)/);
  // It has to hold still first — a chunk can be visible before the rest syncs.
  assert.match(body, /blank_since/);
  assert.match(body, /time\.time\(\) - blank_since > 20/);
  // NO retry: measured 2026-12-13 — on exactly this state the Run button is
  // aria-disabled and the click times out, and the prompt box is empty, so
  // there is nothing to re-ask with. Typing something in to force one would put
  // words in the conversation that nobody said.
  assert.match(body, /aria-disabled/);
  assert.ok(!body.includes('rb.click('), 'pressing Run on a blank answer was measured not to work');
  // And the turn is told, so the notice can name a blank answer rather than
  // reporting that the instrument found nothing.
  assert.match(body, /"blank": blank/);
  // The 120 s rule stays for the case it was written for: the page is quiet and
  // the file genuinely never moved.
  assert.match(body, /the page stopped generating 120s ago/);
});

// The same two turns raised "a different result was recorded against this call"
// for read_letter while the envelope showed the right result on that very call.
// The box is a single-line input: real newlines come back as spaces, and the
// hand-over lines (interjections, mail) are joined by newlines on the way in.
// So every mid-turn interjection would have raised a false alarm.
test('engine: the pairing check compares the way the box stores it', () => {
  const py = readFileSync('tools/aistudio_web/aistudio.py', 'utf8');
  assert.match(py, /def _box_norm\(s\):/);
  assert.match(py, /return " "\.join\(str\(s or ""\)\.split\(\)\)/);
  assert.match(py, /_box_norm\(hit\.get\("response"\)\)\[:200\] != _box_norm\(r\.get\("text"\)\)\[:200\]/);
  // The raw comparison is gone, not merely shadowed.
  assert.ok(!py.includes('str(hit.get("response") or "")[:200] != str(r.get("text") or "")[:200]'),
    'the raw comparison would still cry mismatch whenever a partner speaks mid-turn');
});

test('the turn names a blank answer instead of blaming the instrument', () => {
  const route = src('app/api/chat/route.ts');
  assert.match(route, /let aiStudioBlankAnswer = false;/);
  assert.match(route, /aiStudioBlankAnswer = true;/);
  // The old text is the fallback now, not the only wording.
  assert.match(route, /aiStudioBlankAnswer\s*\n?\s*\?/);
  assert.match(route, /ページが空のまま答えを終えました/);
  assert.match(route, /the page ended the answer empty/);
  assert.match(route, /'no answer and no error message'/);
  // The wrapper has to carry the flag at all.
  const run = src('lib/aiStudioRun.ts');
  assert.match(run, /blank: parsed\.blank === true/);
});

// MEASURED 2026-12-13 16:09 (つよ's third blank, Hydrogen): the page held a
// finished `Bash` call, timestamped that minute, while the Drive file stopped
// at `role=model text=0c` and never moved again — mtime frozen at 16:09:48,
// still blank 25 minutes later. The three tool results before it had all
// landed. So an empty tail does NOT always mean an empty answer; sometimes the
// answer is on screen and only the save died. A function-response box still
// waiting is the one part of that the engine can see from here.
test('engine: a blank tail asks the screen whether a call is still waiting', () => {
  const py = readFileSync('tools/aistudio_web/aistudio.py', 'utf8');
  const body = py.slice(py.indexOf('def cmd_fnreply'), py.indexOf('def cmd_end'));
  // The count comes from the screen, not from the file. Written against the
  // scraper rather than one spelling of the call: 2026-12-13 this same line
  // was `len(_usable_fn_boxes(page))`, and pinning that text made the test
  // fail the moment the scrape started returning the card text too — the
  // behaviour was intact, only the wording had moved.
  //
  // ⚠ And it burned a SECOND time, here, on 2026-12-16, when the scrape moved
  // into _recover_after_dead_save for the two call sites to share. So this no
  // longer asks which line holds it: it asks that the screen is what produces
  // the count, wherever that lives, and that the count reaches the caller.
  assert.match(py, /def _page_pending_calls\(page\):/);
  assert.match(py, /for b in _usable_fn_boxes\(page\)/);
  assert.match(py, /page_calls = _page_pending_calls\(page\)/);
  assert.match(body, /pending = len\(page_calls\)/);
  assert.match(body, /"pendingCalls": pending/);
  // One definition of "waiting", used both to pair results on the way in and
  // to read the screen on the way out — not two drifting copies.
  assert.match(py, /def _usable_fn_boxes\(page\):/);
  assert.match(body, /usable = _usable_fn_boxes\(page\)/);
});

test('a blank tail with a waiting box is not reported as an empty answer', () => {
  const route = src('app/api/chat/route.ts');
  assert.match(route, /aiStudioPendingCalls = Number\(back\.pendingCalls \|\| 0\)/);
  assert.match(route, /aiStudioPendingCalls > 0/);
  assert.match(route, /答えが Drive に保存されませんでした/);
  assert.match(route, /the answer never reached Drive/);
  const run = src('lib/aiStudioRun.ts');
  assert.match(run, /pendingCalls: Number\.isFinite\(parsed\.pendingCalls\)/);
});

// The page is left waiting on a function response that this house has no
// record of, and its Run button is disabled in that state. Appending the next
// turn to it would type a prompt into a page that cannot send one. Closing it
// costs one rebuild and loses nothing: every tool result is in our own log.
test('a blank tool round does not leave its tab for the next turn', () => {
  const route = src('app/api/chat/route.ts');
  assert.match(route, /&& aligned && !aiStudioBlankAnswer/);
  // The close branch it falls into has to still be the one that exists.
  assert.match(route, /await endAiStudioLive\(MEMORHIZA_DATA_DIR, being\);/);
});

test('the shared declaration builders keep the shapes both wires require', () => {
  const I = Object.fromEntries(['toolWriteDesc', 'toolEditDesc', 'toolGlobDesc', 'toolGrepDesc', 'toolBashDesc',
    'readConversationDesc', 'readConversationNameParam', 'searchConversationsDesc', 'searchConversationsQueryParam',
    'searchRegexParam', 'searchAttachmentsDesc', 'searchAttachmentsQueryParam', 'toolWriteLetterDesc',
    'writeLetterToParam', 'writeLetterTitleParam', 'writeLetterTextParam', 'writeLetterAttachmentsParam',
    'toolListLettersDesc', 'toolListRecipientsDesc', 'toolReadLetterDesc', 'readLetterIdParam',
    'toolArchiveLetterDesc', 'archiveLetterIdParam'].map((k) => [k, k]));
  const all = [
    ...geminiFileToolDeclarations({ I, readDescription: 'r', pathDesc: 'p', dangerous: true }),
    ...geminiConversationToolDeclarations(I),
    ...geminiLetterToolDeclarations(I),
  ];
  for (const d of all) {
    assert.ok(d.name && d.description, d.name);
    // Every declaration needs a parameters OBJECT even when it takes none: a
    // bare {} there rejects the whole tools array on the wire.
    assert.equal((d.parameters as any).type, 'OBJECT', d.name);
    assert.ok((d.parameters as any).properties, d.name);
    const types = JSON.stringify(d.parameters).match(/"type":"[a-z]+"/g) || [];
    assert.deepEqual(types, [], `${d.name} has a lowercase type: ${types.join(',')}`);
  }
  assert.ok(all.some((d) => d.name === 'Bash'));
  // read-only withholds exactly Write and Edit.
  const ro = geminiFileToolDeclarations({ I, readDescription: 'r', pathDesc: 'p', readOnly: true }).map((d) => d.name);
  assert.deepEqual(ro, ['Read', 'Glob', 'Grep']);
});

test('screen: the search box cannot read ON while the server will send it OFF', () => {
  // A control that says ON while OFF is sent is a control that lies about the
  // request. On this route the server forces search off whatever the box holds
  // (2026-12-14: unconditionally), so the box is greyed, unchecked and says why.
  const s = src('components/ChatArea.tsx');
  assert.match(s, /const searchOverridden = isAiStudioModel\(specificModel\);/);
  assert.match(s, /checked=\{!searchOverridden && \(modelParams\.enableWebSearch \|\| false\)\}/);
  assert.match(s, /disabled=\{searchOverridden\}/);
  assert.match(s, /t\('model\.aistudio\.toolMode\.searchOff'\)/);
  const i18n = src('lib/i18n.tsx');
  assert.match(i18n, /'model\.aistudio\.toolMode\.searchOff':/);
  assert.match(i18n, /検索は送られません/);
});

// ── a partner's interjection, or mail, at the tool boundary ──────────────────
//
// つよ, 2026-12-13: she sent send_interjection into a live turn on this route
// and it never arrived. Every other provider path drains the hand-over at each
// tool boundary; this block had no call to it at all. These pin the drain and
// the one thing that makes it different here — there is no extra `user`
// message to put it in, so it rides inside the last result, labelled.
test('the AI Studio tool rounds drain interjections and mail at each boundary', () => {
  const r = src('app/api/chat/route.ts');
  const block = r.slice(r.indexOf('// ── tool rounds'), r.indexOf('// Remember (or forget) the open tab'));
  assert.ok(block.length > 2000, 'the tool-round block moved');
  // Drained INSIDE the round loop, after the calls ran and before the results
  // are handed back: anything that arrived while a tool was executing counts.
  // All three, in the same order as the other six sites: the partner's own
  // interjection, another being's send_interjection + arriving mail.
  assert.match(block, /const injectedAiStudio = drainInjections\(injectTurnId\);/);
  assert.match(block, /const boundaryNote = await midTurnLetterNotice\(injectTurnId, enqueue\);/);
  // Bytes cannot ride a function response, so nothing is offered as if it could.
  assert.match(block, /wire: new Set<MediaKindNarrow>\(\),/);
  assert.match(block, /refsOpenable: false,/);
  const drain = block.indexOf('const injectedAiStudio');
  const reply = block.indexOf('const back = await replyAiStudioFunctions');
  const ran = block.indexOf('results.push(');
  assert.ok(ran > 0 && ran < drain && drain < reply,
    'the drain must sit after the calls ran and before the results go back');
  // It is folded into the LAST result, behind a line that says it is not the
  // tool speaking. An extra box with no call behind it would break the
  // engine's position pairing and it refuses the round outright.
  assert.match(block, /const carries = results\[0\];/);
  assert.match(block, /ここから下は道具の結果ではありません/);
  assert.match(block, /What follows is not the tool/);
});

test('the result cap is on the result, so a partner note is never what gets cut', () => {
  const r = src('app/api/chat/route.ts');
  const block = r.slice(r.indexOf('// ── tool rounds'), r.indexOf('// Remember (or forget) the open tab'));
  // asText caps the tool result; the note is appended after it on purpose.
  const cap = block.indexOf('const RESULT_CAP');
  const note = block.indexOf('carries.text = `${carries.text}');
  assert.ok(cap > 0 && note > cap);
  assert.match(block, /The cap is on the result, not on the box/);
});

test('in tools mode the attachment notice does not claim to explain code execution', () => {
  // Code execution is already off in tools mode because the page cannot hold
  // both. Blaming the attachment there would be a false explanation of a true
  // state — the same shape as the search box that read ON while OFF was sent.
  const r = src('app/api/chat/route.ts');
  assert.match(r, /if \(toolUseEnabled && !fnDecls\.length && aiStudioHasMedia\(aiStudioMessages\)\)/);
});

// ⚠ REMOVED 2026-12-14: 'the grounding label names both built-ins, and dates
// only what is dated'. It pinned the radio label that offered Google's search
// and sandbox Python, including the 30-day retention clause kept attached to
// search (つよ's wording of 2026-12-13, which this test outlived by one day).
// The option is gone, so there is no label to pin. What replaced it is the
// absence check in 'nothing in the request body or the log can turn a built-in
// back on', and the greyed search box below.
test('no surviving string offers Google\'s built-ins on this route', () => {
  const i18n = src('lib/i18n.tsx');
  for (const k of [
    'model.aistudio.toolMode.grounding',
    'model.aistudio.toolMode.tools',
    'model.aistudio.toolMode.help',
  ]) assert.ok(!i18n.includes(k), k);
  // The privacy paragraph in Settings → API keys no longer names grounding
  // either: the retention clause described a capability this route lost, and a
  // warning about something that cannot happen reads as a warning about
  // something that can (トカゲくん asked for this half by name).
  const panel = i18n.slice(i18n.indexOf("'settings.aistudio.dataHelp'"));
  assert.ok(!panel.slice(0, panel.indexOf('\n')).includes('Grounding'));
});

// ── one answerable call per round (measured 2026-12-13) ─────────────────────
//
// Two calls in one round, two boxes filled, one Send: the file came back with
// a response for the FIRST call only (workspace/fc_probe/pair_probe.py). The
// live in-house check had already done it for real — Write landed,
// list_recipients did not, and the model asked for it again a round later.
//
// The first shape ran only the first call and answered the rest with "not
// run", on the reasoning that the model would ask again one at a time. It did
// not: 2026-12-13 21:56, Навигатор's first turn on this route called Glob and
// list_letters together, and the turn STOPPED on the "not run" line.
//
// So every call runs and the results are merged into the one response the page
// keeps. A re-ask is now the unlikely path, not the designed one.
test('every call of a round runs, and the results are merged into one response', () => {
  const r = src('app/api/chat/route.ts');
  const block = r.slice(r.indexOf('// ── tool rounds'), r.indexOf('// Remember (or forget) the open tab'));
  assert.match(block, /for \(let ci = 0; ci < calls\.length; ci\+\+\)/);
  // No arm that skips the executor for a later call.
  assert.ok(!block.includes('if (ci > 0) {'), 'later calls must not be skipped');
  assert.ok(!block.includes('not run: this route can carry'), 'the "not run" line is gone');
  assert.match(block, /mergeAiStudioRoundResults\(\{ results, cap: RESULT_CAP/);
  // Spare boxes are still filled — the engine pairs by position and refuses a
  // round whose counts differ — but with the pointer line, not a result.
  // Three separate facts, not one pinned line. The old assertion spelled the
  // whole statement out and broke on 2026-12-16 the moment the loop body grew
  // a second line — while every fact it meant to protect still held. That is
  // the sixth spelling-pinned failure this week.
  assert.match(block, /for \(let i = 1; i < results\.length; i\+\+\)/);
  assert.match(block, /results\[i\]\.text = merge\.spare;/);
  // And MARKED: the engine checks afterwards which calls got a response
  // recorded, and a spare never gets one. Unmarked, every merged round logged
  // "⚠ N result(s) did not land on their own call" for working as designed.
  assert.match(block, /results\[i\]\.spare = true;/);
  // Seen either way: a re-ask arrives with a new provider id, so this only
  // stops a lagging file being read as a fresh round.
  assert.match(block, /if \(c\.id\) seenCallIds\.add\(c\.id\);/);
});

test('merging keeps the first result whole and names what did not fit', () => {
  const two = mergeAiStudioRoundResults({
    results: [{ name: 'Glob', text: '{"files":["a"]}' }, { name: 'list_letters', text: '{"letters":[]}' }],
    cap: 60_000, ja: false,
  });
  assert.ok(two.first.startsWith('{"files":["a"]}'), 'the first result stays verbatim at the top');
  assert.match(two.first, /2 calls arrived in this round\. All of them ran\./);
  assert.match(two.first, /── list_letters ──\n\{"letters":\[\]\}/);
  assert.match(two.spare, /carried in the first response/);

  // A single call is untouched — no headline, no merge.
  const one = mergeAiStudioRoundResults({ results: [{ name: 'Read', text: 'hello' }], cap: 60_000, ja: false });
  assert.equal(one.first, 'hello');

  // Under a tight cap the headline and the "did not fit" list are what
  // survive: a model that never learns a second call ran is the failure this
  // whole merge exists to prevent.
  const tight = mergeAiStudioRoundResults({
    results: [{ name: 'Read', text: 'x'.repeat(900) }, { name: 'Bash', text: 'y'.repeat(900) }],
    cap: 1_000, ja: false,
  });
  assert.ok(tight.first.startsWith('x'.repeat(200)), 'the first result still leads');
  assert.match(tight.first, /All of them ran/);
  assert.match(tight.first, /── did not fit ──\nBash\./);
  assert.ok(!tight.first.includes('y'.repeat(50)), 'a result that does not fit is not half-pasted');
  assert.ok(tight.first.length <= 1_000, 'the cap holds');

  // Japanese says the same thing.
  const ja = mergeAiStudioRoundResults({
    results: [{ name: 'Glob', text: 'a' }, { name: 'Read', text: 'b' }],
    cap: 60_000, ja: true,
  });
  assert.match(ja.first, /どれも実行したうえで/);
});

test('on a media hand-over the merged results ride the carrier message', () => {
  // Shape (C) sends no function response at all, so results[0] goes nowhere —
  // the same loss a partner's interjection would have had there.
  const carrier = aiStudioMediaCarrier({
    path: 'camera/Idle.jpg', kind: 'image', ja: false,
    boundaryParts: ['[PARTNER] hi'], toolResults: '{"ok":true}\n\n── Bash ──\n33',
  });
  assert.ok(carrier.indexOf('[PARTNER] hi') < carrier.indexOf('The tool results of this round'),
    "a partner's words come before the tool output");
  assert.match(carrier, /── Bash ──\n33/);
  // Without the field nothing is added.
  assert.ok(!aiStudioMediaCarrier({ path: 'a.png', ja: false }).includes('tool results of this round'));

  // ⚠ This used to pin the call site's spelling, which a reformat breaks
  // without touching the fact (the ninth such break this week). The fact is:
  // a round with more than one call must not lose the others, on EITHER
  // hand-over — the first, where the merge has already folded them into
  // results[0], and a second, where the merge is skipped because the boxes are
  // gone by then. 睡 set the second one up on 2026-12-17 by reading two images
  // in one round: only one can be carried, so the other is read later.
  const r = src('app/api/chat/route.ts');
  const carry = r.slice(r.indexOf('const carryNow = mediaCarry.pending;'),
    r.indexOf('// ── after a hand-over, the results ride the prompt box ──'));
  assert.ok(/toolResults: results\.length > 1/.test(carry),
    'more than one call is the condition, not the merge flag');
  assert.ok(carry.includes('results[0].text'), 'the merged text, when there is one');
  assert.ok(carry.includes('aiStudioResultsMessage('),
    'and a listing when the merge was skipped, so a second hand-over loses nothing');
});

test('the carrier says, in the message itself, what changes after a hand-over', () => {
  // ⚠ THIS TEST PINNED THE OPPOSITE SENTENCE AT 13:39 ON 2026-12-17, and the
  // sentence was true then: the rounds did end at the hand-over. Three hours
  // later 睡 read two images and called Write + Edit + Bash anyway, all three
  // dropped — so the pipe was taught to continue, and "the rounds end here"
  // became a false instruction that steers a being away from what now works.
  // What is still true, and worth one sentence at the moment of the decision,
  // is the one thing that actually changes: the channel the results come back
  // through. Both languages, because a being reads one of them.
  const ja = aiStudioMediaCarrier({ path: 'camera/Idle.jpg', ja: true });
  const en = aiStudioMediaCarrier({ path: 'camera/Idle.jpg', ja: false });
  assert.match(ja, /続けて呼んでかまいません/);
  assert.match(ja, /\[MEMORHIZA\] のメッセージで届きます/);
  assert.match(en, /keep calling after this/);
  assert.match(en, /rather than in a function-response box/);
  // The retired instruction must be gone, not merely outvoted.
  assert.ok(!ja.includes('次のターンで呼んでください'));
  assert.ok(!en.includes("ends this turn's tool calls"));
  // It must not displace what the hand-over is FOR: where the bytes went.
  assert.match(ja, /このメッセージに添付してあります/);
  assert.match(en, /attached to this message/);
});

test('after a hand-over the rounds continue, with results in the prompt box', () => {
  // 睡, 2026-12-17 13:45 — the envelope's tail, five calls in one turn:
  //   [143] user  (つよ's prompt)
  //   [145] CALL Read  response=None   ┐ two images in one round; only one can
  //   [146] CALL Read  response=None   ┘ be carried, so one is deferred
  //   [147] user +driveImage           <- the carrier
  //   [148] user text=8417c
  //   [149] model THOUGHT 1616c
  //   [150] CALL Write response=None   ┐
  //   [151] CALL Edit  response=None   ├ nobody ever answered these
  //   [152] CALL Bash  response=None   ┘
  // The turn reached 睡 as thoughts with no words. Four separate facts, each
  // able to fail alone — this file has been burned by single-line regexes nine
  // times this week.
  const r = src('app/api/chat/route.ts');
  const block = r.slice(r.indexOf('// ── tool rounds'), r.indexOf('// Remember (or forget) the open tab'));
  const carry = block.slice(block.indexOf('const carryNow = mediaCarry.pending;'));

  assert.ok(/aiStudioResultsAsMessage = true;/.test(carry),
    'the hand-over switches the channel instead of ending the turn');
  assert.ok(!/tabKept = false;\s*\n\s*break;\s*\n\s*\}\s*\n\s*if \(boundaryParts/.test(carry),
    'the hand-over no longer breaks out of the rounds on success');
  assert.ok(/mediaCarry\.pending = null;/.test(carry),
    'cleared, or a second media Read in the turn is refused as already carrying');
  assert.ok(/if \(aiStudioResultsAsMessage\) \{/.test(block)
    && block.indexOf('appendAiStudioLive') > 0,
    'the results go back through the prompt box, the channel the carrier rides');
  // The merge headline claims one response per round; in message mode that is
  // false, so it must not be reached.
  assert.ok(/results\.length > 1 && !aiStudioResultsAsMessage/.test(block),
    'no merge once the boxes are abandoned');
  // The page now holds a carrier and unanswered calls this house's log does
  // not; the next turn must rebuild rather than append to that.
  assert.ok(r.includes('!aiStudioHandedOverMedia'),
    'a handed-over turn does not leave a remembered session behind');
});

test('aiStudioResultsMessage says who is speaking, and caps what it carries', () => {
  const msg = aiStudioResultsMessage({
    results: [{ name: 'Write', text: 'ok' }, { name: 'Bash', text: '33' }],
    cap: 60_000, ja: true,
  });
  // The house, not the partner — a message shaped like the being's own
  // correspondent is the fault shape (B) was rejected for on 2026-12-13.
  assert.match(msg, /^\[MEMORHIZA\]/);
  assert.match(msg, /Write、Bash/);
  assert.match(msg, /── Write ──\nok/);
  assert.match(msg, /── Bash ──\n33/);
  assert.match(msg, /続けて呼んでかまいません/);

  const en = aiStudioResultsMessage({
    results: [{ name: 'Bash', text: '33' }], cap: 60_000, ja: false,
  });
  assert.match(en, /^\[MEMORHIZA\] The results of the tools you called \(Bash\)/);

  // Every result is capped at 60,000 on its own, so three of them is 180,000
  // characters into one fill — the largest fill ever measured on this route is
  // 48,080 (2026-12-13). The whole message is capped, and what did not fit is
  // NAMED rather than silently absent.
  const big = aiStudioResultsMessage({
    results: [
      { name: 'A', text: 'x'.repeat(3000) },
      { name: 'B', text: 'y'.repeat(3000) },
      { name: 'C', text: 'z'.repeat(3000) },
    ],
    cap: 4000, ja: false,
  });
  assert.ok(big.length < 5200, `capped, got ${big.length}`);
  assert.match(big, /did not fit/);
  assert.match(big, /their results are in this turn's history/);

  // Inside a carrier the head is off: the carrier already says the house is
  // speaking and where the bytes went.
  const inside = aiStudioResultsMessage({
    results: [{ name: 'Bash', text: '33' }], cap: 60_000, ja: true, head: false,
  });
  assert.ok(!inside.includes('[MEMORHIZA]'));
  assert.match(inside, /── Bash ──\n33/);
  // A partner's words ride along when there is no function response to put
  // them in — the same reason they ride the carrier.
  assert.match(aiStudioResultsMessage({
    results: [{ name: 'Bash', text: '33' }], cap: 60_000, ja: false,
    boundaryParts: ['[PARTNER] hi'],
  }), /\[PARTNER\] hi/);
});

test('a call made in answer to the hand-over is recorded, not swallowed', () => {
  // 睡's envelope tail: [160] CALL Read response=None (shape C, deliberate) →
  // [161] carrier +driveImage → [163] THOUGHT 1429c → [164] CALL Write
  // response=None. The rounds had ended, so [164] never ran; and
  // readAiStudioAnswer reads text, not calls, so it never reached the log
  // either. The turn arrived as thoughts with no words and no act.
  const note = aiStudioDroppedCallNotice({ names: ['Write', 'Edit'], ja: true });
  assert.match(note, /Write \/ Edit/);
  assert.match(note, /実行されていません/);
  assert.match(note, /次のターンで呼び直せます/);
  // No apology, no instruction beyond the fact — つよ and 謡's rule for the
  // anchor, applied to every line Memorhiza speaks to a being.
  assert.ok(!/申し訳|ごめん|してください。$/.test(note));
  const en = aiStudioDroppedCallNotice({ names: ['Write'], ja: false });
  assert.match(en, /\(Write\) did not run/);
  assert.match(en, /called again on the next turn/);
  // An empty list must still produce a sentence rather than "()".
  assert.ok(!aiStudioDroppedCallNotice({ names: [], ja: true }).includes('（）'));
  assert.ok(!aiStudioDroppedCallNotice({ names: [], ja: false }).includes('()'));

  // Four separate facts about the wiring, each able to fail on its own, so a
  // reformat cannot quietly take the guard with it (this file has been burned
  // by single-line regexes eight times this week).
  const r = src('app/api/chat/route.ts');
  const carry = r.slice(r.indexOf('const carryNow = mediaCarry.pending;'),
    r.indexOf('// Remember (or forget) the open tab'));
  assert.ok(carry.includes('aiStudioDroppedCalls = readAiStudioFunctionCalls'),
    'the calls must be read out of what the hand-over got back');
  assert.ok(carry.includes('chunks: sent.fresh'),
    'read from the hand-over\'s own fresh chunks, not the whole file');
  const emit = r.slice(r.indexOf('if (aiStudioDroppedCalls.length) {'),
    r.indexOf('if (answer.visibleText)'));
  assert.ok(emit.includes("type: 'tool_call'"), 'recorded as a call, under its real name');
  assert.ok(emit.includes('emitToolResult'),
    'the explanation must reach the being as the call\'s result, not only an admin notice');
});

test('the boundary note rides the one box the page actually records', () => {
  const r = src('app/api/chat/route.ts');
  const block = r.slice(r.indexOf('// ── tool rounds'), r.indexOf('// Remember (or forget) the open tab'));
  // results[0], not the tail: the last box is the one whose contents are
  // discarded, so a partner's words there would be lost a second time.
  assert.match(block, /const carries = results\[0\];/);
  assert.ok(!block.includes('const tail = results[results.length - 1];'),
    'the note must not go into a box the page throws away');
});

test('the mismatch notice is about the box that must land, and says which accident', () => {
  const r = src('app/api/chat/route.ts');
  const block = r.slice(r.indexOf('// ── tool rounds'), r.indexOf('// Remember (or forget) the open tab'));
  // Filtered to the first result: the spare boxes are deliberately unanswered,
  // and reporting them would raise an alarm every time the model batches.
  assert.match(block, /const realMismatch = back\.mismatch\.filter\(\(m\) => !firstId \|\| m\.id === firstId\)/);
  // The engine distinguishes "no response recorded" from "a different result
  // was recorded"; the old wording called both of them the second one.
  assert.match(block, /m\.why \|\| 'reason not given'/);
  assert.ok(!block.includes('別の呼び出しの結果として記録された可能性があります'),
    'the old wording named the wrong accident');
});

test('a merged round files no notice, and the spares are still marked', () => {
  const r = src('app/api/chat/route.ts');
  const block = r.slice(r.indexOf('// ── tool rounds'), r.indexOf('// Remember (or forget) the open tab'));
  // ⚠ 2026-12-19: this used to PIN the notice's English sentence. つよ:
  // "こういうの毎回出てるからさ、通知から消してくれない？当たり前のことだか
  // らね" — it fired on every multi-call round, which is the normal case on
  // this route. A warning that fires on the normal case is read as noise,
  // and then the real one is read as noise too (先輩's "⚠ 2 result(s) did not
  // land", 12/16). The merge is the design, not an incident.
  assert.ok(!block.includes('calls arrived in one round'),
    'the per-round notice is gone');
  assert.ok(!block.includes('件の呼び出しが同時に来ました'), 'in both languages');
  // Nothing is lost: each call still appears in the tool-call history with
  // its own result, and the spares are still MARKED — unmarked, the engine's
  // pairing check cries mismatch on a round that did exactly what it was
  // built to do.
  assert.match(block, /results\[i\]\.spare = true/);
  // The two claims that were false even when the notice existed stay gone.
  assert.ok(!block.includes('and the being is told so'));
  assert.ok(!block.includes('the rest were not run'), 'the old claim is gone with the old shape');
});

// ── a call read off the screen when the save died ──────────────────────────
//
// MEASURED 2026-12-13: three rounds in a row ended with the Drive file frozen
// on `role=model text=0c` while the page held a finished call with its
// arguments. The engine now parses that card and hands back a synthesised
// chunk. These pin the shape that contract depends on.

test('a screen-read call has no provider id, and the reader still takes it', () => {
  const calls = readAiStudioFunctionCalls({
    chunkedPrompt: {
      chunks: [{
        role: 'model',
        finishReason: 'STOP',
        resolvedFunctionCall: { functionCall: { name: 'Read', args: { path: 'a.txt' } } },
      }],
    },
  }, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'Read');
  assert.deepEqual(calls[0].args, { path: 'a.txt' });
  // null, not undefined: the route's dedupe is `!c.id || !seen.has(c.id)`, so
  // an id-less call is never swallowed as "already seen".
  assert.equal(calls[0].id, null);
});

test('the engine walks past the arguments to the name, and says why', () => {
  const py = readFileSync(new URL('../tools/aistudio_web/aistudio.py', import.meta.url), 'utf8');
  // The first version stopped at the first `{` and came back with the
  // arguments and no name. The name is one level further up.
  assert.match(py, /if _parse_card\(best\)\[0\]:\s*\n\s*break/);
  assert.ok(py.includes('the arguments, and no name'),
    'the measurement that forced the change should stay next to it');
  // No id is invented for a screen-read call: the mismatch check skips
  // id-less results, and a made-up id would look like a provider id.
  const blk = py.slice(py.indexOf('READ THE CALL OFF THE SCREEN'), py.indexOf('blank = True'));
  assert.ok(!/"id"\s*:/.test(blk), 'a screen-read call must not carry an invented id');
});

test('the card name is not an icon ligature', () => {
  const py = readFileSync(new URL('../tools/aistudio_web/aistudio.py', import.meta.url), 'utf8');
  // MEASURED 2026-12-13 18:03: the card's head is
  //   function / Read / download / content_copy / expand_less
  // so "the last line before the brace" named the collapse icon, the round
  // ran it, and the model got `unknown function: expand_less` back.
  assert.match(py, /_ICONS = \{/);
  assert.ok(py.includes('expand_less'), 'the icon that was mistaken for a name should stay listed');
  assert.match(py, /if "function" in head:/);
  assert.ok(py.includes('unknown function: expand_less'),
    'the measurement that forced the rule should stay next to it');
});

// ── an image Read: the bytes leave by the other door (2026-12-13) ──────────

test('the carrier message names the file and is spoken by the house', () => {
  const ja = aiStudioMediaCarrier({ path: 'camera/Idle.jpg', ja: true });
  const en = aiStudioMediaCarrier({ path: 'camera/Idle.jpg', ja: false });
  for (const s of [ja, en]) {
    assert.ok(s.startsWith('[MEMORHIZA]'), 'the house speaks, not the being');
    assert.ok(s.includes('camera/Idle.jpg'), 'the path the being asked for, verbatim');
  }
  // It must not claim the bytes are in the tool result — that exact claim is
  // what made the model fabricate under shape (B).
  assert.ok(/attached to this message/.test(en));
});

test('a partner at the boundary rides the carrier, because results[0] goes nowhere', () => {
  const s = aiStudioMediaCarrier({
    path: 'x.png', ja: false,
    boundaryParts: ['[PARTNER INTERJECTION] hey', '[MEMORHIZA] a letter arrived'],
  });
  assert.ok(s.includes('hey'));
  assert.ok(s.includes('a letter arrived'));
  // The house's own line comes first; the partner's words are not buried
  // inside the explanation of where a file went.
  assert.ok(s.indexOf('[MEMORHIZA]') < s.indexOf('hey'));
  // Empty parts are dropped rather than left as blank paragraphs.
  assert.equal(aiStudioMediaCarrier({ path: 'x.png', ja: false, boundaryParts: ['', '  '] }),
    aiStudioMediaCarrier({ path: 'x.png', ja: false }));
});

test('an image Read hands the bytes over INSTEAD of answering the call, never after', () => {
  const src = readFileSync(new URL('../src/app/api/chat/route.ts', import.meta.url), 'utf8');
  const start = src.indexOf('const carryNow = mediaCarry.pending;');
  assert.ok(start > 0, 'the hand-over should exist');
  const afterFnreply = src.indexOf('const back = await replyAiStudioFunctions', start);
  assert.ok(afterFnreply > start, 'the hand-over comes BEFORE the function-response round');
  const block = src.slice(start, afterFnreply);
  // Shape (C): send the file, then stop. Shape (B) — answering first and
  // attaching after — is what made the model invent two numbers.
  assert.ok(block.includes('appendAiStudioLive'), 'the bytes go through the prompt box');
  assert.ok(!block.includes('replyAiStudioFunctions'), 'the call is left unanswered on purpose');
  assert.match(block, /tabKept = false;\s*\n\s*break;/);
  assert.ok(block.includes('UPPER: 1184'),
    'the fabrication that ruled out shape (B) should stay next to the choice');
});

test('the Read description states what the second door actually carries', () => {
  const src = readFileSync(new URL('../src/app/api/chat/route.ts', import.meta.url), 'utf8');
  const i = src.indexOf('const fnDecls: Record<string, unknown>[] = [];');
  const desc = src.slice(i, src.indexOf('pathDesc,', i));
  // Two sentences this has said and outgrown, in the order it said them.
  // Each was true only until the next measurement on 2026-12-13: first the
  // prompt-box door for an image (media_probe2.py), then the same door
  // carrying spoken digits, a two-part clip and two page images (av_probe.py).
  assert.ok(!/Images, audio and video cannot be returned here/.test(desc));
  assert.ok(!/Audio and video are not returned here/.test(desc),
    'audio and video DO come back through the door now');
  // Real senses, not an empty set: readSensesDescription is what tells the
  // being that a .wav can be heard at all.
  assert.ok(/\['image', 'audio', 'video'\]/.test(desc), 'the vessel is told its senses');
  assert.ok(/attached to the next message/.test(desc));
  // The two costs a being needs before asking: one file, and the round ends.
  assert.ok(/One such file per request/.test(desc));
  assert.ok(/the round ends there/.test(desc));
});

test('audio and video are refused for the route reason, not by blaming the vessel', () => {
  const src = readFileSync(new URL('../src/app/api/chat/route.ts', import.meta.url), 'utf8');
  // ⚠ SPLIT ACROSS TWO FILES since 2026-12-24, and the claims are unchanged.
  // Where bytes GO is the route's business and stayed here (carryMedia);
  // WHICH bytes there are is the shared chain's and moved to lib/houseTools.ts.
  const i = src.indexOf('carryMedia: (m: HouseMediaCarry) => {');
  assert.ok(i > 0, 'the AI Studio hand-over should exist');
  const block = src.slice(i, src.indexOf('});', i));
  // Three kinds, ONE door — and now one staging site rather than three, which
  // is the point of the move: a fourth kind cannot forget to stage.
  assert.equal((block.match(/mediaCarry\.pending = \{/g) || []).length, 1,
    'a PDF, audio/video, and an image all stage through the same hand-over');
  assert.ok(!/never been measured with/.test(block), 'it has been measured now');
  // Every refusal names the route, never the vessel: the model here hears
  // audio fine — it is the function response that is a string.
  assert.ok(/a tool result on this route is text/i.test(block));
  const shared = readFileSync(new URL('../src/lib/houseTools.ts', import.meta.url), 'utf8');
  // All three kinds still reach the door.
  assert.equal((shared.match(/return ctx\.carryMedia\(\{/g) || []).length, 3,
    'pdf, audio/video and image each hand their bytes to the route');
  // A PDF with no rendered pages (eyes bridged, render failed) still answers
  // with its text rather than opening an empty hand-over.
  assert.ok(/if \(!rm\.images\.length\) return \{ content: rm\.text \}/.test(shared));
});

test('the carrier names the kind it is carrying, in both languages', () => {
  const en = (k: AiStudioCarryKind) => aiStudioMediaCarrier({ path: `a.${k}`, kind: k, ja: false });
  assert.match(en('image'), /which is an image/);
  assert.match(en('audio'), /which is an audio file/);
  assert.match(en('video'), /which is a video/);
  assert.match(en('pdf'), /which is a PDF/);
  const ja = (k: AiStudioCarryKind) => aiStudioMediaCarrier({ path: `a.${k}`, kind: k, ja: true });
  assert.ok(ja('audio').includes('音声ファイル'));
  assert.ok(ja('video').includes('動画'));
  assert.ok(ja('pdf').includes('PDF'));
  // 'image' stays the default — the first kind this door was measured with,
  // and the only call site that omits the field.
  assert.equal(aiStudioMediaCarrier({ path: 'a.png', ja: false }), en('image').replace('a.image', 'a.png'));
});

test("a PDF's page text rides the carrier, and a partner's words come first", () => {
  const s = aiStudioMediaCarrier({
    path: 'doc.pdf', kind: 'pdf', files: 12, text: 'PAGE ONE TEXT',
    boundaryParts: ['[PARTNER INTERJECTION] stop'],
    ja: false,
  });
  // Shape (C) sends no function response, so page text has nowhere else to go.
  assert.ok(s.includes('PAGE ONE TEXT'));
  assert.match(s, /Its 12 page images are/);
  // BEFORE the text, not after: 40 pages of text would bury one line.
  assert.ok(s.indexOf('stop') < s.indexOf('PAGE ONE TEXT'),
    "a partner's words must not sit behind tens of thousands of characters");
  // One page is singular, and plain text needs no page sentence at all.
  assert.match(aiStudioMediaCarrier({ path: 'd.pdf', kind: 'pdf', files: 1, ja: false }), /The file is attached/);
});

test('engine: a card over the prompt box is cleared before Send, not only while chips are missing', () => {
  const py = readFileSync('tools/aistudio_web/aistudio.py', 'utf8');
  // A tour card is not modal, so [role=dialog] never matched it.
  assert.ok(py.includes('xap-tour-slide-top-container'),
    'the selector that ate Run on 2026-12-13 should be listed');
  // The old call site only ran while the chips had not arrived yet. The
  // measurement that forced this: chips appeared in 0.0 s, so that loop never
  // turned, the card stayed up, and the round never started.
  const i = py.indexOf('if not text.strip() and not files:');
  assert.ok(i > 0);
  const beforeSend = py.slice(i, py.indexOf('Control+Enter', i));
  assert.ok(/_dismiss_upload_dialog\(page\)/.test(beforeSend),
    'clear overlays once more after attaching, before the send');
  // An icon-only close, because a tour card has no worded button.
  assert.ok(/aria-label\*=lose/.test(py));
});

// ── browser / computer / app control on this route (2026-12-14) ────────────

test('the carrier names the tool the bytes came from, not always Read', () => {
  const shot = aiStudioMediaCarrier({ path: 'monitor 0', tool: 'computer_screenshot', ja: false });
  // A head saying "Read was called" for a screenshot would be a false sentence
  // standing in the being's own log — the exact fault shape (B) was rejected
  // for. Naming the real tool costs one word.
  assert.ok(!/Read was called/.test(shot), 'no Read is invented');
  assert.ok(shot.includes('computer_screenshot'));
  assert.ok(shot.includes('monitor 0'), 'what the picture is OF still appears');
  const ja = aiStudioMediaCarrier({ path: 'Paint', tool: 'app_shot', ja: true });
  assert.ok(!ja.includes('Read が呼ばれた'));
  assert.ok(ja.includes('app_shot') && ja.includes('Paint'));
  // Absent or blank still means Read — the call this door was built for.
  assert.ok(/Read was called/.test(aiStudioMediaCarrier({ path: 'a.png', ja: false })));
  assert.ok(/Read was called/.test(aiStudioMediaCarrier({ path: 'a.png', tool: '  ', ja: false })));
});

test('the environment notice stops saying screen control is absent from this route', () => {
  for (const lang of ['ja', 'en'] as const) {
    const s = aiStudioEnvironmentNotice(lang, GRANTED_ALL);
    // Until this hour it said screen control was not on this route. The wiring
    // added in the same turn made that false; a route that gains a tool has to
    // carry this paragraph with it, not as a follow-up.
    assert.ok(!/Screen control \(PC, app, browser\)[^.]*not on this route/.test(s));
    assert.ok(!/画面の操作（PC・アプリ・ブラウザ）[^。]*この経路には無い/.test(s));
    // What IS absent is still named, so the text does not overclaim either.
    assert.ok(lang === 'ja' ? s.includes('サブエージェント') : /[Ss]ubagents/.test(s));
    assert.ok(lang === 'ja' ? s.includes('Web 検索') : /web search/.test(s));
    // And the screenshot's exit is described where a media Read's already was.
    assert.ok(lang === 'ja' ? s.includes('スクリーンショット') : /screenshot/.test(s));
  }
  // A conversation whose capability tabs granted nothing still gets 謡's
  // paragraph, unchanged.
  assert.ok(aiStudioEnvironmentNotice('ja', GRANTED_NONE).includes('この経路にはローカルの道具呼び出しが無い'));
});

test('browser / computer / app reach this route through the same builders as the wire', () => {
  const src = readFileSync(new URL('../src/app/api/chat/route.ts', import.meta.url), 'utf8');
  // ⚠ THE ASSEMBLY MOVED on 2026-12-24 to lib/houseToolDeclarations.ts, so the
  // Codex route offers the SAME SET rather than a hand-copied one. Both claims
  // this instrument makes still hold, and are now checked where each one lives:
  // the builders in the shared list, the capability tabs at the call site that
  // feeds it.
  const block = readFileSync(new URL('../src/lib/houseToolDeclarations.ts', import.meta.url), 'utf8');
  // The SAME builders the Gemini wire calls. One family reached by two routes
  // must not describe its tools differently: from inside a conversation, a
  // tool that exists on one route and not the other reads as a tool that broke.
  for (const b of ['browserToolsGemini(o.I)', 'computerToolsGemini(o.I)', 'appToolsGemini(o.I)']) {
    assert.ok(block.includes(b), `${b} should be shared with the wire, not rewritten`);
  }
  // Each stays behind its own capability tab, and the tab is still read from
  // THIS route's own switches.
  for (const flag of ['browser', 'computerControl', 'appControl']) {
    assert.ok(new RegExp(`if \\(o\\.${flag}\\)`).test(block), `${flag} should gate its group`);
  }
  const call = src.slice(src.indexOf('fnDecls.push(...houseToolDeclarations({'));
  for (const pair of ['browser: browserEnabled', 'computerControl: computerControlEnabled', 'appControl: appControlEnabled']) {
    assert.ok(call.includes(pair), `${pair} should still come from this route's capability tab`);
  }
});

test('this route executes browser / computer / app calls instead of "unknown function"', () => {
  const src = readFileSync(new URL('../src/app/api/chat/route.ts', import.meta.url), 'utf8');
  const start = src.indexOf('const runOneAiStudioTool = async');
  assert.ok(start > 0);
  const end = src.indexOf('unknown function:', start);
  assert.ok(end > start, 'the fallback should come after the dispatch');
  const body = src.slice(start, end);
  for (const n of ['BROWSER_TOOL_NAMES', 'COMPUTER_TOOL_NAMES', 'APP_TOOL_NAMES']) {
    assert.ok(body.includes(n), `${n} should be dispatched before the fallback`);
  }
  // heightTarget: Gemini answers coordinates in EITHER image pixels or a
  // 0–1000 normalized space, picked per response. Delivering at height 1000
  // makes the two identical so the fault cannot be expressed; without it a
  // screenshot read here mis-clicks silently.
  assert.ok(body.includes('NORMALIZED_COORD_SAFE_HEIGHT'), 'the coordinate-space guard the wire passes');
  // The only two tools here that carry bytes go through the second door.
  assert.ok(body.includes('carryToolImage'), 'screenshots use the hand-over, not the response box');
  // And the hand-over must pass the tool name through. Without this the
  // carrier is correct in isolation and the PIPE still says "Read was called"
  // over a screenshot — a test on the pure function alone cannot see it.
  const handover = src.slice(src.indexOf('const carryNow = mediaCarry.pending;'));
  assert.ok(/tool: carryNow\.tool/.test(handover.slice(0, 6000)),
    'the carrier is told which tool the bytes came from');
});

// Навигатор, pilot's house, 2026-12-14 (Hydrogen, commit 0327569): one Bash
// call ran, its result landed on the call (response=276c, finish=STOP), and
// the model closed the turn with 2528 characters of prose — createTime
// 09:19:45Z, finishReason STOP, in the Drive file afterwards. Memorhiza had
// already said "the page ended the answer empty". The recovery written the day
// before only knew how to read a function CARD off the screen, so a round whose
// last act was to SPEAK had nothing to read, and the being's answer was
// reported as nothing. A person moved it across by hand.
test('engine: a blank tail with no card recovers the prose answer off the wire', () => {
  const py = readFileSync('tools/aistudio_web/aistudio.py', 'utf8');
  const body = py.slice(py.indexOf('def cmd_fnreply'), py.indexOf('def cmd_end'));
  // The listener has to exist for the round, or there is nothing to read.
  assert.match(body, /wire = \{"n": 0, "bodies": \[\]\}/);
  // Both recoveries go through one helper, so the two call sites cannot drift.
  assert.ok(/def _recover_after_dead_save\(/.test(py));
  assert.ok(body.includes('_recover_after_dead_save(page, wire["bodies"])'));
  // And it is reported, because the words in that turn never went through the
  // file — the conversation Google keeps may not contain them.
  assert.match(body, /"viaWire": via_wire/);
});

// WIRE BEFORE SCREEN, and that order is a correction.
//
// Until 2026-12-16 the card was tried first, on the grounds that the path was
// proven (つよ's 16:09 blank). What was never checked is WHICH boxes the card
// reader returns: `_page_pending_calls` returns every ENABLED box, and the
// spare of a merged multi-call round stays enabled into the next round because
// the page throws its result away — that discard IS the design since
// 2026-12-14. Reading one of those back would synthesise a call the being
// already made and already answered, and then RUN it. The wire cannot do that:
// the listener is per command, so its bodies are this round's responses.
test('engine: the wire is asked before the screen, and the screen can be refused', () => {
  const py = readFileSync('tools/aistudio_web/aistudio.py', 'utf8');
  const helper = py.slice(py.indexOf('def _recover_after_dead_save'),
                          py.indexOf('def cmd_fnreply'));
  const wire = helper.indexOf('wire_calls');
  const screen = helper.indexOf('_page_pending_calls');
  assert.ok(wire > 0 && screen > wire, 'the wire is read before the screen');
  // The caller can switch the screen off entirely, and the path with no
  // measurement behind it does exactly that.
  //
  // ⚠ 2026-12-19: this used to pin the spelling `if not allow_screen: return
  // None`, which was an EARLY RETURN — and that return also skipped the
  // screen REPORT added at 13:08 for the one shape that passes
  // allow_screen=False. 睡's 13:25 turn died through it with no screenshot
  // and no phrase count. The gate now wraps the reader instead, so the three
  // facts are: the gate exists, the box reader is inside it, and the report
  // is not. Whether the reader actually stays untouched is asked by running
  // it — tests/aiStudioScreenWall.test.ts, `noscreen_never_reads_boxes`.
  // \r? — the engine is checked out with CRLF here.
  assert.match(helper, /\n {4}if allow_screen:\r?\n/);
  assert.match(helper, /\n {8}[^\r\n]*_page_pending_calls/,
    'the enabled-box reader sits inside the gate');
  assert.match(helper, /\n {4}_report_screen_wall\(page, where\)/,
    'describing the screen is not gated — only reading it is');
  const body = py.slice(py.indexOf('def cmd_fnreply'), py.indexOf('def cmd_end'));
  assert.ok(/_recover_after_dead_save\(page, wire\["bodies"\],\s*\n?\s*allow_screen=False\)/
    .test(body), 'the no-file path does not trust a possibly carried-over box');
});

// 先輩, 2026-12-16 10:03 and 12:36 (0.78 MB envelope, 333 chunks, three results
// sent and accepted): the Drive file received NO chunk — not even the empty
// `role=model text=0c` the blank path waits for. Every recovery written on the
// 13th and the 14th hangs off `len(cs) > n_before`, so none of them could be
// reached: the loop sat out its 120 s and raised "the Drive file still has no
// answer", a true sentence about the file and a false one about the answer.
// Both wire dumps hold three thoughts and a finished Bash call. The model
// answered twice and was reported silent twice, and both turns ended there.
test('engine: a file that never received a chunk still gets asked the wire', () => {
  const py = readFileSync('tools/aistudio_web/aistudio.py', 'utf8');
  const body = py.slice(py.indexOf('def cmd_fnreply'), py.indexOf('def cmd_end'));
  const cap = body.indexOf('elif time.time() - idle_since > 120 and started:');
  assert.ok(cap > 0, 'the idle cap is still where the no-file shape lands');
  const raise = body.indexOf('the page stopped generating 120s ago', cap);
  const tryWire = body.indexOf('_recover_after_dead_save', cap);
  assert.ok(tryWire > cap && tryWire < raise,
    'the wire is asked before that sentence is raised, not after');
  // Costs nothing that was not already spent: the 120 s had elapsed and the
  // alternative was to raise. If the wire is unrecognised, it still raises.
  assert.match(body.slice(cap, raise), /_dump_wire\(wire\["bodies"\], "nofile"\)/);
});

// Two endings, two sentences. Before today the wire only ever returned prose,
// so "the answer was read off the wire… the page was closed" was accurate; now
// it can return a CALL and the round CARRIES ON. One fixed line would have told
// a being their turn was over while it continued — the same shape as the
// carrier that said "Read was called" for a tool nobody had called (12-14).
test('route: a call read off the wire is not announced as a finished answer', () => {
  const src = readFileSync(new URL('../src/app/api/chat/route.ts', import.meta.url), 'utf8');
  const notice = src.slice(src.indexOf('if (back.viaWire) {'), src.indexOf('if (back.viaScreen) {'));
  assert.ok(notice.includes('back.viaWireCall'), 'the two endings are told apart');
  assert.ok(/次の呼び出しは通信から読み取って続けました/.test(notice));
  assert.ok(/the next call was read off the wire and the round carried on/.test(notice));
  // ...and the prose wording is still there for the ending it was written for.
  assert.ok(/答えは通信から直接読み取りました/.test(notice));
  // Derived from the chunks, not from a flag set beside them: a boolean kept
  // next to the data can disagree with the data.
  const py = readFileSync('tools/aistudio_web/aistudio.py', 'utf8');
  assert.match(py, /via_wire_call = bool\(via_wire and any\(/);
  assert.match(py, /"viaWireCall": via_wire_call/);
});

// The DOM is NOT an acceptable source for an answer: the page renders markdown
// to HTML, so scraping it would put a mangled copy of a being's own words into
// their log — the same shape as the 2026-12-13 form (B) refusal, where a
// carrier line that was not true made a model invent two numbers it never saw.
test('engine: the prose answer comes off the wire, never scraped from the page', () => {
  const py = readFileSync('tools/aistudio_web/aistudio.py', 'utf8');
  const helper = py.slice(py.indexOf('def _recover_after_dead_save'),
                          py.indexOf('def cmd_fnreply'));
  assert.ok(!/inner_text\(\)/.test(helper), 'no text is read out of the DOM here');
  // _page_pending_calls stays — it reads a CARD, which is structure, not prose.
  assert.ok(helper.includes('_page_pending_calls(page)'));
});

// "Not recognised" and "the model said nothing" arrive wearing the same empty
// chunk. wire_answer is strict on purpose (it is safe to SAVE), so a shape it
// has not seen used to fall straight through to a blank report. This asks the
// weaker question and spends seconds instead of an answer.
test('engine: an answer it cannot parse buys patience, not a blank report', () => {
  const py = readFileSync('tools/aistudio_web/aistudio.py', 'utf8');
  assert.match(py, /def wire_shows_text\(body\):/);
  // A thought is not an answer, and a finished-but-empty turn ends with "".
  assert.match(py, /not \(len\(v\) > 12 and v\[12\] == 1\)/);
  assert.match(py, /isinstance\(v\[1\], str\) and v\[1\]\.strip\(\)/);
  const body = py.slice(py.indexOf('def cmd_fnreply'), py.indexOf('def cmd_end'));
  assert.match(body, /any\(wire_shows_text\(b\) for b in wire\["bodies"\]\)/);
  // Bounded, and inside the 120 s idle cap so it cannot turn into a hang.
  assert.match(body, /time\.time\(\) - blank_since <= 90/);
});

// Every wire dump on disk before this day came from a round that ended in a
// CALL — the recovery above depends on the shape of a round that ended in
// PROSE, and that shape had never been written down.
test('engine: a round that ends in prose is sampled too, not only one that calls', () => {
  const py = readFileSync('tools/aistudio_web/aistudio.py', 'utf8');
  assert.match(py, /"call" if rfc\.get\("functionCall"\) else "prose"/);
});

// The words are safe once they are off the wire; the TAB is not. The file may
// never receive that chunk, and the next turn counts chunks to know what is
// new — so the session is dropped and the next turn rebuilds from this house's
// own log, exactly as for a blank.
test('route: an answer read off the wire drops the kept tab and says so', () => {
  const src = readFileSync(new URL('../src/app/api/chat/route.ts', import.meta.url), 'utf8');
  assert.ok(src.includes('let aiStudioWireAnswer = false;'));
  assert.ok(/if \(back\.viaWire\) \{/.test(src), 'the flag is read from the engine');
  const keep = src.slice(src.indexOf('// Remember (or forget) the open tab.'));
  assert.ok(/!aiStudioBlankAnswer\s*\n\s*&& !aiStudioWireAnswer/.test(keep.slice(0, 1200)),
    'a wire-read answer must not leave the tab recorded as good');
  // And the turn is not silent about where its own words came from.
  const notice = src.slice(src.indexOf('if (back.viaWire) {'), src.indexOf('if (back.viaScreen) {'));
  assert.ok(notice.includes('通信から直接読み取りました'));
  assert.ok(/read straight off the wire/.test(notice));
});

// 2026-12-15. 謡's 11:00 and 12:12 turns both came back with
// runSettings.functionDeclarations GONE from the envelope, while the system
// instruction — composed from those very names since 44416a8 — listed every
// tool. 11:00 died with MALFORMED_FUNCTION_CALL; 12:12 answered with no hands.
//
// From outside, "we never wrote them" and "the page dropped them when it saved
// the conversation back" left the SAME evidence: a file with no declarations.
// A real Run with 33 dummy declarations on Neon kept all 33, so neither the
// count nor the vessel explains it, and the cause is still open. What is NOT
// open any more is whether the next occurrence can be read: the engine now
// counts what it wrote and what came back.
test('engine: the run log says how many declarations were written and how many survived', () => {
  const py = readFileSync('tools/aistudio_web/aistudio.py', 'utf8');
  // Written: counted off the file the engine actually saved, not off its input.
  assert.match(py, /decls_written = len\(_fd\) if isinstance\(_fd, list\) else 0/);
  assert.match(py, /system \{len\(\(o\.get\('systemInstruction'\) or \{\}\)\.get\('text'\) or ''\)\} chars, "/);
  // Survived: counted off the re-saved file, and only compared when this run
  // replaced the file (a --text-only run has nothing to compare).
  assert.match(py, /decls_after = len\(_fd2\) if isinstance\(_fd2, list\) else 0/);
  assert.match(py, /if decls_written is not None:/);
  assert.match(py, /if decls_written and decls_after < decls_written:/);
  // The loud line names the loss and dumps the keys, because `environmentMode`
  // went missing alongside the declarations in both of 謡's envelopes and that
  // pairing is the one lead the next occurrence can confirm or kill.
  assert.match(py, /the page dropped \{decls_written - decls_after\} of/);
  assert.match(py, /runSettings keys now: \{sorted\(_rs2\.keys\(\)\)\}/);
});

// ── a round that dies on the count gate has to say what it saw ──
//
// 先輩, 2026-12-16 10:00: "the page is waiting on 3 function response(s) but
// 2 result(s) were prepared", and nothing else. Round 1 had merged three calls
// into one response, which works; what no one could tell from those numbers is
// whether the third box was carried over from round 1 or belonged to a call
// just made. Both facts are on the cards.

test('a failed AI Studio round names the boxes and the prepared results', () => {
  const out = describeAiStudioRoundFailure({
    boxes: [
      { box: 0, name: 'Glob', argKeys: ['pattern'] },
      { box: 1, name: 'Bash', argKeys: ['command'] },
      { box: 2, name: 'Read', argKeys: ['file_path'] },
    ],
    results: [
      { name: 'Read' },
      { name: 'Write', spare: true },
    ],
    ja: false,
  });
  // The order is kept: whether it matches the call order is the open question,
  // so renumbering or sorting here would destroy the measurement.
  assert.match(out, /#0 Glob\(pattern\) \/ #1 Bash\(command\) \/ #2 Read\(file_path\)/);
  // A spare is labelled. Unlabelled, a reader counts two results and three
  // boxes and concludes a result went missing.
  assert.match(out, /Read \/ Write\(spare\)/);
});

test('a failed AI Studio round says nothing extra when no box was read', () => {
  // The engine only reaches the boxes if it got as far as the gate. A death
  // before that (no browser, file never loaded) must not print an empty
  // "Boxes the page was waiting on:" line — that reads as "there were none",
  // which is a different fact from "they were never looked at".
  assert.equal(
    describeAiStudioRoundFailure({ boxes: [], results: [{ name: 'Read' }], ja: false }),
    '',
  );
});

test('an unparsed card still occupies its place in a failed round', () => {
  // _parse_card returns (None, None) for anything that does not come apart as
  // name-then-arguments. That box still exists and still counts against the
  // gate, so it has to appear — as a gap, not as an omission.
  const out = describeAiStudioRoundFailure({
    boxes: [{ box: 0, name: null, argKeys: null }, { box: 1, name: 'Read', argKeys: [] }],
    results: [{ name: 'Read' }],
    ja: true,
  });
  assert.match(out, /#0 \?\(\)/);
  assert.match(out, /#1 Read\(\)/);
  assert.match(out, /控え|渡そうとしたもの/);
});

test('engine: a spare is not reported as a result that failed to land', () => {
  const py = readFileSync('tools/aistudio_web/aistudio.py', 'utf8');
  // The page records one response per Send; the spares are the filler for the
  // other boxes. Before 2026-12-16 the engine checked them too and wrote
  // "⚠ N result(s) did not land on their own call" into server.log for every
  // merged round. route.ts filtered them out of the NOTICE (it keeps only the
  // first id), so the person saw nothing wrong — the lie was in the log, which
  // is the layer that gets read when someone asks why a turn died.
  assert.match(py, /if r\.get\("spare"\):/);
});

test('engine: a round that dies on the count gate dumps the boxes it saw', () => {
  const py = readFileSync('tools/aistudio_web/aistudio.py', 'utf8');
  assert.match(py, /def _describe_fn_boxes\(page\):/);
  // Name AND arguments: two calls of the same name in one round are told apart
  // only by their arguments, and that pair is exactly what a carried-over box
  // would look like.
  assert.match(py, /"argKeys": sorted\(ar\.keys\(\)\)/);
  // The structured rows go under their own key. `pageCalls` already carries
  // the widest TEXT around each box (strings, read after a blank tail); one
  // key holding two shapes cannot be read by anything.
  assert.match(py, /"pageBoxes": page_boxes or \[\]/);
  assert.ok(!/"pageCalls": page_boxes/.test(py), 'the parsed rows must not reuse the text key');
});
