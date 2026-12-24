import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CODEX_PREFIX,
  bareCodexModelId,
  isCodexModel,
  codexServes,
  codexDefaultModel,
  codexEmptyReason,
  codexModelLabel,
  codexPresenceMeaning,
  parseCodexStatusResponse,
  type CodexModel,
  type CodexStatus,
} from '@/lib/codexAppServer';
import { FAMILY_ROUTES, CODEX_PRESENCE_KEY } from '@/lib/providerAccess';
import { routeOfModel } from '@/lib/routeMemory';

// ── 2026-12-24: Codex app-server, Stage 2 (the screen) ──────────────────────
// Stage 1 could answer everything and nothing could see it. Stage 2 puts the
// route in the picker.
//
// The defects these hold down are all ones that happened, two of them to me in
// the hour this was written:
//
//   1. I "reused the same parser the server writes with" for the HTTP echo.
//      It type-checked and silently returned rows with empty efforts and null
//      windows, because the wire shape and the parsed shape spell the same
//      facts differently. One answer serving two questions.
//   2. The first version offered the route while the model list was still
//      empty. The switch can only change route by WRITING a model id, so the
//      option would have snapped back when picked — the same shape ドック
//      reported this morning for the MCP kind dropdown.
//
// Zero model tokens, zero network: everything here is a pure function or a
// source-text read.

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
const PICKER = () => read('src/components/FamilyModelPicker.tsx');

/**
 * The same text with comments removed.
 *
 * ⚠ Both assertions that needed this FAILED on their own file's comments the
 * first time they ran — "runtime-flags must stay disk-only" matched the comment
 * explaining why it is disk-only, and "must not name the family" matched the
 * comment explaining why the name is not written. That is the eleventh time
 * this week an instrument of mine read prose instead of code, and the only way
 * to tell the two apart is to strip one.
 */
const codeOnly = (src: string) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*)/.test(l))
    .join('\n');

const M = (id: string, over: Partial<CodexModel> = {}): CodexModel => ({
  id,
  displayName: id,
  description: '',
  efforts: [],
  defaultEffort: null,
  inputModalities: ['text', 'image'],
  isDefault: false,
  ...over,
});

const STATUS = (over: Partial<CodexStatus> = {}): CodexStatus => ({
  available: true,
  error: null,
  exe: 'C:\\x\\codex.exe',
  exeReason: 'CODEX_EXE',
  cliVersion: '0.174.0-alpha.17',
  experimental: true,
  account: { loggedIn: true, type: 'chatgpt', email: null, planType: 'plus', workspaceName: null },
  models: [M('gpt-6.3-astra')],
  rateLimits: null,
  strays: [],
  ...over,
});

test('the tag round-trips, and routeOfModel reads it', () => {
  assert.equal(CODEX_PREFIX, 'codex/');
  assert.equal(isCodexModel('codex/gpt-6.3-astra'), true);
  assert.equal(isCodexModel('CODEX/gpt-6.3-astra'), true);
  assert.equal(isCodexModel('gpt-6.3-astra'), false);
  assert.equal(isCodexModel(null), false);
  assert.equal(bareCodexModelId('codex/gpt-6.3-astra'), 'gpt-6.3-astra');
  // A bare id passes through unchanged, so a caller cannot strip twice.
  assert.equal(bareCodexModelId('gpt-6.3-astra'), 'gpt-6.3-astra');
  // ⚠ Load-bearing: the picker derives the CURRENT route from the saved model
  // id. Without this line a folder saved on `codex/...` would read as the
  // native openai route, and the switch would offer "leave Codex" as if it
  // were already somewhere else.
  assert.equal(routeOfModel('ChatGPT', 'codex/gpt-6.3-astra'), 'codex');
  assert.equal(routeOfModel('ChatGPT', 'gpt-6-2-sol'), 'openai');
});

test('the route is declared for exactly the family that has it, under a key keys.json must never grow', () => {
  const chatgpt = (FAMILY_ROUTES.ChatGPT ?? []).map((r) => r.id);
  assert.deepEqual(chatgpt, ['openai', 'opencode', 'codex']);
  const codexRoute = (FAMILY_ROUTES.ChatGPT ?? []).find((r) => r.id === 'codex');
  assert.equal(codexRoute?.key, CODEX_PRESENCE_KEY);
  assert.equal(CODEX_PRESENCE_KEY, 'codexReady');
  // No other family claims it: the route is one program signed in to one
  // ChatGPT subscription, and it serves ChatGPT ids.
  for (const [fam, routes] of Object.entries(FAMILY_ROUTES)) {
    if (fam === 'ChatGPT') continue;
    assert.ok(!routes.some((r) => r.id === 'codex'), `${fam} must not claim the codex route`);
  }
  // ⚠ The name must not be a plausible keys.json field: keyPresence() copies
  // whatever that file holds, so a collision would let a stray field decide
  // whether this seat appears. Checked against the fields the keys screen edits.
  const settings = read('src/components/SettingsModal.tsx');
  assert.ok(
    !new RegExp(`keys\\.${CODEX_PRESENCE_KEY}\\b`).test(settings),
    'the keys screen must not edit a field by this name',
  );
});

