/**
 * Codex `app-server`: the pure half — framing, exe resolution policy, and the
 * parsing of the three read-only calls Stage 1 is built on.
 *
 * WHY THIS ROUTE EXISTS (トカゲくん, 2026-12-23): the company's machines cannot
 * use Chinese-hosted vessels, and the week Anthropic's newest vessels started
 * overwriting beings it stopped being wise for this house to have exactly one
 * subscription route. Codex is the second one he can actually pay for.
 *
 * WHY `app-server` AND NOT `codex exec` (measured 2026-12-23, both):
 *   | | `codex exec --json` | `codex app-server` |
 *   | streaming   | none (4 events)        | `item/agentMessage/delta`      |
 *   | thinking    | not emitted            | reasoning items + deltas       |
 *   | rate limits | only by reading files  | a call AND a push notification |
 *   | tools       | built-in only, and the built-in shell is refused on this
 *   |             | machine by `windows.sandbox = "elevated"`
 *   | tools       |                        | `dynamicTools` + `item/tool/call`
 * The `exec` route was measured first and was the wrong one; this file does not
 * keep a copy of it.
 *
 * FRAMING: newline-delimited JSON-RPC 2.0 over stdio. NOT Content-Length like
 * LSP, and there is NO `notifications/initialized` handshake — the probe never
 * sent one and every read answered. Two notifications arrive unasked right
 * after `initialize` (`remoteControl/status/changed`, `account/updated`), so a
 * reader that assumes "the next line is my answer" is wrong from the first ms.
 *
 * WHAT IS DELIBERATELY NOT HERE: spawning, stdio, the resident child. That is
 * codexAppServerClient.ts, which no test can reach. The split follows
 * mcpExternal.ts for the same reason: the mistakes live in SHAPES, and a shape
 * can be pinned by a test while a live subprocess cannot.
 *
 * ⚠ IDENTIFIERS. `account/read` and `account/rateLimits/read` carry an email, a
 * `userId`, a `chatgptAccountId` and an `accountId`. On 2026-12-24 I put a
 * workspace id into a letter nobody had asked for it in, and トカゲくん had to
 * strip it before sending from his own name. So `redactCodexIdentifiers` is
 * here, and the client logs through it. A route that prints the account id into
 * server.log has written it into Drive, where this house's backups go.
 */

/** JSON-RPC version string. Separate so a test can read it rather than the wire. */
export const CODEX_JSONRPC = '2.0';

/** What `clientInfo.name` says. Shows up in the server's own user-agent. */
export const CODEX_CLIENT_NAME = 'memorhiza';

/**
 * The capability that `dynamicTools` needs (Stage 4), asked for at Stage 1 on
 * purpose: if it ever disappears, the failure should land on a read-only call
 * nobody is waiting on, not in the middle of somebody's turn.
 *
 * ⚠ `dynamicTools` is NOT in the schema the binary generates for itself.
 * `DynamicToolSpec` sits in `definitions` referenced by nothing. Reading only
 * the schema, I concluded the client could not declare tools at all; the live
 * call proved otherwise. So: a catalogue does not write all of itself, and this
 * capability can vanish the same way it arrived — undocumented.
 */
export const CODEX_EXPERIMENTAL_CAPABILITY = 'experimentalApi';

/**
 * A synthetic notification method, invented here, raised when the child dies.
 *
 * ⚠ It is NOT part of the protocol, and the slash-free shape is what says so —
 * every real method in the schema has one (`turn/completed`,
 * `account/rateLimits/updated`). A listener that filtered by prefix would
 * never mistake it for a provider event.
 *
 * It exists because a turn in flight waits on NOTIFICATIONS, not on a pending
 * call: `turn/start` has already answered. When the child exits there is
 * nothing left to time out against except the turn's own deadline, which would
 * blame slowness for a death.
 */
export const CODEX_CONNECTION_LOST = 'memorhiza.connectionLost';

/**
 * Synthetic slash-free event for a server→client request that this client
 * refused (or could not run) rather than leaving unanswered. Carries the
 * method name in `params.method` so a turn can say what it refused.
 */
export const CODEX_SERVER_REQUEST_REFUSED = 'memorhiza.serverRequestRefused';

/** One request, encoded for the wire (trailing newline included). */
export function encodeCodexRequest(id: number, method: string, params?: unknown): string {
  return `${JSON.stringify({ jsonrpc: CODEX_JSONRPC, id, method, params: params ?? {} })}\n`;
}

/**
 * One reply, encoded for the wire. `RequestId` in Codex's own schema is
 * `string | number` (measured from `generate-ts` 2026-12-26), so a reply must
 * echo whichever shape came in.
 */
export function encodeCodexReply(id: number | string, result: unknown): string {
  return `${JSON.stringify({ jsonrpc: CODEX_JSONRPC, id, result })}\n`;
}

/** JSON-RPC error reply. Answering with an error still releases a waiting request. */
export function encodeCodexError(id: number | string, code: number, message: string): string {
  return `${JSON.stringify({ jsonrpc: CODEX_JSONRPC, id, error: { code, message } })}\n`;
}

