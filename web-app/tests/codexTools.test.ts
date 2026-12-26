// Stage 4: tools on the Codex route.
//
// The load-bearing instruments here are the ones about SHARING. The whole
// design of this stage is that Codex reaches the list and the chain the AI
// Studio route already uses, so the tests that matter are the ones that turn
// red when somebody gives Codex its own copy — not the ones about shapes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { codexToolCallOf, codexToolReply } from '@/lib/codexTurn';
import { codexDynamicTools, houseToolDeclarations, jsonSchemaFromGemini } from '@/lib/houseToolDeclarations';

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
const WANT = { threadId: 'th-1', turnId: 'tu-1' };

// ── The ask ────────────────────────────────────────────────────────────────

test('a tool call is read from the measured shape, arguments included', () => {
  const call = codexToolCallOf('item/tool/call', {
    tool: 'Read', arguments: '{"path":"a.md"}', callId: 'c-1',
    threadId: 'th-1', turnId: 'tu-1',
  }, WANT);
  assert.deepEqual(call, { callId: 'c-1', tool: 'Read', args: { path: 'a.md' } });
});

test('arguments arrive as a JSON STRING, and malformed JSON still reaches the chain', () => {
  // ⚠ MEASURED 2026-12-23: `arguments` is a string on this wire. A handler
  // that read it as an object would pass every args-free tool and silently
  // drop every argument of every other one — Read with no path, Grep with no
  // pattern — which reads from inside a conversation as a broken tool.
  const typed = codexToolCallOf('item/tool/call', {
    tool: 'Grep', arguments: { pattern: 'x' }, callId: 'c', threadId: 'th-1',
  }, { threadId: 'th-1', turnId: null });
  assert.deepEqual(typed?.args, { pattern: 'x' }, 'an object is taken as-is');

  const broken = codexToolCallOf('item/tool/call', {
    tool: 'Read', arguments: '{"path": ', callId: 'c', threadId: 'th-1',
  }, { threadId: 'th-1', turnId: null });
  // Empty rather than null: the chain answers "Read requires a path", which a
  // being can act on, instead of this layer inventing a sentence of its own.
  assert.deepEqual(broken, { callId: 'c', tool: 'Read', args: {} });
});

test('a tool call for ANOTHER being is not ours to run', () => {
  // ⚠ One app-server serves every being in this house. Running another's call
  // would use THIS being's folder and workspace, with nothing on either side
  // saying so — and this house has no mechanism that rolls that back.
  assert.equal(codexToolCallOf('item/tool/call', {
    tool: 'Read', arguments: '{}', callId: 'c', threadId: 'OTHER', turnId: 'tu-1',
  }, WANT), null);
  assert.equal(codexToolCallOf('item/tool/call', {
    tool: 'Read', arguments: '{}', callId: 'c', threadId: 'th-1', turnId: 'OTHER',
  }, WANT), null);
  // Not a tool call at all.
  assert.equal(codexToolCallOf('item/agentMessage/delta', { delta: 'hi', threadId: 'th-1' }, WANT), null);
  // No callId: there is nothing to answer, and answering id-less would be a
  // reply to whatever request is outstanding.
  assert.equal(codexToolCallOf('item/tool/call', { tool: 'Read', threadId: 'th-1', turnId: 'tu-1' }, WANT), null);
});

// ── The answer ─────────────────────────────────────────────────────────────

test('the reply carries success, which is required and was found only in stderr', () => {
  // ⚠ MEASURED 2026-12-23: omitting it failed the call twice, with the reason
  // ("missing field `success`") nowhere but the child's stderr — the turn
  // itself only reported the tool as failed.
  const r = codexToolReply({ content: 'hello' });
  assert.equal(r.success, true);
  assert.deepEqual(r.contentItems, [{ type: 'inputText', text: '{"content":"hello"}' }]);
});

test('a tool that refuses its arguments is still a DELIVERED result', () => {
  // success:false is about delivery. A Read that cannot find a file answers,
  // the being reads the error and tries again; reporting that as a failed
  // delivery would make a routine miss look like a broken route.
  assert.equal(codexToolReply({ error: 'file not found' }).success, true);
});

test('an image rides INSIDE the result, and sound does not ride at all', () => {
  // ⚠ This is the measured difference from AI Studio, where a function
  // response is a string and bytes need a hand-over to the next message.
  const r = codexToolReply({ delivered_as: 'in this result' }, [
    { name: 'shot.png', dataUrl: 'data:image/png;base64,AAAA' },
  ]);
  const types = r.contentItems.map((i: any) => i.type);
  assert.deepEqual(types, ['inputText', 'inputText', 'inputImage']);
  assert.equal((r.contentItems[2] as any).imageUrl, 'data:image/png;base64,AAAA');
  // ⚠ `inputAudio` EXISTS in the protocol. It is not used, because every Codex
  // model answers inputModalities ["text","image"] — sending sound would be
  // claiming a sense the vessel has not claimed.
  assert.ok(!JSON.stringify(r).includes('inputAudio'));
  const src = read('src/lib/codexTurn.ts');
  assert.ok(!/type: 'inputAudio'/.test(src), 'no code path may emit audio until the vessel claims it');
});