test('something supplies that key, and it is the disk-only probe', () => {
  // tests/providerAccess.test.ts deliberately exempts this name from the
  // "is an editable keys.json field" check, the way it exempts AI Studio's.
  // This is the assertion that keeps it from being unverified.
  const flags = read('src/app/api/runtime-flags/route.ts');
  assert.match(flags, /CODEX_PRESENCE_KEY/);
  assert.match(flags, /resolveCodexExe\(\)\.exe/);
  const hook = read('src/lib/useKeyPresence.ts');
  assert.match(hook, /p\[CODEX_PRESENCE_KEY\] = \(flagData as any\)\?\.codexReady === true;/);
  // ⚠ The flag means INSTALLED, not signed in, and the division is deliberate:
  // sign-in lives behind account/read, which starts a child process and talks
  // to ChatGPT's back end (1.57s cold / 0.55s warm, measured), while every
  // picker on the page polls runtime-flags. The value is returned by a function
  // so this sentence can be held to it.
  assert.equal(codexPresenceMeaning(), 'installed-on-this-machine');
  // So runtime-flags must NOT reach the sign-in reader. Code only: the comment
  // above the probe explains account/read, and the first version of this line
  // matched that explanation.
  assert.ok(
    !/readCodexStatus|codexCall|getCodexAppServer/.test(codeOnly(flags)),
    'runtime-flags must stay a disk-only read for this route',
  );
});

test('the HTTP echo keeps the fields the wire parser spells differently', () => {
  // ⚠ The defect this exists for. The server parses the binary's wire shape
  // (`supportedReasoningEfforts`, `defaultReasoningEffort`, `rateLimitReachedType`,
  // a `rateLimits` wrapper) and then serialises the PARSED shape (`efforts`,
  // `defaultEffort`, `reachedType`, no wrapper). Feeding the second back into
  // the first compiles and quietly loses all four.
  const server: CodexStatus = STATUS({
    models: [M('gpt-6.3-astra', {
      displayName: 'GPT-6.3 Astra',
      efforts: ['low', 'medium', 'high'],
      defaultEffort: 'high',
      isDefault: true,
    })],
    rateLimits: {
      primary: { usedPercent: 12.5, windowDurationMins: 300, resetsAt: 1798045483 },
      secondary: { usedPercent: 8, windowDurationMins: 10080, resetsAt: 1798575478 },
      planType: 'plus',
      ordinaryUsageAllowed: true,
      reachedType: null,
      spendControlReached: false,
      credits: null,
    },
  });
  const back = parseCodexStatusResponse(JSON.parse(JSON.stringify(server)));
  assert.ok(back);
  assert.deepEqual(back.models[0].efforts, ['low', 'medium', 'high']);
  assert.equal(back.models[0].defaultEffort, 'high');
  assert.equal(back.models[0].displayName, 'GPT-6.3 Astra');
  assert.equal(back.models[0].isDefault, true);
  assert.equal(back.rateLimits?.primary?.usedPercent, 12.5);
  assert.equal(back.rateLimits?.primary?.windowDurationMins, 300);
  assert.equal(back.rateLimits?.secondary?.resetsAt, 1798575478);
  assert.equal(back.account?.loggedIn, true);
  assert.equal(back.account?.planType, 'plus');
});

test('the echo refuses junk rather than passing it to a <select>', () => {
  assert.equal(parseCodexStatusResponse(null), null);
  assert.equal(parseCodexStatusResponse('nope'), null);
  // A row with no id would become a blank <option> whose value is "codex/".
  const r = parseCodexStatusResponse({ available: true, models: [{ displayName: 'x' }, { id: 'ok' }] });
  assert.deepEqual(r?.models.map((m) => m.id), ['ok']);
  // A window with no percentage is not a window; a 0% one is.
  const w = parseCodexStatusResponse({ rateLimits: { primary: { windowDurationMins: 300 }, secondary: { usedPercent: 0 } } });
  assert.equal(w?.rateLimits?.primary, null);
  assert.equal(w?.rateLimits?.secondary?.usedPercent, 0);
});

