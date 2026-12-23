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
 * ⚠ REACH, measured 2026-12-23: stdio ONLY. The two servers this file's own
 * comments used to name as examples — GitLab's (`/api/v4/mcp`) and Qt Creator
 * 19's — are both HTTP, so NEITHER of them reaches today. Writing an example
 * that the code cannot open is the house's "rotten signpost": the next reader
 * sees a name and concludes it connects. Either register them through a
 * stdio↔HTTP bridge (`npx -y mcp-remote <url>`, which GitLab's own docs name),
 * or add the transport: @modelcontextprotocol/sdk ships
 * `client/streamableHttp.js` and `client/sse.js` next to `client/stdio.js`.
 * The expensive part of that is not the transport, it is that a row would then
 * have TWO shapes (command+args, or url) that the panel and the check must both
 * understand.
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

export type ExternalMcpServerConfig = {
  /** Short key, used in the tool name. Lower-case, [a-z0-9_-]. */
  id: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  /** Absent counts as true: a row that exists is meant to run. */
  enabled?: boolean;
};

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

/** The rows that should actually be opened. */
export function enabledServers(servers: ExternalMcpServerConfig[] | null | undefined): ExternalMcpServerConfig[] {
  return (servers || []).filter((s) => s && s.id && s.command && s.enabled !== false);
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
  if (!String(s?.command || '').trim()) return 'command is empty';
  return null;
}
