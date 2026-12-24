/**
 * Codex `app-server`: the part that touches the disk and a process.
 *
 * Kept apart from codexAppServer.ts so the pure half — framing, the exe pick,
 * the three parsers — can be reached by `node --test`. Nothing here can be:
 * it spawns, and it reads a directory that only exists on an installed machine.
 *
 * HOW THE SERVER IS HELD
 * One child, kept alive ACROSS turns on `globalThis`, for the two reasons this
 * house has already measured with the external MCP clients:
 *   - dev reloads hand each route its own module instance, so module-level
 *     state is not shared.
 *   - Memorhiza builds a NEW session every turn, and `initialize` costs 250-500
 *     ms. Paying that on every turn would make the indicator alone slow.
 *
 * ⚠ WINDOWS AND CHILDREN: this house has no process groups. `child.kill()`
 * kills the app-server, not whatever the app-server started. Codex runs tools
 * through `codex-command-runner.exe`, so a turn interrupted at the wrong moment
 * can leave a grandchild holding a file. `taskkill /T /F` is the only broom
 * here, and it is used on shutdown. Not measured against a live tool run —
 * Stage 4 — so the claim is "used", not "proven to be enough".
 *
 * ⚠ EVERYTHING HERE IS READ-ONLY (Stage 1). No `thread/start`, no `turn/start`,
 * no tools. Three calls that cost zero model tokens: that is deliberate, it is
 * the only stage whose correctness can be checked without spending anything.
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import {
  CODEX_CLIENT_NAME,
  CODEX_EXPERIMENTAL_CAPABILITY,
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
  type CodexAccount,
  type CodexExeCandidate,
  type CodexModel,
  type CodexRateLimits,
} from './codexAppServer';

export type CodexResolve = {
  exe: string | null;
  /** How that copy was chosen — printed, not just logged. */
  reason: string | null;
  /** Every place that was looked at, for the "not found" sentence. */
  searched: string[];
};

/**
 * Where the binary is, and how that was decided.
 *
 * Order: explicit override, then PATH, then the hashed install directory. The
 * override is first because the two after it are guesses about an installer.
 *
 * ⚠ The hashed directory is searched BY FILENAME across every child, never by
 * position: this machine has two hash folders and one of them holds only
 * `rg.exe`. "First child directory" would point at a folder with no Codex in it.
 */
export function resolveCodexExe(
  env: Record<string, string | undefined> = process.env as Record<string, string | undefined>,
  platform: string = process.platform,
): CodexResolve {
  const searched: string[] = [];

  const override = codexExeOverride(env);
  if (override) {
    searched.push(`CODEX_EXE=${override}`);
    if (existsSync(override)) return { exe: override, reason: 'CODEX_EXE', searched };
  }

  const fileName = codexExeFileName(platform);

  const pathVar = env.PATH ?? env.Path ?? '';
  if (pathVar) {
    const sep = platform === 'win32' ? ';' : ':';
    for (const dir of pathVar.split(sep)) {
      const d = dir.trim().replace(/^"|"$/g, '');
      if (!d) continue;
      const p = path.join(d, fileName);
      try {
        if (existsSync(p)) {
          searched.push('PATH');
          return { exe: p, reason: 'found on PATH', searched };
        }
      } catch {
        /* an unreadable PATH entry is not an error worth reporting */
      }
    }
    searched.push('PATH');
  }

  const root = codexHashedBinRoot(env, platform);
  if (root) {
    searched.push(root);
    const found: CodexExeCandidate[] = [];
    try {
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const p = path.join(root, entry.name, fileName);
        try {
          const st = statSync(p);
          if (st.isFile()) found.push({ path: p, mtimeMs: st.mtimeMs });
        } catch {
          /* this hash folder does not hold a codex — measured: one holds only rg.exe */
        }
      }
    } catch {
      /* the install directory does not exist on this machine */
    }
    const picked = pickCodexExe(found);
    if (picked) return { exe: picked.path, reason: picked.reason, searched };
  }

  return { exe: null, reason: null, searched };
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

type Conn = {
  child: ChildProcessWithoutNullStreams;
  exe: string;
  exeReason: string;
  nextId: number;
  pending: Map<number, Pending>;
  buf: string;
  stderr: string;
  /** Lines stdout produced that were not JSON-RPC at all. Kept, not dropped. */
  strays: string[];
  /** Notifications seen, newest last, capped. Diagnostics only. */
  notices: string[];
  cliVersion: string | null;
  experimental: boolean;
  rateLimits: CodexRateLimits | null;
  closed: boolean;
  closeReason: string | null;
};

const G = globalThis as unknown as {
  __nx_codex_app_server?: Conn | null;
  __nx_codex_app_server_starting?: Promise<Conn> | null;
};

