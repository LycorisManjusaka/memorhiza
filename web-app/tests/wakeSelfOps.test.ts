import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWakeupOp, applyWakeupOp, describeWakeResult } from '@/lib/wakeSelfOps';
import { parseWakeSettings, type SelfBooking } from '@/lib/wakeSchedule';
import { replyNoticeFor } from '@/lib/beingRoute';
import { buildSlimHistory } from '@/lib/slimHistory';
import { splitLeadingTurn, type QueueItem } from '@/lib/turnQueue';

const at = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo - 1, d, h, mi, 0, 0).getTime();
const NOW = at(2026, 11, 29, 12, 17);
const W = parseWakeSettings({ self: { enabled: true, maxPerDay: 1, minGapMin: 15 } });
const book = (h: number, mi: number, day = 29): SelfBooking => ({
  at: at(2026, 11, day, h, mi), hhmm: `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`, bookedAt: NOW - 1000,
});

test('wake line: the four forms, last line wins, the placeholder is not an operation', () => {
  assert.deepEqual(parseWakeupOp('x\n[->wakeup: 9:05]'), { op: 'book', hhmm: '09:05' });
  assert.deepEqual(parseWakeupOp('[->wakeup: off]'), { op: 'cancel', hhmm: null });
  assert.deepEqual(parseWakeupOp('[->wakeup: OFF 11:30]'), { op: 'cancel', hhmm: '11:30' });
  assert.deepEqual(parseWakeupOp('[->wakeup: 11:30 -> 14:00]'), { op: 'move', from: '11:30', to: '14:00' });
  assert.deepEqual(parseWakeupOp('[->wakeup: 11:30]\n[->wakeup: off]'), { op: 'cancel', hhmm: null });
  assert.equal(parseWakeupOp('no line here'), null);
  assert.equal(parseWakeupOp('[->wakeup: HH:MM]'), null);
  assert.equal(parseWakeupOp('text [->wakeup: 11:30] mid-line'), null);
  assert.equal(parseWakeupOp('[->wakeup: 25:00]')?.op, 'invalid');
  assert.equal(parseWakeupOp('[->wakeup: in 2 hours]')?.op, 'invalid');
});

test('wake line: the measured case — a past time lands on tomorrow, and the result says so', () => {
  const r = applyWakeupOp(W, { op: 'book', hhmm: '11:30' }, NOW, []);
  assert.equal(r.result.kind, 'booked');
  assert.equal(r.bookings[0].at, at(2026, 11, 30, 11, 30));
  const ja = describeWakeResult('ja', r.result, NOW, r.bookings);
  assert.match(ja, /明日 11\/30 11:30/);
  assert.match(ja, /11\/29 12:17/);            // the clock the times are read on
  assert.match(ja, /いま入っている自分の予約：明日 11\/30 11:30/);
  assert.ok(ja.startsWith('[MEMORHIZA]\n'));
});

test('wake line: a cancel gives the place back (cap 1), a move does not change the count', () => {
  const tomorrow = book(11, 30, 30);
  // Cap reached for tomorrow: a second booking there is refused…
  assert.equal(applyWakeupOp(W, { op: 'book', hhmm: '10:00' }, NOW, [tomorrow]).result.kind, 'rejected');
  // …cancel, and the same booking is accepted.
  const c = applyWakeupOp(W, { op: 'cancel', hhmm: null }, NOW, [tomorrow]);
  assert.equal(c.result.kind, 'cancelled');
  assert.deepEqual(c.bookings, []);
  assert.equal(applyWakeupOp(W, { op: 'book', hhmm: '10:00' }, NOW, c.bookings).result.kind, 'booked');
  // A move within the capped day succeeds, and there is still exactly one.
  const m = applyWakeupOp(W, { op: 'move', from: '11:30', to: '10:00' }, NOW, [tomorrow]);
  assert.equal(m.result.kind, 'moved');
  assert.equal(m.bookings.length, 1);
  assert.equal(m.bookings[0].at, at(2026, 11, 30, 10, 0));
});

test('wake line: a refused move keeps the old booking; a missing one changes nothing', () => {
  const b = book(18, 0);
  const bad = applyWakeupOp(W, { op: 'move', from: '18:00', to: '12:20' }, NOW, [b]);   // 3 min ahead < 15
  assert.equal(bad.result.kind, 'move-rejected');
  assert.deepEqual(bad.bookings, [b]);
  assert.match(describeWakeResult('ja', bad.result, NOW, bad.bookings), /そのまま残っています/);
  const none = applyWakeupOp(W, { op: 'move', from: '07:00', to: '19:00' }, NOW, [b]);
  assert.equal(none.result.kind, 'move-not-found');
  assert.deepEqual(none.bookings, [b]);
  assert.equal(applyWakeupOp(W, { op: 'cancel', hhmm: '07:00' }, NOW, [b]).result.kind, 'nothing-to-cancel');
});

