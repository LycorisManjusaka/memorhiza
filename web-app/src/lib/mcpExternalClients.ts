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
 *
 * ⚠ WHY `describeMcpFailure` EXISTS (measured 2026-12-23): the panel's whole
 * promise is that it prints the server's OWN words. For the two most likely
 * failures it printed neither, and each transport hid them somewhere different:
 *   - http, port not listening: `e.message` is `fetch failed`. No host, no
 *     port, no reason. The sentence is one level down, in `e.cause`
 *     (`connect ECONNREFUSED 127.0.0.1:3998`).
 *   - stdio, command does not exist: `e.message` is `MCP error -32000:
 *     Connection closed`. The real sentence ("'x' は、内部コマンドまたは外部
 *     コマンド…として認識されていません") is not in the exception AT ALL — the
 *     child wrote it to its stderr, which defaults to `inherit` and goes to the
 *     console nobody is reading.
 * So: walk the cause chain, and pipe the child's stderr so its last words can
 * be quoted. Verbatim still, just not from the layer that says nothing.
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
  serverTransportKind,
  summarizeSchemaParams,
  normalizeServerRow,
  type SchemaParamSummary,
} from './mcpExternal';
import {
  loadOAuthRecord,
  makeOAuthProvider,
  describeOAuthNeeded,
  describeOAuthRecord,
  rowNeedsOAuth,
} from './mcpOAuth';
import { hostKey } from './audioServices';

const DATA_DIR = path.resolve(process.cwd(), '..', 'local_data');
/**
 * Where the rows live — and, when a row carries an Authorization header, where
 * a secret ends up in PLAINTEXT.
 *
 * Exported so the panel can name it. Doc measured (2026-12-23) that on the
 * company PC this directory is itself a git repo pushed to the company GitLab,
 * and this file is neither tracked nor ignored there — so typing a token into
 * the panel creates an unbound secret inside a repo that gets pushed. Memorhiza
 * cannot know that from in here; what it can do is stop making the person guess
 * which file to protect.
 */
export const MCP_SERVERS_FILE = path.join(DATA_DIR, 'mcp_servers.json');
const SERVERS_FILE = MCP_SERVERS_FILE;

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
  // The normalisation is a PURE function in mcpExternal.ts, not inline here:
  // the mistake it guards (a field in the type that the save handler forgets,
  // so typing into it erases it) can then be pinned by a test.
  const clean = rows.map(normalizeServerRow);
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

/**
 * A stable fingerprint of the launch, so a config edit re-opens the server.
 *
 * ⚠ EVERY field that changes where the connection goes has to be in here. The
 * stdio-only version listed four; `url` and `headers` are the fifth and sixth,
 * and leaving them out would mean editing a URL — or fixing a mistyped token —
 * changed the panel and nothing else, because the old client would still be
 * held and still answer "running".
 */
export function launchFingerprint(c: ExternalMcpServerConfig): string {
  return JSON.stringify([
    c.command || '', c.args || [], c.env || {}, c.cwd || '',
    c.url || '', c.headers || {},
    // Seventh and eighth. Switching a row to OAuth changes WHICH CREDENTIAL the
    // connection carries, so a held client opened under the header path would
    // otherwise keep answering "running" from the very connection the switch was
    // made to replace. The client id likewise decides who we authenticate AS.
    c.auth || '', c.oauthClientId || '',
  ]);
}

/** One tool, as the panel shows it. */
export type ExternalMcpStatusTool = {
  /** The name the vessel sees and calls — NOT always `mcp__<id>__<tool>`. */
  wireName: string;
  /** The name the server knows. Printed when it differs from the wire name. */
  toolName: string;
  description: string;
  /** Top-level arguments, so the panel can answer "what do I pass". */
  params: SchemaParamSummary[];
  /** Argument names the Gemini routes cannot carry. Reported, not hidden. */
  droppedProperties?: string[];
};

export type ExternalMcpStatus = {
  id: string;
  transport: 'stdio' | 'http' | null;
  running: boolean;
  toolCount: number;
  tools: ExternalMcpStatusTool[];
  /**
   * Tools the server offered that the being will NOT get, because their schema
   * cannot be expressed on the Gemini routes. Named, because a panel that says
   * 16 while the being has 14 is a false signpost.
   */
  unavailable: string[];
  error?: string;
  uptimeMs?: number;
};

