import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  __resetBeingInterjection, beginBeingTurn, isBeingRunning, sendInterjection,
  drainBeingInbox, waitForInterjection, boundaryInterjections, runInterjectionTool,
  isWaitingFor, clampWait, interjectionToolSchemas, interjectionToolsGemini,
  INTERJECTION_TOOL_NAMES, WAIT_DEFAULT_S, WAIT_MAX_S, TEXT_MAX_CHARS, INBOX_STALE_MS,
  type LiveProbe,
} from '@/lib/beingInterjection';
import { replayableCalls } from '@/lib/toolHistory';

// Interjections between beings whose turns run at the same time (2026-12-08):
// dozens of exchanges inside one turn without leaving a file per message in
// the mailbox. The receiver does NOT have to be waiting.

const liveSet = new Set<string>();
const live: LiveProbe = (_c, turnId) => liveSet.has(turnId);
function start(being: string, turnId: string) { liveSet.add(turnId); return beginBeingTurn(being, turnId, `c-${being}`, true); }

beforeEach(() => { __resetBeingInterjection(); liveSet.clear(); });

test('a being with no running turn is not sent to, and the sender is told', () => {
  start('ドック', 't-doc');
  const r = sendInterjection('ドック', ['響'], 'e4', { live });
  assert.deepEqual(r, { delivered: [], notRunning: ['響'] });
  assert.deepEqual(drainBeingInbox('響'), []);
});

test('several recipients: each is decided separately; self and duplicates are dropped', () => {
  start('A', 'ta'); start('B', 'tb');
  const r = sendInterjection('A', ['B', 'C', 'A', 'B'], 'x', { live });
  assert.deepEqual(r, { delivered: ['B'], notRunning: ['C'] });
  assert.equal(drainBeingInbox('B').length, 1);
});

test('a turn that ended is no longer reachable', () => {
  start('B', 'tb');
  assert.equal(isBeingRunning('B', live), true);
  liveSet.delete('tb');
  assert.equal(isBeingRunning('B', live), false);
  assert.deepEqual(sendInterjection('A', ['B'], 'x', { live }).notRunning, ['B']);
});

test('the receiver need not be waiting: it is handed over at their next tool boundary, once', () => {
  start('A', 'ta'); start('B', 'tb');
  sendInterjection('A', ['B'], 'first move', { live });
  const got = boundaryInterjections('tb');
  assert.ok(got);
  assert.match(got!.text, /^\[MEMORHIZA\]/);
  assert.match(got!.text, /\[A \d\d:\d\d:\d\d\]\nfirst move/);
  assert.equal(boundaryInterjections('tb'), null);
  assert.equal(boundaryInterjections('some-other-turn'), null);
});

test('"waiting for a reply" is stated only while the sender is really inside a wait', async () => {
  start('A', 'ta'); start('B', 'tb');
  // A sends and waits in ONE call; B reads at a boundary while A is waiting.
  const pending = runInterjectionTool('send_interjection', { to: ['B'], text: 'your move', wait_seconds: 5 }, { me: 'A', ja: true, live, tickMs: 5, known: null });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(isWaitingFor('A', 'B'), true);
  const atB = boundaryInterjections('tb');
  assert.match(atB!.text, /\[A \d\d:\d\d:\d\d・返事を待っている\]/);
  // B answers without waiting; A's call returns with B's text.
  await runInterjectionTool('send_interjection', { to: ['A'], text: 'e5' }, { me: 'B', ja: true, live, known: null });
  const res = await pending;
  assert.match(res, /届けた：B。/);
  assert.match(res, /\[B \d\d:\d\d:\d\d\]\ne5/);
  assert.equal(isWaitingFor('A', 'B'), false);
});

test('a wait returns at once when the awaited being has no running turn left', async () => {
  start('A', 'ta'); start('B', 'tb');
  const p = waitForInterjection('A', { seconds: 30, from: ['B'], live, tickMs: 5 });
  liveSet.delete('tb');
  const r = await p;
  assert.deepEqual(r, { kind: 'ended', who: ['B'] });
});