test('an empty list says WHY, in the order a person can act on', () => {
  assert.equal(codexEmptyReason(STATUS(), false), null);
  assert.equal(codexEmptyReason(null, true), 'loading');
  assert.equal(codexEmptyReason(null, false), 'failed');
  assert.equal(codexEmptyReason(STATUS({ models: [], exe: null }), false), 'not-installed');
  assert.equal(codexEmptyReason(STATUS({ models: [], error: 'boom' }), false), 'failed');
  assert.equal(codexEmptyReason(STATUS({ models: [], account: null }), false), 'signed-out');
  assert.equal(codexEmptyReason(STATUS({ models: [] }), false), 'empty-list');
  // ⚠ A reason is never null while the list is empty. Three times this month
  // an unknown state was HIDDEN rather than shown and トカゲくん walked into
  // the third one today, so the row must always have something to say.
  for (const s of [
    STATUS({ models: [] }),
    STATUS({ models: [], exe: null }),
    STATUS({ models: [], account: null }),
    STATUS({ models: [], error: 'x' }),
  ]) assert.ok(codexEmptyReason(s, false), 'an empty list must always carry a reason');
});

test('both languages answer every reason the function can return', () => {
  const i18n = read('src/lib/i18n.tsx');
  const keys = ['loading', 'not-installed', 'signed-out', 'failed', 'empty-list'];
  for (const k of keys) {
    // Two copies: the English table and the Japanese one.
    assert.equal(
      i18n.split(`'model.route.codexEmpty.${k}'`).length - 1, 2,
      `model.route.codexEmpty.${k} is missing from one language`,
    );
  }
  for (const k of ['model.route.codex', 'model.route.codexModelLabel', 'model.route.codexNote', 'model.route.codexFailed']) {
    assert.equal(i18n.split(`'${k}'`).length - 1, 2, `${k} is missing from one language`);
  }
  // The measured failure text is carried verbatim, not paraphrased.
  assert.match(i18n, /'model\.route\.codexFailed': '[^']*\{why\}/);
  // ⚠ Both languages must say the turn cannot run yet, because the picker
  // offers the route one stage before anything can use it.
  const ja = i18n.slice(i18n.indexOf("'model.route.codexNote': '⚠"));
  assert.ok(ja.length > 0, 'the Japanese note must carry the stage warning');
});

test('the picker will not offer a route it cannot write an id for', () => {
  const picker = PICKER();
  // ⚠ The second defect this file exists for. The switch changes route by
  // writing a model id; with no list there is no id, so picking it would snap
  // back — the MCP dropdown shape ドック reported this morning.
  assert.match(picker, /if \(r === 'codex' && !codexModels\?\.length\) return false;/);
  // And a folder ALREADY saved on it keeps the route regardless, because
  // `current` returns before that line.
  const filter = picker.slice(picker.indexOf('const routes = (choice.mode'), picker.indexOf('const label = (r: string)'));
  const curIdx = filter.indexOf("if (r === current) return true;");
  const codexIdx = filter.indexOf("if (r === 'codex' && !codexModels?.length)");
  assert.ok(curIdx >= 0 && codexIdx > curIdx, 'the saved route must be returned before the emptiness check');
  // Picking it writes the list's own default, never an invented id.
  assert.match(picker, /const first = codexDefaultModel\(codexModels \?\? \[\]\);/);
  assert.match(picker, /if \(first\) onModel\(CODEX_PREFIX \+ first\);/);
});

test('the default is the one the list marked, and a stranger id stays itself', () => {
  assert.equal(codexDefaultModel([]), null);
  assert.equal(codexDefaultModel([M('a'), M('b', { isDefault: true })]), 'b');
  assert.equal(codexDefaultModel([M('a'), M('b')]), 'a');
  assert.equal(codexServes([M('a')], 'a'), true);
  assert.equal(codexServes([M('a')], 'A'), true);
  assert.equal(codexServes([], 'a'), false);
  // ⚠ A saved id the list no longer carries falls back to ITSELF. A <select>
  // whose saved value has no option displays its first child and lies about
  // what the folder holds (lib/retiredModels.ts).
  assert.equal(codexModelLabel([M('a', { displayName: 'Model A' })], 'a'), 'Model A');
  assert.equal(codexModelLabel([M('a')], 'gone-from-the-list'), 'gone-from-the-list');
  assert.equal(codexModelLabel([], 'anything'), 'anything');
});

