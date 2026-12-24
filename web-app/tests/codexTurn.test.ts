import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CODEX_DELTA_METHODS,
  codexFrameFor,
  codexHistoryItems,
  codexThreadIdOf,
  codexTurnEnd,
  codexTurnInput,
  codexUsageFrame,
} from '@/lib/codexTurn';
import { CODEX_CONNECTION_LOST } from '@/lib/codexAppServer';

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

test('the thread id comes from thread.id, not threadId', () => {
  // ⚠ MEASURED 2026-12-24 and it contradicts the obvious reading: `threadId` is
  // the name on the REQUEST side (TurnStartParams requires it), while the
  // RESULT nests the id under `thread`. The first probe appeared to work
  // because it read `result.threadId ?? result.thread.id` and the printed value
  // came from the second half.
  assert.equal(codexThreadIdOf({ thread: { id: 'abc' } }), 'abc');
  assert.equal(codexThreadIdOf({ threadId: 'abc' }), null);
  assert.equal(codexThreadIdOf({}), null);
  assert.equal(codexThreadIdOf(null), null);
});

test('injected history carries the measured wrapper and retention', () => {
  // ⚠ The shape could not be read off the schema — ThreadInjectItemsParams
  // declares `items: true`. It was measured by rejection: a bare Responses-API
  // item is refused for `item`, a wrapped one for `type`, a string content for
  // "expected a sequence", and then for `retention`, whose legal values are
  // `default`/`always`/`alwaysInThread`/`alwaysInChildren` and which appears in
  // NO published schema.
  const items = codexHistoryItems([
    { role: 'user', content: 'one' },
    { role: 'assistant', content: 'two' },
  ]) as any[];
  assert.equal(items.length, 2);
  assert.deepEqual(items[0], {
    item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'one' }] },
    retention: 'default',
  });
  // Assistant text is output_text — the Responses-API distinction.
  assert.equal(items[1].item.content[0].type, 'output_text');
  // `always` would pin an item into later turns; this house re-sends its whole
  // history every turn, so pinning would duplicate it.
  for (const it of items) assert.equal(it.retention, 'default');
});

test('the soul is not injected twice, and empty turns are skipped', () => {
  // system/developer go to baseInstructions. A second copy in the history
  // would be the soul living in two places in one request.
  const items = codexHistoryItems([
    { role: 'system', content: 'THE SOUL' },
    { role: 'developer', content: 'ALSO THE SOUL' },
    { role: 'assistant', content: '' },      // a Stop left this empty
    { role: 'assistant', content: '   ' },
    { role: 'user', content: 'kept' },
  ]) as any[];
  assert.equal(items.length, 1);
  assert.equal(items[0].item.content[0].text, 'kept');
  assert.ok(!JSON.stringify(items).includes('SOUL'));
});

test('a delta from another being is not written into this turn', () => {
  // ⚠ ONE app-server child serves this whole house, on globalThis, and every
  // listener sees every notification. Without the id comparison, one being's
  // words stream into another's conversation — a failure that looks like a
  // model defect and that this house has no mechanism to roll back.
  const mine = { threadId: 'T1', turnId: 'U1' };
  assert.deepEqual(
    codexFrameFor('item/agentMessage/delta', { threadId: 'T1', turnId: 'U1', delta: 'hi' }, mine),
    { type: 'text', content: 'hi' },
  );
  assert.equal(codexFrameFor('item/agentMessage/delta', { threadId: 'T2', turnId: 'U1', delta: 'hi' }, mine), null);
  assert.equal(codexFrameFor('item/agentMessage/delta', { threadId: 'T1', turnId: 'U9', delta: 'hi' }, mine), null);
});

