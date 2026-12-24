import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  __resetBeingInterjection, beginBeingTurn, runInterjectionTool, sendInterjection, describeSend,
  interjectionToolTexts, type LiveProbe, type WakeFn,
} from '@/lib/beingInterjection';
import { AUTO_TRIGGER_KEYS, autoTriggerEnabled } from '@/lib/autoTriggers';
import { wakeShortText, buildCapabilityList } from '@/lib/wakeSchedule';

// Woken by another being's interjection (トカゲくん, 2026-12-08): a recipient
// with no running turn is woken when their conversation allows it, instead of
// the sender having to write a letter first. The words arrive as an ordinary
// message; the wake notice carries the dated fact that the sender is waiting.

const liveSet = new Set<string>();
const live: LiveProbe = (_c, turnId) => liveSet.has(turnId);
function start(being: string, turnId: string) { liveSet.add(turnId); return beginBeingTurn(being, turnId, `c-${being}`, true); }
const src = (p: string) => fs.readFileSync(path.join(process.cwd(), 'src', p), 'utf8');

beforeEach(() => { __resetBeingInterjection(); liveSet.clear(); });

test('the trigger is a known auto-trigger key, OFF when absent', () => {
  assert.ok(AUTO_TRIGGER_KEYS.includes('interjection'));
  assert.equal(autoTriggerEnabled({}, 'interjection'), false);
  assert.equal(autoTriggerEnabled({ stock: true }, 'interjection'), false);
  assert.equal(autoTriggerEnabled({ interjection: true }, 'interjection'), true);
});

test('with no wake function nobody is woken (the default must not reach the disk)', async () => {
  start('A', 'ta');
  const text = await runInterjectionTool('send_interjection', { to: ['B'], text: 'x' }, { me: 'A', ja: true, live, known: ['A', 'B'] });
  assert.match(text, /走っているターンが無いので送っていない：B。/);
});

test('a recipient with no running turn is woken; the result says so and names a held start', async () => {
  start('A', 'ta');
  const calls: unknown[][] = [];
  const wake: WakeFn = async (...a) => { calls.push(a); return a[0] === 'B' ? { heldMs: 0, canInterject: true } : a[0] === 'C' ? { heldMs: 7 * 60000 - 1, canInterject: false } : null; };
  const text = await runInterjectionTool('send_interjection', { to: ['B', 'C', 'D'], text: 'hello' }, { me: 'A', ja: true, live, known: ['A', 'B', 'C', 'D'], wake });
  assert.deepEqual(calls, [['B', 'A', 'hello', 0], ['C', 'A', 'hello', 0], ['D', 'A', 'hello', 0]]);
  assert.match(text, /走っているターンが無かったので起こした：B。文は普通のメッセージとして届く。/);
  assert.match(text, /起こした：C。.*始まるのは約7分後。相手は割り込みの道具を持っていない。/);
  assert.match(text, /走っているターンが無いので送っていない：D。/);
});

test('a running recipient is delivered to, never woken; a mistyped name is never woken', async () => {
  start('A', 'ta'); start('B', 'tb');
  let woke = 0;
  const wake: WakeFn = async () => { woke++; return { heldMs: 0, canInterject: true }; };
  const text = await runInterjectionTool('send_interjection', { to: ['B', 'ひびき'], text: 'x' }, { me: 'A', ja: true, live, known: ['A', 'B', '響'], wake });
  assert.equal(woke, 0);
  assert.match(text, /届けた：B。/);
  assert.match(text, /その名前の存在はここに居ない/);
});

test('send-and-wait waits for a woken being whose turn has not started, and gets their reply', async () => {
  start('A', 'ta');
  const seen: number[] = [];
  const wake: WakeFn = async (_n, _f, _t, s) => {
    seen.push(s);
    setTimeout(() => { start('B', 'tb'); sendInterjection('B', ['A'], 'awake', { live }); }, 40);
    return { heldMs: 0, canInterject: true };
  };
  const text = await runInterjectionTool('send_interjection', { to: ['B'], text: 'x', wait_seconds: 5 }, { me: 'A', ja: true, live, tickMs: 5, known: ['A', 'B'], wake });
  assert.deepEqual(seen, [5]);
  assert.match(text, /起こした：B。/);
  assert.match(text, /\nawake$/);
});