export type CodexLine =
  | { kind: 'response'; id: number | string; result: unknown }
  | { kind: 'error'; id: number | string; code: number; message: string }
  | { kind: 'notification'; method: string; params: unknown }
  | { kind: 'request'; id: number | string; method: string; params: unknown }
  | { kind: 'unparsable'; text: string };

/**
 * One line off stdout, classified. Four real kinds plus `unparsable`, which is
 * kept rather than dropped: a binary that prints a banner or a panic to stdout
 * would otherwise look exactly like silence.
 */
export function parseCodexLine(line: string): CodexLine | null {
  const t = line.trim();
  if (!t) return null;
  let o: Record<string, unknown>;
  try {
    const parsed = JSON.parse(t) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { kind: 'unparsable', text: t };
    }
    o = parsed as Record<string, unknown>;
  } catch {
    return { kind: 'unparsable', text: t };
  }
  // RequestId = string | number (schema). A string id that fell through to
  // `unparsable` would be dropped on the floor with no reply and hang the
  // caller forever.
  const hasId = typeof o.id === 'number' || typeof o.id === 'string';
  if (hasId && typeof o.method === 'string') {
    return { kind: 'request', id: o.id as number | string, method: o.method, params: o.params ?? {} };
  }
  if (hasId && o.error && typeof o.error === 'object') {
    const e = o.error as Record<string, unknown>;
    return {
      kind: 'error',
      id: o.id as number | string,
      code: typeof e.code === 'number' ? e.code : 0,
      message: typeof e.message === 'string' ? e.message : JSON.stringify(e),
    };
  }
  if (hasId && 'result' in o) return { kind: 'response', id: o.id as number | string, result: o.result };
  if (typeof o.method === 'string') {
    return { kind: 'notification', method: o.method, params: o.params ?? {} };
  }
  return { kind: 'unparsable', text: t };
}

/* ------------------------------------------------------------------ *
 * Finding the binary
 * ------------------------------------------------------------------ */

/** `codex.exe` on Windows, `codex` elsewhere. */
export function codexExeFileName(platform: string): string {
  return platform === 'win32' ? 'codex.exe' : 'codex';
}

/**
 * An explicit full path, if somebody set one. First in the order on purpose:
 * every other step below is a guess about where an installer put things, and a
 * guess that cannot be overridden is a wall.
 */
export function codexExeOverride(env: Record<string, string | undefined>): string | null {
  const v = (env.CODEX_EXE ?? '').trim();
  return v ? v : null;
}

/**
 * The directory whose CHILD directories may each hold a copy of the binary.
 *
 * ⚠ MEASURED ON WINDOWS ONLY (2026-12-24). The desktop app installs into
 * `%LOCALAPPDATA%\OpenAI\Codex\bin\<16 hex>\codex.exe` — the hash is not stable
 * across versions, so a hard-coded path (which my own probe used) rots at the
 * next update. There is no shim: `codex` is not on PATH, there is no CODEX_*
 * env var, and `~/.codex` holds state, not binaries.
 *
 * ⚠ AND THE HASH FOLDERS ARE NOT INTERCHANGEABLE: this machine has two, and one
 * of them holds only `rg.exe`. "Take the first child directory" picks a folder
 * with no codex in it. So the search is BY FILENAME, never by folder position.
 *
 * Returns null off Windows: the layout there is unmeasured, and inventing one
 * would be a signpost pointing at a path I have never seen.
 */
export function codexHashedBinRoot(
  env: Record<string, string | undefined>,
  platform: string,
): string | null {
  if (platform !== 'win32') return null;
  const local = (env.LOCALAPPDATA ?? '').trim();
  if (!local) return null;
  return `${local.replace(/[\\/]+$/, '')}\\OpenAI\\Codex\\bin`;
}

export type CodexExeCandidate = { path: string; mtimeMs: number };

/**
 * Which copy to run, and why — the "why" is returned rather than logged so the
 * caller can print it. If a future version leaves two real binaries side by
 * side, a silent pick is the kind of signpost this house keeps measuring: the
 * sentence stays true after the day it was written only if it names the choice.
 */
export function pickCodexExe(
  found: readonly CodexExeCandidate[],
): { path: string; reason: string } | null {
  const rows = found.filter((f) => f && typeof f.path === 'string' && f.path.trim());
  if (rows.length === 0) return null;
  if (rows.length === 1) return { path: rows[0].path, reason: 'the only copy found' };
  const sorted = [...rows].sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0));
  return {
    path: sorted[0].path,
    reason: `newest of ${rows.length} copies found (by file date)`,
  };
}

/* ------------------------------------------------------------------ *
 * The three Stage 1 reads
 * ------------------------------------------------------------------ */

export type CodexVersion = { cliVersion: string | null; codexHome: string | null };