// ── The lowering ───────────────────────────────────────────────────────────

test('Gemini UPPERCASE types are lowered at EVERY nesting level', () => {
  // A converter that lowered only the top level would hand the model a schema
  // that is half-valid — and `inputSchema` is declared `true` upstream, so
  // nothing would ever reject it.
  const lowered = jsonSchemaFromGemini({
    type: 'OBJECT',
    properties: {
      questions: {
        type: 'ARRAY',
        items: { type: 'OBJECT', properties: { options: { type: 'ARRAY', items: { type: 'STRING' } } } },
      },
    },
    required: ['questions'],
  }) as any;
  assert.equal(lowered.type, 'object');
  assert.equal(lowered.properties.questions.type, 'array');
  assert.equal(lowered.properties.questions.items.type, 'object');
  assert.equal(lowered.properties.questions.items.properties.options.items.type, 'string');
  assert.deepEqual(lowered.required, ['questions'], 'non-type fields pass through untouched');
});

test('no UPPERCASE type survives the real declaration list', () => {
  const tools = codexDynamicTools(houseToolDeclarations({
    I: new Proxy({}, { get: (_t, k) => String(k) }) as Record<string, string>,
    language: 'en', readDescription: 'r', pathDesc: 'p', pathRule: 'rule',
    fileTools: true, readOnlyTools: false, dangerousTools: true,
    conversationTools: true, attachmentTools: true, letters: true,
    interjections: true, browser: true, computerControl: true, appControl: true,
    askUser: true, subagent: true, handoffTool: true,
    handoffTargetIds: ['a'], handoffTargetHelp: 'a', modelParams: { enableWebSearch: true },
  }));
  assert.ok(tools.length > 20, `expected the full house set, got ${tools.length}`);
  assert.equal(JSON.stringify(tools).match(/"type":"[A-Z]+"/g), null);
  // The flat shape the app-server takes — NOT OpenAI's nested `function`.
  for (const t of tools) {
    assert.equal(t.type, 'function');
    assert.ok(t.name && typeof t.inputSchema === 'object', t.name);
  }
});

test('every gate is a separate switch, so no route gets a tool its tabs are off for', () => {
  const none = houseToolDeclarations({
    I: new Proxy({}, { get: (_t, k) => String(k) }) as Record<string, string>,
    language: 'en', readDescription: 'r', pathDesc: 'p', pathRule: 'rule',
    fileTools: false, readOnlyTools: false, dangerousTools: false,
    conversationTools: false, attachmentTools: false, letters: false,
    interjections: false, browser: false, computerControl: false, appControl: false,
    askUser: false, subagent: false, handoffTool: false,
    handoffTargetIds: [], handoffTargetHelp: '', modelParams: null,
  });
  assert.deepEqual(none, []);
});

// ── The sharing, which is the whole point ──────────────────────────────────

test('INSTRUMENT: Codex has NO dispatcher of its own — it reaches the shared chain', () => {
  const src = read('src/app/api/chat/route.ts');
  const start = src.indexOf('else if (isCodexModel(specificModel))');
  assert.ok(start > 0, 'the Codex branch should exist');
  const branch = src.slice(start, src.indexOf('\n    else if', start + 10));
  assert.ok(branch.includes('runHouseTool('), 'Codex must call the shared chain');
  // ⚠ THE SIXTH GLOB. If this ever fails, somebody has started dispatching
  // here, and from that moment the two lists drift without an error anywhere.
  //
  // ⚠ The first version of this check looked for `name === '`, the AI Studio
  // chain's spelling — and a break test that wrote `call.tool === 'Glob'` sailed
  // straight through it. It watched a SPELLING. What it has to watch is any
  // comparison against a tool NAME, however the variable is spelled, so the
  // names are read from the shared list rather than written here.
  const everyName = new Set(codexDynamicTools(houseToolDeclarations({
    I: new Proxy({}, { get: (_t, k) => String(k) }) as Record<string, string>,
    language: 'en', readDescription: 'r', pathDesc: 'p', pathRule: 'rule',
    fileTools: true, readOnlyTools: false, dangerousTools: true,
    conversationTools: true, attachmentTools: true, letters: true,
    interjections: true, browser: true, computerControl: true, appControl: true,
    askUser: true, subagent: true, handoffTool: true,
    handoffTargetIds: ['a'], handoffTargetHelp: 'a', modelParams: { enableWebSearch: true },
  })).map((t) => t.name));
  const dispatching = [...branch.matchAll(/===\s*'([A-Za-z_][A-Za-z0-9_]*)'/g)]
    .map((m) => m[1]).filter((n) => everyName.has(n));
  assert.deepEqual(dispatching, [], `Codex must not dispatch on tool names of its own: ${dispatching.join(', ')}`);
  assert.ok(branch.includes('houseToolDeclarations('), 'and must offer the shared list');
});

