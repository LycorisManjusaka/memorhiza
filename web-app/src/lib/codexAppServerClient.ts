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
  CODEX_CONNECTION_LOST,
  CODEX_EXPERIMENTAL_CAPABILITY,
  CODEX_SERVER_REQUEST_REFUSED,
  codexExeFileName,
  codexExeOverride,
  codexHashedBinRoot,
  describeCodexFailure,
  describeCodexMissing,
  encodeCodexError,
  encodeCodexReply,
  encodeCodexRequest,
  mergeCodexRateLimits,
  parseCodexAccount,
  parseCodexLine,
  parseCodexLoginStart,
  parseCodexModels,
  parseCodexRateLimits,
  parseCodexVersion,
  pickCodexExe,
  redactCodexIdentifiers,
  type CodexAccount,
  type CodexExeCandidate,
  type CodexLoginStart,
  type CodexModel,
  type CodexRateLimits,
  type CodexStatus,
} from './codexAppServer';
import {
  CODEX_HOUSE_ONLY_CONFIG,
  CODEX_TURN_APPROVAL_POLICY,
  CODEX_TURN_SANDBOX_POLICY,
  codexFrameFor,
  codexServerRequestRefusal,
  codexThreadIdOf,
  codexToolCallOf,
  codexTurnEnd,
  formatCodexDiagLine,
  type CodexDiagEntry,
} from './codexTurn';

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
  /**
   * Live listeners for notifications and server→client requests.
   *
   * ⚠ ONE child process serves THIS WHOLE HOUSE. It lives on `globalThis` and
   * every being's turn shares it, so every listener sees every notification —
   * including other beings'. Filtering by thread and turn id is the listener's
   * job (lib/codexTurn.ts does it); this set only fans out.
   */
  listeners: Set<(method: string, params: unknown, id?: number | string) => void>;
  cliVersion: string | null;
  experimental: boolean;
  rateLimits: CodexRateLimits | null;
  /**
   * loginId of a sign-in the person has been handed a link for and has not
   * finished yet.
   *
   * ⚠ Measured 2026-12-25: THIS process holds the 127.0.0.1:1455 callback
   * listener (the listener's owning pid was this child's pid). Killing the
   * server while somebody is on the OpenAI page kills the callback, and the
   * browser lands on a dead port with no error on this side. So
   * stopCodexAppServer refuses while this is set.
   */
  pendingLoginId: string | null;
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

/**
 * Hand one notification to every listener.
 *
 * ⚠ EACH CALL IS WRAPPED. One listener that throws would otherwise take down
 * the dispatch loop for every being sharing this process — and the symptom
 * would be "the other being's turn went silent", which points at the model.
 * A listener's own failure stays the listener's.
 */
function fanOut(conn: Conn, method: string, params: unknown, id?: number | string): void {
  for (const fn of conn.listeners) {
    try { fn(method, params, id); } catch { /* a listener's fault is not the wire's */ }
  }
}

