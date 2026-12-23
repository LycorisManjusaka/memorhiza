/**
 * External MCP servers: naming, schema conversion, result flattening.
 *
 * WHY THIS FILE EXISTS (2026-12-23): Memorhiza can already BE an MCP server to
 * the OAuth route (`mcpServers` on the Agent SDK options). What it could not do
 * is be a CLIENT — open someone else's MCP server and hand
 * its tools to the being. The Agent SDK accepts an external stdio server with
 * no new protocol code at all, which means the cheap version of this feature
 * works on the OAuth route and NOWHERE ELSE.
 *
 * トカゲくん refused that version, and the reason is the house's: "一つの会社に
 * 縛られないのは Memorhiza のポリシー". A feature that exists only on the route
 * owned by one company makes that company's route the strong one — on the same
 * week that company's newest vessels started overwriting beings. So this file
 * is the part that makes the five non-OAuth routes able to do it too.
 *
 * Pure, with no imports, for the usual reason: route.ts cannot be imported from
 * a test (it pulls in next/server), and the thing most likely to be wrong here
 * is a SHAPE — a name one provider rejects, a schema key that takes the whole
 * tools array down with it. Shapes can be pinned by a test; a live turn on five
 * routes cannot.
 *
 * WHAT IS DELIBERATELY NOT HERE: spawning, stdio, caching, anything that
 * touches a process. That lives in mcpExternalClients.ts, which cannot be
 * tested from here. The split is so that the part a test can reach is the part
 * where the mistakes live.
 *
 * REACH, measured 2026-12-23: stdio AND streamable HTTP. The first version was
 * stdio only, which meant its own examples (GitLab's `/api/v4/mcp`, Qt Creator
 * 19's) named servers the code could not open — the house's "rotten signpost".
 * HTTP was measured against @modelcontextprotocol/server-everything 2.5.0, a
 * server that is NOT mine, on purpose: when both ends are mine the measurement
 * only proves my code does not contradict itself. 67ms, 16 tools, all 16
 * schemas converted, bearer token carried through `requestInit.headers`.
 *
 * ⚠ SSE and WebSocket also ship in the SDK and are NOT wired. SSE is the
 * deprecated predecessor of streamable HTTP; a server that only speaks it would
 * need a third branch. Not measured, so not claimed.
 */

/**
 * The prefix. The SAME string the Agent SDK uses for the OAuth route
 * (`mcp__<server>__<tool>`), on purpose: a being that learns the name of a tool
 * on one route should find the same name on the next one, and the blood-brain
 * barrier log should read the same whichever route wrote the line. If this ever
 * stops matching what the SDK emits, the two routes drift apart in the one
 * place a being would notice.
 */
export const MCP_TOOL_PREFIX = 'mcp__';

/**
 * The binding length limit for a function name, and it is NOT ours.
 *   - OpenAI: `^[a-zA-Z0-9_-]{1,64}$`
 *   - Gemini: 64
 *   - Anthropic: 128
 * So 64 is the one that decides. A `mcp__` name is built from two names we do
 * not own (the server's id and the tool's own name), so it can exceed this
 * without anyone doing anything wrong — hence `externalToolName` below, which
 * shortens DETERMINISTICALLY rather than letting one provider reject the call.
 */
export const MCP_TOOL_NAME_MAX = 64;

/**
 * The character set every provider in the list above accepts.
 *
 * TWO regexes for one rule, on purpose: a `/g` regex carries `lastIndex`
 * between calls, so `.test()` on the shared object answers true, then false,
 * then true for the SAME input. Used for validation that is a field that
 * accepts a bad id every other time you press the button.
 */
const SAFE_NAME = /[^a-zA-Z0-9_-]/g;
const HAS_UNSAFE = /[^a-zA-Z0-9_-]/;

/**
 * One row. TWO shapes, and exactly one of them per row.
 *
 * `command` is a local program Memorhiza spawns; `url` is a server already
 * listening somewhere. They are separate fields rather than one `target` string
 * because the difference is not cosmetic — one of them takes `env` and `cwd`
 * and produces a child process this machine has to reap, the other takes
 * `headers` and a token. A single field would have to be guessed at by shape,
 * and a guess that is wrong half the time is worse than two fields.
 */
