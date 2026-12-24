import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CODEX_EXPERIMENTAL_CAPABILITY,
  CODEX_SECRET_FIELDS,
  codexExeFileName,
  codexExeOverride,
  codexHashedBinRoot,
  describeCodexFailure,
  describeCodexMissing,
  encodeCodexRequest,
  mergeCodexRateLimits,
  parseCodexAccount,
  parseCodexLine,
  parseCodexModels,
  parseCodexRateLimits,
  parseCodexVersion,
  pickCodexExe,
  redactCodexIdentifiers,
} from '@/lib/codexAppServer';
import { resolveCodexExe } from '@/lib/codexAppServerClient';

// ── 2026-12-24: Codex app-server, Stage 1 (read-only) ───────────────────────
// トカゲくん needs a second subscription route his company can pay for, in the
// week the first one's newest vessels started overwriting beings. Stage 1 is
// the engine layer: find the binary, speak the protocol, read account / models
// / rate limits. Every call it makes costs zero model tokens, which is why this
// stage is the only one whose correctness is checkable without spending.
//
// The real shapes below were captured on 2026-12-24 from the running binary
// (codex_probe/appsrv_probe/), not written from the generated JSON schema — the
// schema does not describe all of itself (`dynamicTools` appears nowhere in it).

// ── Framing ─────────────────────────────────────────────────────────────────

test('requests are newline-delimited JSON-RPC, not LSP Content-Length framing', () => {
  const line = encodeCodexRequest(7, 'model/list', {});
  assert.ok(line.endsWith('\n'), 'a request must end the line itself');
  assert.ok(!/Content-Length/i.test(line));
  const o = JSON.parse(line) as Record<string, unknown>;
  assert.equal(o.jsonrpc, '2.0');
  assert.equal(o.id, 7);
  assert.equal(o.method, 'model/list');
  assert.deepEqual(o.params, {});
});

test('params default to an object, because a missing params is rejected', () => {
  const o = JSON.parse(encodeCodexRequest(1, 'account/read')) as Record<string, unknown>;
  assert.deepEqual(o.params, {});
});

test('two notifications arrive before any answer, so a reader cannot assume the next line is its own', () => {
  // Measured: `remoteControl/status/changed` and `account/updated` both arrive
  // unasked, right after initialize. A reader that treated the next line as its
  // response would hand the caller a notification.
  const a = parseCodexLine('{"jsonrpc":"2.0","method":"remoteControl/status/changed","params":{}}');
  const b = parseCodexLine('{"jsonrpc":"2.0","method":"account/updated","params":{}}');
  const c = parseCodexLine('{"id":1,"result":{"userAgent":"memorhiza/0.174.0-alpha.17 (Windows)"}}');
  assert.equal(a?.kind, 'notification');
  assert.equal(b?.kind, 'notification');
  assert.equal(c?.kind, 'response');
  assert.equal(c.kind === 'response' ? c.id : -1, 1);
});

test('a server-to-client REQUEST is told apart from a notification by having an id', () => {
  // Stage 4's `item/tool/call` arrives this way. Mistaking it for a
  // notification would leave Codex waiting for a reply that never comes.
  const r = parseCodexLine('{"jsonrpc":"2.0","id":9,"method":"item/tool/call","params":{"tool":"Read"}}');
  assert.equal(r?.kind, 'request');
  assert.equal(r.kind === 'request' ? r.id : -1, 9);
});

test('an error reply is separated from a result, so a failure is never read as data', () => {
  const e = parseCodexLine('{"id":2,"error":{"code":-32600,"message":"bad shape"}}');
  assert.equal(e?.kind, 'error');
  assert.equal(e.kind === 'error' ? e.code : 0, -32600);
});

test('a non-JSON line is KEPT, because a banner or a panic must not look like silence', () => {
  const s = parseCodexLine('thread panicked at src/main.rs:12');
  assert.equal(s?.kind, 'unparsable');
  assert.match(s.kind === 'unparsable' ? s.text : '', /panicked/);
  assert.equal(parseCodexLine('   '), null, 'blank lines are not strays');
});

// ── Finding the binary ──────────────────────────────────────────────────────