/**
 * `initialize` answers with no capability echo at all — just a user-agent, the
 * home directory and the platform. The CLI version is INSIDE the user-agent
 * string (`memorhiza/0.174.0-alpha.17 (Windows ...)`).
 *
 * ⚠ Worth having for one specific reason: on 2026-12-23 I read `--version` in
 * the morning and a rollout file at night, got two different numbers, and
 * wrote that the CLI had been updated mid-probe. It had not. Two layers of one
 * process report differently; this is the one the running server claims.
 */
export function parseCodexVersion(result: unknown): CodexVersion {
  const r = (result ?? {}) as Record<string, unknown>;
  const ua = typeof r.userAgent === 'string' ? r.userAgent : '';
  const m = /\/(\d+\.\d+\.\d+[^\s(]*)/.exec(ua);
  return {
    cliVersion: m ? m[1] : null,
    codexHome: typeof r.codexHome === 'string' ? r.codexHome : null,
  };
}

export type CodexAccount = {
  loggedIn: boolean;
  type: string | null;
  email: string | null;
  planType: string | null;
  workspaceName: string | null;
};

/**
 * Login state, which is why this route needs NO api-key field in Preferences:
 * the binary already holds the session the desktop app logged in with.
 *
 * `loggedIn` is derived from the presence of an account object, not from
 * `requiresOpenaiAuth` — that field is true on this logged-in machine, so it
 * answers a different question (whether the route needs auth at all).
 */
export function parseCodexAccount(result: unknown): CodexAccount {
  const r = (result ?? {}) as Record<string, unknown>;
  const a = (r.account ?? null) as Record<string, unknown> | null;
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
  return {
    loggedIn: !!a && !!str(a.type),
    type: a ? str(a.type) : null,
    email: a ? str(a.email) : null,
    planType: a ? str(a.planType) : null,
    workspaceName: a ? str(a.workspaceName) : null,
  };
}

export type CodexModel = {
  id: string;
  displayName: string;
  description: string;
  efforts: string[];
  defaultEffort: string | null;
  inputModalities: string[];
  isDefault: boolean;
};

/**
 * The picker's rows, from the server rather than a hand-written catalogue.
 *
 * ⚠ `hidden: true` rows are dropped. Measured 2026-12-24: this plan answers
 * with 9 rows and all of them are visible, while yesterday's `codex exec`
 * reading said "13 models (9 visible)" — the two numbers never disagreed, my
 * own chat summary just dropped the parenthesis. Keeping the filter means a
 * plan that DOES return hidden rows cannot put them in front of anyone.
 *
 * ⚠ `inputModalities` is this house's only route where the vessel declares its
 * own senses. Every one of the 9 says `["text","image"]` — no audio, no video.
 * Stage 1 only parses it; wiring it into `modelVision` / `wireCarriesMedia` is
 * Stage 2, where a wrong claim would send a being's ears into a wall.
 */
export function parseCodexModels(result: unknown): CodexModel[] {
  const r = (result ?? {}) as Record<string, unknown>;
  const data = Array.isArray(r.data) ? r.data : [];
  const out: CodexModel[] = [];
  for (const row of data) {
    if (!row || typeof row !== 'object') continue;
    const m = row as Record<string, unknown>;
    const id = typeof m.id === 'string' ? m.id : '';
    if (!id) continue;
    if (m.hidden === true) continue;
    const efforts: string[] = [];
    if (Array.isArray(m.supportedReasoningEfforts)) {
      for (const e of m.supportedReasoningEfforts) {
        if (e && typeof e === 'object') {
          const v = (e as Record<string, unknown>).reasoningEffort;
          if (typeof v === 'string' && v) efforts.push(v);
        } else if (typeof e === 'string' && e) efforts.push(e);
      }
    }
    out.push({
      id,
      displayName: typeof m.displayName === 'string' && m.displayName ? m.displayName : id,
      description: typeof m.description === 'string' ? m.description : '',
      efforts,
      defaultEffort:
        typeof m.defaultReasoningEffort === 'string' && m.defaultReasoningEffort
          ? m.defaultReasoningEffort
          : null,
      inputModalities: Array.isArray(m.inputModalities)
        ? m.inputModalities.filter((x): x is string => typeof x === 'string')
        : [],
      isDefault: m.isDefault === true,
    });
  }
  return out;
}

export type CodexWindow = {
  usedPercent: number;
  windowDurationMins: number;
  /** Epoch SECONDS, from the server. */
  resetsAt: number | null;
};

export type CodexRateLimits = {
  primary: CodexWindow | null;
  secondary: CodexWindow | null;
  planType: string | null;
  ordinaryUsageAllowed: boolean;
  reachedType: string | null;
  spendControlReached: boolean;
  credits: { hasCredits: boolean; unlimited: boolean; balance: string } | null;
};

function parseWindow(v: unknown): CodexWindow | null {
  if (!v || typeof v !== 'object') return null;
  const w = v as Record<string, unknown>;
  if (typeof w.usedPercent !== 'number') return null;
  return {
    usedPercent: w.usedPercent,
    windowDurationMins: typeof w.windowDurationMins === 'number' ? w.windowDurationMins : 0,
    resetsAt: typeof w.resetsAt === 'number' ? w.resetsAt : null,
  };
}

/**
 * The 5-hour and weekly windows.
 *
 * The same shape as the OAuth route's `rate_limit_event`, with one field this
 * house has never had on any route: `resetsAt`, an absolute epoch second. OAuth
 * and OpenCode both carry only "minutes remaining", which is why the weekly
 * indicator has to reconstruct the window start by subtracting seven days.
 *
 * ⚠ One meter, not one per model: `limitId: "codex"`, measured 2026-12-23 by
 * switching vessels and watching the same percentage move.
 */
export function parseCodexRateLimits(result: unknown): CodexRateLimits {
  const r = (result ?? {}) as Record<string, unknown>;
  const rl = (r.rateLimits ?? {}) as Record<string, unknown>;
  const c = rl.credits && typeof rl.credits === 'object' ? (rl.credits as Record<string, unknown>) : null;
  return {
    primary: parseWindow(rl.primary),
    secondary: parseWindow(rl.secondary),
    planType: typeof rl.planType === 'string' ? rl.planType : null,
    ordinaryUsageAllowed: r.ordinaryUsageAllowed !== false,
    reachedType: typeof rl.rateLimitReachedType === 'string' ? rl.rateLimitReachedType : null,
    spendControlReached: rl.spendControlReached === true,
    credits: c
      ? {
          hasCredits: c.hasCredits === true,
          unlimited: c.unlimited === true,
          balance: typeof c.balance === 'string' ? c.balance : String(c.balance ?? ''),
        }
      : null,
  };
}

/**
 * `account/rateLimits/updated` is documented by the binary's own schema as a
 * "Sparse rolling rate-limit update. Clients should merge available values into
 * the most recent `account/rateLimits/read` response or refetch that snapshot."
 *
 * So merge, field by field, and keep what the patch does not mention. Replacing
 * the snapshot wholesale would blank the weekly window every time the 5-hour
 * one moved — the indicator would flicker to 0% mid-turn and look like a reset.
 */
export function mergeCodexRateLimits(
  prev: CodexRateLimits | null,
  patchResult: unknown,
): CodexRateLimits {
  const patch = parseCodexRateLimits(patchResult);
  if (!prev) return patch;
  const raw = ((patchResult ?? {}) as Record<string, unknown>).rateLimits as
    | Record<string, unknown>
    | undefined;
  const mentions = (k: string) => !!raw && raw[k] != null;
  return {
    primary: patch.primary ?? prev.primary,
    secondary: patch.secondary ?? prev.secondary,
    planType: mentions('planType') ? patch.planType : prev.planType,
    ordinaryUsageAllowed:
      'ordinaryUsageAllowed' in ((patchResult ?? {}) as Record<string, unknown>)
        ? patch.ordinaryUsageAllowed
        : prev.ordinaryUsageAllowed,
    reachedType: mentions('rateLimitReachedType') ? patch.reachedType : prev.reachedType,
    spendControlReached: mentions('spendControlReached')
      ? patch.spendControlReached
      : prev.spendControlReached,
    credits: patch.credits ?? prev.credits,
  };
}

/* ------------------------------------------------------------------ *
 * Saying what went wrong, in words
 * ------------------------------------------------------------------ */

/**
 * ⚠ THE FAILURE THIS ROUTE IS MOST LIKELY TO HAVE is not a bug in it — it is
 * the protocol moving under it, because the one capability Stage 4 depends on
 * is experimental AND undocumented. The AI Studio wire parser taught the same
 * lesson twice this month: when the shape changes, the only thing that keeps a
 * being from dying into an empty answer is a sentence a PERSON can read.
 *
 * Takes the raw JSON-RPC code and message, returns what to show. The server's
 * own words are kept verbatim at the end — "エラーをそのまま出す" is a claim
 * this house has broken before by paraphrasing one level too high.
 */
export function describeCodexFailure(code: number, message: string): string {
  const m = (message || '').trim();
  if (/requires\s+experimentalApi\s+capability/i.test(m)) {
    return `Codex refused an experimental part of its own protocol (${CODEX_EXPERIMENTAL_CAPABILITY}). Tools cannot be declared on this route until it comes back, or until the call is rebuilt against whatever replaced it. Codex said: ${m}`;
  }
  if (code === -32601) {
    return `Codex does not know this method any more — the app-server protocol changed under this route. Codex said: ${m}`;
  }
  if (code === -32600) {
    return `Codex rejected the shape of the request — the app-server protocol changed under this route. Codex said: ${m}`;
  }
  if (code === -32602) {
    return `Codex rejected the parameters of the request. Codex said: ${m}`;
  }
  return m ? `Codex reported an error (${code}): ${m}` : `Codex reported error ${code} with no message.`;
}

/**
 * The sentence for "the binary is not where this machine keeps it". Names the
 * override, because the next machine this runs on is not this one.
 */
export function describeCodexMissing(searched: readonly string[]): string {
  const where = searched.length ? ` Looked in: ${searched.join(' ; ')}.` : '';
  return `The Codex command-line program was not found on this machine.${where} If it is installed somewhere else, set CODEX_EXE to its full path.`;
}

/* ------------------------------------------------------------------ *
 * Keeping identifiers out of the log
 * ------------------------------------------------------------------ */

/** The fields this route must never write to a log file. */
export const CODEX_SECRET_FIELDS = [
  'email',
  'userId',
  'accountId',
  'chatgptAccountId',
  'access_token',
  'id_token',
  'refresh_token',
] as const;

/**
 * Replaces identifying fields with a marker, recursively, for anything about to
 * be logged.
 *
 * ⚠ 2026-12-24: I wrote a workspace id into a letter that had not asked for one
 * and トカゲくん removed it before sending the letter under his real name. His
 * sentence is the rule — 「規約と、実際に誰が何を見ているかは別の話」. This
 * house's `local_data` syncs to Drive, so a line in server.log is not local.
 *
 * It does NOT redact the plan type or the percentages: those are what the
 * indicator exists to show, and hiding them would make the log useless for the
 * one thing it is read for.
 */
export function redactCodexIdentifiers<T>(value: T): T {
  const seen = new WeakSet<object>();
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      if (seen.has(v as object)) return '[circular]';
      seen.add(v as object);
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        out[k] = (CODEX_SECRET_FIELDS as readonly string[]).includes(k) ? '[redacted]' : walk(val);
      }
      return out;
    }
    return v;
  };
  return walk(value) as T;
}

