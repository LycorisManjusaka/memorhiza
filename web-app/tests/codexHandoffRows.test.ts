// Codex in the change_model reference window (トカゲくん, 2026-12-25:
// 「『モデル一覧…』の中に、選べる業として Codex 系を足してくれない？これがないと
// change_model ちゃんとできないから」).
//
// Two things make this route different from the other two prefixed roads, and
// both are what these tests hold:
//
//   1. There is NO CATALOGUE. Stage 2 took the model list from the program and
//      deliberately wrote none down, so the rows must be built from whatever
//      came back on the click. A test that pins a fixed set of ids would be
//      asserting the table this route does not have.
//   2. A `codex/` id has the SAME SPELLING as the bare OpenAI one. So the
//      reachability sieve has to judge the row by its prefix — and until
//      2026-12-25 it did not, because PREFIX_ROUTE had never been told about
//      `codex`. The consequence ran both ways (a bare gpt row offered in a
//      house with no OpenAI key, a codex row offered in one with no Codex), and
//      the second half is the one トカゲくん walked into on the road itself: a
//      bare `gpt-6.2-sol` turn that answered with 0 tokens and no words.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  codexHandoffRows, codexHandoffNote, CODEX_PREFIX, isCodexModel,
  type CodexModel, type CodexStatus,
} from '@/lib/codexAppServer';
import { sniffImageMime } from '@/lib/houseTools';
import { parseHandoffModels, resolveHandoff, sameVessel } from '@/lib/modelHandoff';
import { modelRowReachable, filterModelFill, CODEX_PRESENCE_KEY } from '@/lib/providerAccess';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

/** Code only. A comment describing this wiring would otherwise answer for it. */
const codeOnly = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');

const model = (id: string, displayName = ''): CodexModel => ({
  id, displayName, description: '', efforts: ['low', 'high'],
  defaultEffort: 'low', inputModalities: ['text', 'image'], isDefault: false,
});

const status = (over: Partial<CodexStatus> = {}): CodexStatus => ({
  available: true, error: null, exe: 'C:\\codex.exe', exeReason: null,
  cliVersion: '0.174.0', experimental: true,
  account: { loggedIn: true, type: 'chatgpt', email: null, planType: 'plus', workspaceName: null },
  models: [model('gpt-6-luna', 'GPT-6-Luna')], rateLimits: null, strays: [],
  ...over,
});

test('every Codex row parses as an allow-list row, on the ChatGPT family', () => {
  const rows = codexHandoffRows([model('gpt-6-luna', 'GPT-6-Luna'), model('gpt-6.3-astra', 'GPT-6.3-astra')]);
  const parsed = parseHandoffModels(rows.join('\n'));
  assert.equal(parsed.length, 2);
  for (const m of parsed) {
    // The family column is what the route branches on; a wrong one here lands
    // the turn in chat/completions and is refused for a missing key (Stage 3).
    assert.equal(m.family, 'ChatGPT');
    assert.ok(isCodexModel(m.specificModel), m.specificModel);
    assert.match(m.label, /\(Codex\)/);
    // Every Codex model reasons; the column is advisory but must not SAY off.
    assert.equal(m.thinking, true);
  }
  assert.deepEqual(parsed.map((m) => m.specificModel), ['codex/gpt-6-luna', 'codex/gpt-6.3-astra']);
});

test('the rows are the live list, not a table — an unknown id still gets a row', () => {
  // The point of the whole arrangement: a model nobody here has heard of is
  // offered the moment the program answers with it. A catalogue would drop it.
  const rows = codexHandoffRows([model('gpt-7-unheard-of', 'GPT-7 Unheard Of')]);
  assert.equal(rows.length, 1);
  assert.match(rows[0], /codex\/gpt-7-unheard-of/);
  // And an empty answer produces no rows at all rather than a remembered set.
  assert.deepEqual(codexHandoffRows([]), []);
});

test('a missing displayName falls back to the id, never to an empty label', () => {
  const parsed = parseHandoffModels(codexHandoffRows([model('gpt-6-luna')]).join('\n'));
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].label, 'gpt-6-luna (Codex)');
});