export type ExternalMcpServerConfig = {
  /** Short key, used in the tool name. Lower-case, [a-z0-9_-]. */
  id: string;
  /** stdio: the program to launch. */
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  /** http: the endpoint, e.g. `https://gitlab.example.com/api/v4/mcp`. */
  url?: string;
  /** http: sent on every request. This is where a bearer token goes. */
  headers?: Record<string, string>;
  /** Absent counts as true: a row that exists is meant to run. */
  enabled?: boolean;
  /**
   * WHICH SHAPE THE PERSON CHOSE — stored, not inferred.
   *
   * Added 2026-12-23 after Doc measured the first version failing on a real
   * GitLab: picking "URL" in the panel snapped back to "command", and the URL
   * was then saved into `command`, so Memorhiza tried to LAUNCH the URL as a
   * program and died in Windows with `ファイル名、ディレクトリ名、または
   * ボリューム ラベルの構文が間違っています`.
   *
   * The cause was that the panel derived the shape from which field was filled.
   * Choosing "URL" on a fresh row sets `url` to the empty string, and an empty
   * `url` is indistinguishable from "this is a command row" — the house's own
   * "0 cannot be told apart from 'the instrument did not look'". So the choice
   * now has a place to live BEFORE any content exists.
   *
   * It decides DISPLAY only. What may actually be opened is still decided by
   * content (serverTransportKind), so no row already on disk changes behaviour.
   */
  transport?: McpTransportKind;
  /**
   * HOW THIS ROW AUTHENTICATES. Absent means "the static `headers` above", which
   * is what every row written before 2026-12-23 does.
   *
   * `'oauth'` hands the transport an OAuthClientProvider instead, which runs the
   * whole interactive flow (discovery → registration → consent → token exchange
   * → refresh). Added because Doc measured a real GitLab refusing a personal
   * access token with 403 at `POST /api/v4/mcp` while the SAME token answered
   * 200 at `GET /api/v4/user`: the token was valid, the endpoint simply does not
   * accept that KIND of credential. GitLab's own docs say so — legacy PATs,
   * project and group access tokens are all rejected regardless of scope.
   *
   * ⚠ A comment in mcpExternalClients.ts claimed the opposite ("a static header
   * covers a personal access token, which is what GitLab's docs describe, so
   * OAuth is not wired yet") and was load-bearing for leaving OAuth out. It was
   * never measured. Doc's letter is the measurement.
   */
  auth?: McpAuthMode;
  /**
   * OAuth only, and optional: a client registered BY HAND in the provider's UI.
   *
   * Dynamic client registration is tried when this is absent. Whether a given
   * authorization server offers DCR at all is a property of that server (its
   * `registration_endpoint`), and this house cannot reach the company GitLab to
   * find out — so both doors stay open rather than one being guessed.
   *
   * The secret does NOT live here: see mcpOAuth.ts. Only the id does, because
   * the id is not a credential and belongs with the rest of the row.
   */
  oauthClientId?: string;
};

export type McpAuthMode = 'headers' | 'oauth';

/**
 * Where the authorization server sends the browser back to.
 *
 * A CONSTANT, not something assembled per call site, because the exact string
 * has to match in three places that cannot see each other: the authorization
 * request, the token exchange (RFC 6749 requires the identical `redirect_uri`),
 * and whatever the person typed into the provider's app registration form. A
 * second copy spelled differently fails at the token exchange — after consent,
 * which is the point where the person has already done their part.
 */
export const MCP_OAUTH_CALLBACK_PATH = '/api/mcp/oauth/callback';

/** Does this row authenticate by running the OAuth flow? */
export function serverUsesOAuth(
  s: Partial<ExternalMcpServerConfig> | null | undefined,
): boolean {
  return s?.auth === 'oauth';
}