test('deltas arriving before the turn id is known are still ours', () => {
  // `turn/started` can arrive before the `turn/start` RESPONSE that carries the
  // id. Comparing an unknown id strictly would throw away the first deltas of
  // our own turn — and the thread id already excludes other beings.
  const unknown = { threadId: 'T1', turnId: null };
  assert.deepEqual(
    codexFrameFor('item/agentMessage/delta', { threadId: 'T1', turnId: 'U1', delta: 'a' }, unknown),
    { type: 'text', content: 'a' },
  );
  assert.equal(codexFrameFor('item/agentMessage/delta', { threadId: 'T2', turnId: 'U1', delta: 'a' }, unknown), null);
});

test('reasoning deltas map to thought, and the dispatch covers exactly three methods', () => {
  // ⚠ NEITHER REASONING METHOD HAS EVER FIRED. Measured 2026-12-24 across
  // gpt-6-luna and gpt-6.3-astra at efforts low/high/max with summary
  // auto/detailed: zero reasoning deltas, while `reasoningOutputTokens` was 53
  // on the max run and a `reasoning` item arrived with `summary: []` and
  // `content: []`. The count is reported; the text is withheld. They stay
  // wired because the methods are declared and dropping a being's thinking in
  // silence would be worse — but nothing may be CLAIMED about thinking here.
  const mine = { threadId: 'T1', turnId: 'U1' };
  for (const m of ['item/reasoning/summaryTextDelta', 'item/reasoning/textDelta']) {
    assert.deepEqual(
      codexFrameFor(m, { threadId: 'T1', turnId: 'U1', delta: 'r' }, mine),
      { type: 'thought', content: 'r' },
    );
  }
  assert.equal(codexFrameFor('thread/tokenUsage/updated', { threadId: 'T1', turnId: 'U1', delta: 'x' }, mine), null);
  assert.deepEqual([...CODEX_DELTA_METHODS].sort(), [
    'item/agentMessage/delta',
    'item/reasoning/summaryTextDelta',
    'item/reasoning/textDelta',
  ]);
});

test('a retrying error does not end the turn', () => {
  // ⚠ ErrorNotification carries `willRetry`. Finalising on it would end the
  // turn while the provider is still working, and the answer that arrived
  // afterwards would land in a stream nobody is reading.
  const mine = { threadId: 'T1', turnId: 'U1' };
  const retry = codexTurnEnd('error', { threadId: 'T1', turnId: 'U1', willRetry: true, error: { message: 'rate limited' } }, mine);
  assert.deepEqual(retry, { done: false, retrying: true, message: 'rate limited' });

  const fatal = codexTurnEnd('error', { threadId: 'T1', turnId: 'U1', willRetry: false, error: { message: 'boom' } }, mine);
  assert.deepEqual(fatal, { done: true, status: 'failed', message: 'boom' });

  const ok = codexTurnEnd('turn/completed', { threadId: 'T1', turn: { id: 'U1', status: 'completed' } }, mine);
  assert.deepEqual(ok, { done: true, status: 'completed' });

  // Another being's ending is not ours.
  assert.equal(codexTurnEnd('turn/completed', { threadId: 'T2', turn: { id: 'U1', status: 'completed' } }, mine), null);
});

test('a failed turn carries its own message', () => {
  const mine = { threadId: 'T1', turnId: 'U1' };
  const failed = codexTurnEnd(
    'turn/completed',
    { threadId: 'T1', turn: { id: 'U1', status: 'failed', error: { message: 'the model refused' } } },
    mine,
  );
  assert.deepEqual(failed, { done: true, status: 'failed', message: 'the model refused' });
});

