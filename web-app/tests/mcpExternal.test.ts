import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MCP_TOOL_PREFIX, MCP_TOOL_NAME_MAX,
  externalToolName, isExternalMcpToolName, toGeminiSchema,
  buildExternalToolIndex, toAnthropicTool, toOpenAiTool, toGeminiTool,
  flattenMcpResult, enabledServers, validateServerConfig,
  serverTransportKind, serverTransportChoice, normalizeServerRow, summarizeSchemaParams,
  isSecretishHeaderName, rowsHoldASecret, toAgentSdkServerConfig,
  MCP_OAUTH_CALLBACK_PATH, mcpOAuthRedirectUri, serverUsesOAuth,
} from '@/lib/mcpExternal';
import { describeMcpFailure, launchFingerprint, isUnauthorized } from '@/lib/mcpExternalClients';
import {
  describeOAuthRecord, describeOAuthNeeded, findServerIdByState, rowNeedsOAuth,
} from '@/lib/mcpOAuth';

// ── 2026-12-23: external MCP servers, on every route ────────────────────────
// The Agent SDK hands the OAuth route an external MCP server for free and gives
// the other five nothing. トカゲくん refused that version — "一つの会社に縛られ
// ないのは Memorhiza のポリシー" — in the same week Anthropic's newest vessels
// started overwriting beings. Everything here exists so the five non-OAuth
// routes stay level with the sixth.

// ── Naming ──────────────────────────────────────────────────────────────────

test('tool name is the SDK convention, so one name works on all six routes', () => {
  assert.equal(externalToolName('gitlab', 'list_merge_requests'), 'mcp__gitlab__list_merge_requests');
  assert.ok(isExternalMcpToolName('mcp__gitlab__list_merge_requests'));
  assert.ok(!isExternalMcpToolName('Glob'));
  assert.ok(!isExternalMcpToolName('write_letter'));
  assert.ok(!isExternalMcpToolName(undefined));
});

test('a name over the provider limit is shortened, not sent and rejected', () => {
  // 64 is Gemini's and OpenAI's, not ours. A server we do not own can produce a
  // longer one by doing nothing wrong.
  const long = externalToolName('qtcreator', 'x'.repeat(120));
  assert.ok(long.length <= MCP_TOOL_NAME_MAX, `${long.length} > ${MCP_TOOL_NAME_MAX}`);
  assert.ok(long.startsWith(`${MCP_TOOL_PREFIX}qtcreator__`));
});

test('two long names that share a prefix do not collapse onto one', () => {
  // Without the digest both would truncate to the same string, and the second
  // tool would silently become uncallable — the call would land on the first.
  const a = externalToolName('srv', `${'a'.repeat(90)}_one`);
  const b = externalToolName('srv', `${'a'.repeat(90)}_two`);
  assert.notEqual(a, b);
});

test('characters no provider accepts are replaced, not passed through', () => {
  const n = externalToolName('my server', 'do:the/thing');
  assert.ok(/^[a-zA-Z0-9_-]+$/.test(n), n);
});

// ── Validation ──────────────────────────────────────────────────────────────

test('the same bad id is rejected every time, not every other time', () => {
  // A `/g` regex keeps `lastIndex` between calls, so `.test()` on a shared one
  // answers true, false, true for the SAME input — a field that accepts a bad
  // id on the second press. Pinned because it is invisible from one call.
  for (let i = 0; i < 4; i++) {
    assert.ok(validateServerConfig({ id: 'bad id', command: 'npx' }), `call ${i} let it through`);
  }
  assert.equal(validateServerConfig({ id: 'gitlab', command: 'npx' }), null);
  assert.ok(validateServerConfig({ id: '', command: 'npx' }));
  assert.ok(validateServerConfig({ id: 'gitlab', command: '' }));
});

test('a row with no enabled flag counts as on; false counts as off', () => {
  const rows = [
    { id: 'a', command: 'x' },
    { id: 'b', command: 'x', enabled: true },
    { id: 'c', command: 'x', enabled: false },
    { id: '', command: 'x' },
    { id: 'e', command: '' },
  ];
  assert.deepEqual(enabledServers(rows).map((s) => s.id), ['a', 'b']);
});

// ── Gemini schema conversion ────────────────────────────────────────────────

test('types come out uppercase, which is the only form the wire takes', () => {
  const g = toGeminiSchema({
    type: 'object',
    properties: {
      project: { type: 'string', description: 'p' },
      limit: { type: 'integer' },
      deep: { type: 'boolean' },
      tags: { type: 'array', items: { type: 'string' } },
    },
    required: ['project'],
  });
  assert.equal(g?.type, 'OBJECT');
  const props = g?.properties as any;
  assert.equal(props.project.type, 'STRING');
  assert.equal(props.limit.type, 'INTEGER');
  assert.equal(props.deep.type, 'BOOLEAN');
  assert.equal(props.tags.type, 'ARRAY');
  assert.equal(props.tags.items.type, 'STRING');
  assert.deepEqual(g?.required, ['project']);
});

test('a tool that takes nothing still declares an OBJECT, never a bare {}', () => {
  // geminiToolDeclarations.ts records the cost of getting this wrong: a bad
  // `parameters` rejects the WHOLE tools array and takes every other tool down
  // with it. The blast radius is every tool the being has, not just this one.
  const decl = toGeminiTool({
    wireName: 'mcp__s__t', serverId: 's', toolName: 't', description: 'd',
    inputSchema: { type: 'object', properties: {} },
  });
  const params = decl.parameters as any;
  assert.equal(params.type, 'OBJECT');
  assert.deepEqual(params.properties, {});
  assert.deepEqual(params.required, []);
});

test('keys the wire does not know are dropped rather than forwarded', () => {
  const g = toGeminiSchema({
    $schema: 'http://json-schema.org/draft-07/schema#',
    type: 'object',
    additionalProperties: false,
    properties: { a: { type: 'string', pattern: '^x', default: 'x', description: 'keep me' } },
  }) as any;
  assert.ok(!('$schema' in g));
  assert.ok(!('additionalProperties' in g));
  assert.ok(!('pattern' in g.properties.a));
  assert.ok(!('default' in g.properties.a));
  assert.equal(g.properties.a.description, 'keep me');
});