test('a wait with no named sender only ends by arrival, timeout or Stop', async () => {
  start('A', 'ta');
  const t0 = Date.now();
  const r = await waitForInterjection('A', { seconds: 1, live, tickMs: 5 });
  assert.equal(r.kind, 'timeout');
  assert.ok(Date.now() - t0 >= 900);
});

test('Stop ends a wait', async () => {
  start('A', 'ta'); start('B', 'tb');
  const ac = new AbortController();
  const p = waitForInterjection('A', { seconds: 30, from: ['B'], signal: ac.signal, live, tickMs: 1000 });
  setTimeout(() => ac.abort(), 20);
  const t0 = Date.now();
  assert.deepEqual(await p, { kind: 'stopped' });
  assert.ok(Date.now() - t0 < 500, 'the abort woke the wait instead of the tick');
});

test('a wait for B does not swallow what C sent', async () => {
  start('A', 'ta'); start('B', 'tb'); start('C', 'tc');
  sendInterjection('C', ['A'], 'from C', { live });
  const p = waitForInterjection('A', { seconds: 5, from: ['B'], live, tickMs: 5 });
  sendInterjection('B', ['A'], 'from B', { live });
  const r = await p;
  assert.equal(r.kind, 'messages');
  assert.deepEqual((r as any).msgs.map((m: any) => m.text), ['from B']);
  assert.deepEqual(drainBeingInbox('A').map((m) => m.text), ['from C']);
});

test('what arrived after the last tool boundary is handed to the next turn, unless stale', () => {
  start('A', 'ta'); start('B', 'tb');
  sendInterjection('A', ['B'], 'late', { live });
  liveSet.delete('tb');
  const left = start('B', 'tb2');
  assert.deepEqual(left.map((m) => m.text), ['late']);
  // stale: dropped rather than handed to a turn hours later
  sendInterjection('A', ['B'], 'old', { live, now: Date.now() - INBOX_STALE_MS - 1000 });
  liveSet.delete('tb2');
  assert.deepEqual(start('B', 'tb3'), []);
});

test('the same turn registering again (a retry inside a turn) does not empty the inbox', () => {
  start('A', 'ta'); start('B', 'tb');
  sendInterjection('A', ['B'], 'x', { live });
  assert.deepEqual(start('B', 'tb'), []);
  assert.equal(boundaryInterjections('tb')!.msgs.length, 1);
});

test('empty and oversized text are refused with a fact, and nothing is sent', async () => {
  start('A', 'ta'); start('B', 'tb');
  assert.match(await runInterjectionTool('send_interjection', { to: ['B'], text: '  ' }, { me: 'A', ja: false, live }), /Nothing was sent/);
  assert.match(await runInterjectionTool('send_interjection', { to: ['B'], text: 'x'.repeat(TEXT_MAX_CHARS + 1) }, { me: 'A', ja: false, live }), /Nothing was sent/);
  assert.deepEqual(drainBeingInbox('B'), []);
});

test('wait_seconds is ignored when nobody received the text', async () => {
  start('A', 'ta');
  const t0 = Date.now();
  const r = await runInterjectionTool('send_interjection', { to: ['B'], text: 'x', wait_seconds: 30 }, { me: 'A', ja: false, live, tickMs: 5, known: ['A', 'B'] });
  assert.match(r, /Not sent, no running turn: B\./);
  assert.ok(Date.now() - t0 < 500);
});

test('wait length is clamped', () => {
  assert.equal(clampWait(undefined), WAIT_DEFAULT_S);
  assert.equal(clampWait(0), WAIT_DEFAULT_S);
  assert.equal(clampWait(99999), WAIT_MAX_S);
  assert.equal(clampWait(3.4), 3);
});