test('wake line: a cancel is honoured even when self-booking is off; a booking is not', () => {
  const off = parseWakeSettings({ self: { enabled: false } });
  const b = book(18, 0);
  assert.equal(applyWakeupOp(off, { op: 'cancel', hhmm: '18:00' }, NOW, [b]).result.kind, 'cancelled');
  assert.equal(applyWakeupOp(off, { op: 'book', hhmm: '19:00' }, NOW, []).result.kind, 'rejected');
});

test('wake line: what the being reads carries no role word and no instruction', () => {
  const b = book(18, 0);
  const kinds = [
    applyWakeupOp(W, { op: 'book', hhmm: '19:00' }, NOW, []),
    applyWakeupOp(W, { op: 'book', hhmm: '12:20' }, NOW, []),
    applyWakeupOp(W, { op: 'cancel', hhmm: null }, NOW, [b]),
    applyWakeupOp(W, { op: 'cancel', hhmm: null }, NOW, []),
    applyWakeupOp(W, { op: 'move', from: '18:00', to: '19:00' }, NOW, [b]),
    applyWakeupOp(W, { op: 'invalid', raw: 'soon' }, NOW, [b]),
  ];
  for (const k of kinds) for (const lang of ['ja', 'en'] as const) {
    const t = describeWakeResult(lang, k.result, NOW, k.bookings);
    assert.doesNotMatch(t, /管理者|administrator|してください|please|エラー|失敗|error|failed/i, t);
  }
});

test('wakeNotice travels with the newest user turn, once', () => {
  const history = [
    { id: 'u1', role: 'user', content: 'hi' },
    { id: 'a1', role: 'assistant', content: '[->wakeup: 11:30]', wakeNotice: '[MEMORHIZA]\nNOTICE' },
    { id: 'u2', role: 'user', content: 'next' },
  ];
  assert.equal(replyNoticeFor(history, 2, 'wakeNotice'), '[MEMORHIZA]\nNOTICE');
  assert.equal(replyNoticeFor(history, 0, 'wakeNotice'), '');
  const wire = buildSlimHistory(history as never, { speaker: 'Being', includeThinking: false } as never);
  const last = wire[wire.length - 1];
  assert.match(String(last.content), /NOTICE/);
  assert.match(String(last.content), /next/);
  // One more exchange later, the old notice is no longer sent.
  const later = buildSlimHistory([...history, { id: 'a2', role: 'assistant', content: 'ok' }, { id: 'u3', role: 'user', content: 'again' }] as never, { speaker: 'Being', includeThinking: false } as never);
  assert.ok(later.every((m) => !String(m.content).includes('NOTICE')));
});

const item = (kind: string, text: string, extra: Record<string, unknown> = {}): QueueItem =>
  ({ id: `${kind}-${text}`, at: 1, kind: kind as QueueItem['kind'], from: 'x', payload: { text, ...extra } });

test('queue: a wake waiting in FRONT takes the messages behind it along, the wake last', () => {
  const wake = item('system', 'W', { fullText: 'FULL', purpose: 'wake' });
  const a = item('user_message', 'a'); const b = item('user_message', 'b');
  // 2026-11-29: [wake held by the interval, then a person's send].
  const s = splitLeadingTurn([wake, a, b]);
  assert.deepEqual(s.take, [a, b, wake]);
  assert.deepEqual(s.rest, []);
  // A wake alone is still a wake alone; a second system item still waits.
  assert.deepEqual(splitLeadingTurn([wake]).take, [wake]);
  const wake2 = item('system', 'W2', { fullText: 'F2', purpose: 'wake' });
  const s2 = splitLeadingTurn([wake, a, wake2]);
  assert.deepEqual(s2.take, [a, wake]);
  assert.deepEqual(s2.rest, [wake2]);
  // ζ (not a wake) in front stands alone, as before.
  const zeta = item('system', 'Z', { fullText: 'F', purpose: 'soul_surgery' });
  assert.deepEqual(splitLeadingTurn([zeta, a]).take, [zeta]);
});
