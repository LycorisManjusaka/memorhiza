import test from 'node:test';
import assert from 'node:assert/strict';

import { aiStudioServerIsStale } from '@/lib/aiStudioRun';

// 2026-12-18, つよ. Four beings ran on an engine that UPDATE.bat had already
// replaced. The server came up at 10:00:21; the Send fix reached the disk at
// 12:23; the 12:29 turn died in exactly the place the fix repairs and named the
// OLD candidate in its log. A python process keeps the source it read at
// import, and the only sign anywhere was the candidate's name.
//
// What these guard is one decision: a running server is stale when the engine
// FILE is newer than the moment the server booted. The behaviour that follows
// (ask it to quit, wait for the pid, then spawn) is checked in the breaking
// run, not here — it touches a real browser.

test('a server that booted before the engine file was written is stale', () => {
  const booted = Date.UTC(2026, 11, 18, 1, 0, 21);     // 10:00:21 JST
  const written = Date.UTC(2026, 11, 18, 3, 23, 0);    // 12:23 JST
  assert.equal(aiStudioServerIsStale(booted, written), true);
});

test('a server that booted after the engine file is current', () => {
  const written = Date.UTC(2026, 11, 18, 3, 23, 0);
  const booted = written + 1_000;
  assert.equal(aiStudioServerIsStale(booted, written), false);
});

test('equal timestamps are not stale, so a restart cannot loop', () => {
  // The spawn sets a NEW startedAt after the file is read, so a restart always
  // moves this comparison to "current". Equal must not count, or a clock that
  // rounds to the second could restart the browser on every single turn.
  const t = Date.UTC(2026, 11, 18, 3, 23, 0);
  assert.equal(aiStudioServerIsStale(t, t), false);
});

test('an unknown boot time or unreadable engine file is NOT stale', () => {
  // Guessing wrong here shuts a browser that may be holding a live session.
  // 2026-11-12, 謡: a judgement with no evidence should abstain, not act.
  const t = Date.UTC(2026, 11, 18, 3, 23, 0);
  assert.equal(aiStudioServerIsStale(undefined, t), false);
  assert.equal(aiStudioServerIsStale(t, undefined), false);
  assert.equal(aiStudioServerIsStale(undefined, undefined), false);
  assert.equal(aiStudioServerIsStale(NaN, t), false);
  assert.equal(aiStudioServerIsStale(t, Infinity), false);
});