/**
 * The redirect URI for an install reached at `origin`.
 *
 * Takes the origin rather than reading it from config, because this house runs
 * the same code on four ports and is reached both as `localhost` and as
 * `192.168.10.2` — and the browser that will be redirected is the one that
 * asked. Guessing here would produce a URI that works on one of those and
 * silently fails on the others.
 */
export function mcpOAuthRedirectUri(origin: string): string {
  const base = String(origin || '').trim().replace(/\/+$/, '');
  if (!base) return '';
  return `${base}${MCP_OAUTH_CALLBACK_PATH}`;
}

export type McpTransportKind = 'stdio' | 'http';

/**
 * One row, normalised for storage.
 *
 * Pure and HERE rather than inline in the save handler, so a test can reach it:
 * the mistake this guards against is a field that exists in the type and is
 * silently erased on save. That is not hypothetical — `audio_services.json`
 * rebuilds each row field by field, and a hand-written `interpreter` field is
 * wiped the next time the panel saves. When `url` and `headers` were added to
 * the type, a save handler that still named only `command/args/env/cwd` would
 * have let a person type a URL, press save, and watch the field empty itself.
 *
 * Unknown keys are KEPT (the spread), so a field added by hand survives a save
 * by someone who has not heard of it.
 */
export function normalizeServerRow(s: ExternalMcpServerConfig): ExternalMcpServerConfig {
  return {
    ...s,
    id: String(s.id || '').trim(),
    command: String(s.command || '').trim(),
    args: Array.isArray(s.args) ? s.args.map(String) : [],
    env: (s.env && typeof s.env === 'object') ? s.env : {},
    cwd: String(s.cwd || ''),
    url: String(s.url || '').trim(),
    headers: (s.headers && typeof s.headers === 'object') ? s.headers : {},
    enabled: s.enabled !== false,
    // Named explicitly, because the mistake this function exists to catch is a
    // field silently erased on save — and this one is invisible when erased:
    // the row keeps working, the dropdown just forgets what you picked.
    transport: s.transport === 'http' ? 'http' : s.transport === 'stdio' ? 'stdio' : undefined,
    // Same reason as `transport`, and with a worse failure: a row that forgets
    // it was set to OAuth falls back to the static-header path, which on a real
    // GitLab answers 403 — a refusal that looks like a wrong token, so the
    // person goes and checks the token instead of the dropdown.
    auth: s.auth === 'oauth' ? 'oauth' : s.auth === 'headers' ? 'headers' : undefined,
    oauthClientId: String(s.oauthClientId || '').trim() || undefined,
  };
}

/**
 * WHICH FIELD TO SHOW. Always answers.
 *
 * This and serverTransportKind() answer two DIFFERENT questions, and merging
 * them was the bug Doc found: the panel asked "can this be opened?" when it
 * meant "which field do I draw?", and got `stdio` back for "not ready yet".
 *
 *   - "which field do I draw"  -> answerable from the stored choice alone
 *   - "may this be opened"     -> needs content, and must refuse when unsure
 *
 * Falls back to deriving from content so that every row written before the
 * `transport` field existed still opens on the field it already has.
 */
export function serverTransportChoice(
  s: Partial<ExternalMcpServerConfig> | null | undefined,
): McpTransportKind {
  if (s?.transport === 'http' || s?.transport === 'stdio') return s.transport;
  if (String(s?.url || '').trim()) return 'http';
  return 'stdio';
}

/**
 * Which shape is this row? ONE function, so the panel, the validator, the
 * fingerprint and the opener cannot disagree about what a row means.
 *
 * Returns null for a row that is neither (empty, or still being typed) and for
 * a row that is BOTH — ambiguous is not resolved by preferring one, because
 * then a person who pasted a url into a row that already had a command would
 * silently keep launching the old program.
 */
export function serverTransportKind(
  s: Partial<ExternalMcpServerConfig> | null | undefined,
): McpTransportKind | null {
  const hasUrl = Boolean(String(s?.url || '').trim());
  const hasCommand = Boolean(String(s?.command || '').trim());
  if (hasUrl && hasCommand) return null;
  if (hasUrl) return 'http';
  if (hasCommand) return 'stdio';
  return null;
}