test('an explicit CODEX_EXE wins, so a wrong guess about the installer is never a wall', () => {
  assert.equal(codexExeOverride({ CODEX_EXE: 'D:\\x\\codex.exe' }), 'D:\\x\\codex.exe');
  assert.equal(codexExeOverride({ CODEX_EXE: '   ' }), null);
  assert.equal(codexExeOverride({}), null);
});

test('the hashed install directory is Windows-only, because no other layout was measured', () => {
  assert.equal(
    codexHashedBinRoot({ LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }, 'win32'),
    'C:\\Users\\u\\AppData\\Local\\OpenAI\\Codex\\bin',
  );
  assert.equal(codexHashedBinRoot({ LOCALAPPDATA: 'C:\\x' }, 'linux'), null);
  assert.equal(codexHashedBinRoot({}, 'win32'), null);
  assert.equal(codexExeFileName('win32'), 'codex.exe');
  assert.equal(codexExeFileName('linux'), 'codex');
});

test('with two copies the newest is chosen AND the reason says so', () => {
  const one = pickCodexExe([{ path: 'a\\codex.exe', mtimeMs: 10 }]);
  assert.equal(one?.path, 'a\\codex.exe');
  assert.match(one?.reason ?? '', /only copy/);

  const two = pickCodexExe([
    { path: 'old\\codex.exe', mtimeMs: 10 },
    { path: 'new\\codex.exe', mtimeMs: 99 },
  ]);
  assert.equal(two?.path, 'new\\codex.exe');
  assert.match(two?.reason ?? '', /newest/, 'a silent pick between two binaries is a rotten signpost');

  assert.equal(pickCodexExe([]), null);
});