/**
 * What the settings panel shows. Never opens anything.
 *
 * ⚠ It reports the INDEX, not the server's raw `tools/list`. The first version
 * printed `h.tools.map(t => t.name)` under a comment that called them "the tool
 * names the vessel will actually see", and both halves of that were wrong:
 * those are the SERVER's names (the wire name is longer, and is shortened past
 * 64 characters), and the list includes tools `buildExternalToolIndex` drops
 * for an unconvertible schema. So the panel counted tools the being never saw —
 * a wrong count under a sentence promising it was the right one.
 */
export function externalMcpStatus(configs: ExternalMcpServerConfig[]): ExternalMcpStatus[] {
  return (configs || []).map((c) => {
    const h = held.get(c.id);
    const fresh = Boolean(h && launchFingerprint(h.config) === launchFingerprint(c));
    const raw = fresh && h ? h.tools : [];
    const index = buildExternalToolIndex([{ id: c.id, tools: raw }]);
    const entries = [...index.values()];
    const got = new Set(entries.map((e) => e.toolName));
    return {
      id: c.id,
      transport: serverTransportKind(c),
      running: Boolean(fresh && h && !h.error),
      toolCount: entries.length,
      tools: entries.map((e) => ({
        wireName: e.wireName,
        toolName: e.toolName,
        description: e.description,
        params: summarizeSchemaParams(e.inputSchema),
        ...(e.droppedProperties?.length ? { droppedProperties: e.droppedProperties } : {}),
      })),
      unavailable: raw.map((t) => t.name).filter((n) => !got.has(n)),
      ...(fresh && h?.error ? { error: h.error } : {}),
      ...(fresh && h ? { uptimeMs: Date.now() - h.startedAt } : {}),
    };
  });
}

/**
 * The sentence a reader actually needs, assembled from wherever it hid.
 *
 * `tail` is the child's last words on stderr, for the stdio case where the
 * exception carries nothing. Bounded, because a server that logs on startup
 * would otherwise put a screenful into a settings panel.
 */
export function describeMcpFailure(e: unknown, tail?: string): string {
  const parts: string[] = [];
  const top = String((e as any)?.message || e || 'unknown error').trim();
  if (top) parts.push(top);
  // Walk the cause chain. `fetch failed` is the whole of `e.message`; the host,
  // the port and ECONNREFUSED are all one level down.
  let cause: any = (e as any)?.cause;
  for (let depth = 0; cause && depth < 4; depth++) {
    const msg = String(cause?.message || '').trim();
    // Skip a cause that only repeats its parent — some wrappers do.
    if (msg && !parts.some((p) => p.includes(msg))) parts.push(msg);
    cause = cause?.cause;
  }
  const stderr = String(tail || '').trim();
  if (stderr) parts.push(`stderr: ${stderr}`);
  return parts.join(' — ');
}