test('four reasons for an empty section each name their own state', () => {
  // ⚠ The first version of this test asserted only that the four strings
  // DIFFER, and a break that collapsed signed-out into the not-installed
  // sentence passed it — because the not-installed one appends a reason, so the
  // two still differed by that suffix while telling the reader the same thing
  // and dropping the one actionable step. A uniqueness check cannot disagree
  // with a collapse-by-prefix. So each case is pinned on its own content.
  const signedOut = { loggedIn: false, type: null, email: null, planType: null, workspaceName: null };
  const cases: Array<[string, string | null, RegExp]> = [
    ['fetch failed', codexHandoffNote(null, 'HTTP 500'), /HTTP 500/],
    ['no answer', codexHandoffNote(null, null), /\/api\/codex\/status/],
    ['not installed', codexHandoffNote(status({ available: false, error: 'codex.exe not found' }), null), /codex\.exe not found/],
    // The only case with something the reader can DO about it must say it.
    ['signed out', codexHandoffNote(status({ account: signedOut }), null), /sign in/i],
    ['empty list', codexHandoffNote(status({ models: [] }), null), /no models/i],
  ];
  for (const [name, note, wants] of cases) {
    assert.ok(note, `${name} produced no explanation`);
    assert.ok(note!.startsWith('#'), `${name} must be a comment line: ${note}`);
    assert.ok(wants.test(note!), `${name} does not name its own state: ${note}`);
  }
  // Rows exist -> nothing to explain.
  assert.equal(codexHandoffNote(status(), null), null);
});

test('a Codex row is judged by Codex, and a bare gpt row is not', () => {
  // The defect this pins ran in BOTH directions, so both are asserted.
  const codexOnly = { [CODEX_PRESENCE_KEY]: true };
  const keyOnly = { openai: true };

  assert.equal(modelRowReachable('ChatGPT', 'codex/gpt-6.3-astra', codexOnly), true);
  assert.equal(modelRowReachable('ChatGPT', 'codex/gpt-6.3-astra', keyOnly), false);
  // ...and the half that was already live before this route had any rows: a
  // bare id is the paid API, which the Codex program does not pay for.
  assert.equal(modelRowReachable('ChatGPT', 'gpt-6.3-astra', codexOnly), false);
  assert.equal(modelRowReachable('ChatGPT', 'gpt-6.3-astra', keyOnly), true);
  // The Go road keeps its own answer, unaffected by either.
  assert.equal(modelRowReachable('ChatGPT', 'opencode/gpt-6.3-astra', { opencode: true }), true);
  assert.equal(modelRowReachable('ChatGPT', 'opencode/gpt-6.3-astra', codexOnly), false);
});

test('the window drops Codex rows a house cannot reach, section and all', () => {
  const text = [
    '# ── Codex (ChatGPT subscription, no API key) ───────────────────────',
    '# Needs the Codex program installed and signed in.',
    ...codexHandoffRows([model('gpt-6-luna', 'GPT-6-Luna')]),
    '',
    '# ── Local (LM Studio) — currently loaded models ────────────────────',
    '# No local models currently loaded in LM Studio.',
  ].join('\n');
  // No Codex: the rows go, and the header and explanation go with them.
  const without = filterModelFill(text, { openai: true });
  assert.ok(!without.includes('codex/gpt-6-luna'));
  assert.ok(!without.includes('Codex (ChatGPT subscription'));
  // A section that never had data rows is KEPT: its comment is the answer to
  // "why is nothing here".
  assert.ok(without.includes('No local models currently loaded'));
  // With Codex, the row survives.
  assert.ok(filterModelFill(text, { [CODEX_PRESENCE_KEY]: true }).includes('codex/gpt-6-luna'));
});

test('the subscription seat and the paid seat are two handoff targets', () => {
  // This is the thing the rows exist FOR: both ids spell the same model, and a
  // being must be able to ask for one of them and get that one.
  const list = codexHandoffRows([model('gpt-6.3-astra', 'GPT-6.3-astra')])
    .concat('ChatGPT | gpt-6.3-astra | on | GPT-6.3-astra').join('\n');
  const onClaude = { family: 'Claude', specificModel: 'claude-opus-5' };
  const toCodex = resolveHandoff(list, 'codex/gpt-6.3-astra', onClaude);
  assert.equal(toCodex.kind, 'accept');
  assert.equal(toCodex.kind === 'accept' && toCodex.model.specificModel, 'codex/gpt-6.3-astra');
  assert.equal(resolveHandoff(list, 'gpt-6.3-astra', onClaude).kind, 'accept');
  // On Codex, asking for the bare id is a real switch (another road, another
  // bill) rather than "already".
  const onCodex = { family: 'ChatGPT', specificModel: 'codex/gpt-6.3-astra' };
  assert.equal(resolveHandoff(list, 'gpt-6.3-astra', onCodex).kind, 'accept');
  assert.equal(resolveHandoff(list, 'codex/gpt-6.3-astra', onCodex).kind, 'already');
  assert.equal(sameVessel(onCodex, { specificModel: 'gpt-6.3-astra' }), false);
  // A list granting only the paid seat does not grant the subscription seat.
  assert.equal(
    resolveHandoff('ChatGPT | gpt-6.3-astra | on', 'codex/gpt-6.3-astra', onClaude).kind,
    'unknown',
  );
});