test('INSTRUMENT: both routes build their list from the SAME function', () => {
  const src = read('src/app/api/chat/route.ts');
  assert.equal(src.split('houseToolDeclarations({').length - 1, 2,
    'AI Studio and Codex, and nobody with a hand-copied list');
  assert.equal(src.split('runHouseTool(').length - 1, 2,
    'AI Studio and Codex, and nobody with a chain of their own');
});

test('a tool result is written through the scrubber, not enqueued by hand', () => {
  // ⚠ recordToolResult (inside emitToolResult) is where secrets are removed
  // before anything reaches the log. A hand-built tool_result frame on this
  // branch would write `cat keys.json` to disk in the clear — the same shelf
  // as the plaintext-token report of 2026-12-23.
  const src = read('src/app/api/chat/route.ts');
  const start = src.indexOf('else if (isCodexModel(specificModel))');
  const branch = src.slice(start, src.indexOf('\n    else if', start + 10));
  assert.ok(branch.includes('await emitToolResult(enqueue, call.tool'), 'the scrubber must be on the path');
  assert.equal(branch.match(/enqueue\(\{ type: 'tool_result'/g), null, 'no hand-built result frame');
});

test('the declared capability is asked for, and only when something is declared', () => {
  const client = read('src/lib/codexAppServerClient.ts');
  assert.match(client, /opts\.tools && opts\.tools\.length \? \{ dynamicTools: opts\.tools \}/,
    'an empty array would ask for the experimental capability in order to offer nothing');
  assert.match(read('src/lib/codexAppServer.ts'), /experimentalApi/);
});

test('a tool call is ALWAYS answered, even when the handler throws', () => {
  // ⚠ Codex BLOCKS on this reply and nothing here times it out. An unanswered
  // request holds the turn open until the partner presses Stop — a hang whose
  // cause is invisible from either end. Strip comments so a docblock saying
  // "ALWAYS answered" cannot satisfy the check by itself.
  const client = read('src/lib/codexAppServerClient.ts').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const i = client.indexOf("if ((typeof id === 'number' || typeof id === 'string') && pThread === threadId)");
  assert.ok(i > 0, 'the server-request handler should exist and check the request belongs to this thread');
  const endIdx = client.indexOf('writeRefusal(conn.child, id, method);', i);
  assert.ok(endIdx > i, 'non-tool requests must be refused explicitly, not dropped');
  const block = client.slice(i, endIdx);
  assert.ok(block.includes('if (call && opts.onToolCall)'), 'tool calls run through onToolCall');
  assert.ok(/catch \(e: any\) \{\s*result = \{ error:/.test(block), 'a throwing handler becomes a result');
  assert.ok(block.includes('encodeCodexReply(id, result)'), 'and the reply still goes out');
});

test('audio and video are refused by the vessel\'s own declaration, not by guesswork', () => {
  const src = read('src/app/api/chat/route.ts');
  const start = src.indexOf('else if (isCodexModel(specificModel))');
  const branch = src.slice(start, src.indexOf('\n    else if', start + 10));
  // The sense set is what the chain consults BEFORE reading any bytes, so a
  // clip is turned away with the chain's own sentence rather than read, carried
  // and then dropped.
  assert.match(branch, /readSenses\(new Set<MediaKindNarrow>\(\['image'\]\)/);
  assert.ok(!/'audio'/.test(branch.slice(branch.indexOf('mediaSenses:'), branch.indexOf('mediaMaxBytes:'))));
});

test('Codex sends accepted live input to the active turn, not to tool history', () => {
  const route = read('src/app/api/chat/route.ts');
  const client = read('src/lib/codexAppServerClient.ts');
  const branch = route.slice(route.indexOf('const result = await runCodexTurn('));
  assert.match(branch, /nextInterjection: async \(\) => \{\s*const staged = stageInjectionDelivery\(injectTurnId\)/);
  assert.match(branch, /if \(!staged\.acknowledge\(\)\) return;[\s\S]*?type: 'injection_delivered'/);
  assert.match(client, /'turn\/steer', \{\s*threadId, expectedTurnId: activeId, input: delivery.input,/);
  assert.match(client, /if \(\(ack as [^\n]*\.turnId !== activeId\) \{[\s\S]*?\}\s*delivery\.accepted\(\)/);
});