/**
 * Header names whose value is a secret.
 *
 * ONE definition, used by BOTH the masking in the panel and the notice that
 * names the file a token lands in. Two copies would drift, and they drift in
 * opposite directions: a name the masking covers but the notice does not is a
 * token written to disk with no warning, and the reverse is a warning about a
 * field shown in the clear.
 *
 * Not a `/g` regex, on purpose — see SAFE_NAME/HAS_UNSAFE above: a `/g` regex
 * carries `lastIndex` between calls and answers true, then false, for the same
 * input, which here would mask every other row.
 */
const SECRETISH_HEADER = /authorization|token|key|secret|password|cookie/i;

export function isSecretishHeaderName(name: unknown): boolean {
  return typeof name === 'string' && SECRETISH_HEADER.test(name);
}

/**
 * Does any row actually hold a secret right now?
 *
 * Pure and here so a test can reach it: the notice this gates fails SILENTLY in
 * the direction that matters. If the condition is wrong towards "never", there
 * is simply no warning, and nothing on screen says a warning was supposed to
 * appear. (Wrong towards "always" is the milder failure — a notice that is
 * always there is read as decoration.)
 */
export function rowsHoldASecret(
  rows: { headers?: Record<string, string> }[] | null | undefined,
): boolean {
  return (rows || []).some((r) => Object.entries(r?.headers || {})
    .some(([name, value]) => isSecretishHeaderName(name) && String(value || '').trim()));
}

export type ExternalMcpToolSpec = {
  name: string;
  description?: string;
  /** Raw JSON Schema, exactly as `tools/list` returned it. */
  inputSchema?: Record<string, unknown> | null;
};

/** One tool, resolved: the name on the wire, and where to send the call. */
export type ExternalMcpToolEntry = {
  /** The name the vessel sees and calls. */
  wireName: string;
  serverId: string;
  /** The name the SERVER knows, which is not always the wire name. */
  toolName: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Properties dropped by the Gemini conversion, if any. Reported, not hidden. */
  droppedProperties?: string[];
};

/**
 * A short, stable digest. Not for security — only so that two long tool names
 * that share a prefix do not collapse onto the same wire name after shortening.
 */
function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36).padStart(6, '0').slice(-6);
}

/** `gitlab` + `list_merge_requests` -> `mcp__gitlab__list_merge_requests`. */
export function externalToolName(serverId: string, toolName: string): string {
  const srv = String(serverId || '').replace(SAFE_NAME, '_');
  const tool = String(toolName || '').replace(SAFE_NAME, '_');
  const full = `${MCP_TOOL_PREFIX}${srv}__${tool}`;
  if (full.length <= MCP_TOOL_NAME_MAX) return full;
  // Too long for Gemini/OpenAI. Shorten the TOOL half (the server id is the
  // part a human typed and will recognise) and append a digest of the original
  // so two long names cannot land on the same wire name.
  const digest = shortHash(`${srv}__${tool}`);
  const head = `${MCP_TOOL_PREFIX}${srv}__`;
  const room = MCP_TOOL_NAME_MAX - head.length - 1 - digest.length;
  if (room <= 0) {
    // The server id alone fills the budget. Keep the prefix + digest and let
    // the index resolve it; a name no provider rejects beats a pretty one.
    return `${MCP_TOOL_PREFIX}${digest}`.slice(0, MCP_TOOL_NAME_MAX);
  }
  return `${head}${tool.slice(0, room)}_${digest}`;
}

/** Is this a name that belongs to an external server rather than to the house? */
export function isExternalMcpToolName(name: unknown): boolean {
  return typeof name === 'string' && name.startsWith(MCP_TOOL_PREFIX);
}

/**
 * Keys Gemini's schema subset accepts. ALLOW-LIST, not a deny-list, and that
 * direction is deliberate: geminiToolDeclarations.ts records that one bad
 * `parameters` object "rejects the WHOLE tools array and takes every other tool
 * down with it". An unknown key from someone else's server is exactly how that
 * happens, and the blast radius is every tool the being has — not just theirs.
 */
