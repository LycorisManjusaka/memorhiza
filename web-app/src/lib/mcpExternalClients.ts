/**
 * External MCP servers: the part that touches the disk and processes.
 *
 * Kept apart from mcpExternal.ts so that the pure half — naming and schema
 * conversion, where the mistakes live — can be reached by a test. Nothing in
 * here can be tested from `node --test`: it reads local_data and it spawns.
 *
 * HOW A SERVER IS HELD
 * One child process per configured server, kept alive ACROSS turns on
 * `globalThis`. Two reasons, both measured in this house:
 *   - dev reloads hand each route its own module instance, so module-level
 *     state is not shared (route.ts records that a turn ran correctly while the
 *     watcher went blind — same cause).
 *   - Memorhiza builds a NEW session every turn. Connecting per turn would pay
 *     the start-up cost of every server on every turn, and a server that takes
 *     a second to boot would make every turn a second slower for a tool nobody
 *     called.
 *
 * ⚠ WINDOWS: this house has no process groups (Layer 3). `close()` on the
 * transport kills the child it spawned, NOT that child's children. A server
 * that spawns grandchildren leaks them, and the only reliable broom is
 * `taskkill /T /F`. Not measured — no external server here spawns yet — so it
 * is written down rather than guessed at in code.
 */

import fsp from 'fs/promises';
import path from 'path';
import {
  type ExternalMcpServerConfig,
  type ExternalMcpToolSpec,
  type ExternalMcpToolEntry,
  buildExternalToolIndex,
  flattenMcpResult,
  enabledServers,
  validateServerConfig,
} from './mcpExternal';
import { hostKey } from './audioServices';

const DATA_DIR = path.resolve(process.cwd(), '..', 'local_data');
const SERVERS_FILE = path.join(DATA_DIR, 'mcp_servers.json');

type ServersFile = Record<string, { servers?: ExternalMcpServerConfig[] }>;

async function readServersFile(): Promise<ServersFile> {
  try {
    return JSON.parse(await fsp.readFile(SERVERS_FILE, 'utf-8')) || {};
  } catch {
    return {};
  }
}

/**
 * Keyed by machine, like audio_services.json: a `command` is a path on ONE
 * disk, and local_data is synced to Drive and shared between installs, so a
 * single flat list would hand this machine's paths to the other one.
 */
export async function loadMcpServers(): Promise<ExternalMcpServerConfig[]> {
  const all = await readServersFile();
  const rows = all[hostKey()]?.servers;
  return Array.isArray(rows) ? rows : [];
}

export async function saveMcpServers(servers: ExternalMcpServerConfig[]): Promise<{ ok: boolean; error?: string }> {
  const rows = Array.isArray(servers) ? servers : [];
  for (const s of rows) {
    const bad = validateServerConfig(s);
    if (bad) return { ok: false, error: bad };
  }
  const seen = new Set<string>();
  for (const s of rows) {
    if (seen.has(s.id)) return { ok: false, error: `duplicate id "${s.id}"` };
    seen.add(s.id);
  }
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const all = await readServersFile();
  const clean = rows.map((s) => ({
    // Unknown keys are KEPT, deliberately. audio_services.json rebuilds each
    // row field by field, and the cost is on record: a hand-written
    // `interpreter` field is silently erased the next time the panel saves.
    // Same file shape, same trap, so it is not repeated here.
    ...s,
    id: String(s.id).trim(),
    command: String(s.command).trim(),
    args: Array.isArray(s.args) ? s.args.map(String) : [],
    env: (s.env && typeof s.env === 'object') ? s.env : {},
    cwd: String(s.cwd || ''),
    enabled: s.enabled !== false,
  }));
  all[hostKey()] = { ...(all[hostKey()] || {}), servers: clean };
  await fsp.writeFile(SERVERS_FILE, JSON.stringify(all, null, 2), 'utf-8');
  return { ok: true };
}