test('the window asks the program on the click, and never on mount', () => {
  const chat = codeOnly(read('src/components/ChatArea.tsx'));
  // Asked exactly once, inside the browse handler.
  assert.equal(chat.split("fetch('/api/codex/status'").length - 1, 1);
  // ⚠ The hook this file already holds must stay gated on the current vessel
  // being Codex. Mounting it unconditionally would start a child process for
  // every being that opens a conversation — the reason that endpoint is
  // separate from /api/runtime-flags at all.
  assert.match(chat, /useCodexStatus\(\{\s*enabled:\s*isCodexRoute\s*\}\)/);
  // The rows reach the window through the builder, not by being pasted in.
  assert.match(chat, /buildAllModelsFill\(liveLocal,\s*liveErr,\s*\{\s*rows:\s*codexRows,\s*note:\s*codexNote\s*\}\)/);
  assert.match(chat, /codexHandoffRows\(st\.models\)/);
});

test('an unasked Codex section is absent, not empty', () => {
  const chat = codeOnly(read('src/components/ChatArea.tsx'));
  // A header with nothing under it says "this route has no models", which is a
  // different statement from "nobody asked" — so the whole section is gated.
  const i = chat.indexOf('Codex (ChatGPT subscription');
  assert.ok(i > 0, 'the Codex section header is gone from the builder');
  const before = chat.slice(0, i);
  // ⚠ Asserted as a boolean, not with assert.match on the file: a failing
  // match prints the WHOLE 314k source, four times over today.
  assert.ok(/if\s*\(codex\)\s*\{/.test(before.slice(-400)), 'the Codex section is not gated on `codex`');
  // The prefix is written once, in the module that owns it — not spelled again
  // in the builder, where it would be a second answer to the same question.
  const lib = codeOnly(read('src/lib/codexAppServer.ts'));
  assert.ok(/CODEX_PREFIX \+ m\.id/.test(lib), 'rows must be built from CODEX_PREFIX');
  assert.ok(!/['"]codex\//.test(codeOnly(read('src/components/ChatArea.tsx'))), 'ChatArea spells the prefix itself');
  assert.equal(CODEX_PREFIX, 'codex/');
});

// ── The image mime, found from inside the route (2026-12-25) ───────────────
// Riding Codex, a `Read` of 『土の下の茎』's jacket came back as a picture the
// model described correctly — and labelled `image/png` while being a JPEG.
// HouseMediaCarry carried no mime at all, so the branch had nothing left but to
// guess. Neither end showed anything wrong, which is why these pin the BYTES.

test('the image mime comes from the bytes, not the filename', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const gif = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
  const webp = Buffer.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);
  assert.equal(sniffImageMime(png), 'image/png');
  assert.equal(sniffImageMime(jpg), 'image/jpeg');
  assert.equal(sniffImageMime(gif), 'image/gif');
  assert.equal(sniffImageMime(webp), 'image/webp');
  assert.equal(sniffImageMime(Buffer.from([0x42, 0x4d, 0, 0])), 'image/bmp');
  // ⚠ Unknown is null, not a guess — the whole defect was a guess standing in
  // for an answer nobody had.
  assert.equal(sniffImageMime(Buffer.from('hello world')), null);
  assert.equal(sniffImageMime(Buffer.alloc(0)), null);
  // A truncated RIFF header is not WEBP: the check must read past byte 8.
  assert.equal(sniffImageMime(Buffer.from([0x52, 0x49, 0x46, 0x46])), null);
});

test('the Codex branch labels an image with its own mime', () => {
  const route = codeOnly(read('src/app/api/chat/route.ts'));
  // The data URL is built from the file's mime, with the fallback visible.
  assert.ok(/data:\$\{mime\};base64,\$\{f\.base64\}/.test(route), 'the data URL does not use the measured mime');
  assert.ok(!/data:image\/\$\{m\.kind === 'pdf' \? 'jpeg' : 'png'\}/.test(route), 'the hardcoded mime is still there');
  // And the chain really sniffs rather than reading the path.
  const tools = codeOnly(read('src/lib/houseTools.ts'));
  assert.ok(/sniffImageMime\(bin\.data\)/.test(tools), 'the image branch does not sniff the bytes');
  assert.ok(!/sniffImageMime\(p\)/.test(tools), 'the mime is taken from the path');
});