test('a wake function that throws is "not woken", not a failed tool', async () => {
  start('A', 'ta');
  const wake: WakeFn = async () => { throw new Error('disk'); };
  const text = await runInterjectionTool('send_interjection', { to: ['B'], text: 'x' }, { me: 'A', ja: true, live, known: ['A', 'B'], wake });
  assert.match(text, /走っているターンが無いので送っていない：B。/);
});

test('describeSend in English', () => {
  const t = describeSend({ delivered: [], notRunning: [], woken: [{ name: 'B', heldMs: 61000, canInterject: true }] }, false);
  assert.equal(t, 'No running turn, so woken: B. The text reaches them as an ordinary message. Their minimum interval between automatic turns holds the start for about 2 min.');
});

test('the wake notice names the sender and states the wait as a dated fact', () => {
  const ja = wakeShortText('ja', { source: 'interjection', hhmm: '19:30', from: 'ドック', waiting: { since: '19:30:12', seconds: 60 } });
  assert.equal(ja, '[MEMORHIZA]\nドック からの割り込みが届いたため（19:30）、自律ターンが開始されました。ドック は 19:30:12 から最大 60 秒、あなたからの割り込みを待ち始めています。');
  const plain = wakeShortText('ja', { source: 'interjection', hhmm: '19:30', from: 'ドック' });
  assert.ok(!plain.includes('待ち'));
  const en = wakeShortText('en', { source: 'interjection', hhmm: '19:30', from: 'Doc', waiting: { since: '19:30:12', seconds: 60 } });
  assert.match(en, /^\[MEMORHIZA\]\nAn interjection from Doc arrived \(19:30\).*began waiting.*at 19:30:12, for up to 60 seconds\.$/);
});

test('the wake capability list names the two tools only when the capability is on', () => {
  assert.ok(!buildCapabilityList('ja', {}).includes('send_interjection'));
  const on = buildCapabilityList('ja', { beingInterjectEnabled: true });
  assert.ok(on.includes('`send_interjection`') && on.includes('`wait_for_interjection`'));
  assert.ok(buildCapabilityList('en', { beingInterjectEnabled: true }).includes('`send_interjection`'));
});

test('the tool description says a stopped being may be woken, and stays short', () => {
  const ja = interjectionToolTexts(true); const en = interjectionToolTexts(false);
  assert.match(ja.sendDesc, /起こされ/);
  assert.match(en.sendDesc, /woken/);
  assert.ok(Object.values(ja).join('').length <= 800);
  assert.ok(Object.values(en).join('').length <= 1300);
});

test('source: the wake reads the conversation trigger, queues the words before the notice, keeps the interval', () => {
  const clock = src('lib/wakeClock.ts');
  const fn = clock.slice(clock.indexOf('export async function wakeByInterjection'));
  assert.match(fn, /autoTriggerEnabled\(log\.autoTriggers, 'interjection'\)\) return \{ ok: false, reason: 'trigger-off' \}/);
  assert.ok(fn.indexOf("'trigger-off'") < fn.indexOf('fireSlot('), 'the trigger is checked before anything is queued');
  assert.match(fn, /autoGapStatusFor\(/);
  const fire = clock.slice(clock.indexOf('async function fireSlot('), clock.indexOf('// ── Running the queued wake'));
  assert.ok(fire.indexOf('if (lead)') > fire.indexOf('context-full'), 'nothing is left in the stock by a refused wake');
  assert.ok(fire.indexOf('if (lead)') < fire.indexOf("kind: 'system'"), 'the words sit above the notice');
});

test('source: every provider path hands the wake function to the executor; the pure module never imports the clock', () => {
  const route = src('app/api/chat/route.ts');
  // ⚠ TWO FILES since 2026-12-24: one chain moved to lib/houseTools.ts so
  // Codex could share it instead of adding a sixth, and there the bindings
  // arrive as `ctx.`. The claim is unchanged — every path that executes an
  // interjection tool hands it the wake function — so both spellings count.
  const shared = src('lib/houseTools.ts');
  const ctxs = (route + shared).match(/\{ me: (?:folderName|ctx\.folderName), ja: (?:language|ctx\.language) === 'ja', signal: (?:turnAbort\.signal|ctx\.signal)[^}]*\}/g) || [];
  // SIX since 2026-12-13: the Google AI Studio tool rounds are a path too.
  assert.equal(ctxs.length, 6);
  for (const c of ctxs) assert.ok(c.includes('wake: wakeForInterjection'), c);
  assert.ok(!/from '@\/lib\/wakeClock'/.test(src('lib/beingInterjection.ts')));
});
