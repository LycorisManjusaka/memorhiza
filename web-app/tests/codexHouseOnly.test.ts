import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CODEX_HOUSE_ONLY_CONFIG,
  CODEX_TURN_APPROVAL_POLICY,
  CODEX_TURN_SANDBOX_POLICY,
  formatCodexDiagLine,
} from '@/lib/codexTurn';

// 2026-12-26 — production check of Cairn on `codex/gpt-6.2-sol` (four turns,
// 13:11-13:23 JST). Measured facts:
//   * `codex_tool_timing.log`: `tools: 0` in all four turns.
//   * Saved log `toolCalls`: 0 entries in all four turns.
//   * Yet the first turn claimed "読み取りの道具は続けて動いたよ" and wrote
//     "書き込みは許可されなかった".
//   * Amber notices read: `Codex asked for "item/commandExecution/requestApproval"…`.
// Root causes, each measured with the real binary and paired controls:
//   1. `dynamicTools` are ADDITIONAL: Codex's built-in shell stayed on, and
//      when given a real soul + long history the model ran PowerShell through
//      `commandExecution` (4 runs, `completed`). Those runs never touch
//      `runHouseTool` (no shelf lock, no workspace rules) and are never framed
//      into `toolCalls`, so a model that really read files looked like it had
//      done nothing and lied about it on the next turn.
//   2. `app-server` reads `~/.codex/config.toml` (desktop app's file): its
//      `node_repl` MCP server (and `cua_repl` with it) and plugins were live;
//      a model called `mcpToolCall` and reported "The workspace is read-only".
//   3. No `sandboxPolicy` was sent, so the model's environment context said
//      the workspace was read-only and it declined to call `Write` itself.
//   4. Declining an approval also pushed an English `onNotice` line to the
//      partner's amber strip although nothing was left for the partner to do.

const code = (rel: string) =>
  fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');

test('CODEX_HOUSE_ONLY_CONFIG disables the built-in shell and user-home MCP servers', () => {
  const cfg = CODEX_HOUSE_ONLY_CONFIG as Record<string, any>;
  assert.equal(cfg.features.shell_tool, false);
  assert.equal(cfg.features.unified_exec, false);
  assert.equal(cfg.features.code_mode, false);
  assert.equal(cfg.features.code_mode_only, false);
  assert.equal(cfg.features.plugins, false);
  assert.equal(cfg.mcp_servers.node_repl.enabled, false);
});

test('CODEX_TURN_SANDBOX_POLICY declares external sandbox (house-managed), never read-only', () => {
  assert.deepEqual(CODEX_TURN_SANDBOX_POLICY, { type: 'externalSandbox', networkAccess: 'enabled' });
  assert.equal(CODEX_TURN_APPROVAL_POLICY, 'never');
});

test('runCodexTurn passes the house-only config and sandbox policy to the wire', () => {
  const src = code('src/lib/codexAppServerClient.ts');
  const runner = src.slice(src.indexOf('export async function runCodexTurn'));

  const threadStartIdx = runner.indexOf("'thread/start'");
  const turnStartIdx = runner.indexOf("'turn/start'");
  assert.ok(threadStartIdx > 0 && turnStartIdx > threadStartIdx);

  const threadBlock = runner.slice(threadStartIdx, runner.indexOf('});', threadStartIdx) + 3);
  assert.ok(/config:\s*CODEX_HOUSE_ONLY_CONFIG/.test(threadBlock), 'thread/start must send CODEX_HOUSE_ONLY_CONFIG');

  const turnBlock = runner.slice(turnStartIdx, runner.indexOf('});', turnStartIdx) + 3);
  assert.ok(/approvalPolicy:\s*CODEX_TURN_APPROVAL_POLICY/.test(turnBlock), 'turn/start must send approvalPolicy');
  assert.ok(/sandboxPolicy:\s*CODEX_TURN_SANDBOX_POLICY/.test(turnBlock), 'turn/start must send sandboxPolicy');
});

test('runCodexTurn never raises onNotice for refusals it already answered (only retrying / terminal failures)', () => {
  const src = code('src/lib/codexAppServerClient.ts');
  const runner = src.slice(src.indexOf('export async function runCodexTurn'));

  // Walk EVERY onNotice( occurrence in runCodexTurn and classify its text.
  const allowed: string[] = [];
  const re = /opts\.onNotice\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(runner)) !== null) {
    const after = runner.slice(m.index, m.index + 180);
    // The ONLY notices allowed are Codex's own turn errors from codexTurnEnd:
    // "is retrying by itself" (willRetry) or end.message (terminal failure).
    const isRetryNotice = after.includes('retrying by itself');
    const isTerminalErrorNotice = after.startsWith('opts.onNotice(end.retrying');
    assert.ok(isRetryNotice || isTerminalErrorNotice, `unexpected onNotice in runCodexTurn: ${after.slice(0, 120)}`);
    allowed.push(after.slice(0, 60));
  }
  assert.equal(allowed.length, 1, 'exactly the one turn-end notice site should remain');
});

test('native built-in items that still fire are counted in diag and never dropped silently', () => {
  const src = code('src/lib/codexAppServerClient.ts');
  const runner = src.slice(src.indexOf('export async function runCodexTurn'));
  assert.ok(runner.includes("'commandExecution'") && runner.includes("'mcpToolCall'"), 'native item types are watched');
  assert.ok(runner.includes("ev: 'native'"), 'native items emit a diag record');

  const line = formatCodexDiagLine({
    ev: 'native', turn: 'abcdef123456789', itemType: 'mcpToolCall', status: 'started',
    at: '2026-12-26T04:00:00.000Z',
    // @ts-expect-error deliberate extra field that must NOT be serialized
    command: 'SECRET_CMD_12345',
  });
  const parsed = JSON.parse(line);
  assert.deepEqual(Object.keys(parsed).sort(), ['at', 'ev', 'itemType', 'status', 'turn']);
  assert.ok(!line.includes('SECRET_CMD_12345'));
  assert.equal(parsed.itemType, 'mcpToolCall');

  const endLine = formatCodexDiagLine({
    ev: 'end', turn: 'abcdef', status: 'completed', ms: 100, tools: 2, events: 20,
    sinceEventMs: 0, runningTool: null, runningMs: null, refused: 0, native: 0,
    at: '2026-12-26T04:00:00.000Z',
  });
  assert.equal(JSON.parse(endLine).native, 0);
});