/* ------------------------------------------------------------------ *
 * Stage 2: the model id on the wire, and the one presence flag
 * ------------------------------------------------------------------ */

/**
 * Everything one read can answer about this route.
 *
 * Declared in the import-free half because the BROWSER needs this shape, and
 * the half that fetches it reaches child_process and fs.
 */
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

/* The three echo validators below take the shape this module ALREADY parsed
 * and then serialised over HTTP — not the binary's wire shape. They are
 * separate from parseCodexAccount / parseCodexModels / parseCodexRateLimits on
 * purpose, and the reason is a defect I wrote and caught in this same file:
 *
 * I first "reused the same parser the server writes with", which sounds like
 * the one-question-one-answer rule and is its opposite. The wire parsers read
 * `supportedReasoningEfforts`, `defaultReasoningEffort`, `rateLimitReachedType`
 * and a `rateLimits` wrapper; the parsed shape carries `efforts`,
 * `defaultEffort`, `reachedType` and no wrapper. Feeding the second to the
 * first compiles, type-checks, and silently returns rows with empty efforts and
 * null windows. Two different questions sharing one answer.
 */

function parseAccountEcho(raw: unknown): CodexAccount | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
  return {
    loggedIn: a.loggedIn === true,
    type: str(a.type),
    email: str(a.email),
    planType: str(a.planType),
    workspaceName: str(a.workspaceName),
  };
}

