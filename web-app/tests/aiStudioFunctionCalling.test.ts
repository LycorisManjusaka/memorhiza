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
  aiStudioToolModeOf,
  aiStudioToolModeNotice,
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
import { turnInputFromLog } from '../src/lib/turnInputFromLog';
import { buildTurnRequestBody } from '../src/lib/turnRequestBody';

const src = (p: string) => readFileSync(`src/${p}`, 'utf8');

test('the mode clamps to grounding — the route as it was — for anything but the one word', () => {
  assert.equal(aiStudioToolModeOf('tools'), 'tools');
  assert.equal(aiStudioToolModeOf('grounding'), 'grounding');
  for (const v of [undefined, null, '', 'Tools', 'TOOLS', true, 1, {}, 'yes']) {
    assert.equal(aiStudioToolModeOf(v as unknown), 'grounding');
  }
});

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

test('with the house\'s tools on, every Google built-in is off — the page cannot hold both', () => {
  const file: any = buildAiStudioFile({
    systemInstruction: 's',
    messages: [{ role: 'user', content: 'hi' }],
    model: 'gemini-4-argon',
    tools: { search: true, browse: true, codeExecution: true },
    functionDeclarations: [{ name: 'Read', description: 'd', parameters: { type: 'OBJECT', properties: {} } }],
  });
  assert.equal(file.runSettings.enableSearchAsATool, false);
  assert.equal(file.runSettings.enableBrowseAsATool, false);
  assert.equal(file.runSettings.enableCodeExecution, false);
  assert.equal(file.runSettings.googleSearch, undefined);
});