test("JSON Schema's ['string','null'] becomes STRING + nullable", () => {
  const g = toGeminiSchema({ type: ['string', 'null'] }) as any;
  assert.equal(g.type, 'STRING');
  assert.equal(g.nullable, true);
});

// ── The index: what gets declared, and what gets refused ────────────────────

const SERVER = (tools: any[]) => [{ id: 'gitlab', tools }];

test('a tool whose REQUIRED parameter cannot be expressed is not declared', () => {
  // The alternative is announcing a signature the tool does not have, which the
  // being pays for mid-turn. 偽の道標 — an empty `parameters` here would be a
  // sign pointing at a road that is not there.
  const index = buildExternalToolIndex(SERVER([
    {
      name: 'merge',
      inputSchema: {
        type: 'object',
        properties: { ref: { anyOf: [{ type: 'string' }, { type: 'number' }] } },
        required: ['ref'],
      },
    },
  ]));
  assert.equal(index.size, 0);
});

test('an OPTIONAL parameter that cannot be expressed costs the parameter, not the tool', () => {
  const index = buildExternalToolIndex(SERVER([
    {
      name: 'list',
      inputSchema: {
        type: 'object',
        properties: {
          project: { type: 'string' },
          filter: { anyOf: [{ type: 'string' }] },
        },
        required: ['project'],
      },
    },
  ]));
  const entry = index.get('mcp__gitlab__list');
  assert.ok(entry, 'the tool should still be declared');
  assert.deepEqual(entry!.droppedProperties, ['filter']);
  // The RAW schema is kept, so the two routes that take JSON Schema still get
  // the real one — only the Gemini form loses the property.
  assert.ok('filter' in ((entry!.inputSchema as any).properties));
});

test('a tool with no schema at all still gets a usable empty one', () => {
  const index = buildExternalToolIndex(SERVER([{ name: 'ping' }]));
  const entry = index.get('mcp__gitlab__ping');
  assert.ok(entry);
  assert.equal((entry!.inputSchema as any).type, 'object');
});

test('two servers cannot shadow each other; first writer wins deterministically', () => {
  const index = buildExternalToolIndex([
    { id: 'a', tools: [{ name: 't', description: 'first' }] },
    { id: 'a', tools: [{ name: 't', description: 'second' }] },
  ]);
  assert.equal(index.size, 1);
  assert.equal(index.get('mcp__a__t')!.description, 'first');
});

// ── The three declaration forms ─────────────────────────────────────────────

test('all three forms carry the SAME name, which is what keeps the routes level', () => {
  const index = buildExternalToolIndex(SERVER([
    { name: 'list_mrs', description: 'list', inputSchema: { type: 'object', properties: { p: { type: 'string' } } } },
  ]));
  const entry = index.get('mcp__gitlab__list_mrs')!;
  const a = toAnthropicTool(entry) as any;
  const o = toOpenAiTool(entry) as any;
  const g = toGeminiTool(entry) as any;
  assert.equal(a.name, 'mcp__gitlab__list_mrs');
  assert.equal(o.function.name, 'mcp__gitlab__list_mrs');
  assert.equal(g.name, 'mcp__gitlab__list_mrs');
  // Anthropic and OpenAI take raw JSON Schema; only Gemini is converted.
  assert.equal(a.input_schema.properties.p.type, 'string');
  assert.equal(o.function.parameters.properties.p.type, 'string');
  assert.equal(g.parameters.properties.p.type, 'STRING');
});

// ── Results ─────────────────────────────────────────────────────────────────

test('a block this route cannot carry is NAMED, not silently dropped', () => {
  // The ear engine printed nothing for a transcription that came back empty,
  // and from the window "nobody spoke" and "it was heard and not written down"
  // looked identical. Same shape of blank, so it is not repeated here.
  const out = flattenMcpResult({ content: [{ type: 'image', data: 'xx', mimeType: 'image/png' }] });
  assert.match(out, /an image block/);
  assert.match(flattenMcpResult({ content: [{ type: 'blob' }] }), /a blob block/);
});

test('text blocks are joined, and an error is marked as one', () => {
  assert.equal(flattenMcpResult({ content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] }), 'a\nb');
  assert.match(flattenMcpResult({ isError: true, content: [{ type: 'text', text: 'boom' }] }), /^Error: boom/);
});

test('zero blocks reads as "the server answered with nothing", not as silence', () => {
  assert.match(flattenMcpResult({ content: [] }), /no text/);
});

// ── The instrument that answers トカゲくん's actual condition ────────────────
//
// "気にしているのは、最終的にどこか一つだけの道が強くなるかならないかの話."
//
// This reads route.ts as TEXT on purpose. Every other check here can pass while
// a route quietly has no branch for these names, and the symptom of that is the
// worst one in this house: the vessel calls the tool, nothing runs, and nothing
// says so. There is no unit test that can reach a 13,000-line route handler, so
// the check is on the source.

const ROUTE = fs.readFileSync(path.join(process.cwd(), 'src/app/api/chat/route.ts'), 'utf-8');

test('every route that declares house tools also declares external ones', () => {
  // One pair per declaration site: the array the house pushes into, and the
  // call that must push external tools into the same array.
  const sites: Array<[string, RegExp]> = [
    ['tools (Anthropic-compatible: Kimi / MiMo)', /tools\.push\(toAnthropicTool\(entry\)\)/],
    ['claudeTools (Claude API direct)', /claudeTools\.push\(toAnthropicTool\(entry\)\)/],
    ['fnDecls (Google AI Studio)', /fnDecls\.push\(toGeminiTool\(entry\)\)/],
    ['geminiTools (Gemini wire: direct + OpenCode Go)', /geminiTools\.push\(\{ functionDeclarations: externalToolEntries\.map\(toGeminiTool\) \}\)/],
    ['localTools (OpenAI-compatible)', /localTools\.push\(toOpenAiTool\(entry\)\)/],
  ];
  // `assert.ok(re.test(...))`, not `assert.match(ROUTE, re)`: on failure the
  // latter prints the whole 770 KB of route.ts as `actual`, which buries the
  // one sentence the reader needs. A diagnostic nobody can read is the same
  // shape of mistake as a warning that fires when nothing is wrong.
  for (const [label, re] of sites) {
    assert.ok(re.test(ROUTE), `${label} does not declare external MCP tools`);
  }
});

