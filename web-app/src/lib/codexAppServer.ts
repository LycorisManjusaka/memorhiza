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

/** One request, encoded for the wire (trailing newline included). */
export function encodeCodexRequest(id: number, method: string, params?: unknown): string {
  return `${JSON.stringify({ jsonrpc: CODEX_JSONRPC, id, method, params: params ?? {} })}\n`;
}

/** One reply, encoded for the wire. Server→client requests exist from Stage 4. */
export function encodeCodexReply(id: number, result: unknown): string {
  return `${JSON.stringify({ jsonrpc: CODEX_JSONRPC, id, result })}\n`;
}

export type CodexLine =
  | { kind: 'response'; id: number; result: unknown }
  | { kind: 'error'; id: number; code: number; message: string }
  | { kind: 'notification'; method: string; params: unknown }
  | { kind: 'request'; id: number; method: string; params: unknown }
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
  const hasId = typeof o.id === 'number';
  if (hasId && typeof o.method === 'string') {
    return { kind: 'request', id: o.id as number, method: o.method, params: o.params ?? {} };
  }
  if (hasId && o.error && typeof o.error === 'object') {
    const e = o.error as Record<string, unknown>;
    return {
      kind: 'error',
      id: o.id as number,
      code: typeof e.code === 'number' ? e.code : 0,
      message: typeof e.message === 'string' ? e.message : JSON.stringify(e),
    };
  }
  if (hasId && 'result' in o) return { kind: 'response', id: o.id as number, result: o.result };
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