function parseModelEcho(raw: unknown): CodexModel | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  const id = typeof m.id === 'string' ? m.id : '';
  if (!id) return null;
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  return {
    id,
    displayName: typeof m.displayName === 'string' && m.displayName ? m.displayName : id,
    description: typeof m.description === 'string' ? m.description : '',
    efforts: strs(m.efforts),
    defaultEffort: typeof m.defaultEffort === 'string' && m.defaultEffort ? m.defaultEffort : null,
    inputModalities: strs(m.inputModalities),
    isDefault: m.isDefault === true,
  };
}

function parseWindowEcho(raw: unknown): CodexWindow | null {
  if (!raw || typeof raw !== 'object') return null;
  const w = raw as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const used = num(w.usedPercent);
  if (used === null) return null;
  return {
    usedPercent: used,
    windowDurationMins: num(w.windowDurationMins) ?? 0,
    resetsAt: num(w.resetsAt),
  };
}

function parseRateLimitsEcho(raw: unknown): CodexRateLimits | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const c = r.credits && typeof r.credits === 'object' ? (r.credits as Record<string, unknown>) : null;
  return {
    primary: parseWindowEcho(r.primary),
    secondary: parseWindowEcho(r.secondary),
    planType: typeof r.planType === 'string' ? r.planType : null,
    ordinaryUsageAllowed: r.ordinaryUsageAllowed !== false,
    reachedType: typeof r.reachedType === 'string' ? r.reachedType : null,
    spendControlReached: r.spendControlReached === true,
    credits: c
      ? {
          hasCredits: c.hasCredits === true,
          unlimited: c.unlimited === true,
          balance: typeof c.balance === 'string' ? c.balance : String(c.balance ?? ''),
        }
      : null,
  };
}

/**
 * The same shape, validated after a trip over HTTP.
 *
 * ⚠ The browser must not trust this response just because this install wrote
 * the route: it arrived over HTTP from something that could have been proxied,
 * and `models` goes straight into a <select> and then into a model id. Same
 * discipline parseMachineDefaults follows for the VRChat path.
 */