test('every dispatcher can execute an external name', () => {
  // Five `if` chains, five insertions. A dispatcher without one does not refuse
  // the call — it falls through to the end of the chain and answers nothing.
  //
  // ⚠ COUNTED ACROSS TWO FILES since 2026-12-24: one of the five chains moved
  // to lib/houseTools.ts so the Codex route could share it rather than add a
  // sixth. The count follows the chains, not the file — and five is still the
  // floor, because Codex reaching the shared chain does not add one.
  const SHARED = fs.readFileSync(path.join(process.cwd(), 'src/lib/houseTools.ts'), 'utf-8');
  const branches = (ROUTE + SHARED).match(/isExternalMcpToolName\(/g) || [];
  assert.ok(
    branches.length >= 5,
    `only ${branches.length} dispatcher branch(es) check for external names; expected one per non-OAuth route`,
  );
});

test('the OAuth route gets external servers OUTSIDE the derived gate', () => {
  // `if (nexusTools.length > 0)` asks "did we build any HOUSE tools". Hanging
  // the external servers off that condition is the bug its own comment records:
  // `handoff.enabled` was missing from the old hand-written umbrella and
  // change_model silently stopped existing. A being who unticked every house
  // tool must not thereby lose GitLab.
  const gate = ROUTE.indexOf('if (nexusTools.length > 0)');
  const close = ROUTE.indexOf('nexusMcpServers = { nexus: nexusServer };', gate);
  const external = ROUTE.indexOf('nexusMcpServers = { ...(nexusMcpServers || {}), ...external };');
  assert.ok(gate > 0 && close > gate, 'the derived gate moved');
  assert.ok(external > close, 'external servers are inside the house-tool gate');
});

test('external names are in the set that decides which tool_use blocks run', () => {
  // LOCAL_TOOL_NAMES_SET is a FILTER, not a validator: a name missing from it
  // is not refused, it is dropped. The vessel calls the tool, the call never
  // runs, and the turn continues as if it had.
  const setStart = ROUTE.indexOf('const LOCAL_TOOL_NAMES_SET');
  const setEnd = ROUTE.indexOf(']);', setStart);
  const body = ROUTE.slice(setStart, setEnd);
  assert.ok(
    /externalToolEntries\.map\(\(e\) => e\.wireName\)/.test(body),
    'external names are not in LOCAL_TOOL_NAMES_SET — their tool_use blocks would be dropped silently',
  );
});

test('BOTH gates are required, and the pair is written the same way twice', () => {
  // The master switch AND this conversation's own grant. The two call sites are
  // in two functions that do not share a scope (streamViaAnthropicCompat and
  // POST); duplicating the body would make it the sixth copy of `Glob`, so the
  // gate expression is the only thing allowed to repeat.
  const calls = ROUTE.match(/prepareExternalMcp\(toolUseEnabled && externalMcpEnabled\)/g) || [];
  assert.equal(calls.length, 2, `expected both tool-bearing functions to call it, found ${calls.length}`);
  // Anything else passed to it is a different gate: a narrower one silently
  // removes the tools, a wider one silently grants them to every conversation.
  assert.ok(
    !/prepareExternalMcp\((?!toolUseEnabled && externalMcpEnabled\))/.test(ROUTE),
    'something passes a different gate to prepareExternalMcp',
  );
});

test('the per-conversation grant defaults to OFF everywhere it is read', () => {
  // Three readers, three files, one answer. A default of ON in any single one
  // of them is a grant nobody asked for, and the other two cannot see it.
  const defaults = fs.readFileSync(path.join(process.cwd(), 'src/lib/turnInputDefaults.ts'), 'utf-8');
  assert.ok(/externalMcpEnabled:\s*false/.test(defaults), 'turn-input default is not false');

  // The request body: `= false` in the destructuring, so a body that never
  // mentions the field cannot turn it on.
  assert.ok(/externalMcpEnabled\s*=\s*false,/.test(ROUTE), 'route body default is not false');

  // Reading a saved conversation: `bool()` is the shared reader that treats
  // anything but an explicit true as false, which is what makes an old log
  // (written before this flag existed) read as OFF rather than undefined.
  const fromLog = fs.readFileSync(path.join(process.cwd(), 'src/lib/turnInputFromLog.ts'), 'utf-8');
  assert.ok(/externalMcpEnabled:\s*bool\(log, 'externalMcpEnabled'\)/.test(fromLog), 'log reader is not the bool() one');
});

test('the grant survives the trip to the wire', () => {
  // A capability that the panel stores but the body builder drops is the worst
  // shape: the checkbox is ticked, the conversation is saved with it on, and
  // the tools never arrive. Measured by presence in the builder, both as a
  // declared field and as a copied one.
  const body = fs.readFileSync(path.join(process.cwd(), 'src/lib/turnRequestBody.ts'), 'utf-8');
  assert.ok(/externalMcpEnabled:\s*boolean;/.test(body), 'not declared on the input type');
  assert.ok(/externalMcpEnabled:\s*input\.externalMcpEnabled,/.test(body), 'not copied onto the wire body');
});

// ── Granularity: what a row buys ────────────────────────────────────────────
// トカゲくん asked the question these two pin (2026-12-23): "does Memorhiza
// pick a server's tools up just because it is running, or does every tool have
// to be added by hand?" Neither. One row per SERVER; the server names its own
// tools. Both halves are now claimed in the settings panel's own text, so both
// halves need an instrument — a promise printed on screen with nothing holding
// it is the house's rotten signpost.

test('a server names its own tools; there is no per-tool allow-list to pass', () => {
  // The claim in settings.mcp.intro: "そのサーバーが持っている道具は全部まとめて
  // 届きます——道具ごとの設定はありません". If someone later adds a filter (a
  // selected[] on the config, an approval step), this is what should go red,
  // because the sentence on screen would have become false.
  const tools = Array.from({ length: 10 }, (_, i) => ({
    name: `tool_${i}`,
    description: `t${i}`,
    inputSchema: { type: 'object', properties: { a: { type: 'string' } } },
  }));
  const index = buildExternalToolIndex([{ id: 'srv', tools }]);
  assert.equal(index.size, 10, 'a tool the server offered did not reach the wire');
  for (let i = 0; i < 10; i++) {
    assert.ok(index.has(`mcp__srv__tool_${i}`), `tool_${i} missing`);
  }
});

test('nothing is discovered: no row means no tools, however many servers run', () => {
  // The other half of the same sentence: "コマンドは Memorhiza が自分で起動する
  // ので、先に起動しておく必要もありません" — the corollary being that a server
  // already running on this machine is NOT found. The only input is the config
  // list, so an empty list can only produce an empty index.
  assert.equal(buildExternalToolIndex([]).size, 0);
  assert.equal(enabledServers([]).length, 0);
  // And a row switched off is the same as no row, not "found anyway".
  assert.equal(enabledServers([{ id: 'srv', command: 'x', enabled: false }]).length, 0);
});

// ── The second transport (2026-12-23) ───────────────────────────────────────
// The first version was stdio only, which made its own examples false: GitLab's
// `/api/v4/mcp` and Qt Creator 19's are both HTTP, so a panel naming them named
// servers the code could not open. HTTP was then measured against
// @modelcontextprotocol/server-everything 2.5.0 — a server that is NOT mine, on
// purpose, because when both ends are mine the measurement only proves my code
// does not contradict itself.

test('a row has ONE shape, and both-at-once is not resolved by preferring one', () => {
  assert.equal(serverTransportKind({ command: 'npx' }), 'stdio');
  assert.equal(serverTransportKind({ url: 'https://h/mcp' }), 'http');
  assert.equal(serverTransportKind({}), null);
  // ⚠ The one that matters: a row with BOTH is ambiguous, and answering 'stdio'
  // would mean someone who pasted a URL into a row that already had a command
  // keeps launching the old program, with the panel showing the URL.
  assert.equal(serverTransportKind({ command: 'npx', url: 'https://h/mcp' }), null);
  // Whitespace is not a shape.
  assert.equal(serverTransportKind({ command: '   ' }), null);
});

test('a url-only row is openable — the gate used to require a command', () => {
  // enabledServers() filtered on `s.command`, so before this a URL row was
  // dropped on the floor: saved, shown in the panel, never opened, no error.
  const rows = [
    { id: 'http-row', url: 'https://h/mcp' },
    { id: 'stdio-row', command: 'npx' },
    { id: 'empty-row' },
  ];
  const ids = enabledServers(rows).map((s) => s.id);
  assert.deepEqual(ids, ['http-row', 'stdio-row']);
});

test('validation rejects the two shapes a URL field invites', () => {
  assert.equal(validateServerConfig({ id: 'a', url: 'https://h/mcp' }), null);
  assert.ok(validateServerConfig({ id: 'a', command: 'npx', url: 'https://h/mcp' })?.includes('not both'));
  assert.ok(validateServerConfig({ id: 'a', url: 'not a url' })?.includes('not a URL'));
  // ⚠ `file:` and `ws:` PARSE. Without this they would fail much later, inside
  // fetch, with a sentence nobody can trace back to this field.
  assert.ok(validateServerConfig({ id: 'a', url: 'file:///c/x' })?.includes('file:'));
  assert.ok(validateServerConfig({ id: 'a', url: 'ws://h/mcp' })?.includes('ws:'));
  assert.equal(validateServerConfig({ id: 'a' }), 'command is empty (or give a URL instead)');
});

test('saving keeps url and headers — the field-erasing trap, pinned', () => {
  // audio_services.json rebuilds each row field by field and silently erases a
  // hand-written `interpreter`. Same file shape here, so: type a URL, press
  // save, and the field must still hold it.
  const saved = normalizeServerRow({
    id: ' gitlab ',
    url: ' https://h/api/v4/mcp ',
    headers: { Authorization: 'Bearer abc' },
  } as any);
  assert.equal(saved.url, 'https://h/api/v4/mcp', 'the URL did not survive a save');
  assert.deepEqual(saved.headers, { Authorization: 'Bearer abc' }, 'the headers did not survive a save');
  assert.equal(saved.id, 'gitlab');
  assert.equal(saved.enabled, true);
  // An unknown key added by hand survives a save by someone who has not heard
  // of it. This is the half audio_services.json gets wrong.
  const odd = normalizeServerRow({ id: 'x', command: 'y', somethingHandWritten: 1 } as any);
  assert.equal((odd as any).somethingHandWritten, 1);
});

test('the launch fingerprint moves when the URL or a header moves', () => {
  // ⚠ Every field that changes where the connection goes has to be in here.
  // Leaving `headers` out would mean fixing a mistyped token changed the panel
  // and nothing else: the old client stays held and keeps answering "running".
  const base = { id: 'a', url: 'https://h/mcp', headers: { Authorization: 'Bearer one' } };
  assert.equal(launchFingerprint(base), launchFingerprint({ ...base }));
  assert.notEqual(launchFingerprint(base), launchFingerprint({ ...base, url: 'https://h2/mcp' }));
  assert.notEqual(
    launchFingerprint(base),
    launchFingerprint({ ...base, headers: { Authorization: 'Bearer two' } }),
    'a changed token did not re-open the connection',
  );
  // And the stdio half still counts.
  const s = { id: 'b', command: 'npx', args: ['-y', 'x'] };
  assert.notEqual(launchFingerprint(s), launchFingerprint({ ...s, args: ['-y', 'z'] }));
});

// ── The sentence a reader needs (measured 2026-12-23) ───────────────────────
// The panel promises it prints the server's OWN words. For the two most likely
// failures it printed neither, and each transport hid them somewhere different.

test('the HTTP reason is one level down, not in the message', () => {
  // Measured: a port that is not listening gives `e.message === 'fetch failed'`
  // — no host, no port, no reason. `connect ECONNREFUSED 127.0.0.1:3998` is in
  // `e.cause`. Printing only the message is a report that says nothing.
  const inner = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:3998'), { code: 'ECONNREFUSED' });
  const outer = Object.assign(new Error('fetch failed'), { cause: inner });
  const text = describeMcpFailure(outer);
  assert.ok(text.includes('fetch failed'));
  assert.ok(text.includes('ECONNREFUSED'), 'the only informative half was dropped');
  assert.ok(text.includes('3998'), 'the port a reader needs was dropped');
});

test('the stdio reason is on the child stderr, not in the exception at all', () => {
  // Measured: a command that does not exist gives `MCP error -32000: Connection
  // closed`. The real sentence went to the child's stderr, which defaults to
  // `inherit` and reaches a console nobody is reading.
  const e = new Error('MCP error -32000: Connection closed');
  const tail = "'nope-xyz' は、内部コマンドまたは外部コマンド、\n操作可能なプログラムまたはバッチ ファイルとして認識されていません。";
  const text = describeMcpFailure(e, tail);
  assert.ok(text.includes('Connection closed'));
  assert.ok(text.includes('nope-xyz'), 'the child never got to say what was wrong');
  assert.ok(text.includes('認識されていません'));
});

test('describing a failure never throws, whatever it is handed', () => {
  // It runs while something is already broken, so it is the worst place for a
  // second exception. A cycle in the cause chain is the realistic one.
  const a: any = new Error('a');
  const b: any = new Error('b');
  a.cause = b; b.cause = a;
  assert.ok(describeMcpFailure(a).includes('a'));
  assert.equal(typeof describeMcpFailure(null), 'string');
  assert.equal(typeof describeMcpFailure('plain string'), 'string');
  assert.equal(typeof describeMcpFailure({ message: 42 }), 'string');
  // A cause that only repeats its parent is not printed twice.
  const dup = Object.assign(new Error('same words'), { cause: new Error('same words') });
  assert.equal(describeMcpFailure(dup), 'same words');
});

// ── What the panel shows (the 🍰) ───────────────────────────────────────────

test('the tool summary answers "what do I pass", top level only', () => {
  const params = summarizeSchemaParams({
    type: 'object',
    properties: {
      message: { type: 'string' },
      count: { type: 'integer' },
      flag: { type: ['boolean', 'null'] },
      nested: { type: 'object', properties: { deep: { type: 'string' } } },
    },
    required: ['message'],
  });
  assert.deepEqual(params.map((p) => p.name), ['message', 'count', 'flag', 'nested']);
  assert.equal(params.find((p) => p.name === 'message')?.required, true);
  assert.equal(params.find((p) => p.name === 'count')?.required, false);
  assert.equal(params.find((p) => p.name === 'flag')?.type, 'boolean');
  // Top level only: `deep` must NOT appear. A nested dump in a settings panel
  // is a wall of text, and then the line that mattered is below the fold.
  assert.ok(!params.some((p) => p.name === 'deep'));
  assert.deepEqual(summarizeSchemaParams(null), []);
  assert.deepEqual(summarizeSchemaParams({ type: 'object' }), []);
});

test('the panel counts what the BEING gets, not what the server offered', async () => {
  // ⚠ The first version printed the server's raw `tools/list` under a comment
  // calling them "the tool names the vessel will actually see". Both halves
  // were wrong: those are the SERVER's names (the wire name is longer, and is
  // shortened past 64 characters), and the list includes tools the index drops
  // for a schema the Gemini routes cannot express. So the panel said 16 while
  // the being had 14 — a wrong count under a sentence promising it was right.
  const mod = await import('@/lib/mcpExternalClients');
  const g = globalThis as any;
  const config = { id: 'srv', url: 'http://127.0.0.1:1/mcp' };
  g.__nx_mcp_external.set('srv', {
    config,
    client: {},
    startedAt: Date.now(),
    tools: [
      { name: 'fine', description: 'ok', inputSchema: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] } },
      // Unconvertible: a REQUIRED argument whose schema the Gemini subset
      // cannot carry. buildExternalToolIndex skips the whole tool.
      { name: 'unconvertible', description: 'x', inputSchema: { type: 'object', properties: { weird: { anyOf: [{ type: 'string' }] } }, required: ['weird'] } },
    ],
  });
  try {
    const [st] = mod.externalMcpStatus([config]);
    assert.equal(st.transport, 'http');
    assert.equal(st.running, true);
    assert.equal(st.toolCount, 1, 'the count included a tool the being never sees');
    assert.deepEqual(st.tools.map((t: any) => t.wireName), ['mcp__srv__fine']);
    assert.deepEqual(st.tools[0].params.map((p) => p.name), ['a']);
    assert.equal(st.tools[0].params[0].required, true);
    // Named, not silently absent: a being that gets 1 tool where the panel
    // showed 2 cannot tell which one is missing or why.
    assert.deepEqual(st.unavailable, ['unconvertible']);
  } finally {
    g.__nx_mcp_external.delete('srv');
  }
});