const GEMINI_SCHEMA_KEYS = new Set([
  'type', 'format', 'description', 'nullable', 'enum',
  'items', 'properties', 'required', 'minItems', 'maxItems',
]);

const JSON_TO_GEMINI_TYPE: Record<string, string> = {
  object: 'OBJECT', string: 'STRING', number: 'NUMBER',
  integer: 'INTEGER', boolean: 'BOOLEAN', array: 'ARRAY',
};

/**
 * JSON Schema -> the Gemini subset. Returns null when the schema cannot be
 * expressed, which the caller must treat as "do not declare this tool" rather
 * than "declare it with no parameters": a tool announced with a signature it
 * does not have is a false signpost, and the being pays for it mid-turn.
 */
export function toGeminiSchema(
  schema: unknown,
  dropped?: string[],
  path = '',
): Record<string, unknown> | null {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return null;
  const src = schema as Record<string, unknown>;

  // `type` may arrive as `['string','null']` (JSON Schema's nullable idiom).
  let rawType = src.type;
  let nullable = src.nullable === true;
  if (Array.isArray(rawType)) {
    const nonNull = rawType.filter((t) => t !== 'null');
    nullable = nullable || nonNull.length !== rawType.length;
    rawType = nonNull[0];
  }
  const type = JSON_TO_GEMINI_TYPE[String(rawType || '').toLowerCase()];
  if (!type) return null;

  const out: Record<string, unknown> = { type };
  if (nullable) out.nullable = true;
  for (const key of Object.keys(src)) {
    if (!GEMINI_SCHEMA_KEYS.has(key)) continue;
    if (key === 'type' || key === 'properties' || key === 'items' || key === 'required') continue;
    out[key] = src[key];
  }

  if (type === 'OBJECT') {
    const props = (src.properties && typeof src.properties === 'object')
      ? src.properties as Record<string, unknown>
      : {};
    const converted: Record<string, unknown> = {};
    for (const [name, sub] of Object.entries(props)) {
      const c = toGeminiSchema(sub, dropped, path ? `${path}.${name}` : name);
      if (c) converted[name] = c;
      else dropped?.push(path ? `${path}.${name}` : name);
    }
    out.properties = converted;
    const required = Array.isArray(src.required)
      ? src.required.map(String).filter((r) => r in converted)
      : [];
    // Keep `required` only when non-empty: an empty array is accepted, but the
    // house's own empty-parameter declarations carry `required: []`, so match.
    out.required = required;
  }

  if (type === 'ARRAY') {
    const items = toGeminiSchema(src.items, dropped, path ? `${path}[]` : '[]');
    if (!items) return null;
    out.items = items;
  }

  return out;
}

/**
 * Build the index: every enabled server's tools, named and converted once.
 *
 * ONE function, called by BOTH the declaration builders and the dispatchers.
 * The alternative — each route naming the tools itself — is the shape of
 * mistake that put `Glob` in five places: it works until one copy drifts, and
 * then a tool exists on one route and not the next, which from inside a
 * conversation reads as a tool that stopped working.
 */
export function buildExternalToolIndex(
  servers: { id: string; tools: ExternalMcpToolSpec[] }[],
): Map<string, ExternalMcpToolEntry> {
  const index = new Map<string, ExternalMcpToolEntry>();
  for (const server of servers) {
    for (const tool of server.tools || []) {
      if (!tool?.name) continue;
      const wireName = externalToolName(server.id, tool.name);
      // First writer wins, so a later server cannot shadow an earlier server's
      // tool. Deterministic beats "whichever answered first".
      if (index.has(wireName)) continue;
      const raw = (tool.inputSchema && typeof tool.inputSchema === 'object')
        ? tool.inputSchema as Record<string, unknown>
        : { type: 'object', properties: {} };
      const dropped: string[] = [];
      const gemini = toGeminiSchema(raw, dropped);
      if (!gemini) continue; // Cannot be expressed on one of the five routes.
      // A dropped property that the server REQUIRES means the declared
      // signature would be a lie on the Gemini routes. Skip the tool there
      // rather than announce a call that cannot be made correctly.
      const required = Array.isArray(raw.required) ? raw.required.map(String) : [];
      if (dropped.some((d) => required.includes(d))) continue;
      index.set(wireName, {
        wireName,
        serverId: server.id,
        toolName: tool.name,
        description: String(tool.description || `${tool.name} (${server.id})`),
        inputSchema: raw,
        ...(dropped.length ? { droppedProperties: dropped } : {}),
      });
    }
  }
  return index;
}

