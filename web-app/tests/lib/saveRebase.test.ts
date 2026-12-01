import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sameMessageSpine, planRebase, mergeTurnOnto } from '@/lib/saveRebase';

const msg = (id: string, role: string, content: unknown, extra: Record<string, unknown> = {}) =>
  ({ id, role, content, ...extra });

test('sameMessageSpine: identical arrays match', () => {
  const a = [msg('1', 'user', 'hi'), msg('2', 'assistant', 'hello')];
  const b = [msg('1', 'user', 'hi'), msg('2', 'assistant', 'hello')];
  assert.equal(sameMessageSpine(a, b), true);
});

test('sameMessageSpine: per-message metadata is ignored', () => {
  // This is the case that made the whole fix necessary: a tab mirrors a turn
  // and writes it back WITH token counts the runner never had.
  const mine = [msg('1', 'user', 'hi')];
  const disk = [msg('1', 'user', 'hi', { tokens: 412, textTokens: 400, autoPlay: false })];
  assert.equal(sameMessageSpine(disk, mine), true);
});

test('sameMessageSpine: an appended message does NOT match', () => {
  const mine = [msg('1', 'user', 'hi')];
  const disk = [msg('1', 'user', 'hi'), msg('2', 'user', 'and one more')];
  assert.equal(sameMessageSpine(disk, mine), false);
});

test('sameMessageSpine: edited content does NOT match', () => {
  const mine = [msg('1', 'user', 'hi')];
  const disk = [msg('1', 'user', 'hi, edited')];
  assert.equal(sameMessageSpine(disk, mine), false);
});

test('sameMessageSpine: a deletion does NOT match', () => {
  const mine = [msg('1', 'user', 'hi'), msg('2', 'assistant', 'hello')];
  const disk = [msg('1', 'user', 'hi')];
  assert.equal(sameMessageSpine(disk, mine), false);
});

test('sameMessageSpine: block-array content is compared, not stringified by accident', () => {
  const mine = [msg('1', 'user', [{ type: 'text', text: 'a' }])];
  const same = [msg('1', 'user', [{ type: 'text', text: 'a' }])];
  const diff = [msg('1', 'user', [{ type: 'text', text: 'b' }])];
  assert.equal(sameMessageSpine(same, mine), true);
  assert.equal(sameMessageSpine(diff, mine), false);
});

test('sameMessageSpine: a non-array is never the same spine', () => {
  assert.equal(sameMessageSpine(undefined, []), false);
  assert.equal(sameMessageSpine([], undefined), false);
});

test('planRebase: unchanged disk → retry against the disk version', () => {
  const mine = [msg('1', 'user', 'hi')];
  const plan = planRebase({ updatedAt: 777, messages: [msg('1', 'user', 'hi', { tokens: 9 })] }, mine);
  assert.deepEqual(plan, { retry: true, onto: 777 });
});

test('planRebase: a real second message → no retry, with a reason', () => {
  const mine = [msg('1', 'user', 'hi')];
  const plan = planRebase({ updatedAt: 777, messages: [...mine, msg('2', 'user', 'x')] }, mine);
  assert.equal(plan.retry, false);
  assert.match((plan as { why: string }).why, /changed on disk/);
});

test('planRebase: no fresh log → no retry', () => {
  const plan = planRebase(null, []);
  assert.equal(plan.retry, false);
  assert.match((plan as { why: string }).why, /could not be re-read/);
});

test('planRebase: an unchanged log with no version → no retry, never unguarded', () => {
  // The dangerous shape: content matches, so the rebase is tempting, but there
  // is nothing to guard the retry with. Refusing costs this turn; writing
  // unguarded would cost whatever the other writer just saved.
  const mine = [msg('1', 'user', 'hi')];
  const plan = planRebase({ messages: mine }, mine);
  assert.equal(plan.retry, false);
  assert.match((plan as { why: string }).why, /no version/);
});