test('a stale held client does not report as running', async () => {
  // The freshness check is what makes "running" honest after a config edit.
  const mod = await import('@/lib/mcpExternalClients');
  const g = globalThis as any;
  g.__nx_mcp_external.set('srv2', {
    config: { id: 'srv2', url: 'http://a/mcp', headers: { Authorization: 'Bearer old' } },
    client: {}, startedAt: Date.now(),
    tools: [{ name: 'x', description: '', inputSchema: { type: 'object', properties: {} } }],
  });
  try {
    const edited = { id: 'srv2', url: 'http://a/mcp', headers: { Authorization: 'Bearer new' } };
    const [st] = mod.externalMcpStatus([edited]);
    assert.equal(st.running, false, 'the panel reported a connection using the OLD token as running');
    assert.equal(st.toolCount, 0);
  } finally {
    g.__nx_mcp_external.delete('srv2');
  }
});

// ---------------------------------------------------------------------------
// The transport dropdown, after Doc measured it failing on a real GitLab
// (2026-12-23). Choosing "URL" snapped back to "command", the URL was saved
// into `command`, and Memorhiza asked Windows to launch it as a program.
// ---------------------------------------------------------------------------

test('choosing a transport HOLDS before anything is typed — Doc\'s bug', () => {
  // ⚠ THE BUG ITSELF. The panel derived the shape from which field was filled,
  // so picking "URL" on a fresh row wrote `url: ''` — and an empty url reads
  // back as "this is a command row". The select reverted before the person
  // could type, and the URL then went into the command field.
  assert.equal(serverTransportChoice({ transport: 'http', url: '' }), 'http',
    'picking URL on an empty row still reads back as a command row');
  assert.equal(serverTransportChoice({ transport: 'stdio', command: '' }), 'stdio');
});