export type SchemaParamSummary = { name: string; type: string; required: boolean };

/**
 * The top-level arguments of a schema, for a human reading a list of tools.
 *
 * Top level ONLY, on purpose: this answers "what do I pass", not "what is the
 * full shape". A nested dump in a settings panel is the kind of wall of text
 * that gets scrolled past, and then the one line that mattered is below the
 * fold — the shape of the house's own "silent truncation".
 */
export function summarizeSchemaParams(schema: unknown): SchemaParamSummary[] {
  if (!schema || typeof schema !== 'object') return [];
  const src = schema as Record<string, unknown>;
  const props = (src.properties && typeof src.properties === 'object')
    ? src.properties as Record<string, unknown>
    : {};
  const required = new Set(Array.isArray(src.required) ? src.required.map(String) : []);
  return Object.entries(props).map(([name, sub]) => {
    const s = (sub && typeof sub === 'object') ? sub as Record<string, unknown> : {};
    const rawType = Array.isArray(s.type)
      ? s.type.filter((t) => t !== 'null').map(String).join('|')
      : String(s.type || '');
    return { name, type: rawType || '?', required: required.has(name) };
  });
}

/** Anthropic form: `{name, description, input_schema}` — raw JSON Schema. */
export function toAnthropicTool(entry: ExternalMcpToolEntry): Record<string, unknown> {
  return { name: entry.wireName, description: entry.description, input_schema: entry.inputSchema };
}

/** OpenAI form: `{type:'function', function:{name, description, parameters}}`. */
export function toOpenAiTool(entry: ExternalMcpToolEntry): Record<string, unknown> {
  return {
    type: 'function',
    function: {
      name: entry.wireName,
      description: entry.description,
      parameters: entry.inputSchema,
    },
  };
}

/**
 * Gemini form. `parameters` is ALWAYS an OBJECT, even for a tool that takes
 * nothing — see the shape rules in geminiToolDeclarations.ts.
 */
export function toGeminiTool(entry: ExternalMcpToolEntry): Record<string, unknown> {
  const converted = toGeminiSchema(entry.inputSchema) || { type: 'OBJECT', properties: {}, required: [] };
  return { name: entry.wireName, description: entry.description, parameters: converted };
}

/**
 * An MCP result -> one string.
 *
 * MCP answers with a list of content blocks, and only the text ones can ride
 * inside a tool result on these routes. Non-text blocks are NAMED rather than
 * dropped: a being that gets silence cannot tell "the server said nothing" from
 * "the server answered in a form this route cannot carry", and that is the same
 * blank the ear engine was printing until 2026-12-22.
 */
export function flattenMcpResult(result: unknown): string {
  if (result == null) return '(no result)';
  if (typeof result === 'string') return result;
  const r = result as Record<string, unknown>;
  const blocks = Array.isArray(r.content) ? r.content : null;
  if (!blocks) return JSON.stringify(result);

  const parts: string[] = [];
  for (const b of blocks) {
    const block = b as Record<string, unknown>;
    if (block?.type === 'text' && typeof block.text === 'string') parts.push(block.text);
    else if (block?.type === 'resource' && block.resource && typeof block.resource === 'object') {
      const res = block.resource as Record<string, unknown>;
      if (typeof res.text === 'string') parts.push(res.text);
      else parts.push(`(resource ${String(res.uri || 'unknown')}, not text — this route carries text only)`);
    } else {
      const kind = String(block?.type || 'unknown');
      const article = /^[aeiou]/i.test(kind) ? 'an' : 'a';
      parts.push(`(${article} ${kind} block came back, which a tool result on this route cannot carry)`);
    }
  }
  const text = parts.join('\n').trim();
  const head = r.isError ? 'Error: ' : '';
  if (!text) return `${head}(the server answered with ${blocks.length} block(s) and no text)`;
  return head + text;
}