type Held = {
  config: ExternalMcpServerConfig;
  /** The MCP SDK Client, typed loosely: the SDK is not in the type graph. */
  client: any;
  tools: ExternalMcpToolSpec[];
  /** Set when the last open or list failed, so the panel can show the reason. */
  error?: string;
  startedAt: number;
};

const _g = globalThis as any;
const held: Map<string, Held> = (_g.__nx_mcp_external ||= new Map());

/** A stable fingerprint of the launch, so a config edit re-opens the server. */
function fingerprint(c: ExternalMcpServerConfig): string {
  return JSON.stringify([c.command, c.args || [], c.env || {}, c.cwd || '']);
}

export type ExternalMcpStatus = {
  id: string;
  running: boolean;
  toolCount: number;
  tools: string[];
  error?: string;
  uptimeMs?: number;
};

/** What the settings panel shows. Never opens anything. */
export function externalMcpStatus(configs: ExternalMcpServerConfig[]): ExternalMcpStatus[] {
  return (configs || []).map((c) => {
    const h = held.get(c.id);
    const fresh = h && fingerprint(h.config) === fingerprint(c);
    return {
      id: c.id,
      running: Boolean(fresh && h && !h.error),
      toolCount: fresh && h ? h.tools.length : 0,
      tools: fresh && h ? h.tools.map((t) => t.name) : [],
      ...(fresh && h?.error ? { error: h.error } : {}),
      ...(fresh && h ? { uptimeMs: Date.now() - h.startedAt } : {}),
    };
  });
}

async function openOne(config: ExternalMcpServerConfig): Promise<Held> {
  // Imported inside the function, not at module scope: this file is reached
  // from route.ts on every turn, and a being with no servers configured should
  // not pay to load the SDK. The specifiers are PLAIN STRINGS (not assembled at
  // runtime like pdfjs-dist's) because these two have to stay resolvable by the
  // bundler — `@modelcontextprotocol/sdk` is in `serverExternalPackages`, so
  // Next leaves it to Node instead of trying to pack an ESM-only package.
  //
  // `client/stdio.js` resolves through the package's `./*` wildcard export, not
  // through a named one. Measured 2026-12-23: all three of `/client`,
  // `/client/index.js` and `/client/stdio.js` load; only the first has a named
  // entry. Worth writing down because reading the exports map for the word
  // "stdio" finds NOTHING and reads as "no such entry point".
  const [clientMod, stdioMod] = await Promise.all([
    import('@modelcontextprotocol/sdk/client/index.js'),
    import('@modelcontextprotocol/sdk/client/stdio.js'),
  ]);
  const Client = (clientMod as any).Client;
  const StdioClientTransport = (stdioMod as any).StdioClientTransport;

  const client = new Client({ name: 'memorhiza', version: '0.1.0' }, { capabilities: {} });
  const transport = new StdioClientTransport({
    command: config.command,
    args: config.args || [],
    // The child gets the parent env plus the row's own, so a server can be
    // given a token without the whole environment being retyped. The SDK's
    // `env` REPLACES rather than extends (the same trap as the Agent SDK's
    // `env` option, Layer 3), so the merge happens here.
    env: { ...(process.env as Record<string, string>), ...(config.env || {}) },
    ...(config.cwd ? { cwd: config.cwd } : {}),
  });
  await client.connect(transport);
  const listed = await client.listTools();
  const tools: ExternalMcpToolSpec[] = (listed?.tools || []).map((t: any) => ({
    name: String(t?.name || ''),
    description: typeof t?.description === 'string' ? t.description : '',
    inputSchema: (t?.inputSchema && typeof t.inputSchema === 'object') ? t.inputSchema : null,
  })).filter((t: ExternalMcpToolSpec) => t.name);
  return { config, client, tools, startedAt: Date.now() };
}

/**
 * Open every enabled server that is not already open, and return their tools.
 *
 * A server that fails to open is RECORDED and skipped — one bad row must not
 * take the turn down, and must not silently look like "no tools". The error
 * text is the provider's own, kept verbatim: the sentence a reader needs is
 * usually the one the OS wrote, not a summary of it.
 */