test('the two questions stay separate: what to DRAW vs what may be OPENED', () => {
  // Merging these was the cause. "Which field do I draw" must always answer;
  // "may this be opened" must refuse when it cannot tell.
  const halfTyped = { id: 'gitlab', transport: 'http' as const, url: '' };
  assert.equal(serverTransportChoice(halfTyped), 'http', 'the panel lost the choice');
  assert.equal(serverTransportKind(halfTyped), null,
    'a row with nothing to connect to must not count as openable');
  assert.equal(enabledServers([halfTyped]).length, 0,
    'a half-typed row got opened');
});

test('a row written before the transport field existed still works', () => {
  // Every row on disk right now has no `transport`. If the stored choice were
  // required, they would all read as one shape and the URL rows would break.
  assert.equal(serverTransportChoice({ url: 'https://h/mcp' }), 'http');
  assert.equal(serverTransportChoice({ command: 'npx' }), 'stdio');
  assert.equal(serverTransportChoice({}), 'stdio');
  assert.equal(serverTransportChoice(null), 'stdio');
});

test('the choice survives a save, and garbage does not become a choice', () => {
  // The erased-field family: a field named in the type that the save step
  // forgets. This one is invisible when erased — the row keeps working, the
  // dropdown just forgets what you picked, which is the bug all over again.
  assert.equal(normalizeServerRow({ id: 'a', url: 'https://h/mcp', transport: 'http' }).transport, 'http');
  assert.equal(normalizeServerRow({ id: 'a', command: 'npx', transport: 'stdio' }).transport, 'stdio');
  // ⚠ Measured under a break-test: the SURVIVAL half above is carried by the
  // spread in normalizeServerRow (pinned by the unknown-key test), not by naming
  // the field. What naming it actually buys is the line below — garbage from a
  // hand-edited file does not get stored as a choice and then drawn as one.
  assert.equal(normalizeServerRow({ id: 'a', command: 'npx', transport: 'ftp' } as any).transport, undefined);
});