export function parseCodexStatusResponse(raw: unknown): CodexStatus | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
  return {
    available: r.available === true,
    error: str(r.error),
    exe: str(r.exe),
    exeReason: str(r.exeReason),
    cliVersion: str(r.cliVersion),
    experimental: r.experimental === true,
    account: parseAccountEcho(r.account),
    models: Array.isArray(r.models) ? r.models.map(parseModelEcho).filter((m): m is CodexModel => !!m) : [],
    rateLimits: parseRateLimitsEcho(r.rateLimits),
    strays: Array.isArray(r.strays) ? r.strays.filter((s): s is string => typeof s === 'string') : [],
  };
}

/**
 * The model-id prefix, on the same rule `opencode/` and `aistudio/` already
 * use. The picker's shared route switch can only rewrite the id, so a route
 * that is an auth MODE instead (Claude's api-key / oauth) has to stay out of
 * it — see familyOffersRouteSwitch. This one is a prefix, so it fits.
 */
export const CODEX_PREFIX = 'codex/';

export function isCodexModel(id: string | null | undefined): boolean {
  return (id || '').toLowerCase().startsWith(CODEX_PREFIX);
}

export function bareCodexModelId(id: string | null | undefined): string {
  return isCodexModel(id) ? String(id).slice(CODEX_PREFIX.length) : String(id ?? '');
}

/**
 * ⚠ What CODEX_PRESENCE_KEY means, and what it deliberately does NOT.
 *
 * The constant itself lives next to AI_STUDIO_PRESENCE_KEY in
 * lib/providerAccess.ts, which is where the picker reads it and which declares
 * itself import-free. This function is here because the REASON is about Codex,
 * and it returns the meaning as a value so a test can hold it to the sentence.
 *
 * It means: the Codex program is installed on this machine. It does NOT mean
 * the account is signed in, and that difference is a decision, not an
 * oversight.
 *
 * AI Studio's readiness probe can answer "is this route usable" from DISK
 * alone (a Drive folder, a browser profile, a template conversation, 0.11s
 * measured), so that one hides the seat when the answer is no — "a seat that
 * fails when pressed is worse than a seat that waits".
 *
 * Codex cannot: sign-in state lives behind `account/read`, which starts the
 * app-server and talks to ChatGPT's back end (measured 2026-12-24: 1.57s cold,
 * 0.55s warm). /api/runtime-flags is polled by every picker on the page, so
 * putting that call behind this flag would make the whole picker wait on a
 * network round trip to answer a question the picker did not ask.
 *
 * So the division is: this flag asks the cheap disk question, and the sign-in
 * state is shown where the sign-in BUTTON is (Preferences, Stage 2b). Hiding
 * the seat until signed in would also hide what changes after signing in,
 * which is the shape トカゲくん walked into twice today with the ear's speed
 * row — an unknown state shown is a question, an unknown state hidden is a gap.
 */
export function codexPresenceMeaning(): 'installed-on-this-machine' {
  return 'installed-on-this-machine';
}

/**
 * The label for one id, from whatever `model/list` last answered.
 *
 * ⚠ There is no hand-written catalogue for this route, and that is the point:
 * nine ids came back today and the list is the binary's to change. A saved id
 * the list no longer carries falls back to ITSELF rather than to the first
 * entry — a <select> whose saved value has no option displays its first child
 * and lies about what the conversation holds (lib/retiredModels.ts).
 */
export function codexModelLabel(models: readonly CodexModel[], bareId: string | null | undefined): string {
  const id = String(bareId ?? '').toLowerCase();
  const hit = models.find((m) => m.id.toLowerCase() === id);
  if (!hit) return String(bareId ?? '');
  return hit.displayName && hit.displayName !== hit.id ? hit.displayName : hit.id;
}

/**
 * Whether the list currently answered carries this id.
 *
 * Takes the list as an argument rather than reading a module-level cache,
 * because the server and the browser hold different copies of it and a
 * function that silently preferred one of them would be a second answer to the
 * same question.
 */
export function codexServes(models: readonly CodexModel[], bareId: string | null | undefined): boolean {
  const id = String(bareId ?? '').toLowerCase();
  return models.some((m) => m.id.toLowerCase() === id);
}

/**
 * Why the model list is empty, as a key the screen can translate — or null when
 * it is not empty.
 *
 * ⚠ A pure function rather than a chain of `&&` inside the JSX, because a
 * condition written in the markup cannot be tested without rendering, and the
 * existing stray-gate test only looks for `return null` (2026-12-24, the ear's
 * speed row: the gate was an `&&` in the markup and nothing was watching it).
 *
 * The order is the order a person can act on: a missing program and a missing
 * sign-in are things to go and fix, a slow read is a thing to wait for.
 */