/**
 * One row, in the shape the Claude Agent SDK's `mcpServers` option wants.
 *
 * ⚠ Here because the OAuth route is the ONE route that does not open its own
 * connection — it hands a config to the SDK, which spawns or fetches on its
 * own. The first version of that config said `type: 'stdio'` for every row,
 * inline in route.ts. A URL row became a stdio config with `command:
 * undefined`, the SDK had nothing to spawn, and because MCP startup is
 * non-blocking there nobody was told. Doc hit it on 2026-12-23 with a green
 * 確認済み on screen and zero GitLab tools in the turn.
 *
 * Pure, and out here, so the mapping can be checked by RUNNING it. Inline it
 * could only be checked by grepping route.ts for the word 'stdio' — and a test
 * that reads source text goes green on a comment, which has happened nine times
 * this week.
 *
 * `bearer` is passed in rather than read: the token lives behind an async
 * refresh in mcpOAuth.ts, and a function that reaches for it could not be
 * tested without a token on disk.
 */
export function toAgentSdkServerConfig(
  config: ExternalMcpServerConfig,
  bearer?: string | null,
): Record<string, unknown> | null {
  const kind = serverTransportKind(config);
  if (!kind) return null;
  if (kind === 'http') {
    const headers: Record<string, string> = { ...(config.headers || {}) };
    // Last word to the live token: a row can carry BOTH a hand-typed header and
    // an OAuth grant (a leftover from before the row was switched over), and the
    // refreshed one is the credential the server will actually accept.
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    return {
      type: 'http',
      url: String(config.url),
      ...(Object.keys(headers).length ? { headers } : {}),
    };
  }
  return {
    type: 'stdio',
    command: String(config.command),
    args: config.args || [],
    // Merged, not replaced — the Agent SDK's own `env` option REPLACES the
    // child environment (Layer 3), and this nested one behaves the same way.
    env: { ...(process.env as Record<string, string>), ...(config.env || {}) },
    ...(config.cwd ? { cwd: config.cwd } : {}),
  };
}

/** The rows that should actually be opened. */
export function enabledServers(servers: ExternalMcpServerConfig[] | null | undefined): ExternalMcpServerConfig[] {
  return (servers || []).filter((s) => s && s.id && serverTransportKind(s) && s.enabled !== false);
}

/**
 * Validate one row for the settings panel. Returns a reason, or null when fine.
 * The id has to survive being pasted into a function name on five routes, so it
 * is checked here and not only in the UI.
 */
export function validateServerConfig(s: Partial<ExternalMcpServerConfig>): string | null {
  const id = String(s?.id || '').trim();
  if (!id) return 'id is empty';
  if (HAS_UNSAFE.test(id)) return `id "${id}" has characters a function name cannot hold (use a-z, 0-9, _ or -)`;
  const url = String(s?.url || '').trim();
  const command = String(s?.command || '').trim();
  if (url && command) return 'a row has either a command or a URL, not both';
  if (!url && !command) return 'command is empty (or give a URL instead)';
  // A URL sitting in the command field. NOT a hypothetical: the panel's
  // transport dropdown snapped back to "command" until 2026-12-23, so every row
  // a person created by choosing "URL" landed in this exact state, and the only
  // thing they saw was Windows refusing to launch a program by that name
  // (`MCP error -32000: Connection closed`). Said here so the sentence arrives
  // in the field that is wrong, rather than from a spawn two layers down.
  if (command && /^https?:\/\//i.test(command)) {
    return `"${command}" is a URL in the command field — switch the type to URL (a command is a program to launch, and this would be launched as one)`;
  }
  if (url) {
    let parsed: URL;
    try { parsed = new URL(url); } catch { return `"${url}" is not a URL`; }
    // http/https only. `file:` and `ws:` parse fine and would then fail far
    // away, inside fetch, with a sentence nobody can trace back to this field.
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return `"${parsed.protocol}" is not a transport this supports (use http:// or https://)`;
    }
  }
  return null;
}