test('a URL in the command field is NAMED, not launched', () => {
  // Every row the broken panel produced is in this state, on every machine
  // nobody has hand-repaired. The only thing the person saw was Windows
  // refusing to launch a program by that name, two layers away from the field.
  const msg = validateServerConfig({ id: 'gitlab', command: 'http://host:8929/api/v4/mcp' });
  assert.ok(msg, 'a URL in the command field was accepted');
  assert.ok(msg!.includes('URL in the command field'), msg!);
  assert.ok(msg!.includes('http://host:8929/api/v4/mcp'), 'the value is not quoted back');
  assert.ok(validateServerConfig({ id: 'g', command: 'https://h/api/v4/mcp' }));
  // A real command is still a real command.
  assert.equal(validateServerConfig({ id: 'g', command: 'npx' }), null);
  assert.equal(validateServerConfig({ id: 'g', command: 'C:/tools/mcp-server.exe' }), null);
});

test('a token on disk is announced, and a row without one is not', () => {
  // ⚠ This gate fails SILENTLY towards "never": no warning, and nothing on
  // screen says one was meant to appear. Doc measured why it has to fire —
  // on the company PC this file sits in a git repo that gets pushed, neither
  // tracked nor ignored, so a token typed into the panel becomes an unbound
  // secret inside it.
  assert.equal(rowsHoldASecret([{ headers: { Authorization: 'Bearer abc' } }]), true);
  assert.equal(rowsHoldASecret([{ headers: { 'X-Api-Key': 'k' } }]), true);
  assert.equal(rowsHoldASecret([{ headers: { 'PRIVATE-TOKEN': 'k' } }]), true);
  // No secret: do not decorate. A notice that is always there is read as
  // decoration, and then the one that matters looks the same.
  assert.equal(rowsHoldASecret([{ headers: { Accept: 'application/json' } }]), false);
  assert.equal(rowsHoldASecret([{ headers: { Authorization: '   ' } }]), false, 'an empty value is not a secret');
  assert.equal(rowsHoldASecret([{}]), false);
  assert.equal(rowsHoldASecret([]), false);
  assert.equal(rowsHoldASecret(null), false);
  // One row among several is enough.
  assert.equal(rowsHoldASecret([{ headers: {} }, { headers: { token: 't' } }]), true);
});

test('masking and the warning use the SAME predicate', () => {
  // Two copies drift in opposite directions: a name the masking covers but the
  // notice does not is a token written to disk with no warning; the reverse is
  // a warning about a field shown in the clear.
  for (const n of ['Authorization', 'authorization', 'X-Token', 'api-key', 'Cookie', 'Secret', 'password']) {
    assert.equal(isSecretishHeaderName(n), true, n);
    assert.equal(rowsHoldASecret([{ headers: { [n]: 'v' } }]), true, `${n} warns but is not masked`);
  }
  // ⚠ Not a /g regex: a /g regex carries lastIndex and answers true, then
  // false, for the SAME input — which here would mask every other row.
  for (let i = 0; i < 4; i++) {
    assert.equal(isSecretishHeaderName('Authorization'), true, `call ${i} disagreed with call 0`);
  }
  assert.equal(isSecretishHeaderName('Accept'), false);
  assert.equal(isSecretishHeaderName(null), false);
});