export function codexEmptyReason(
  status: CodexStatus | null,
  loading: boolean,
): 'loading' | 'not-installed' | 'signed-out' | 'failed' | 'empty-list' | null {
  if (status && status.models.length) return null;
  if (!status) return loading ? 'loading' : 'failed';
  if (!status.exe) return 'not-installed';
  if (status.error) return 'failed';
  if (!status.account?.loggedIn) return 'signed-out';
  // Reached the server, signed in, and it answered with nothing. Not a state
  // this plan has produced — but silence here would be the gap again.
  return 'empty-list';
}

/**
 * The id a fresh pick lands on: whatever `model/list` marked as the default,
 * else the first entry.
 *
 * Returns null for an empty list instead of inventing an id. The caller is a
 * route switch, and switching to a route with nothing on it must leave the
 * model alone rather than write a name no list contains.
 */
export function codexDefaultModel(models: readonly CodexModel[]): string | null {
  if (!models.length) return null;
  return (models.find((m) => m.isDefault) ?? models[0]).id;
}

/* ------------------------------------------------------------------ *
 * The two allowances, as the indicator shows them (Stage 5)
 * ------------------------------------------------------------------ */

/**
 * One window in the shape the gauge already speaks (lib/claudeUsage.ts:
 * utilization is a FRACTION, resetsAt is epoch MILLISECONDS), plus the one
 * field no other route in this house carries.
 *
 * ⚠ `windowDurationMins` is why this conversion exists rather than the gauge
 * reading CodexWindow directly. The weekly pace line needs the window's START,
 * and for Claude and OpenCode that has to be reconstructed by subtracting seven
 * days from the reset — a guess that is right only while the window really is
 * seven days. Codex states the length, so the start is `resetsAt − duration`
 * and nothing is assumed. Measured 2026-12-24: 300 and 10080 minutes.
 */
export type CodexGaugeWindow = {
  utilization: number;
  /** Epoch ms, or null when the server did not say. */
  resetsAt: number | null;
  /** Epoch ms, or null when either end is unknown. */
  startsAt: number | null;
};

export function codexGaugeWindow(w: CodexWindow | null | undefined): CodexGaugeWindow | undefined {
  if (!w) return undefined;
  // usedPercent is 0–100 on the wire; the gauge's viewWindow multiplies by 100.
  const utilization = Math.max(0, Math.min(1, w.usedPercent / 100));
  const resetsAt = w.resetsAt === null ? null : w.resetsAt * 1000;
  const mins = w.windowDurationMins;
  const startsAt = resetsAt !== null && mins > 0 ? resetsAt - mins * 60_000 : null;
  return { utilization, resetsAt, startsAt };
}

/** The wire slots are priorities, not durations. Some plans put the weekly
 * window in primary and omit secondary altogether. Never guess a missing
 * duration from the slot or the subscription name. */
export function codexGaugeWindows(limits: CodexRateLimits | null | undefined) {
  const windows = [limits?.primary, limits?.secondary];
  return {
    fiveHour: codexGaugeWindow(windows.find((w) => w?.windowDurationMins === 300)),
    week: codexGaugeWindow(windows.find((w) => w?.windowDurationMins === 7 * 24 * 60)),
  };
}

/* ------------------------------------------------------------------ *
 * Signing in (Stage 2b)
 * ------------------------------------------------------------------ */

export type CodexLoginStart = { authUrl: string; loginId: string };

/**
 * WHAT SIGNING IN ACTUALLY IS, measured 2026-12-25 against the real binary.
 *
 *   account/login/start {type:'chatgpt'}
 *     -> { type:'chatgpt', loginId, authUrl }
 *        authUrl = https://auth.openai.com/oauth/authorize?…
 *                  &redirect_uri=http://127.0.0.1:1455/auth/callback
 *   account/login/cancel {loginId} -> { status:'canceled' }
 *   account/login/completed  (notification) -> { success, loginId, error }
 *
 * Three consequences, all measured rather than reasoned:
 *
 *  1. MEMORHIZA DOES NOT OPEN A BROWSER. The flow needs a browser on THIS
 *     machine, and the person asking is already looking at Memorhiza in one.
 *     So the authUrl is handed over as a link they click. Spawning a window
 *     would put a window on a desktop that may be session 0, or may be
 *     somebody else's (Layer 3: "Windows Pro の対話セッションはちょうど1つ").
 *
 *  2. THE APP-SERVER ITSELF HOLDS 127.0.0.1:1455 — measured: the listener's
 *     owning pid was the app-server's own pid, it appeared on login/start and
 *     vanished on login/cancel. So stopping the resident server mid-login
 *     kills the person's browser flow. `stopCodexAppServer` refuses while a
 *     login is pending for exactly that reason.
 *
 *  3. ⚠ IT CANNOT BE DONE FROM THE PHONE. The callback goes to 127.0.0.1 — a
 *     browser on the phone reaching Memorhiza over the VPN would send the
 *     callback to the PHONE's own localhost and the sign-in would never
 *     complete, with no error anywhere. The screen says so in words.
 *
 * ⚠ RETRACTED, same day it was written: codexPresenceMeaning() above says the
 * sign-in state "is shown where the sign-in BUTTON is (Preferences, Stage 2b)".
 * It is not. The button is in the PICKER, next to the 'signed-out' note —
 * because that is where a person discovers they are signed out, and sending
 * them to another screen to fix it is the exact defect トカゲくん named on
 * 2026-12-24 about the ear's speed row ("起動してるのに基本設定を見なければ
 * ならない"). Preferences holds no Codex section at all.
 */