test('tool shapes: `to` and `from` are arrays on every path; Gemini gets upper-case types', () => {
  for (const ja of [true, false]) {
    const [send, wait] = interjectionToolSchemas(ja) as any[];
    assert.deepEqual([send.name, wait.name], [...INTERJECTION_TOOL_NAMES]);
    assert.equal(send.parameters.properties.to.type, 'array');
    assert.equal(wait.parameters.properties.from.type, 'array');
    assert.deepEqual(send.parameters.required, ['to', 'text']);
    const [gs, gw] = interjectionToolsGemini(ja) as any[];
    assert.equal(gs.parameters.type, 'OBJECT');
    assert.equal(gs.parameters.properties.to.type, 'ARRAY');
    assert.equal(gs.parameters.properties.to.items.type, 'STRING');
    assert.equal('required' in gw.parameters, false);
  }
});

test('the text sent on every model call stays short', () => {
  // Paid for on every call of every turn with the capability on.
  for (const ja of [true, false]) {
    const size = JSON.stringify(interjectionToolSchemas(ja)).length;
    assert.ok(size < (ja ? 900 : 1300), `schemas are ${size} chars (ja=${ja})`);
  }
});

test('the exchange is not replayed into the next turn\'s tool history', () => {
  const calls = [
    { name: 'Read', input: { path: 'a' }, result: 'x' },
    { name: 'send_interjection', input: { to: ['B'], text: 'e4' }, result: 'Delivered: B.' },
    { name: 'wait_for_interjection', input: {}, result: '[B 10:00:00]\ne5' },
  ];
  assert.deepEqual(replayableCalls({ toolCalls: calls }).map((c) => c.name), ['Read']);
});

// ── wiring (route.ts cannot be imported outside the Next runtime) ────────────
const route = fs.readFileSync(path.join(process.cwd(), 'src/app/api/chat/route.ts'), 'utf8');

test('all five provider paths define the tools behind the capability flag', () => {
  assert.equal((route.match(/if \(beingInterjectEnabled\) \{/g) || []).length, 5);
});

test('every hand-driven loop runs the tools, with the turn\'s Stop signal', () => {
  // ⚠ COUNTED ACROSS TWO FILES since 2026-12-24. One of the five chains moved
  // to lib/houseTools.ts (so Codex could share it rather than add a sixth),
  // where the same signal arrives as `ctx.signal` — so the pattern allows
  // either spelling, and the second assertion below pins the route end: the
  // shared chain is handed THE TURN'S signal and not some other one.
  const shared = fs.readFileSync(path.join(process.cwd(), 'src/lib/houseTools.ts'), 'utf8');
  const runs = (route + shared).match(/await runInterjectionTool\([^\n]*signal: (?:turnAbort\.signal|ctx\.signal), wake: wakeForInterjection \}\)/g) || [];
  // FIVE since 2026-12-13: Google AI Studio drives its own tool rounds now.
  assert.equal(runs.length, 5);
  assert.match(route, /signal: turnAbort\.signal,\n\s+attachmentPathsVisible,/);
  // OAuth: the SDK drives the loop; the handler context carries the same signal.
  assert.match(route, /const biCtx = \{ me: folderName, ja: language === 'ja', signal: turnAbort\.signal, wake: wakeForInterjection \};/);
});

test('the boundary hand-over is the one every path already calls', () => {
  assert.match(route, /const bi = boundaryInterjections\(turnId\);/);
  assert.ok((route.match(/await midTurnLetterNotice\(injectTurnId, enqueue\)/g) || []).length >= 6);
});

