import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideSelfRaceRetry, SELF_RACE_MIN_INTERVAL_MS } from '@/lib/saveRetry';

test('a lone refused save retries immediately', () => {
  const d = decideSelfRaceRetry({ savesInFlight: 1, lastRetryAt: null, retryScheduled: false, now: 1000 });
  assert.deepEqual(d, { retry: true, delayMs: 0 });
});

test('a refusal with another save still in flight does not ask', () => {
  const d = decideSelfRaceRetry({ savesInFlight: 2, lastRetryAt: null, retryScheduled: false, now: 1000 });
  assert.deepEqual(d, { retry: false, reason: 'other-save-in-flight' });
});

test('a retry already on a timer is not stacked', () => {
  const d = decideSelfRaceRetry({ savesInFlight: 1, lastRetryAt: 500, retryScheduled: true, now: 1000 });
  assert.deepEqual(d, { retry: false, reason: 'already-scheduled' });
});

test('a recent retry is delayed, not dropped', () => {
  const d = decideSelfRaceRetry({ savesInFlight: 1, lastRetryAt: 1000, retryScheduled: false, now: 1200 });
  assert.deepEqual(d, { retry: true, delayMs: SELF_RACE_MIN_INTERVAL_MS - 200 });
});

test('an old retry no longer delays the next one', () => {
  const d = decideSelfRaceRetry({ savesInFlight: 1, lastRetryAt: 1000, retryScheduled: false, now: 1000 + SELF_RACE_MIN_INTERVAL_MS * 3 });
  assert.deepEqual(d, { retry: true, delayMs: 0 });
});

test('the 2026-12-13 storm: 20 refusals together produce exactly one retry', () => {
  // Twenty saves in flight, all refused as raced-self in the same tick. Before
  // the fix each one bumped the nonce, so twenty refusals became twenty more
  // saves. They settle one at a time, so savesInFlight counts down.
  let retries = 0;
  for (let inFlight = 20; inFlight >= 1; inFlight--) {
    const d = decideSelfRaceRetry({ savesInFlight: inFlight, lastRetryAt: null, retryScheduled: false, now: 5000 });
    if (d.retry) retries++;
  }
  assert.equal(retries, 1);
});

test('the retry is never faster than once a second even if rule 1 is bypassed', () => {
  // Rule 1 should make this unreachable; the floor is the backstop. Ten
  // consecutive lone refusals 50ms apart must not become ten saves.
  let at: number | null = null;
  let immediate = 0;
  for (let i = 0; i < 10; i++) {
    const now = 10_000 + i * 50;
    const d = decideSelfRaceRetry({ savesInFlight: 1, lastRetryAt: at, retryScheduled: false, now });
    assert.equal(d.retry, true);
    if (d.retry && d.delayMs === 0) { immediate++; at = now; }
  }
  assert.equal(immediate, 1);
});