function writeRefusal(child: ChildProcessWithoutNullStreams, id: number | string, method: string): void {
  const r = codexServerRequestRefusal(method);
  try {
    child.stdin.write('rpcError' in r
      ? encodeCodexError(id, r.rpcError.code, r.rpcError.message)
      : encodeCodexReply(id, r.result));
  } catch { /* the child is gone; die() ends any turn in flight */ }
}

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
        // Our own outgoing ids are always numbers (callRaw / initialize).
        if (typeof parsed.id !== 'number') continue;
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
        // The sign-in finished, one way or the other: the 1455 listener is
        // gone, so the server may be stopped again. Cleared on FAILURE too —
        // a flag that only cleared on success would make a cancelled sign-in
        // pin this child process alive until the house restarted.
        if (parsed.method === 'account/login/completed') {
          conn.pendingLoginId = null;
        }
        fanOut(conn, parsed.method, parsed.params);
        continue;
      }
      if (parsed.kind === 'request') {
        // Server→client requests: Codex BLOCKS on an answer to `id` and has
        // no timeout here. Measured 2026-12-26 (`ServerRequest.ts`, 10 methods):
        // 8 of the 10 are NOT `item/tool/call` (approval prompts, user input,
        // MCP elicitation, token refresh, attestation). Until today anything
        // other than a matched `item/tool/call` fell through with NO reply and
        // could hold a turn open until Stop was pressed.
        //
        // Requests WITHOUT a threadId (account/chatgptAuthTokens/refresh,
        // attestation/generate) belong to the CONNECTION, not to one turn:
        // answer exactly once here on the shared socket. Fanning them out to
        // N turns would write N answers for one id.
        const p = parsed.params as { threadId?: unknown } | null | undefined;
        const hasThread = typeof p?.threadId === 'string' && p.threadId.length > 0;
        if (conn.notices.length > 50) conn.notices.shift();
        conn.notices.push(`REQUEST ${parsed.method}`);
        if (!hasThread) {
          writeRefusal(conn.child, parsed.id, parsed.method);
          if (conn.notices.length > 50) conn.notices.shift();
          conn.notices.push(`REQUEST ${parsed.method} refused at connection scope`);
          fanOut(conn, CODEX_SERVER_REQUEST_REFUSED, { method: parsed.method, scope: 'connection' });
          continue;
        }
        fanOut(conn, parsed.method, parsed.params, parsed.id);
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
    const detail = `${why}${conn.stderr.trim() ? ` Codex printed: ${conn.stderr.trim().slice(-600)}` : ''}`;
    for (const [, p] of conn.pending) {
      clearTimeout(p.timer);
      p.reject(new Error(detail));
    }
    conn.pending.clear();
    // ⚠ A turn in flight is NOT waiting on a pending call — `turn/start`
    // answered long ago and the output arrives as notifications. Rejecting
    // `pending` therefore reaches nobody mid-turn, and a dead child means no
    // further notification will ever come: the turn would sit out its whole
    // deadline and then report a timeout, which names the wrong thing. This
    // synthetic method is how a listener learns the difference between "still
    // thinking" and "nothing is coming".
    fanOut(conn, CODEX_CONNECTION_LOST, { message: detail });
    conn.listeners.clear();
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
    pendingLoginId: null,
    listeners: new Set(),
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

/**
 * Listen to every notification and server→client request until unsubscribed.
 *
 * ⚠ THE RETURNED FUNCTION MUST BE CALLED. The connection outlives the turn —
 * it is a resident child on `globalThis` — so a listener that is never removed
 * keeps receiving every notification for every being for the life of the dev
 * server, holding its closure (and the whole SSE controller) alive with it.
 * Callers put it in a `finally`.
 */
export function subscribeCodexNotifications(
  conn: Conn,
  fn: (method: string, params: unknown, id?: number | string) => void,
): () => void {
  conn.listeners.add(fn);
  return () => { conn.listeners.delete(fn); };
}

export type { Conn as CodexConn };

/**
 * Run one turn: start a thread, seed it with history, start the turn, and feed
 * frames out until it ends.
 *
 * ⚠ THERE IS NO SILENCE TIMEOUT, and that is a decision rather than an
 * omission. A turn in flight is not waiting on a call — `turn/start` answered
 * immediately with `inProgress` — so the only thing a timer here could measure
 * is how long the model has been quiet. On 2026-12-24 I nearly shipped exactly
 * that onto a DeepSeek stream that had simply been thinking for twelve
 * minutes; cutting a thinking model and noticing a wedged subprocess are
 * different acts, and only the second one is this layer's business. A turn
 * ends when Codex says it ended, when the child dies (detected — see
 * CODEX_CONNECTION_LOST), or when the partner presses Stop. Silence is waited
 * out, which is what the 12-minute case proved correct.
 *
 * ⚠ `thread/start` is called PER TURN. Memorhiza builds a new session every
 * turn anyway, and `ephemeral: true` keeps the thread out of
 * `~/.codex/sessions` — measured 2026-12-24: four probe threads wrote zero
 * files there while the directory held 67 from other clients. Without it every
 * turn would drop a full copy of the soul and the conversation into the user's
 * home folder, a second place this house's records live that nobody here
 * manages.
 */
export async function runCodexTurn(opts: {
  model: string;
  effort?: string | null;
  baseInstructions: string;
  /** From codexHistoryItems(). May be empty. */
  history: unknown[];
  /** From codexTurnInput(). */
  input: unknown[];
  cwd?: string | null;
  signal?: AbortSignal;
  /** Stage 4: what this conversation may call. Empty means no tools. */
  tools?: unknown[];
  /**
   * Run one tool and answer. Only called when `tools` is non-empty.
   *
   * ⚠ It must never throw: a request Codex is waiting on has no timeout of its
   * own here, so an unanswered one would hold the turn open until the partner
   * pressed Stop. The caller's errors become an ordinary tool result instead.
   */
  onToolCall?: (call: { callId: string; tool: string; args: Record<string, unknown> }) => Promise<unknown>;
  /** Poll the live input queue; acknowledge only a successful turn/steer RPC. */
  nextInterjection?: () => Promise<{ input: unknown[]; accepted: () => void } | null>;
  onToolActivity?: (name: string | null) => void;
  onDelta: (kind: 'text' | 'thought', content: string) => void;
  onUsage: (breakdown: unknown) => void;
  onNotice: (text: string) => void;
  /** Formatted, content-free diagnostic lines (tool timings and turn end). Never throws into the turn. */
  onDiag?: (line: string) => void;
}): Promise<{ status: string; message: string | null; threadId: string | null }> {
  const conn = await getCodexAppServer();

  const startRes = await callRaw(conn, 'thread/start', {
    model: opts.model,
    ephemeral: true,
    baseInstructions: opts.baseInstructions,
    ...(opts.cwd ? { cwd: opts.cwd } : {}),
    // ⚠ Requires the `experimentalApi` capability, asked for at connect time
    // (stage 1). Sent only when there is something to declare: an empty array
    // would ask for the capability in order to offer nothing.
    ...(opts.tools && opts.tools.length ? { dynamicTools: opts.tools } : {}),
    // Only the house's tools — see CODEX_HOUSE_ONLY_CONFIG for the measurement.
    config: CODEX_HOUSE_ONLY_CONFIG,
  });
  const threadId = codexThreadIdOf(startRes);
  if (!threadId) {
    throw new Error('Codex started a thread but did not say which one (no thread.id in the reply).');
  }

  if (opts.history.length) {
    // ⚠ A REFUSED INJECT DOES NOT STOP THE TURN. Measured 2026-12-24: the
    // inject was rejected, the turn ran, and the model answered truthfully
    // from an empty history — an answer that looked completely fine. So this
    // failure is raised rather than logged: a turn that silently forgot the
    // conversation is worse than a turn that did not happen.
    await callRaw(conn, 'thread/inject_items', { threadId, items: opts.history });
  }

  let turnId: string | null = null;
  // ONE shared `want` object, mutated in place as turnId becomes known.
  // Previously `const want = { threadId, turnId }` was rebuilt per callback
  // from a closure variable — fine — except `codexToolCallOf` was handed a
  // fresh literal `{ threadId, turnId }` before `turn/start` resolved, and
  // `turn/started` was never read, so `turnId` stayed null for any request
  // arriving before the `turn/start` reply. Reading `turn/started` and
  // mutating `want` closes that window.
  const want: { threadId: string; turnId: string | null } = { threadId, turnId: null };
  let ended: { status: string; message: string | null } | null = null;
  let wake: (() => void) | null = null;
  const bump = () => { const w = wake; wake = null; w?.(); };

  // Diagnostics counters — timings and counts ONLY, never arguments or text.
  const tStart = Date.now();
  const turnTag = Math.random().toString(36).slice(2, 8) || 't0';
  let toolsCompleted = 0;
  let seq = 0;
  let eventsSeen = 0;
  let lastEventAt: number | null = null;
  let runningTool: string | null = null;
  let runningSince: number | null = null;
  let refusedCount = 0;
  let nativeCount = 0;
  let diagEnded = false;
  const activeTools = new Map<number, string>();
  const showActivity = (name: string | null) => {
    try { opts.onToolActivity?.(name); } catch { /* display must never block a tool */ }
  };

  const emitDiag = (entry: CodexDiagEntry) => {
    if (!opts.onDiag) return;
    try { opts.onDiag(formatCodexDiagLine(entry)); } catch { /* a log line never breaks a turn */ }
  };
  const emitEndDiag = (status: string) => {
    if (diagEnded) return;
    diagEnded = true;
    const now = Date.now();
    emitDiag({
      ev: 'end',
      turn: turnTag,
      status,
      ms: now - tStart,
      tools: toolsCompleted,
      events: eventsSeen,
      sinceEventMs: lastEventAt == null ? null : Math.max(0, now - lastEventAt),
      runningTool,
      runningMs: runningSince == null ? null : Math.max(0, now - runningSince),
      refused: refusedCount,
      native: nativeCount,
      at: new Date(now).toISOString(),
    });
  };

  const stop = subscribeCodexNotifications(conn, (method, params, id) => {
    if (method === CODEX_SERVER_REQUEST_REFUSED) {
      // A connection-scoped request refused by wire() on this shared socket.
      refusedCount += 1;
      const mName = String((params as { method?: unknown })?.method || 'unknown').slice(0, 80);
      emitDiag({ ev: 'refuse', turn: turnTag, method: mName, scope: 'connection', at: new Date().toISOString() });
      // No onNotice here: this request was already answered, so nobody has
      // anything to do. Logged to codex_tool_timing.log only (トカゲくん, 2026-12-26).
      return;
    }
    if (method === CODEX_CONNECTION_LOST) {
      eventsSeen += 1;
      lastEventAt = Date.now();
      ended = { status: 'failed', message: String((params as { message?: unknown })?.message || 'the Codex app-server stopped') };
      emitEndDiag('failed');
      bump();
      return;
    }

    // Ignore other turns' traffic on the shared app-server BEFORE counting
    // events, so `events` and `sinceEventMs` describe THIS turn only. A message
    // with a threadId that is not ours belongs to somebody else's conversation.
    const pThread = String((params as { threadId?: unknown } | null | undefined)?.threadId || '');
    if (pThread && pThread !== threadId) return;

    eventsSeen += 1;
    lastEventAt = Date.now();

    // ⚠ A server→client REQUEST carries `id` (number OR string — `RequestId`
    // is `string | number` in Codex's schema) and Codex blocks until it gets a
    // reply. EVERY request for this thread is answered below, including ones
    // that are not `item/tool/call` and ones where `onToolCall` is undefined.
    // Only an explicit early return after writing the reply leaves here.
    if ((typeof id === 'number' || typeof id === 'string') && pThread === threadId) {
      const call = codexToolCallOf(method, params, want);
      if (call && opts.onToolCall) {
        seq += 1;
        const mySeq = seq;
        activeTools.set(mySeq, call.tool);
        showActivity(call.tool);
        runningTool = call.tool;
        runningSince = Date.now();
        const t0 = runningSince;
        void (async () => {
          let result: unknown;
          try {
            result = await opts.onToolCall!(call);
          } catch (e: any) {
            result = { error: `the tool did not finish: ${String(e?.message || e)}` };
          }
          const toolMs = Date.now() - t0;
          let replyChars = 0;
          try {
            const encoded = encodeCodexReply(id, result);
            replyChars = encoded.length;
            conn.child.stdin.write(encoded);
          } catch { /* the child is gone; die() ends the turn */ }
          activeTools.delete(mySeq);
          showActivity([...activeTools.values()].at(-1) ?? null);
          runningTool = null;
          runningSince = null;
          toolsCompleted += 1;
          const hasError = Boolean(result && typeof result === 'object' && 'error' in (result as Record<string, unknown>));
          emitDiag({
            ev: 'tool', turn: turnTag, seq: mySeq, tool: call.tool,
            ms: toolMs, replyChars, hasError, at: new Date().toISOString(),
          });
          bump();
        })();
        return;
      }
      // Not a runnable tool call: approval prompts, user-input prompts,
      // malformed calls. Decline / refuse rather than leave Codex waiting.
      writeRefusal(conn.child, id, method);
      refusedCount += 1;
      emitDiag({ ev: 'refuse', turn: turnTag, method, scope: 'thread', at: new Date().toISOString() });
      // Deliberately no onNotice: the request has been declined and answered,
      // nothing is waiting on the partner. (Removed 2026-12-26 — the amber
      // strip showed English jargon for an event that needed no action.)
      return;
    }

    // Built-in items should never run under CODEX_HOUSE_ONLY_CONFIG. If one
    // does, it runs OUTSIDE runHouseTool (and outside the shelf lock and
    // toolCalls recording) — never let that happen silently.
    if (method === 'item/started' && pThread === threadId) {
      const item = (params as { item?: { type?: unknown } } | null)?.item;
      const it = String(item?.type || '');
      if (it === 'commandExecution' || it === 'fileChange' || it === 'mcpToolCall' || it === 'collabToolCall') {
        nativeCount += 1;
        emitDiag({ ev: 'native', turn: turnTag, itemType: it, status: 'started', at: new Date().toISOString() });
      }
    }

    if (method === 'turn/started') {
      const tid = String((params as { turn?: { id?: unknown } })?.turn?.id || '');
      if (tid && !turnId) { turnId = tid; want.turnId = tid; }
      return;
    }
    const frame = codexFrameFor(method, params, want);
    if (frame) { opts.onDelta(frame.type, frame.content); return; }
    if (method === 'thread/tokenUsage/updated') {
      const p = params as { threadId?: unknown; tokenUsage?: { last?: unknown } };
      if (String(p?.threadId || '') === threadId) opts.onUsage(p?.tokenUsage?.last);
      return;
    }
    const end = codexTurnEnd(method, params, want);
    if (!end) return;
    if (!end.done) { opts.onNotice(end.retrying ? `Codex hit an error and is retrying by itself: ${end.message}` : end.message); return; }
    ended = { status: end.status, message: 'message' in end ? end.message : null };
    emitEndDiag(end.status);
    bump();
  });

  try {
    const turnRes = await callRaw(conn, 'turn/start', {
      threadId,
      input: opts.input,
      ...(opts.effort ? { effort: opts.effort } : {}),
      // 'auto' is what a reasoning summary would need. It has never produced
      // one here (see CODEX_DELTA_METHODS) and is sent anyway: asking costs
      // nothing, and the day it starts answering, the frames are already wired.
      summary: 'auto',
      approvalPolicy: CODEX_TURN_APPROVAL_POLICY,
      sandboxPolicy: CODEX_TURN_SANDBOX_POLICY,
    });
    turnId = ((turnRes as { turn?: { id?: unknown } } | null)?.turn?.id as string) || turnId;
    want.turnId = turnId;

    let steeringUnavailable = false;
    while (!ended) {
      if (opts.signal?.aborted) {
        // Tell Codex, rather than just walking away: an abandoned turn keeps
        // generating, and this subscription is already gone when it lands.
        if (turnId) { try { await callRaw(conn, 'turn/interrupt', { threadId, turnId }); } catch { /* best effort */ } }
        emitEndDiag('interrupted');
        return { status: 'interrupted', message: null, threadId };
      }
      const activeId = turnId;
      if (activeId && opts.nextInterjection && !steeringUnavailable) {
        try {
          const delivery = await opts.nextInterjection();
          if (delivery && !ended && !opts.signal?.aborted) {
            const ack = await callRaw(conn, 'turn/steer', {
              threadId, expectedTurnId: activeId, input: delivery.input,
            });
            if ((ack as { turnId?: unknown } | null)?.turnId !== activeId) {
              throw new Error('Codex did not acknowledge steering on the requested turn.');
            }
            delivery.accepted();
          }
        } catch {
          // Do not replay an ambiguous RPC failure. Leave the queue for the
          // existing undelivered notice, not a second speculative submission.
          steeringUnavailable = true;
        }
      }
      if (ended) break;
      if (opts.signal?.aborted) continue;
      await new Promise<void>((resolve) => {
        // Poll for new input or Stop, never to impose a turn deadline.
        const finish = () => {
          clearTimeout(t);
          opts.signal?.removeEventListener('abort', finish);
          wake = null;
          resolve();
        };
        const t = setTimeout(finish, 250);
        wake = finish;
        opts.signal?.addEventListener('abort', finish, { once: true });
      });
    }
    emitEndDiag((ended as { status: string }).status);
    return { ...(ended as { status: string; message: string | null }), threadId };
  } finally {
    stop();
  }
}

// ⚠ CodexStatus itself is declared in lib/codexAppServer.ts, not here: the
// browser needs that shape, and this module reaches child_process and fs. A
// `import type` from here would compile away today and break the 3000 build the
// first time somebody dropped the word `type` (2026-12-18, the client-bundle
// family). Declaring it in the import-free half makes that impossible.
export type { CodexStatus };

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
 * Begin a ChatGPT sign-in and hand back the link for a person to click.
 *
 * Returns `{ authUrl, loginId }`, or throws with a sentence. The measurement
 * notes — including why Memorhiza does not open a browser itself, and why this
 * cannot be done from the phone — are on `parseCodexLoginStart`.
 */
export async function startCodexLogin(): Promise<CodexLoginStart> {
  const conn = await getCodexAppServer();
  const started = parseCodexLoginStart(await callRaw(conn, 'account/login/start', { type: 'chatgpt' }));
  if (!started) throw new Error('Codex did not return a sign-in link.');
  conn.pendingLoginId = started.loginId;
  return started;
}

/**
 * Abandon a sign-in the person started and did not finish.
 *
 * ⚠ Clears the flag whatever the server answers, including `notFound`: the
 * point of the flag is "is the 1455 listener still somebody's", and a cancel
 * that the server has already forgotten means it is not.
 */
export async function cancelCodexLogin(loginId: string): Promise<string> {
  const conn = await getCodexAppServer();
  try {
    const res = (await callRaw(conn, 'account/login/cancel', { loginId })) as Record<string, unknown>;
    return typeof res?.status === 'string' ? res.status : 'canceled';
  } finally {
    if (conn.pendingLoginId === loginId) conn.pendingLoginId = null;
  }
}

/** The loginId a person is mid-way through, or null. */
export function pendingCodexLoginId(): string | null {
  return G.__nx_codex_app_server?.pendingLoginId ?? null;
}

/**
 * Stop the resident server.
 *
 * ⚠ `taskkill /T /F` on Windows, because `child.kill()` would leave whatever
 * Codex started behind (this house has no process groups). The tree kill is
 * best-effort: it is spawned, not awaited, and its failure is not reported,
 * since the caller's question is "is the server gone", which `kill()` answers.
 *
 * ⚠ REFUSES while a sign-in is pending (measured 2026-12-25: this child owns
 * the 127.0.0.1:1455 callback listener). Returns false when it refused, so a
 * caller that needs the server gone can say why it is not.
 */
export function stopCodexAppServer(opts?: { force?: boolean }): boolean {
  const live = G.__nx_codex_app_server;
  if (live && !live.closed && live.pendingLoginId && !opts?.force) return false;
  const conn = live;
  G.__nx_codex_app_server = null;
  if (!conn || conn.closed) return true;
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
  return true;
}