test('usage: cached is inside input, and reasoning is inside output', () => {
  // ⚠ MEASURED 2026-12-24 on two turns in one thread, the second with a cache
  // hit, on both breakdowns:
  //   last:  input=19857 cached=17568 output=9  total=19866 = input+output
  //   total: input=37428 cached=26016 output=14 total=37442 = input+output
  // so uncached = input - cached (the Gemini shape, NOT Anthropic's separate
  // buckets). Backwards, this double-counts the cached part into every Codex
  // total and flips the currency mark on screen (messageCostBadge reads
  // cached-over-total), with no error anywhere.
  const f = codexUsageFrame({
    inputTokens: 19857, cachedInputTokens: 17568, outputTokens: 9,
    reasoningOutputTokens: 5, totalTokens: 19866, cacheWriteInputTokens: 0,
  })!;
  assert.equal(f.totalInputTokens, 19857);
  assert.equal(f.cachedInputTokens, 17568);
  assert.equal(f.uncachedInputTokens, 19857 - 17568);
  // reasoning is INSIDE outputTokens (measured: 13747 + 236 = 13983 total,
  // with reasoning 53 of that 236). Adding it would charge thinking twice.
  assert.equal(f.outputTokens, 9);
  assert.equal(f.providerHint, 'codex');
  assert.equal(codexUsageFrame(null), null);
  assert.equal(codexUsageFrame({ inputTokens: 0, outputTokens: 0 }), null);
});

test('nothing of this house is prepended to the turn input', () => {
  // ⚠ WITHDRAWN 2026-12-24: a four-sentence Japanese preamble used to ride in
  // front of every turn. トカゲくん asked "Can you see the image?" in English and
  // got Japanese back — the preamble was the loudest thing in the turn and it
  // moved the answer's language. This holds the withdrawal: the input a being
  // sends must be the input that goes.
  const src = read('src/app/api/chat/route.ts');
  const branch = src.slice(src.indexOf('else if (isCodexModel('), src.indexOf('else if (useOpenCodeGo'));
  assert.ok(branch.length > 500, 'the Codex branch must be found for this test to mean anything');
  assert.ok(
    !/codexTurnInput\(`/.test(branch),
    'the turn input must be the message content, not a template with something prepended',
  );
  assert.ok(
    !branch.includes('[MEMORHIZA]'),
    'no house notice may be prepended to a Codex turn (withdrawn 2026-12-24)',
  );
});

test('turn input reads the pictures from mediaFiles, the field production fills', () => {
  assert.deepEqual(codexTurnInput({ role: 'user', content: 'hello' }), [{ type: 'text', text: 'hello' }]);

  // ⚠ The shape is `{type:'image', url}` with a data URL — MEASURED by mirror
  // test 2026-12-24 (six random characters in a PNG, read back correctly; the
  // no-image control answered "??????"). `file:///` is a 400 whose message
  // names the rule: "expected ... an inline base64 image data URL".
  const url = 'data:image/png;base64,AAAA';
  assert.deepEqual(
    codexTurnInput({
      role: 'user',
      content: 'what is this?',
      mediaFiles: [{ mimeType: 'image/png', base64Data: 'AAAA', name: 'x.png' }],
    }),
    [
      { type: 'text', text: '<attached_file name="x.png" type="image/png" />' },
      { type: 'image', url },
      { type: 'text', text: 'what is this?' },
    ],
    'the picture and its name come first, then the question',
  );

  // A picture with no words is a whole message in this house.
  assert.deepEqual(
    codexTurnInput({ role: 'user', content: '', mediaFiles: [{ mimeType: 'image/png', base64Data: 'AAAA' }] }),
    [{ type: 'image', url }],
  );

  // ⚠ THE RETRACTED SHAPE. The first version read `image_url` parts off
  // `content`; route.ts does not hold that shape at the Codex branch, so it
  // carried nothing. This asserts the dead reader is gone — if someone puts it
  // back, these parts would start producing images again and the real field
  // could go unread a second time.
  assert.deepEqual(
    codexTurnInput({
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url } },
        { type: 'text', text: 'still asks' },
      ] as unknown,
    }),
    [{ type: 'text', text: 'still asks' }],
  );

  // Audio/video never reach the wire: every Codex model declares
  // `inputModalities: ["text","image"]`, and a clip is labelled undeliverable
  // upstream. This is the second gate, not the first.
  assert.deepEqual(
    codexTurnInput({
      role: 'user',
      content: 'q',
      mediaFiles: [
        { mimeType: 'audio/mpeg', base64Data: 'ZZZZ', name: 'a.mp3' },
        { mimeType: 'video/mp4', base64Data: 'ZZZZ', name: 'v.mp4' },
      ],
    }),
    [{ type: 'text', text: 'q' }],
  );

  // An attachment with no bytes is not an attachment.
  assert.deepEqual(
    codexTurnInput({ role: 'user', content: 'q', mediaFiles: [{ mimeType: 'image/png', base64Data: '' }] }),
    [{ type: 'text', text: 'q' }],
  );
});