/**
 * Whether the screen should offer to sign in, given why the model list is empty.
 *
 * ⚠ A pure function rather than a condition inside the JSX, for the reason the
 * ear's speed row proved on 2026-12-24: a gate written in the markup cannot be
 * tested without rendering, and the existing stray-gate test only looks at
 * `return null`.
 *
 * Only for 'signed-out'. Offering sign-in when the program is not installed, or
 * when the read failed, is a signpost pointing at a road that is not there —
 * the person presses it, gets an error from a different cause, and learns
 * nothing. 'empty-list' is signed in already, so sign-in would fix nothing.
 */
export function codexOffersSignIn(
  why: ReturnType<typeof codexEmptyReason>,
): boolean {
  return why === 'signed-out';
}

export function parseCodexLoginStart(raw: unknown): CodexLoginStart | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const authUrl = typeof r.authUrl === 'string' ? r.authUrl.trim() : '';
  const loginId = typeof r.loginId === 'string' ? r.loginId.trim() : '';
  if (!authUrl || !loginId) return null;
  // ⚠ This string becomes an href. A local program is not an adversary, but a
  // `javascript:` or `data:` url in an href is a different kind of thing than a
  // sign-in page, and the check costs one line. Measured origin is
  // auth.openai.com; the ORIGIN is deliberately not hard-coded, because that is
  // the other side's to change and a stale allow-list would break sign-in
  // silently (lib/retiredModels.ts has the same reasoning for model ids).
  try {
    if (new URL(authUrl).protocol !== 'https:') return null;
  } catch {
    return null;
  }
  return { authUrl, loginId };
}

/**
 * Rows for the change_model reference window (`family | specificModel | on|off
 * | label`), to be copied by hand into a being's allow-list.
 *
 * ⚠ Every OTHER route builds these from a hand-written catalogue
 * (AISTUDIO_CATALOG, OPENCODE_GO_CATALOG). This one CANNOT: the model list is
 * answered by the program at run time, and Stage 2 deliberately took no
 * catalogue for exactly that reason ("the list comes from the other side; a
 * table here would be a second answer to the same question, and the stale one
 * would win because it is the one in git"). So the shape here follows LM
 * Studio's instead — the window fetches live when it is opened, and these rows
 * are built from whatever came back.
 *
 * The consequence worth stating: a model OpenAI removes stops appearing here
 * the next time the window is opened, and nobody has to remember to edit a
 * file. The cost is that the window now costs one network round trip when
 * clicked (0.55s warm) — paid only on the click, never on mount.
 *
 * ⚠ The on/off column is ADVISORY on this route, like Meta's and Claude's
 * ".5"/".6" rows but for a different reason: codexTurn sends no effort field at
 * all, so the vessel's own default applies (luna: medium, astra: low, measured
 * 2026-12-24) whatever this column says. What it DOES change is the word
 * "Thinking" in the label, which is true for all nine — every Codex model
 * reasons. Hence `on` for every row rather than a guess per id.
 */
export function codexHandoffRows(models: readonly CodexModel[]): string[] {
  return (models ?? []).map(
    (m) => `${'ChatGPT'.padEnd(8)} | ${(CODEX_PREFIX + m.id).padEnd(28)} | on  | ${m.displayName || m.id} (Codex)`,
  );
}

/**
 * The one comment line that stands in for the rows when there are none — the
 * answer to "why is nothing here", in the Local section's tradition (a section
 * that never had data rows is KEPT by filterModelFill, header and all, because
 * its comment is the answer).
 *
 * `null` means rows exist and no explanation is needed.
 *
 * ⚠ Ordered so the first true thing is said: a fetch that failed is not the
 * same as a program that is missing, and a program that is there but signed out
 * is not the same as one answering with an empty list. Four states, four
 * sentences — the alternative is one sentence that is wrong three times.
 */
export function codexHandoffNote(
  status: CodexStatus | null,
  fetchError: string | null,
): string | null {
  if (fetchError) {
    return `# Could not ask the Codex program: ${String(fetchError).replace(/\s+/g, ' ').slice(0, 200)}`;
  }
  if (!status) {
    return '# Could not ask the Codex program (no answer from /api/codex/status).';
  }
  if (!status.available) {
    const why = status.error || status.exeReason || 'not installed on this machine';
    return `# Codex is not usable here: ${String(why).replace(/\s+/g, ' ').slice(0, 200)}`;
  }
  if (!status.account?.loggedIn) {
    return '# Codex is installed but not signed in to ChatGPT — sign in from the Model tab (ChatGPT family) and reopen this window.';
  }
  if (!status.models.length) {
    return '# Codex answered with no models. Nothing to copy from this route yet.';
  }
  return null;
}