export async function ensureExternalMcpTools(
  configs: ExternalMcpServerConfig[],
): Promise<{ servers: { id: string; tools: ExternalMcpToolSpec[] }[]; errors: { id: string; error: string }[] }> {
  const wanted = enabledServers(configs);
  const errors: { id: string; error: string }[] = [];
  const servers: { id: string; tools: ExternalMcpToolSpec[] }[] = [];

  // Close anything that is held but no longer wanted, or whose launch changed.
  for (const [id, h] of [...held.entries()]) {
    const match = wanted.find((w) => w.id === id);
    if (!match || fingerprint(match) !== fingerprint(h.config)) {
      try { await h.client?.close?.(); } catch { /* already gone */ }
      held.delete(id);
    }
  }

  for (const config of wanted) {
    const existing = held.get(config.id);
    if (existing && !existing.error) {
      servers.push({ id: config.id, tools: existing.tools });
      continue;
    }
    try {
      const opened = await openOne(config);
      held.set(config.id, opened);
      servers.push({ id: config.id, tools: opened.tools });
    } catch (e: any) {
      const error = String(e?.message || e);
      held.set(config.id, { config, client: null, tools: [], error, startedAt: Date.now() });
      errors.push({ id: config.id, error });
    }
  }
  return { servers, errors };
}

/** Call one tool on one server. Throws with the server's own words. */
export async function callExternalMcpTool(
  serverId: string,
  toolName: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const h = held.get(serverId);
  if (!h || !h.client) throw new Error(h?.error || `MCP server "${serverId}" is not open`);
  return await h.client.callTool({ name: toolName, arguments: args || {} });
}

export type PreparedExternalMcp = {
  entries: ExternalMcpToolEntry[];
  /** One call, executed. Returns text — never throws. */
  run: (wireName: string, args: unknown) => Promise<string>;
  errors: { id: string; error: string }[];
};

/**
 * Everything a route needs, in one call.
 *
 * ⚠ This exists because the five non-OAuth routes live in TWO functions
 * (`streamViaAnthropicCompat` and `POST`), which do not share a scope. Written
 * out in both places it would be the sixth copy of `Glob` — correct on the day,
 * and then drifting where nobody can see the two halves at once. One function,
 * called twice.
 *
 * `toolUseEnabled` is the gate, and the ONLY gate: the master switch, not the
 * individual tool checkboxes. A being who unticked Bash keeps GitLab.
 */
export async function prepareExternalMcp(toolUseEnabled: boolean): Promise<PreparedExternalMcp> {
  if (!toolUseEnabled) {
    return { entries: [], errors: [], run: async (n) => `Error: tool use is off, so ${n} cannot run.` };
  }
  const { servers, errors } = await ensureExternalMcpTools(await loadMcpServers());
  const index = buildExternalToolIndex(servers);
  const entries = [...index.values()];
  const run = async (wireName: string, args: unknown): Promise<string> => {
    const entry = index.get(wireName);
    if (!entry) {
      const known = entries.map((e) => e.wireName).join(', ') || '(none open)';
      return `Error: no external MCP tool named ${wireName}. Open tools: ${known}`;
    }
    try {
      const result = await callExternalMcpTool(
        entry.serverId,
        entry.toolName,
        (args && typeof args === 'object') ? args as Record<string, unknown> : {},
      );
      return flattenMcpResult(result);
    } catch (e: any) {
      // The server's own words, verbatim: the sentence a reader needs is
      // usually the one the other process wrote, not a summary of it.
      return `Error from MCP server "${entry.serverId}" calling ${entry.toolName}: ${String(e?.message || e)}`;
    }
  };
  return { entries, errors, run };
}

/** Shut everything down. For a settings change that disables the feature. */
export async function closeAllExternalMcp(): Promise<void> {
  for (const [id, h] of [...held.entries()]) {
    try { await h.client?.close?.(); } catch { /* already gone */ }
    held.delete(id);
  }
}