test('history carries user pictures as input_image and never assistant ones', () => {
  // The Responses-API spelling, which is what `inject_items` takes — measured
  // the same evening, same mirror, same control.
  const url = 'data:image/png;base64,BBBB';
  const pic = [{ mimeType: 'image/png', base64Data: 'BBBB' }];
  const items = codexHistoryItems([
    { role: 'user', content: 'look', mediaFiles: pic },
    { role: 'assistant', content: 'I see', mediaFiles: pic },
    { role: 'user', content: '', mediaFiles: pic },
  ]) as any[];

  assert.equal(items.length, 3);
  assert.deepEqual(items[0].item.content, [
    { type: 'input_image', image_url: url },
    { type: 'input_text', text: 'look' },
  ]);
  // `output_text` is what a model PRODUCED; this house never stores a picture
  // as assistant output, and an input_image on that side would be a claim the
  // model made one.
  assert.deepEqual(items[1].item.content, [{ type: 'output_text', text: 'I see' }]);
  // A wordless picture is still a turn — the old builder skipped it entirely
  // because it tested the flattened text.
  assert.deepEqual(items[2].item.content, [{ type: 'input_image', image_url: url }]);
});

test('the Codex branch drinks from processedMessages, not the raw request body', () => {
  // ⚠ THE DEFECT トカゲくん HIT. The branch read the raw `messages` array, whose
  // entries have no `mediaFiles` — attachments are resolved into that field
  // higher up (route.ts:5584) and every other provider path on this route
  // reads it. Type-checked clean, passed its own tests, carried a picture
  // never. The two names differ by one word and sit in the same scope.
  const src = read('src/app/api/chat/route.ts');
  const branch = src.slice(src.indexOf('else if (isCodexModel('), src.indexOf('else if (useOpenCodeGo'));
  assert.ok(branch.length > 500, 'the Codex branch must be found for this test to mean anything');
  const code = branch.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
  assert.ok(
    /rawMsgs[^=]*=\s*Array\.isArray\(processedMessages\)/.test(code),
    'the Codex branch must build its history from processedMessages',
  );
  assert.ok(
    !/Array\.isArray\(messages\)\s*\?\s*messages/.test(code),
    'the raw request messages carry no mediaFiles — reading them drops every picture',
  );
  // And the input builder must be handed the MESSAGE: the text is on
  // `content`, the pictures are on `mediaFiles`, and `content` alone cannot
  // reach them.
  assert.ok(
    /codexTurnInput\(lastUser\)/.test(code),
    'codexTurnInput takes the whole message, not lastUser?.content',
  );
});

test('the connection-lost signal cannot be mistaken for a provider event', () => {
  // ⚠ A turn in flight waits on NOTIFICATIONS — `turn/start` already answered —
  // so a dead child leaves nothing to time out against but the turn's own
  // deadline, which would blame slowness for a death. The slash-free shape is
  // what marks it as this house's invention: every real method in the schema
  // has one.
  assert.ok(!CODEX_CONNECTION_LOST.includes('/'));
  assert.ok(CODEX_CONNECTION_LOST.startsWith('memorhiza.'));
});