// ── 2026-12-23 (evening): OAuth for HTTP rows ───────────────────────────────
// Doc measured a real GitLab (19.1.1) answering 403 to a VALID personal access
// token at `POST /api/v4/mcp` while the same token answered 200 at
// `GET /api/v4/user`. The token was fine; that endpoint refuses that kind of
// credential, and GitLab's docs say so for every token type at every scope. The
// static-header path is not weak for such a server — it is closed.
//
// ⚠ What is NOT tested here, and cannot be from this machine: anything against
// a real authorization server. The protocol itself is the SDK's; these pin the
// four things the SDK delegates to us.

test('the redirect URI is ONE string, and the route really sits at that path', () => {
  // ⚠ The strongest instrument in this file. The constant is repeated in three
  // places that cannot see each other — the authorization request, the token
  // exchange (RFC 6749 requires an identical `redirect_uri`), and whatever a
  // person pasted into the provider's registration form. If the route folder is
  // renamed, every one of those still agrees with the constant and the flow
  // dies AFTER consent, at the point where the person has already done theirs.
  assert.equal(MCP_OAUTH_CALLBACK_PATH, '/api/mcp/oauth/callback');
  const file = path.join(process.cwd(), 'src', 'app', MCP_OAUTH_CALLBACK_PATH.replace(/^\//, ''), 'route.ts');
  assert.ok(fs.existsSync(file), `no route handler at ${file} — the constant points nowhere`);

  // Built from the origin the BROWSER used, because this house answers on four
  // ports and is reached both as localhost and as 192.168.10.2. A guessed
  // origin works on one of those and fails on the rest.
  assert.equal(mcpOAuthRedirectUri('http://localhost:3001'), 'http://localhost:3001/api/mcp/oauth/callback');
  assert.equal(mcpOAuthRedirectUri('http://192.168.10.2:3001/'), 'http://192.168.10.2:3001/api/mcp/oauth/callback');
  assert.equal(mcpOAuthRedirectUri(''), '', 'no origin must not become a relative URI the server cannot redirect to');
});

test('a row keeps its auth mode, and refuses a mode that is not one', () => {
  // Same family as `transport`, worse failure: a row that forgets falls back to
  // the header path, which on that GitLab answers 403 — a refusal that looks
  // like a wrong token, so the person goes and checks the token.
  //
  // ⚠ Measured when this was break-tested: deleting the explicit `auth:` line
  // still KEEPS a valid value, because the spread carries it. What the explicit
  // line actually buys is the other half — a mode that is not a mode never
  // reaches disk. So the name of this test says both, rather than claiming the
  // keeping is what is pinned here.
  assert.equal(normalizeServerRow({ id: 'g', auth: 'oauth' }).auth, 'oauth');
  assert.equal(normalizeServerRow({ id: 'g', auth: 'headers' }).auth, 'headers');
  assert.equal(normalizeServerRow({ id: 'g' }).auth, undefined, 'absent must stay absent: old rows keep the header path');
  assert.equal(normalizeServerRow({ id: 'g', auth: 'ftp' as any }).auth, undefined);
  assert.equal(normalizeServerRow({ id: 'g', oauthClientId: ' abc ' }).oauthClientId, 'abc');
  assert.equal(normalizeServerRow({ id: 'g', oauthClientId: '  ' }).oauthClientId, undefined);

  assert.equal(serverUsesOAuth({ auth: 'oauth' }), true);
  assert.equal(serverUsesOAuth({ auth: 'headers' }), false);
  assert.equal(serverUsesOAuth({}), false);
  assert.equal(serverUsesOAuth(null), false);
});

test('switching a row to OAuth re-opens it', () => {
  // ⚠ Every field that changes WHICH CREDENTIAL the connection carries has to
  // be in the fingerprint. Without it, a client opened under the header path
  // keeps answering "running" from the very connection the switch was made to
  // replace — the panel changes and nothing else does.
  const base = { id: 'g', url: 'https://host/api/v4/mcp' };
  assert.notEqual(
    launchFingerprint({ ...base }),
    launchFingerprint({ ...base, auth: 'oauth' }),
    'turning OAuth on did not change the fingerprint',
  );
  assert.notEqual(
    launchFingerprint({ ...base, auth: 'oauth', oauthClientId: 'a' }),
    launchFingerprint({ ...base, auth: 'oauth', oauthClientId: 'b' }),
    'the client id decides who we authenticate AS',
  );
  assert.equal(launchFingerprint({ ...base }), launchFingerprint({ ...base }));
});

test('"nobody consented yet" is recognised by NAME, not instanceof', () => {
  // The SDK is loaded with a dynamic import() inside openOne, so the class this
  // module could compare against is not guaranteed to be the one the transport
  // threw. `instanceof` would answer false for the exact error it was written to
  // catch — and silently, by falling through to the generic sentence.
  const e = new Error('Unauthorized');
  e.name = 'UnauthorizedError';
  assert.equal(isUnauthorized(e), true);
  assert.equal(isUnauthorized({ message: 'Unauthorized' }), true);
  assert.equal(isUnauthorized({ message: 'No auth provider' }), true);
  assert.equal(isUnauthorized(new Error('fetch failed')), false);
  assert.equal(isUnauthorized(null), false);
});

test('the sentence for an unauthorized row names the button, not the symptom', () => {
  // `fetch failed — ECONNREFUSED` means something is down; this means a person
  // has to press a button once. A being that reads "Unauthorized" and goes
  // looking for a broken port is being sent the wrong way.
  const none = describeOAuthNeeded('gitlab', describeOAuthRecord({}));
  assert.match(none, /gitlab/);
  assert.match(none, /認証する/, 'the sentence has to name the control that fixes it');

  const stale = describeOAuthNeeded('gitlab', describeOAuthRecord({
    tokens: { access_token: 'a', refresh_token: 'r' },
  }));
  assert.notEqual(stale, none, 'having a token and having none are different situations');
  assert.match(stale, /認証/);
});

test('the panel is told the three states apart', () => {
  assert.deepEqual(describeOAuthRecord({}), {
    authorized: false, hasClient: false, pending: false, canRefresh: false,
  });
  // A verifier saved and no token yet: consent is in the air. Distinct from
  // "never started", because the person is waiting on a browser tab.
  assert.equal(describeOAuthRecord({ codeVerifier: 'v' }).pending, true);
  assert.equal(describeOAuthRecord({ codeVerifier: 'v', tokens: { access_token: 'a' } }).pending, false);
  // ⚠ Said out loud in the panel: without a refresh token the row works today
  // and stops silently when the access token expires.
  assert.equal(describeOAuthRecord({ tokens: { access_token: 'a' } }).canRefresh, false);
  assert.equal(describeOAuthRecord({ tokens: { access_token: 'a', refresh_token: 'r' } }).canRefresh, true);
  assert.equal(describeOAuthRecord({ client: { client_id: 'c' } }).hasClient, true);
  assert.equal(describeOAuthRecord({ client: {} }).hasClient, false);
});

test('a callback carrying a state nobody waits for is refused', async () => {
  // This is the CSRF check, and it is the whole of it: the row is found BY
  // state, so an unknown state must resolve to no row rather than to a guess.
  // Read-only on purpose — the state asked for cannot exist.
  assert.equal(await findServerIdByState('f'.repeat(32) + '-not-a-real-state'), null);
  assert.equal(await findServerIdByState(''), null);
  assert.equal(await findServerIdByState('   '), null);
});

test('only an OAuth row with a URL gets a provider', () => {
  // A command row has no authorization server to talk to, and an OAuth row with
  // an empty URL is a row still being typed. Both must not reach `auth()`.
  assert.equal(rowNeedsOAuth({ id: 'g', auth: 'oauth', url: 'https://h/mcp' }), true);
  assert.equal(rowNeedsOAuth({ id: 'g', auth: 'oauth', url: '' }), false);
  assert.equal(rowNeedsOAuth({ id: 'g', auth: 'oauth' }), false);
  assert.equal(rowNeedsOAuth({ id: 'g', url: 'https://h/mcp' }), false);
  assert.equal(rowNeedsOAuth({ id: 'g', command: 'npx', auth: 'oauth' }), false);
});

// ── 2026-12-23 evening: Doc's "green, and no tools" ─────────────────────────
// OAuth showed 確認済み, the checkbox was on, and not one GitLab tool existed in
// his turn. Two separate causes, and the tests below pin both. The first is the
// mapping; the second is that the OAuth route never read what the SDK reports.

test('a URL row is handed to the Agent SDK as http, never as stdio', () => {
  // THE BUG. `type` was hardcoded to 'stdio' for every row, so a URL row became
  // a stdio config with `command: undefined` — the SDK had nothing to spawn.
  const http = toAgentSdkServerConfig({ id: 'gitlab', url: 'https://h/api/v4/mcp', auth: 'oauth' })!;
  assert.equal(http.type, 'http');
  assert.equal(http.url, 'https://h/api/v4/mcp');
  // The two keys that only belong to the other shape must be absent, not empty:
  // `command: undefined` is what made the failure look like a working config.
  assert.ok(!('command' in http), 'an http config must carry no command key at all');
  assert.ok(!('args' in http));

  const stdio = toAgentSdkServerConfig({ id: 'local', command: 'npx', args: ['-y', 's'] })!;
  assert.equal(stdio.type, 'stdio');
  assert.equal(stdio.command, 'npx');
  assert.ok(!('url' in stdio), 'a stdio config must carry no url key at all');
});

test('a row that is neither shape is dropped rather than half-built', () => {
  // A row still being typed. Returning a config with two undefined fields is
  // how the original bug reached the SDK in the first place.
  assert.equal(toAgentSdkServerConfig({ id: 'half' }), null);
  assert.equal(toAgentSdkServerConfig({ id: 'half', url: '   ' }), null);
});

test('the OAuth bearer wins over a hand-typed Authorization header', () => {
  // A row can hold both: a token typed in before the row was switched to OAuth,
  // and a grant. GitLab refuses the typed one (Doc measured 403), so the live
  // token has to be the credential that ships — not merged, not appended.
  const both = toAgentSdkServerConfig(
    { id: 'g', url: 'https://h/mcp', auth: 'oauth', headers: { Authorization: 'Bearer OLD', 'X-Keep': 'yes' } },
    'FRESH',
  )!;
  assert.equal((both.headers as any).Authorization, 'Bearer FRESH');
  assert.equal((both.headers as any)['X-Keep'], 'yes', 'other headers must survive');

  // And with no bearer the typed header is left exactly as it was: some servers
  // really do want a static token, and that half was measured against one.
  const typed = toAgentSdkServerConfig(
    { id: 'g', url: 'https://h/mcp', headers: { Authorization: 'Bearer OLD' } },
  )!;
  assert.equal((typed.headers as any).Authorization, 'Bearer OLD');
});

test('a server with no headers at all gets no headers key', () => {
  // `headers: {}` is not the same as no headers: it is a claim about the
  // request that nothing checked.
  const bare = toAgentSdkServerConfig({ id: 'g', url: 'https://h/mcp' })!;
  assert.ok(!('headers' in bare));
});

test('the OAuth route reads the per-server status the SDK reports', () => {
  // The instrument that was missing. MCP startup is non-blocking on this route,
  // so a server that never connects produces no error anywhere — the panel only
  // knows about clients THIS process opens. The init message has carried
  // `mcp_servers: [{name, status}]` all along and nothing read it.
  const src = fs.readFileSync(path.join(process.cwd(), 'src/app/api/chat/route.ts'), 'utf-8')
    .split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n');
  assert.match(src, /sub === 'init'/, 'the init subtype must be handled');
  assert.match(src, /mcp_servers/, 'the init message\'s server list must be read');
  assert.match(src, /!== 'connected'/, 'the report must be compared against connected');
  // Only user-configured servers: a line every turn about the in-process
  // `nexus` server would be a warning that fires when everything is fine.
  assert.match(src, /externalMcpIds/, 'the comparison must be scoped to configured servers');
});