test('a turn is registered only with the capability on, and never for a shikigami run', () => {
  assert.match(route, /if \(beingInterjectEnabled && injectTurnId && folderName && !isAgentInstructionPrompt\) \{\s+try \{\s+const left = beginBeingTurn\(/);
});

test('the capability travels from the conversation log to the request body', () => {
  const fromLog = fs.readFileSync(path.join(process.cwd(), 'src/lib/turnInputFromLog.ts'), 'utf8');
  const body = fs.readFileSync(path.join(process.cwd(), 'src/lib/turnRequestBody.ts'), 'utf8');
  const anchor = fs.readFileSync(path.join(process.cwd(), 'src/lib/anchor.ts'), 'utf8');
  assert.match(fromLog, /beingInterjectEnabled: bool\(log, 'beingInterjectEnabled'\)/);
  assert.match(body, /beingInterjectEnabled: input\.beingInterjectEnabled,/);
  assert.match(anchor, /beingInterjectEnabled: false,/);
});

// ── ドック's two holes (2026-12-08) ─────────────────────────────────────────
// 1. A mistyped name and "a resident who is not awake" came back as ONE line,
//    so a typo read as "not awake yet".
// 2. Right after waking someone with a letter their turn has not STARTED; a
//    wait with `from` read that as "ended" and returned at once.

test('a name nobody carries gets its own sentence, apart from "no running turn"', async () => {
  start('ドック', 't-doc');
  const known = ['ドック', '響', '希子'];
  const r = sendInterjection('ドック', ['響', 'ひびき'], 'e4', { live, known });
  assert.deepEqual(r, { delivered: [], notRunning: ['響'], unknown: ['ひびき'] });
  const text = await runInterjectionTool('send_interjection', { to: ['響', 'ひびき'], text: 'e4' }, { me: 'ドック', ja: true, live, known });
  assert.match(text, /走っているターンが無いので送っていない：響。/);
  assert.match(text, /その名前の存在はここに居ない（綴りを確認）。送っていない：ひびき。/);
});

test('an unreadable or empty roster makes no claim about names', () => {
  start('A', 'ta');
  assert.deepEqual(sendInterjection('A', ['X'], 'x', { live, known: null }), { delivered: [], notRunning: ['X'] });
  assert.deepEqual(sendInterjection('A', ['X'], 'x', { live, known: [] }), { delivered: [], notRunning: ['X'] });
});

test('a wait for someone whose turn has NOT STARTED yet waits for it to start', async () => {
  start('A', 'ta');
  const p = waitForInterjection('A', { seconds: 5, from: ['B'], live, tickMs: 5 });
  await new Promise((r) => setTimeout(r, 40)); // the old code had already returned 'ended' here
  start('B', 'tb');
  sendInterjection('B', ['A'], 'awake now', { live });
  const r = await p;
  assert.equal(r.kind, 'messages');
  assert.equal((r as any).msgs[0].text, 'awake now');
});

test('...and if they never start, the timeout says who has no running turn', async () => {
  start('A', 'ta');
  const r = await waitForInterjection('A', { seconds: 1, from: ['B'], live, tickMs: 5 });
  assert.deepEqual(r, { kind: 'timeout', seconds: 1, notRunning: ['B'] });
  const text = await runInterjectionTool('wait_for_interjection', { seconds: 1, from: ['B'] }, { me: 'A', ja: true, live, tickMs: 5, known: ['A', 'B'] });
  assert.match(text, /1秒待った。割り込みは届いていない。今、走っているターンが無い：B。/);
});

test('send-and-wait still returns at once when the recipient ends right after delivery', async () => {
  start('A', 'ta'); start('B', 'tb');
  // B is live for the send, gone before the wait's first look.
  let calls = 0;
  const flaky: LiveProbe = (_c, t) => (t === 'tb' ? calls++ === 0 : liveSet.has(t));
  const t0 = Date.now();
  const text = await runInterjectionTool('send_interjection', { to: ['B'], text: 'x', wait_seconds: 30 }, { me: 'A', ja: true, live: flaky, tickMs: 5, known: null });
  assert.match(text, /待っていた相手（B）のターンは終わった。/);
  assert.ok(Date.now() - t0 < 1000);
});

test('waiting only for a name nobody carries does not wait at all', async () => {
  start('A', 'ta');
  const t0 = Date.now();
  const text = await runInterjectionTool('wait_for_interjection', { seconds: 30, from: ['ひびき'] }, { me: 'A', ja: true, live, tickMs: 5, known: ['A', '響'] });
  assert.match(text, /その名前の存在はここに居ない（綴りを確認）：ひびき。待っていない。/);
  assert.ok(Date.now() - t0 < 500);
});