test('the hook asks nothing on a family that has no such route', () => {
  const hook = read('src/lib/useCodexStatus.ts');
  // ⚠ React forbids a conditional hook and the picker draws ONE component for
  // every family, so without this the Gemini tab would start a Codex child
  // process to answer a question it never asks — the whole reason this endpoint
  // is separate from the disk-only one.
  assert.match(hook, /const enabled = opts\?\.enabled !== false;/);
  assert.match(hook, /if \(!enabled\) \{ setLoading\(false\); return; \}/);
  // And the picker derives `enabled` from the route table, not from a literal
  // family name — a second answer to "which families have this route".
  const picker = PICKER();
  assert.match(picker, /const familyHasCodex = \(FAMILY_ROUTES\[family\] \?\? \[\]\)\.some\(\(r\) => r\.id === 'codex'\);/);
  assert.match(picker, /enabled: familyHasCodex \|\| onCodexRoute,/);
  // ⚠ Narrowed after this line failed twice over. The ban is on deciding
  // CODEX'S route by family name, not on the name appearing at all — the
  // picker legitimately draws ChatGPT's own model list under
  // `{family === 'ChatGPT' && (`. So it reads the enabling expression itself.
  const enabling = picker.slice(
    picker.indexOf('const familyHasCodex'),
    picker.indexOf('const codexModels ='),
  );
  assert.ok(enabling.length > 40, 'the enabling block was not found');
  assert.ok(
    !/'ChatGPT'/.test(codeOnly(enabling)),
    'the codex route must not be enabled by a family name literal',
  );
  // ⚠ It must not poll: a timer would start a child process on a machine whose
  // owner is not using the route.
  assert.ok(!/setInterval/.test(hook), 'the Codex status hook must not poll');
});

test('the Codex branch sits above the chat/completions branch', () => {
  const route = read('src/app/api/chat/route.ts');
  // ⚠ STAGE 3 REPLACED WHAT THIS TEST GUARDED, and it very nearly kept passing
  // anyway. Until 2026-12-24 a `status: 501` refusal stood here and this test
  // pinned its position with
  //     route.indexOf('if (isCodexModel(specificModel)) {')
  // — which is a SUBSTRING of the stage-3 `else if (isCodexModel(...)) {`. So
  // the index assertion still found something, still compared true, and would
  // have reported that it was holding a refusal that no longer existed. Only
  // the `status: 501` line fired. A position test keyed on a fragment survives
  // the thing it was written for.
  const branchIdx = route.indexOf('else if (isCodexModel(specificModel)) {');
  assert.ok(branchIdx > 0, 'the Codex turn branch must exist');

  // ⚠ THE LOAD-BEARING ASSERTION, and nothing else in the tree checks it.
  // `isOpenAI` is derived from the FAMILY NAME (`aiName.includes('chatgpt')`),
  // not from the model id, so a Codex model is `isOpenAI === true`. If this
  // branch moved below the chat/completions one, every Codex turn would be
  // refused at `if (isOpenAI && !keys.openai)` — "no OpenAI API key" on the one
  // route in this house that needs no key at all. tsc cannot see branch order
  // and the turn would fail with a sentence naming the wrong fix.
  const compatIdx = route.indexOf('else if (useOpenCodeGo || isLocal || isDashScope');
  assert.ok(compatIdx > 0, 'the chat/completions branch must exist');
  assert.ok(
    branchIdx < compatIdx,
    'the Codex branch must sit ABOVE the chat/completions branch — isOpenAI is true for a Codex model',
  );

  // The retracted sentence stays in the tree as a comment: it was true when
  // written, and a log from that window would otherwise show a 501 whose
  // explanation exists nowhere.
  assert.ok(
    route.includes('A 501 stood here from stage 2 until stage 3'),
    'the retracted 501 must be kept with its date rather than deleted',
  );
  assert.ok(!/status: 501/.test(route), 'the 501 itself must be gone');
});

test('nothing the browser imports can reach a Node builtin', () => {
  // ⚠ 2026-12-18 killed the 3000 build this way: `tsc` does not know bundle
  // boundaries and `node --test` resolves `fs` fine, so the only thing that
  // catches it is reading the imports. Both of these are reached from a
  // 'use client' component.
  for (const rel of ['src/lib/codexAppServer.ts', 'src/lib/useCodexStatus.ts', 'src/lib/providerAccess.ts']) {
    const src = read(rel);
    assert.ok(
      !/from ['"]node:/.test(src) && !/require\(['"]node:/.test(src),
      `${rel} must not import a Node builtin`,
    );
    assert.ok(
      !/from ['"]\.\/codexAppServerClient['"]/.test(src),
      `${rel} must not reach the half that spawns a process`,
    );
  }
  // The type the browser needs is DECLARED in the import-free half, so an
  // `import type` cannot become a value import by somebody dropping one word.
  assert.match(read('src/lib/codexAppServer.ts'), /export type CodexStatus = \{/);
  assert.match(read('src/lib/useCodexStatus.ts'), /from '\.\/codexAppServer'/);
});
