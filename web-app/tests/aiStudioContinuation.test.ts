import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StudioContinuation, studioConnectionRetry } from '@/lib/aiStudioContinuation';
import { buildAiStudioFile, readAiStudioAnswer, readAiStudioFunctionCalls } from '@/lib/aiStudioBridge';

const neon = 'gemini-4-neon';
const screen = { fresh: [], wall: ['daily limit'] };
const fileWall = { fresh: [{ role: 'model', errorMessage: "You've reached your rate limit." }] };
const write = { name: 'Write', args: { path: 'one', content: 'xyz' } };
function fixture() {
  const c = new StudioContinuation();
  c.record(write, 'saved');
  c.round('始めるよ', [write], [{ text: 'saved' }], ['interjection']);
  return c;
}

test('14 calls then screen-only wall: fresh Helium envelope, no executable history, new tools still work', async () => {
  const c = fixture();
  const signal = new AbortController().signal;
  const calls = Array.from({ length: 13 }, (_, i) => ({ name: 'Read', args: { path: String(i) } }));
  const results = calls.map((call, i) => {
    const text = 'result-' + i + '!';
    c.record(call, text);
    return { text };
  });
  c.round('', calls, results, ['boundary'], [{ path: 'photo.png', mimeType: 'image/png' }]);
  const reply = await c.resume(screen, neon, true, signal, async (from, to, messages) => {
    assert.equal(from, neon);
    assert.equal(to, 'gemini-helium');
    const file = buildAiStudioFile({ model: to, systemInstruction: 'soul',
      messages: [{ role: 'user', content: 'original' }, ...messages],
      functionDeclarations: [{ name: 'Read' }] }) as any;
    assert.equal(file.runSettings.model, 'models/gemini-helium');
    assert.equal(file.runSettings.functionDeclarations[0].name, 'Read');
    assert.equal(file.systemInstruction.text, 'soul');
    assert.deepEqual(readAiStudioFunctionCalls(file), []);
    const history = JSON.stringify(file.chunkedPrompt.chunks);
    for (const token of ['original', '始めるよ', 'saved', 'interjection', 'boundary', 'photo.png', ...results.map(r => r.text)])
      assert.ok(history.includes(token), token);
    const pending = file.chunkedPrompt.pendingInputs[0];
    assert.equal(pending.role, 'user');
    assert.match(pending.text, /14 件/);
    assert.ok(!history.includes('からの記録'));
    return { fresh: [pending, { role: 'model', resolvedFunctionCall: { functionCall:
      { name: 'Read', id: 'new', args: { path: 'next' } } } }] };
  });
  const fresh = { chunkedPrompt: { chunks: reply!.fresh } };
  assert.equal(readAiStudioAnswer(fresh, 0).visibleText, '');
  assert.deepEqual(readAiStudioFunctionCalls(fresh).map(c => c.args.path), ['next']);
  assert.equal(c.priorResult({ name: 'Write', args: { content: 'xyz', path: 'one' } }), 'saved');
  assert.equal(c.priorResult({ name: 'Write', args: { path: 'two' } }), undefined);
  assert.equal(c.priorResult(calls[0]), undefined);
  assert.equal(c.count, 14);
});

test('two consecutive walls are bounded, do not stack notes or repeat old tools', async () => {
  const c = fixture();
  const signal = new AbortController().signal;
  const seen: string[] = [];
  const last = await c.resume(fileWall, neon, false, signal, async (_, to, history) => {
    seen.push(to);
    assert.equal(history.filter(m => m.content.includes('This turn stopped')).length, 1);
    return screen;
  });
  assert.deepEqual(seen, ['gemini-helium', 'gemini-4-hydrogen']);
  assert.equal(last, screen);
  assert.equal(await c.resume(screen, seen[1], false, signal, async () => assert.fail()), null);
});

test('Stop, unknown vessel, non-quota error or no completed actions: never resume', async () => {
  const ctl = new AbortController();
  const never = async () => assert.fail();
  const c = fixture();
  assert.equal(await c.resume({ ...screen, error: 'stopped' }, neon, true, ctl.signal, never), null);
  assert.equal(await c.resume(screen, 'unknown', true, ctl.signal, never), null);
  assert.equal(await c.resume({ fresh: [{ text: 'quota' }] }, neon, true, ctl.signal, never), null);
  assert.equal(await new StudioContinuation().resume(screen, neon, true, ctl.signal, never), null);
  ctl.abort();
  assert.equal(await c.resume(screen, neon, true, ctl.signal, never), null);
});

test('new Studio internal error after Send: resume once on the same model, retaining the quota path', async () => {
  const c = fixture();
  const signal = new AbortController().signal;
  const internal = { fresh: [], internalError: true, error: 'internal' };
  const never = async () => assert.fail();
  assert.equal(await c.resume({ fresh: [], error: 'internal' }, neon, true, signal, never), null);
  assert.equal(await c.resume({ ...internal, fresh: [{}] }, neon, true, signal, never), null);
  assert.equal(await c.resume(internal, neon, true, AbortSignal.abort(), never), null);
  const seen: string[] = [];
  await c.resume(internal, neon, true, signal, async (from, to, messages) => {
    seen.push(to);
    if (from === to) {
      assert.match(messages.at(-1)!.content, /エラー/);
      assert.doesNotMatch(messages.at(-1)!.content, /利用枠/);
      assert.ok(messages.some(m => m.content.includes('saved')));
      assert.equal(c.priorResult(write), 'saved');
    }
    return screen;
  });
  assert.deepEqual(seen, [neon, 'gemini-helium', 'gemini-4-hydrogen']);
  assert.equal(await c.resume(internal, neon, true, signal, never), null);
});

test('connection retry: append and full Run share one chance, never on Stop, quota or results', () => {
  const ctl = new AbortController();
  const take = studioConnectionRetry(ctl.signal);
  const lost = { fresh: [], connectionInterrupted: true };
  assert.equal(take({ fresh: [], error: 'Connection interrupted.' }), false);
  assert.equal(take({ ...lost, ...screen }), false);
  assert.equal(take({ ...lost, fresh: [{ text: 'answer' }] }), false);
  assert.equal(take(lost), true);
  assert.equal(take(lost), false);
  ctl.abort();
  assert.equal(studioConnectionRetry(ctl.signal)(lost), false);
});

test('missing response boxes: carry both completed results once on Helium, without replay', async () => {
  const c = new StudioContinuation();
  const calls = [write, { name: 'Edit', args: { path: 'two' } }];
  const results = [{ text: 'first saved' }, { text: 'second saved' }];
  calls.forEach((call, i) => c.record(call, results[i].text));
  c.round('', calls, results, []);
  const missing = { fresh: [], missingResponseBoxes: true };
  const resume = (signal: AbortSignal) => c.resume(missing, 'gemini-helium', true, signal,
    async (from, to, messages) => {
      assert.equal(from, to);
      assert.match(messages[1].content, /first saved.*second saved/);
      return missing;
    });
  assert.equal(await resume(AbortSignal.abort()), null);
  assert.equal(await resume(new AbortController().signal), missing);
  assert.equal(c.priorResult(write), 'first saved');
  assert.equal(c.priorResult(calls[1]), 'second saved');
  assert.equal(await resume(new AbortController().signal), null);
  assert.equal(c.hops, 1);
});