/** How much of a child's stderr to keep for a failure message. */
const STDERR_TAIL_MAX = 2000;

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
  const kind = serverTransportKind(config);
  if (!kind) throw new Error(`row "${config.id}" has neither a command nor a URL`);

  const clientMod: any = await import('@modelcontextprotocol/sdk/client/index.js');
  const Client = clientMod.Client;
  const client = new Client({ name: 'memorhiza', version: '0.1.0' }, { capabilities: {} });

  // The child's last words, for the stdio case where the exception says only
  // "Connection closed". Captured in a closure so the catch below can quote it.
  let stderrTail = '';
  let transport: any;

  if (kind === 'http') {
    const httpMod: any = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
    // ⚠ The comment that stood here said a static header "covers a personal
    // access token, which is what GitLab's docs describe, so OAuth is not wired
    // yet". That was never measured and it was backwards: GitLab's docs say the
    // MCP endpoint REFUSES personal access tokens at any scope. Doc hit it as a
    // 403 on 2026-12-23. A false sentence was holding a design decision up.
    //
    // `requestInit.headers` is still how a bearer token rides, and it was really
    // measured against server-everything's own bearer gate — that half is true,
    // and some servers do want exactly that. OAuth is the other door, now open.
    const rec = rowNeedsOAuth(config) ? await loadOAuthRecord(config.id) : null;
    transport = new httpMod.StreamableHTTPClientTransport(new URL(String(config.url)), {
      ...(config.headers && Object.keys(config.headers).length
        ? { requestInit: { headers: { ...config.headers } } }
        : {}),
      ...(rec
        ? {
            authProvider: makeOAuthProvider(config.id, {
              // The URI from the consent that produced these tokens. The token
              // exchange must repeat it byte for byte, and a refresh happening
              // inside a turn has no request to read an origin from — so it is
              // read back from where the flow wrote it, not rebuilt.
              redirectUri: String(rec.redirectUri || ''),
              clientId: config.oauthClientId,
              // No sink: inside a turn there is nobody to send to a consent
              // page. The transport will throw UnauthorizedError instead, and
              // the catch below turns that into a sentence naming the button.
            }),
          }
        : {}),
    });
  } else {
    const stdioMod: any = await import('@modelcontextprotocol/sdk/client/stdio.js');
    transport = new stdioMod.StdioClientTransport({
      command: String(config.command),
      args: config.args || [],
      // The child gets the parent env plus the row's own, so a server can be
      // given a token without the whole environment being retyped. The SDK's
      // `env` REPLACES rather than extends (the same trap as the Agent SDK's
      // `env` option, Layer 3), so the merge happens here.
      env: { ...(process.env as Record<string, string>), ...(config.env || {}) },
      ...(config.cwd ? { cwd: config.cwd } : {}),
      // `pipe` instead of the default `inherit`, so a failure can be quoted.
      // The cost is that the server's logs stop reaching the console, so they
      // are forwarded below: tee, not divert.
      stderr: 'pipe',
    });
    transport.stderr?.on('data', (chunk: Buffer | string) => {
      const text = String(chunk);
      stderrTail = (stderrTail + text).slice(-STDERR_TAIL_MAX);
      process.stderr.write(text);
    });
  }

  try {
    await client.connect(transport);
    const listed = await client.listTools();
    const tools: ExternalMcpToolSpec[] = (listed?.tools || []).map((t: any) => ({
      name: String(t?.name || ''),
      description: typeof t?.description === 'string' ? t.description : '',
      inputSchema: (t?.inputSchema && typeof t.inputSchema === 'object') ? t.inputSchema : null,
    })).filter((t: ExternalMcpToolSpec) => t.name);
    return { config, client, tools, startedAt: Date.now() };
  } catch (e) {
    // An OAuth row that nobody has consented to yet fails here with the SDK's
    // `UnauthorizedError`, whose message is `Unauthorized` — true, and it names
    // nothing to do. The two cases need different sentences: one says something
    // is down, the other says a person has to press a button once.
    if (isUnauthorized(e)) {
      const rec = await loadOAuthRecord(config.id);
      throw new Error(`${describeOAuthNeeded(config.id, describeOAuthRecord(rec))} — ${describeMcpFailure(e, stderrTail)}`);
    }
    // Re-thrown already described, because the two pieces that make the
    // message readable — the cause chain and the child's stderr — are only
    // reachable from inside this function.
    throw new Error(describeMcpFailure(e, stderrTail));
  }
}

/**
 * Is this the SDK's "nobody has consented" error?
 *
 * By NAME, not by `instanceof`: the SDK is loaded with a dynamic `import()`
 * inside openOne, so the class object this module could compare against is not
 * guaranteed to be the same one the transport threw. `instanceof` would answer
 * false for the exact error it was written to catch — and silently, by falling
 * through to the generic sentence.
 */
export function isUnauthorized(e: unknown): boolean {
  const name = String((e as any)?.name || '');
  const msg = String((e as any)?.message || '');
  return name === 'UnauthorizedError' || /^Unauthorized\b/.test(msg) || /\bNo auth provider\b/.test(msg);
}

/**
 * Drop one held client, so the next turn opens it again.
 *
 * Needed because authorizing happens OUTSIDE a turn: the callback writes tokens
 * to disk, and the config — which is all `launchFingerprint` can see — has not
 * changed. Without this, a server first opened before consent stays held and
 * keeps reporting its old refusal until the process restarts.
 */
export async function closeExternalMcpServer(id: string): Promise<void> {
  const h = held.get(String(id || ''));
  if (!h) return;
  held.delete(String(id || ''));
  try { await h.client?.close?.(); } catch { /* already gone */ }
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
    if (!match || launchFingerprint(match) !== launchFingerprint(h.config)) {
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
      // The server's own words, verbatim — but assembled, because on the HTTP
      // transport a mid-call failure is also just `fetch failed` with the
      // reason one level down. Same hiding place as the open path.
      return `Error from MCP server "${entry.serverId}" calling ${entry.toolName}: ${describeMcpFailure(e)}`;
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