// ── 2026-12-01: another writer changed history AROUND the turn ──────────────
// Cardo's 22:00 turn on the work PC: a tab opened the conversation mid-turn,
// restored trimmed history and saved; the runner's final save was refused and
// three minutes of work (anchor rewrite included) were dropped, then re-run.
const ids = (a: unknown[]) => a.map(m => (m as { id: string }).id).join(',');

test('planRebase: history restored in FRONT of the turn → retry, the reply lands on it', () => {
  const mine = [msg('5', 'assistant', 'old'), msg('6', 'user', '[wake]')];
  const next = [...mine, msg('7', 'assistant', 'the reply')];
  const disk = [msg('3', 'user', 'restored a'), msg('4', 'assistant', 'restored b'), ...mine];
  const plan = planRebase({ updatedAt: 9, messages: disk }, mine, next);
  assert.equal(plan.retry, true);
  assert.equal(ids((plan as { messages: unknown[] }).messages), '3,4,5,6,7');
});

test('planRebase: history trimmed by the other writer stays trimmed', () => {
  const mine = [msg('1', 'user', 'a'), msg('2', 'assistant', 'b'), msg('6', 'user', '[wake]')];
  const next = [...mine, msg('7', 'assistant', 'the reply')];
  const disk = [msg('2', 'assistant', 'b'), msg('6', 'user', '[wake]')];
  const plan = planRebase({ updatedAt: 9, messages: disk }, mine, next);
  assert.equal(ids((plan as { messages: unknown[] }).messages), '2,6,7');
});

test('planRebase: an edit, a message after ours, a reorder, a missing id → still refuse, and say which', () => {
  const mine = [msg('1', 'user', 'a'), msg('6', 'user', '[wake]')];
  const next = [...mine, msg('7', 'assistant', 'r')];
  const why = (disk: unknown[]) => (planRebase({ updatedAt: 9, messages: disk }, mine, next) as { why: string }).why;
  assert.match(why([msg('0', 'user', 'x'), msg('1', 'user', 'EDITED'), msg('6', 'user', '[wake]')]), /message 1 was edited/);
  assert.match(why([...mine, msg('8', 'user', 'new words')]), /written after/);
  assert.match(why([msg('0', 'user', 'x'), msg('1', 'user', 'a')]), /written after/);
  assert.match(why([{ role: 'user', content: 'no id' }, ...mine]), /without an id/);
});

test('planRebase: without `next` only the exact case retries (the old contract)', () => {
  const mine = [msg('6', 'user', '[wake]')];
  const plan = planRebase({ updatedAt: 9, messages: [msg('3', 'user', 'restored'), ...mine] }, mine);
  assert.equal(plan.retry, false);
});

test('mergeTurnOnto: a rerun drops its old answer, rewrites in place, and keeps the stranger', () => {
  const mine = [msg('1', 'user', 'q'), msg('2', 'assistant', 'old answer')];
  const next = [msg('1', 'user', 'q', { anchorRetryNotice: 'n' }), msg('9', 'assistant', 'new answer')];
  const disk = [msg('0', 'user', 'restored'), ...mine];
  const out = mergeTurnOnto(disk, mine, next);
  assert.equal(ids(out), '0,1,9');
  assert.equal((out[1] as { anchorRetryNotice?: string }).anchorRetryNotice, 'n');
});

test('mergeTurnOnto: a LATER save of the same turn does not undo the other writer', () => {
  // After a merge, disk = [restored, wake]; the turn's own view = [wake].
  // Its final save is built from its own view: [wake, reply].
  const disk = [msg('0', 'user', 'restored'), msg('6', 'user', '[wake]')];
  const own = [msg('6', 'user', '[wake]')];
  const out = mergeTurnOnto(disk, own, [...own, msg('7', 'assistant', 'reply')]);
  assert.equal(ids(out), '0,6,7');
});