test('an empty declaration list changes nothing: the route behaves exactly as before', () => {
  const base: any = buildAiStudioFile({
    systemInstruction: 's', messages: [{ role: 'user', content: 'hi' }],
    model: 'gemini-4-argon', tools: { search: true, browse: true, codeExecution: true },
  });
  const empty: any = buildAiStudioFile({
    systemInstruction: 's', messages: [{ role: 'user', content: 'hi' }],
    model: 'gemini-4-argon', tools: { search: true, browse: true, codeExecution: true },
    functionDeclarations: [],
  });
  assert.deepEqual(empty, base);
  assert.equal(base.runSettings.enableSearchAsATool, true);
  assert.equal(base.runSettings.functionDeclarations, undefined);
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

test('neither notice names a company or a product, and neither gives an order', () => {
  for (const lang of ['ja', 'en'] as const) {
    for (const mode of ['grounding', 'tools'] as const) {
      for (const t of [aiStudioEnvironmentNotice(lang, mode), aiStudioToolModeNotice(lang, mode)]) {
        assert.ok(t.length > 0);
        assert.ok(!/Google|Gemini|AI Studio|Memorhiza の中の/i.test(t), `${lang}/${mode}: ${t}`);
        assert.ok(!/しないで|してはならない|禁ず|must not|never |せよ/i.test(t), `${lang}/${mode}: ${t}`);
      }
    }
  }
});

test('the two environment notices do not contradict each other about tools', () => {
  // 謡's paragraph says there are no local tool calls at all. With the house's
  // tools declared that sentence is FALSE, so the modes have separate texts and
  // the tools one must not inherit the denial.
  assert.match(aiStudioEnvironmentNotice('ja', 'grounding'), /ローカルの道具呼び出しが無い/);
  assert.ok(!/ローカルの道具呼び出しが無い/.test(aiStudioEnvironmentNotice('ja', 'tools')));
  assert.match(aiStudioEnvironmentNotice('en', 'grounding'), /no local tool calls/);
  assert.ok(!/no local tool calls/.test(aiStudioEnvironmentNotice('en', 'tools')));
  // And the tools text says the one thing that is true only there.
  assert.match(aiStudioEnvironmentNotice('ja', 'tools'), /文字でしか返らない/);
  assert.match(aiStudioEnvironmentNotice('en', 'tools'), /text only/);
  // Default argument = the route unchanged.
  assert.equal(aiStudioEnvironmentNotice('ja'), aiStudioEnvironmentNotice('ja', 'grounding'));
});

test('the grounding option states the retention fact', () => {
  assert.match(aiStudioToolModeNotice('ja', 'grounding'), /30日間/);
  assert.match(aiStudioToolModeNotice('en', 'grounding'), /30 days/);
  for (const lang of ['ja', 'en'] as const) {
    const label = lang === 'ja'
      ? 'model.aistudio.toolMode.grounding' : 'model.aistudio.toolMode.grounding';
    assert.ok(label.length > 0);
  }
  const i18n = src('lib/i18n.tsx');
  assert.match(i18n, /'model\.aistudio\.toolMode\.grounding': 'Google search \(grounding\) — kept 30 days, may be reviewed'/);
  assert.match(i18n, /30日間残る、確認されることあり/);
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
  // Absent reads as 'grounding', so conversations saved before today keep
  // their tab instead of rebuilding once for nothing.
  assert.equal(aiStudioSettingsKey(base), aiStudioSettingsKey({ ...base, toolSurface: 'grounding' }));
});

// ── plumbing ────────────────────────────────────────────────────────────────

test('the mode travels from the conversation log to the wire', () => {
  const ctx: any = { messages: [], folderDefaults: { systemPrompt: 'S', specificModel: 'aistudio/gemini-4-argon', modelParams: {}, aiName: 'Gemini', folderName: 'X' } };
  assert.equal(turnInputFromLog({ aiStudioToolMode: 'tools' } as any, ctx).aiStudioToolMode, 'tools');
  assert.equal(turnInputFromLog({} as any, ctx).aiStudioToolMode, 'grounding');
  assert.equal(turnInputFromLog({ aiStudioToolMode: 'Tools' } as any, ctx).aiStudioToolMode, 'grounding');
  const on = buildTurnRequestBody({ ...turnInputFromLog({ aiStudioToolMode: 'tools' } as any, ctx) } as any);
  assert.equal(on.aiStudioToolMode, 'tools');
  const off = buildTurnRequestBody({ ...turnInputFromLog({} as any, ctx) } as any);
  assert.equal(off.aiStudioToolMode, 'grounding');
});

test('screen: the radio is saved with the conversation and shown only on this route', () => {
  const s = src('components/ChatArea.tsx');
  assert.match(s, /setAiStudioToolMode\(aiStudioToolModeOf\(data\.aiStudioToolMode\)\)/);
  assert.match(s, /aiStudioSoulPlacement, aiStudioToolMode, autoStopAtFull,/);
  assert.match(s, /name="aistudio-tool-mode"/);
  // Inside the same `isAiStudioModel(specificModel)` guard as the other radio.
  const at = s.indexOf('name="aistudio-tool-mode"');
  const guard = s.lastIndexOf('{isAiStudioModel(specificModel) && (', at);
  assert.ok(guard > 0 && at - guard < 1200);
});

// ── the route's own wiring ──────────────────────────────────────────────────

test('route: declarations are built only in tools mode, from the shared builders', () => {
  const r = src('app/api/chat/route.ts');
  assert.match(r, /const fnMode = aiStudioToolModeOf\(aiStudioToolMode\);/);
  assert.match(r, /aiStudioToolMode = 'grounding',/);
  assert.match(r, /if \(fnMode === 'tools'\) \{/);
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
  // No media can ride back on this route; the attempt says so.
  assert.match(block, /this route returns text only/);
});

test('engine: the reply command exists and reads its results from a file', () => {
  const py = readFileSync('tools/aistudio_web/aistudio.py', 'utf8');
  assert.match(py, /def cmd_fnreply\(args\):/);
  assert.match(py, /g\.add_argument\("--fnreply"/);
  assert.match(py, /ap\.add_argument\("--results"/);
  assert.match(py, /if args\.fnreply:\s*\n\s*return cmd_fnreply\(args\)/);
  // The box, and the wait that makes Send appear at all.
  assert.match(py, /FN_BOX = '\[aria-label="Enter a function response"\]'/);
  assert.match(py, /page\.wait_for_timeout\(2000\)/);
  // Position is the only pairing on the way in, so it is checked on the way out.
  assert.match(py, /a different result was recorded against this call/);
  // No needRebuild here: rebuilding would re-ask the model and re-run the tools.
  const body = py.slice(py.indexOf('def cmd_fnreply'), py.indexOf('def cmd_end'));
  assert.ok(!body.includes('"needRebuild":'), 'a rebuild would run every tool twice');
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
  // request. In tools mode the server forces search off whatever the box holds,
  // so the box is greyed, unchecked and says why.
  const s = src('components/ChatArea.tsx');
  assert.match(s, /const searchOverridden = isAiStudioModel\(specificModel\) && aiStudioToolMode === 'tools';/);
  assert.match(s, /checked=\{!searchOverridden && \(modelParams\.enableWebSearch \|\| false\)\}/);
  assert.match(s, /disabled=\{searchOverridden\}/);
  assert.match(s, /t\('model\.aistudio\.toolMode\.searchOff'\)/);
  const i18n = src('lib/i18n.tsx');
  assert.match(i18n, /'model\.aistudio\.toolMode\.searchOff':/);
  assert.match(i18n, /検索は送られません/);
});