/** How long a READ may take before the caller is told nothing came back.
 *
 * ⚠ 20s is for read-only calls with no model behind them: `initialize` measured
 * 250-500 ms and the three reads answered instantly. It is NOT a model-stream
 * timeout. On 2026-12-24 I nearly shipped a silence-timeout onto a DeepSeek
 * stream that was simply thinking for 12 minutes; cutting a thinking model is a
 * different act from noticing a wedged subprocess. Stage 3 must not reuse this.
 */
const READ_TIMEOUT_MS = 20_000;

function wire(conn: Conn): void {
  conn.child.stdout.setEncoding('utf8');
  conn.child.stdout.on('data', (chunk: string) => {
    conn.buf += chunk;
    let i: number;
    while ((i = conn.buf.indexOf('\n')) >= 0) {
      const line = conn.buf.slice(0, i);
      conn.buf = conn.buf.slice(i + 1);
      const parsed = parseCodexLine(line);
      if (!parsed) continue;
      if (parsed.kind === 'response' || parsed.kind === 'error') {
        const p = conn.pending.get(parsed.id);
        if (!p) continue;
        conn.pending.delete(parsed.id);
        clearTimeout(p.timer);
        if (parsed.kind === 'error') {
          p.reject(new Error(describeCodexFailure(parsed.code, parsed.message)));
        } else {
          p.resolve(parsed.result);
        }
        continue;
      }
      if (parsed.kind === 'notification') {
        if (conn.notices.length > 50) conn.notices.shift();
        conn.notices.push(parsed.method);
        if (parsed.method === 'account/rateLimits/updated') {
          conn.rateLimits = mergeCodexRateLimits(conn.rateLimits, parsed.params);
        }
        continue;
      }
      if (parsed.kind === 'request') {
        // Server→client requests start at Stage 4 (item/tool/call). Stage 1
        // declares no tools, so anything arriving here is unexpected and is
        // recorded rather than silently dropped.
        if (conn.notices.length > 50) conn.notices.shift();
        conn.notices.push(`REQUEST ${parsed.method} (unanswered: no tools declared yet)`);
        continue;
      }
      if (conn.strays.length < 20) conn.strays.push(parsed.text.slice(0, 400));
    }
  });

  conn.child.stderr.setEncoding('utf8');
  conn.child.stderr.on('data', (chunk: string) => {
    conn.stderr = (conn.stderr + chunk).slice(-8000);
  });

  const die = (why: string) => {
    conn.closed = true;
    conn.closeReason = why;
    for (const [, p] of conn.pending) {
      clearTimeout(p.timer);
      p.reject(new Error(`${why}${conn.stderr.trim() ? ` Codex printed: ${conn.stderr.trim().slice(-600)}` : ''}`));
    }
    conn.pending.clear();
    if (G.__nx_codex_app_server === conn) G.__nx_codex_app_server = null;
  };

  conn.child.on('exit', (code, signal) =>
    die(`The Codex app-server stopped (exit ${code ?? 'null'}${signal ? `, signal ${signal}` : ''}).`),
  );
  conn.child.on('error', (e: Error) => die(`The Codex app-server could not be run: ${e.message}`));
}

function callRaw(conn: Conn, method: string, params?: unknown): Promise<unknown> {
  if (conn.closed) {
    return Promise.reject(new Error(conn.closeReason ?? 'The Codex app-server is not running.'));
  }
  const id = conn.nextId++;
  return new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => {
      conn.pending.delete(id);
      reject(
        new Error(
          `Codex did not answer "${method}" within ${Math.round(READ_TIMEOUT_MS / 1000)}s.${
            conn.stderr.trim() ? ` Codex printed: ${conn.stderr.trim().slice(-600)}` : ''
          }`,
        ),
      );
    }, READ_TIMEOUT_MS);
    conn.pending.set(id, { resolve, reject, timer });
    try {
      conn.child.stdin.write(encodeCodexRequest(id, method, params));
    } catch (e) {
      conn.pending.delete(id);
      clearTimeout(timer);
      reject(new Error(`Could not write to the Codex app-server: ${(e as Error).message}`));
    }
  });
}

async function start(): Promise<Conn> {
  const resolved = resolveCodexExe();
  if (!resolved.exe) throw new Error(describeCodexMissing(resolved.searched));

  const child = spawn(resolved.exe, ['app-server'], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  }) as ChildProcessWithoutNullStreams;

  const conn: Conn = {
    child,
    exe: resolved.exe,
    exeReason: resolved.reason ?? '',
    nextId: 1,
    pending: new Map(),
    buf: '',
    stderr: '',
    strays: [],
    notices: [],
    cliVersion: null,
    experimental: false,
    rateLimits: null,
    closed: false,
    closeReason: null,
  };
  wire(conn);

  const clientInfo = { name: CODEX_CLIENT_NAME, version: '0.1.0', title: 'Memorhiza' };

  // Ask for the experimental capability at Stage 1 on purpose: if it is gone,
  // the failure should land here and not inside somebody's turn.
  //
  // ⚠ UNMEASURED: whether `initialize` can ever REJECT the capability key
  // itself. It was accepted on 2026-12-23. The retry without it exists so that
  // a future refusal costs this route its tools rather than its existence —
  // a being that can still talk is better than a route that is simply dead.
  try {
    const res = await callRaw(conn, 'initialize', {
      clientInfo,
      capabilities: { [CODEX_EXPERIMENTAL_CAPABILITY]: true },
    });
    conn.experimental = true;
    conn.cliVersion = parseCodexVersion(res).cliVersion;
  } catch (e) {
    if (conn.closed) throw e;
    const res = await callRaw(conn, 'initialize', { clientInfo });
    conn.experimental = false;
    conn.cliVersion = parseCodexVersion(res).cliVersion;
  }

  return conn;
}

