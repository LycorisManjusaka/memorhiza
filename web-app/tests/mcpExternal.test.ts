import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MCP_TOOL_PREFIX, MCP_TOOL_NAME_MAX,
  externalToolName, isExternalMcpToolName, toGeminiSchema,
  buildExternalToolIndex, toAnthropicTool, toOpenAiTool, toGeminiTool,
  flattenMcpResult, enabledServers, validateServerConfig,
} from '@/lib/mcpExternal';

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
  const branches = ROUTE.match(/isExternalMcpToolName\(/g) || [];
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