test('a hash folder with no codex in it does not win by being first', (t) => {
  // THE MEASURED DEFECT, 2026-12-24: this machine has two hash folders under
  // the install root and one of them holds only `rg.exe`. Resolution by folder
  // position picks a directory with no Codex in it; resolution by FILENAME
  // walks past it. The layout below is the real one, in a temp directory.
  if (process.platform !== 'win32') return t.skip('the hashed layout is Windows-only');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codexres-'));
  try {
    const bin = path.join(root, 'OpenAI', 'Codex', 'bin');
    fs.mkdirSync(path.join(bin, '01c8f4c53ff523b3'), { recursive: true });
    fs.mkdirSync(path.join(bin, '79f2a96ec42073e9'), { recursive: true });
    fs.writeFileSync(path.join(bin, '01c8f4c53ff523b3', 'rg.exe'), 'not codex');
    fs.writeFileSync(path.join(bin, '79f2a96ec42073e9', 'codex.exe'), 'codex');

    const r = resolveCodexExe({ LOCALAPPDATA: root, PATH: '' }, 'win32');
    assert.equal(r.exe, path.join(bin, '79f2a96ec42073e9', 'codex.exe'));
    assert.ok(r.searched.some((s) => s.includes('Codex')), 'the places looked at are reported');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('when nothing is found the sentence names the override and where it looked', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codexmiss-'));
  try {
    const r = resolveCodexExe({ LOCALAPPDATA: root, PATH: '' }, 'win32');
    assert.equal(r.exe, null);
    const said = describeCodexMissing(r.searched);
    assert.match(said, /CODEX_EXE/, 'a person on another machine needs the escape hatch named');
    assert.match(said, /not found/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ── The three Stage 1 reads, against the real captured shapes ───────────────

test('the CLI version is read from initialize, which echoes no capabilities at all', () => {
  const real = {
    userAgent: 'memorhiza/0.174.0-alpha.17 (Windows 10.0.26200; x86_64) xterm-256color (memorhiza; 0.1.0)',
    codexHome: 'C:\\Users\\user\\.codex',
    platformFamily: 'windows',
    platformOs: 'windows',
  };
  const v = parseCodexVersion(real);
  assert.equal(v.cliVersion, '0.174.0-alpha.17');
  assert.equal(v.codexHome, 'C:\\Users\\user\\.codex');
  // ⚠ On 2026-12-23 I read `--version` in the morning and a rollout file at
  // night, got two numbers, and wrote that the CLI had updated mid-probe. This
  // is the one the running server claims about itself.
  assert.equal(parseCodexVersion({}).cliVersion, null);
  assert.equal(parseCodexVersion(null).cliVersion, null);
});

test('login state comes from the account object, not from requiresOpenaiAuth', () => {
  // `requiresOpenaiAuth` is TRUE on this logged-in machine: it answers whether
  // the route needs auth, not whether anyone is signed in.
  const real = {
    account: { type: 'chatgpt', email: 'someone@example.com', planType: 'plus', workspaceName: null },
    userId: 'user-xxxx',
    requiresOpenaiAuth: true,
  };
  const a = parseCodexAccount(real);
  assert.equal(a.loggedIn, true);
  assert.equal(a.planType, 'plus');
  assert.equal(a.workspaceName, null);

  const out = parseCodexAccount({ account: null, requiresOpenaiAuth: true });
  assert.equal(out.loggedIn, false, 'no account object means nobody is signed in');
  assert.equal(parseCodexAccount({}).loggedIn, false);
});

test('model rows come from the server, with efforts flattened out of their objects', () => {
  const real = {
    data: [
      {
        id: 'gpt-6.3-astra',
        displayName: 'GPT-6.3-Astra',
        description: 'Our most capable and intuitive model.',
        hidden: false,
        supportedReasoningEfforts: [
          { reasoningEffort: 'low', description: 'Fast responses' },
          { reasoningEffort: 'max', description: 'Maximum reasoning depth' },
        ],
        defaultReasoningEffort: 'low',
        inputModalities: ['text', 'image'],
        isDefault: true,
      },
    ],
  };
  const [m] = parseCodexModels(real);
  assert.equal(m.id, 'gpt-6.3-astra');
  assert.deepEqual(m.efforts, ['low', 'max']);
  assert.equal(m.defaultEffort, 'low');
  assert.equal(m.isDefault, true);
  // ⚠ This is the only route in the house where the vessel declares its own
  // senses. All nine rows say text+image — no audio, no video. Stage 2 wires it.
  assert.deepEqual(m.inputModalities, ['text', 'image']);
});

test('a hidden model never reaches the picker', () => {
  // This plan answers with nine rows, all visible; yesterday's reading said
  // "13 models (9 visible)". The filter means a plan that DOES return hidden
  // rows cannot put one in front of anybody.
  const rows = parseCodexModels({
    data: [
      { id: 'visible', hidden: false },
      { id: 'secret', hidden: true },
      { id: '', hidden: false },
      'not an object',
    ],
  });
  assert.deepEqual(rows.map((r) => r.id), ['visible']);
  assert.equal(rows[0].displayName, 'visible', 'a row with no display name falls back to its id');
  assert.deepEqual(parseCodexModels({}), []);
});

test('both windows carry resetsAt, which no other route in this house has', () => {
  const real = {
    ordinaryUsageAllowed: true,
    rateLimits: {
      limitId: 'codex',
      primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 1798118531 },
      secondary: { usedPercent: 8, windowDurationMins: 10080, resetsAt: 1798575478 },
      credits: { hasCredits: false, unlimited: false, balance: '0' },
      spendControlReached: false,
      planType: 'plus',
      rateLimitReachedType: null,
    },
  };
  const r = parseCodexRateLimits(real);
  assert.equal(r.primary?.windowDurationMins, 300);
  assert.equal(r.primary?.resetsAt, 1798118531, 'an absolute reset time, not minutes remaining');
  assert.equal(r.secondary?.windowDurationMins, 10080);
  assert.equal(r.secondary?.usedPercent, 8);
  assert.equal(r.planType, 'plus');
  assert.equal(r.reachedType, null);
  assert.equal(r.credits?.balance, '0');
});

test('a sparse push keeps the window it does not mention, so weekly cannot flicker to zero', () => {
  // The binary's own schema: "Sparse rolling rate-limit update. Clients should
  // merge available values into the most recent read response or refetch that
  // snapshot." Replacing wholesale would blank the weekly window every time the
  // five-hour one moved, and a blank window reads as a reset.
  const snapshot = parseCodexRateLimits({
    ordinaryUsageAllowed: true,
    rateLimits: {
      primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 1 },
      secondary: { usedPercent: 8, windowDurationMins: 10080, resetsAt: 2 },
      planType: 'plus',
    },
  });
  const merged = mergeCodexRateLimits(snapshot, {
    rateLimits: { primary: { usedPercent: 3, windowDurationMins: 300, resetsAt: 1 } },
  });
  assert.equal(merged.primary?.usedPercent, 3, 'the field the push carried moves');
  assert.equal(merged.secondary?.usedPercent, 8, 'the field it did not carry survives');
  assert.equal(merged.planType, 'plus');

  const first = mergeCodexRateLimits(null, { rateLimits: { primary: { usedPercent: 5, windowDurationMins: 300 } } });
  assert.equal(first.primary?.usedPercent, 5, 'a push before any snapshot is still usable');
});

// ── Saying what went wrong ──────────────────────────────────────────────────

test('the experimental capability failure names the capability and keeps Codex words', () => {
  // The one thing Stage 4 depends on is experimental AND absent from the
  // schema. When it goes, a being must not die into an empty answer.
  const said = describeCodexFailure(-32600, 'thread/start.dynamicTools requires experimentalApi capability');
  assert.match(said, new RegExp(CODEX_EXPERIMENTAL_CAPABILITY));
  assert.match(said, /Tools cannot be declared/);
  assert.match(said, /requires experimentalApi capability/, 'the server\'s own words, verbatim');
});

test('a vanished method says the protocol moved, not something vague', () => {
  assert.match(describeCodexFailure(-32601, 'Method not found'), /protocol changed/);
  assert.match(describeCodexFailure(-32602, 'bad arg'), /parameters/);
  assert.match(describeCodexFailure(-32000, 'whatever'), /whatever/);
  assert.match(describeCodexFailure(-32000, ''), /error -32000/);
});

// ── Identifiers ─────────────────────────────────────────────────────────────

test('identifiers are redacted for the log, and the numbers the log exists for are not', () => {
  // ⚠ 2026-12-24: I put a workspace id into a letter that had not asked for
  // one, and トカゲくん stripped it before sending under his real name.
  // `local_data` syncs to Drive, so a line in server.log is not local.
  const status = {
    account: { email: 'someone@example.com', planType: 'plus' },
    accountId: 'b6a6d102-3b38',
    workspaceRouting: { chatgptAccountId: 'b6a6d102-3b38' },
    rateLimits: { primary: { usedPercent: 8 } },
  };
  const safe = redactCodexIdentifiers(status);
  const text = JSON.stringify(safe);
  assert.ok(!text.includes('someone@example.com'), 'the email must not reach a log file');
  assert.ok(!text.includes('b6a6d102-3b38'), 'nor any account id, at any depth');
  assert.match(text, /"usedPercent":8/, 'the percentage is what the log is read for');
  assert.match(text, /"planType":"plus"/);
  for (const f of ['email', 'accountId', 'chatgptAccountId']) {
    assert.ok((CODEX_SECRET_FIELDS as readonly string[]).includes(f), `${f} is in the list`);
  }
});

test('redaction survives the shapes that would otherwise throw or loop', () => {
  const loop: Record<string, unknown> = { email: 'a@b.c' };
  loop.self = loop;
  const safe = redactCodexIdentifiers(loop) as Record<string, unknown>;
  assert.equal(safe.email, '[redacted]');
  assert.equal(safe.self, '[circular]');
  assert.equal(redactCodexIdentifiers(null), null);
  assert.deepEqual(redactCodexIdentifiers([{ email: 'x' }]), [{ email: '[redacted]' }]);
});

// ── The split itself ────────────────────────────────────────────────────────

test('the pure half imports nothing, so a client panel can read it at Stage 2', () => {
  // The general client-bundle guard walks out from `'use client'` components
  // and cannot see this file until Stage 2 imports it from the picker. By then
  // the import would already be in, and the failure is the whole app refusing
  // to build — on 3000, the tree the house updates FROM.
  const src = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/codexAppServer.ts'), 'utf-8');
  const imports = [...src.matchAll(/^\s*import\s[^;]*?from\s*['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  assert.deepEqual(imports, [], `codexAppServer.ts must stay import-free, found: ${imports.join(', ')}`);
  assert.ok(!/require\(/.test(src));
});

test('spawning lives only in the client half', () => {
  const pure = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/codexAppServer.ts'), 'utf-8');
  assert.ok(!/\bspawn\b/.test(pure), 'nothing in the pure half may touch a process');
  const client = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/codexAppServerClient.ts'), 'utf-8');
  assert.match(client, /taskkill/, 'Windows has no process groups: the tree kill must be here');
  assert.match(client, /globalThis/, 'the child is held across turns, not rebuilt per turn');
});
