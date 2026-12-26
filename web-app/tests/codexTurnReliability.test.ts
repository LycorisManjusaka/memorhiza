import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CODEX_SERVER_REQUEST_REFUSED,
  encodeCodexError,
  encodeCodexReply,
  parseCodexLine,
} from '@/lib/codexAppServer';
import {
  codexHistoryItems,
  codexServerRequestRefusal,
  formatCodexDiagLine,
} from '@/lib/codexTurn';
import { attachToolResult, normaliseToolCall } from '@/lib/turnEvents';
import { TOOL_HISTORY_PLACEHOLDER } from '@/lib/toolHistory';

// 2026-12-26 — three measured defects on the Codex route:
//   1. `tool_call` frames lacked `toolUseId` while `tool_result` frames carried
//      `call.callId`, so `attachToolResult` dropped every Codex tool result
//      (0/17 in ナビゲーター's log while AI Studio/Claude saved 100%).
//   2. Eight of Codex's 10 server→client request methods were never answered;
//      a thread-scoped non-tool request or a string `id` fell through and left
//      Codex waiting until the partner pressed Stop.
//   3. `codexHistoryItems` dropped assistant tool calls (and dropped wordless
//      tool-only assistant turns entirely), so Codex forgot prior turns' work.

const code = (rel: string) =>
  fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');

test('parseCodexLine accepts string request ids (RequestId = string | number)', () => {
  const req = parseCodexLine('{"jsonrpc":"2.0","id":"req-abc","method":"item/commandExecution/requestApproval","params":{"threadId":"t1"}}');
  assert.deepEqual(req, {
    kind: 'request', id: 'req-abc', method: 'item/commandExecution/requestApproval',
    params: { threadId: 't1' },
  });
  const res = parseCodexLine('{"jsonrpc":"2.0","id":"req-abc","result":{}}');
  assert.equal(res?.kind, 'response');
  assert.equal(res && res.kind === 'response' ? res.id : null, 'req-abc');
});

test('replies and errors echo string ids and stay single-line NDJSON', () => {
  const a = encodeCodexReply('req-1', { ok: true });
  assert.equal(a, '{"jsonrpc":"2.0","id":"req-1","result":{"ok":true}}\n');
  const b = encodeCodexError('req-2', -32601, 'nope');
  const parsed = JSON.parse(b);
  assert.equal(parsed.id, 'req-2');
  assert.equal(parsed.error.code, -32601);
  assert.ok(b.endsWith('\n') && b.trim().split('\n').length === 1);
});

test('Codex tool result attaches by toolUseId when tool_call carries it', () => {
  // Exact frames produced by route.ts's Codex branch:
  const callFrame = { name: 'Read', input: { path: 'a.txt' }, toolUseId: 'call_123', at: 1 };
  const calls = [normaliseToolCall({ call: callFrame } as any, 0)!];
  const ok = attachToolResult(calls, { name: 'Read', result: 'CONTENTS', id: 'call_123' } as any);
  assert.equal(ok, true);
  assert.equal(calls[0].result, 'CONTENTS');

  // Control: without `toolUseId` on the recorded call, the same id-keyed result
  // is dropped (proves why the one field was load-bearing).
  const without: Record<string, unknown>[] = [{ name: 'Read', input: { path: 'a.txt' }, at: 1 }];
  assert.equal(attachToolResult(without, { name: 'Read', result: 'CONTENTS', id: 'call_123' } as any), false);
  assert.equal(without[0].result, undefined);
});

test('codexServerRequestRefusal never approves anything and answers all 10 schema methods', () => {
  const allMethods = [
    'item/commandExecution/requestApproval',
    'item/fileChange/requestApproval',
    'item/tool/requestUserInput',
    'mcpServer/elicitation/request',
    'item/permissions/requestApproval',
    'item/tool/call',
    'account/chatgptAuthTokens/refresh',
    'attestation/generate',
    'applyPatchApproval',
    'execCommandApproval',
  ];
  for (const m of allMethods) {
    const r = codexServerRequestRefusal(m);
    const s = JSON.stringify(r);
    // An approval or auto-accept answer would let Codex run things nobody approved.
    assert.ok(!/"accept"|"approved"|"acceptForSession"/.test(s), `${m} must never auto-approve: ${s}`);
    if ('rpcError' in r) assert.equal(r.rpcError.code, -32601);
  }
  assert.deepEqual(codexServerRequestRefusal('item/commandExecution/requestApproval'), { result: { decision: 'decline' } });
  assert.deepEqual(codexServerRequestRefusal('item/fileChange/requestApproval'), { result: { decision: 'decline' } });
});

test('diagnostic lines carry timings and NEVER leak extra fields', () => {
  const secret = 'TOP_SECRET_MARKER_991';
  const toolLine = formatCodexDiagLine({
    ev: 'tool', turn: 'abcdef', seq: 17, tool: 'Bash', ms: 1234, replyChars: 567, hasError: false,
    at: '2026-12-26T00:00:00.000Z',
    // @ts-expect-error deliberately attaching fields the type does not allow
    command: `echo ${secret}`, args: { command: secret }, result: secret,
  });
  assert.ok(!toolLine.includes(secret), 'command / args / result must never be serialized');
  const parsedTool = JSON.parse(toolLine);
  assert.equal(parsedTool.seq, 17);
  assert.equal(parsedTool.ms, 1234);

  const silentAfterTools = formatCodexDiagLine({
    ev: 'end', turn: 'abcdef', status: 'interrupted', ms: 1_518_755, tools: 17, events: 40,
    sinceEventMs: 1_454_000, runningTool: null, runningMs: null, refused: 0,
    at: '2026-12-26T00:00:00.000Z',
  });
  const bashStillRunning = formatCodexDiagLine({
    ev: 'end', turn: 'abcdef', status: 'interrupted', ms: 1_518_755, tools: 16, events: 40,
    sinceEventMs: 1_454_000, runningTool: 'Bash', runningMs: 1_454_000, refused: 0,
    at: '2026-12-26T00:00:00.000Z',
  });
  // The two explanations of Navigator's 24-minute freeze produce different lines.
  assert.notEqual(silentAfterTools, bashStillRunning);
  assert.equal(JSON.parse(silentAfterTools).runningTool, null);
  assert.equal(JSON.parse(bashStillRunning).runningTool, 'Bash');
});