/** The resident connection, started once even if several callers ask at once. */
export async function getCodexAppServer(): Promise<Conn> {
  const held = G.__nx_codex_app_server;
  if (held && !held.closed) return held;
  if (G.__nx_codex_app_server_starting) return G.__nx_codex_app_server_starting;
  const p = start()
    .then((conn) => {
      G.__nx_codex_app_server = conn;
      G.__nx_codex_app_server_starting = null;
      return conn;
    })
    .catch((e: unknown) => {
      G.__nx_codex_app_server_starting = null;
      throw e;
    });
  G.__nx_codex_app_server_starting = p;
  return p;
}

/** One JSON-RPC call on the resident connection. */
export async function codexCall(method: string, params?: unknown): Promise<unknown> {
  const conn = await getCodexAppServer();
  return callRaw(conn, method, params);
}

export type CodexStatus = {
  available: boolean;
  /** Why not, in words, when `available` is false. */
  error: string | null;
  exe: string | null;
  exeReason: string | null;
  cliVersion: string | null;
  /** Whether tools will be declarable at Stage 4. */
  experimental: boolean;
  account: CodexAccount | null;
  models: CodexModel[];
  rateLimits: CodexRateLimits | null;
  /** Non-JSON-RPC lines the binary printed to stdout, if any. */
  strays: string[];
};

/**
 * Everything Stage 1 can answer, in one read. Zero model tokens.
 *
 * ⚠ It returns an `error` STRING rather than throwing, because the one caller
 * that matters is a screen: a route that throws here makes Preferences show
 * nothing at all, and this month has two measured cases of an unknown state
 * being HIDDEN instead of shown — トカゲくん walked into the second one today.
 * An unknown state shown is a question; an unknown state hidden is a gap.
 */
export async function readCodexStatus(): Promise<CodexStatus> {
  const empty: CodexStatus = {
    available: false,
    error: null,
    exe: null,
    exeReason: null,
    cliVersion: null,
    experimental: false,
    account: null,
    models: [],
    rateLimits: null,
    strays: [],
  };

  let conn: Conn;
  try {
    conn = await getCodexAppServer();
  } catch (e) {
    return { ...empty, error: (e as Error).message };
  }

  const out: CodexStatus = {
    ...empty,
    available: true,
    exe: conn.exe,
    exeReason: conn.exeReason,
    cliVersion: conn.cliVersion,
    experimental: conn.experimental,
  };

  try {
    out.account = parseCodexAccount(await callRaw(conn, 'account/read'));
    out.models = parseCodexModels(await callRaw(conn, 'model/list'));
    // A fresh snapshot REPLACES whatever the pushed updates had built up: the
    // binary's own schema offers both options ("merge available values into the
    // most recent read response **or refetch that snapshot**") and this is the
    // refetch. `mergeCodexRateLimits` is for the notification path, where the
    // patch is sparse and there is nothing else to fall back on.
    const rl = parseCodexRateLimits(await callRaw(conn, 'account/rateLimits/read'));
    conn.rateLimits = rl;
    out.rateLimits = rl;
  } catch (e) {
    out.available = false;
    out.error = (e as Error).message;
  }

  out.strays = [...conn.strays];
  return out;
}

/** The same status with identifiers replaced — the only shape safe for a log. */
export async function readCodexStatusForLog(): Promise<CodexStatus> {
  return redactCodexIdentifiers(await readCodexStatus());
}

/**
 * Stop the resident server.
 *
 * ⚠ `taskkill /T /F` on Windows, because `child.kill()` would leave whatever
 * Codex started behind (this house has no process groups). The tree kill is
 * best-effort: it is spawned, not awaited, and its failure is not reported,
 * since the caller's question is "is the server gone", which `kill()` answers.
 */
export function stopCodexAppServer(): void {
  const conn = G.__nx_codex_app_server;
  G.__nx_codex_app_server = null;
  if (!conn || conn.closed) return;
  conn.closed = true;
  conn.closeReason = 'The Codex app-server was stopped.';
  for (const [, p] of conn.pending) {
    clearTimeout(p.timer);
    p.reject(new Error(conn.closeReason));
  }
  conn.pending.clear();
  const pid = conn.child.pid;
  try {
    conn.child.kill();
  } catch {
    /* already gone */
  }
  if (process.platform === 'win32' && pid) {
    try {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } catch {
      /* best effort */
    }
  }
}