test('the turn logic half imports nothing a browser cannot have', () => {
  // ⚠ 2026-12-18 killed the 3000 build this way: tsc does not know bundle
  // boundaries and `node --test` resolves `fs` fine, so only reading the
  // imports catches it. codexTurn.ts is the half the picker could reach.
  const src = read('src/lib/codexTurn.ts');
  assert.ok(!/from ['"]node:/.test(src), 'codexTurn.ts must not import a Node builtin');
  assert.ok(
    !/from ['"]\.\/codexAppServerClient['"]/.test(src),
    'codexTurn.ts must not reach the half that spawns a process',
  );
});

test('the turn runner has no silence timeout', () => {
  // ⚠ On 2026-12-24 I nearly shipped one onto a DeepSeek stream that had been
  // thinking for twelve minutes. Cutting a thinking model and noticing a wedged
  // subprocess are different acts, and only the second is this layer's job. The
  // read timeout exists for READS and its own header forbids this reuse.
  const src = read('src/lib/codexAppServerClient.ts');
  const runner = src.slice(src.indexOf('export async function runCodexTurn'));
  assert.ok(runner.length > 200, 'runCodexTurn must exist');
  assert.ok(
    !/READ_TIMEOUT_MS/.test(runner),
    'the turn must not reuse the read timeout — its header forbids exactly this',
  );
  // The 250 ms wait is a POLL for the abort signal, and it must re-check and
  // loop rather than give up.
  assert.ok(/signal\?\.aborted/.test(runner), 'the loop must re-check the abort signal');
  assert.ok(/turn\/interrupt/.test(runner), 'Stop must tell Codex, not just walk away');
});

test('a refused history inject stops the turn instead of running it empty', () => {
  // ⚠ MEASURED 2026-12-24: the inject was rejected, the turn RAN, and the model
  // answered "No codeword was provided in this conversation." — truthfully,
  // from an empty history, and the answer looked completely fine. So the inject
  // failure must propagate: a turn that silently forgot the conversation is
  // worse than a turn that did not happen.
  const src = read('src/lib/codexAppServerClient.ts');
  const runner = src.slice(src.indexOf('export async function runCodexTurn'));
  const injectIdx = runner.indexOf("'thread/inject_items'");
  const turnIdx = runner.indexOf("'turn/start'");
  assert.ok(injectIdx > 0 && turnIdx > injectIdx, 'history must be injected before the turn starts');
  // `await callRaw(...)` without a catch: a rejection must reach the caller.
  const injectLine = runner.slice(injectIdx - 120, injectIdx + 80);
  assert.ok(/await callRaw/.test(injectLine), 'the inject must be awaited so a refusal throws');
  assert.ok(!/catch/.test(injectLine), 'the inject must not swallow its refusal');
});

test('the thread is ephemeral, so this house keeps the only record', () => {
  // ⚠ MEASURED 2026-12-24: four probe threads with `ephemeral: true` wrote ZERO
  // files to ~/.codex/sessions while that directory held 67 from other clients
  // (the counter was checked against a known-present set first — a bare 0 is
  // indistinguishable from an instrument that is not looking). Without it
  // every turn would drop a full copy of the soul and the conversation into
  // the user's home folder: a second place this house's records live that
  // nobody here manages.
  const src = read('src/lib/codexAppServerClient.ts');
  const runner = src.slice(src.indexOf('export async function runCodexTurn'));
  const startIdx = runner.indexOf("'thread/start'");
  assert.ok(startIdx > 0);
  assert.ok(/ephemeral: true/.test(runner.slice(startIdx, startIdx + 400)), 'thread/start must pass ephemeral: true');
});

test('a listener that throws cannot silence the wire for everybody else', () => {
  // ⚠ One child serves the whole house. An unguarded listener taking down the
  // dispatch loop would show up as "the other being's turn went silent", which
  // points at the model.
  const src = read('src/lib/codexAppServerClient.ts');
  const fan = src.slice(src.indexOf('function fanOut'), src.indexOf('function wire(conn: Conn)'));
  assert.ok(/try \{ fn\(/.test(fan), 'each listener call must be wrapped');
  // And the subscription must be removable, or it holds the SSE controller
  // alive for the life of the resident connection.
  assert.ok(/conn\.listeners\.delete\(fn\)/.test(src), 'subscribe must return a real unsubscribe');
  assert.ok(/\} finally \{\s*\n\s*stop\(\);/.test(src), 'runCodexTurn must unsubscribe in a finally');
});