test('codexHistoryItems replays tool calls as paired function_call / output items', () => {
  const items = codexHistoryItems([
    { role: 'user', content: 'read it' },
    {
      role: 'assistant',
      content: '', // pure tool round — used to vanish entirely
      toolCalls: [
        { name: 'Read', input: { path: 'secret.txt' }, result: 'ZEPHYR-9042', at: 1 },
        { name: 'Glob', input: { pattern: '*.md' }, result: 'a.md', at: 2 },
      ],
    },
    { role: 'user', content: 'what was the code?' },
  ]) as any[];

  // 1 user + (2 calls * 2) + 1 user
  assert.equal(items.length, 6);
  assert.equal(items[1].item.type, 'function_call');
  assert.equal(items[1].item.name, 'Read');
  assert.deepEqual(JSON.parse(items[1].item.arguments), { path: 'secret.txt' });
  assert.equal(items[2].item.type, 'function_call_output');
  assert.equal(items[2].item.call_id, items[1].item.call_id);
  assert.equal(items[2].item.output, 'ZEPHYR-9042');
  assert.equal(items[3].item.type, 'function_call');
  assert.equal(items[4].item.call_id, items[3].item.call_id);
  for (const it of items) assert.equal(it.retention, 'default');

  // Every function_call is paired (no orphan call).
  const calls = items.filter((x) => x.item.type === 'function_call').map((x) => x.item.call_id);
  const outs = items.filter((x) => x.item.type === 'function_call_output').map((x) => x.item.call_id);
  assert.deepEqual(calls.sort(), outs.sort());
});

test('codexHistoryItems uses (called) wording (not "not recorded") and filters tools', () => {
  const msg = {
    role: 'assistant',
    content: '',
    toolCalls: [
      { name: 'Read', input: { path: 'x' } },
      { name: 'Bash', input: { command: 'ls' }, result: 'ok' },
      { name: 'Bash', input: { command: 'echo three' }, result: 'three' },
      { name: 'send_interjection', input: {} },
      { kind: 'event', name: 'note' },
    ],
  };

  // With no knownToolNames filter: Read + 2 Bash calls = 3 pairs = 6 items;
  // send_interjection (NOT_REPLAYED) and kind:'event' never appear.
  const all = codexHistoryItems([msg], { language: 'ja' }) as any[];
  assert.equal(all.length, 6);
  assert.equal(all[0].item.name, 'Read');
  assert.ok(all[1].item.output.startsWith(`${TOOL_HISTORY_PLACEHOLDER}\n`));
  assert.ok(!all[1].item.output.includes('not recorded'));
  assert.ok(!all[1].item.output.includes('not in this turn'));
  // The one-time note is attached ONCE, not repeated per placeholder-free call.
  const joined = all.map((x) => x.item.output || '').join('\n');
  assert.equal(joined.split('履歴の道具呼び出しは').length - 1, 1);
  assert.ok(!joined.includes('send_interjection'));

  // With knownToolNames = {Read}: only Read's pair survives (Bash excluded by name).
  const onlyRead = codexHistoryItems([msg], { language: 'ja', knownToolNames: new Set(['Read']) }) as any[];
  assert.equal(onlyRead.length, 2);
  assert.equal(onlyRead[0].item.name, 'Read');
  assert.ok(!JSON.stringify(onlyRead).includes('echo three'));
});

test('route wiring invariants: toolUseId, history filter, diag sink, no double answers', () => {
  const route = code('src/app/api/chat/route.ts');
  const s = route.indexOf('else if (isCodexModel(specificModel))');
  const branch = route.slice(s, route.indexOf('\n    else if', s + 10));
  assert.ok(branch.includes('toolUseId: call.callId'), 'Codex tool_call frames must carry toolUseId');
  assert.ok(/codexHistoryItems\(historyMsgs, \{/.test(branch), 'history gets options object');
  assert.ok(branch.includes('knownToolNames:'), 'replayed tool names filtered to declared tools');
  assert.ok(branch.includes("codex_tool_timing.log"), 'diagnostic log file is appended');
  assert.ok(!branch.includes('人間') && !branch.includes('Human'), 'house wording rule');

  const client = code('src/lib/codexAppServerClient.ts');
  // Connection-scoped requests answered ONCE before any fanOut, then `continue`.
  const hasThreadIdx = client.indexOf('if (!hasThread) {');
  assert.ok(hasThreadIdx > 0);
  const connBlock = client.slice(hasThreadIdx, client.indexOf('fanOut(conn, parsed.method', hasThreadIdx));
  assert.ok(connBlock.includes('writeRefusal(conn.child, parsed.id, parsed.method)'));
  assert.ok(connBlock.includes('continue;'), 'must not fall through to fanOut after answering at conn level');

  // `want` is mutated after turn/start so turn filters see the real turnId.
  assert.ok(client.includes('want.turnId = turnId;'));
  assert.ok(client.includes('CODEX_SERVER_REQUEST_REFUSED'));
  assert.equal(CODEX_SERVER_REQUEST_REFUSED, 'memorhiza.serverRequestRefused');
});
