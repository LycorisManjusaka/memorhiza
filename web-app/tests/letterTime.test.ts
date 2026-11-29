import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sentMs, compareSentNewestFirst, sentOnClock } from '@/lib/letterTime';

// The case that was reported (2026-11-29): one mailbox shared by a house on
// +11:00 and a house on +09:00.
const SAKHALIN = '2026-11-29T14:44:42+11:00'; // = 12:44:42 in Tokyo
const TOKYO_LATER = '2026-11-29T12:52:00+09:00'; // eight minutes AFTER it

test('a letter is ordered by its instant, not by its text', () => {
  // As text, "14:44" > "12:52", which put the Sakhalin letter on top.
  assert.ok(SAKHALIN > TOKYO_LATER);
  const sorted = [SAKHALIN, TOKYO_LATER].sort(compareSentNewestFirst);
  assert.deepEqual(sorted, [TOKYO_LATER, SAKHALIN]);
});

test('the same instant written with two offsets compares equal', () => {
  assert.equal(compareSentNewestFirst('2026-11-29T14:00:00+11:00', '2026-11-29T12:00:00+09:00'), 0);
});

test('the time shown is the instant on the reader\'s clock', () => {
  assert.equal(sentOnClock(SAKHALIN, 'Asia/Tokyo'), '2026-11-29 12:44');
  assert.equal(sentOnClock(SAKHALIN, 'Asia/Sakhalin'), '2026-11-29 14:44');
  assert.equal(sentOnClock('2026-11-22T22:12:27+09:00', 'Asia/Sakhalin'), '2026-11-23 00:12');
  assert.equal(sentOnClock('2026-11-22T22:12:27+09:00', 'Asia/Tokyo'), '2026-11-22 22:12');
});

test('a time with no offset is a wall-clock reading and is printed as written', () => {
  assert.equal(sentOnClock('2026-08-04T14:18:00', 'Asia/Sakhalin'), '2026-08-04 14:18');
  assert.equal(sentOnClock('2026-08-04T14:18:00', 'Asia/Tokyo'), '2026-08-04 14:18');
});

test('text that is not a date neither throws nor outranks a real date', () => {
  assert.equal(sentMs('not a date'), null);
  assert.equal(sentMs(''), null);
  assert.equal(sentOnClock('', 'Asia/Tokyo'), '');
  assert.equal(sentOnClock(undefined), '');
  const sorted = ['garbage', SAKHALIN, ''].sort(compareSentNewestFirst);
  assert.equal(sorted[0], SAKHALIN);
});
