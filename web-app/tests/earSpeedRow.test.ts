import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { earSpeedPollMs, cudaRestartDecision } from '@/lib/earSpeedRow';

/**
 * 2026-12-24 — the GPU/CPU row, second day.
 *
 * It shipped in Preferences in the morning and トカゲくん sent it back the same
 * afternoon with two sentences that are two different defects:
 *
 *   「オーディオセッションから起動してるのに、基本設定を見なければならない」
 *   「耳を実行してから、タブをリロードして基本設定をもう一度見る。
 *     新規ユーザーは、そこは絶対見つからない」
 *
 * The first is placement. The second is worse: the panel fetched once on mount,
 * so the answer a person read had been composed before the ear they had just
 * started existed, and the only route to the truth was a reload nobody would
 * guess at. A row can be correct and still unreachable.
 */

function componentCode(name: string): string {
  return fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', name), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
}

// ── Where it lives ───────────────────────────────────────────────────────────

test('the row is rendered beside the button that starts the ear', () => {
  const feature = componentCode('AudioFeaturePanel.tsx');
  assert.ok(/<EarSpeedRow\b/.test(feature),
    'the audio session must render the row — being two screens away from the ' +
    'control it describes is the defect this move exists for');

  const prefs = componentCode('EarsSetupPanel.tsx');
  assert.ok(!/<EarSpeedRow\b/.test(prefs) && !prefs.includes('earsSpeedRowVisible'),
    'Preferences must not render a second copy: two rows about one machine can ' +
    'disagree, and the one a person finds first would be the stale one');
});

test('the session hands the row a way to restart, and composes it from one path', () => {
  const modal = componentCode('AudioSessionModal.tsx');
  assert.ok(/onRestart=/.test(modal),
    'the row cannot restart anything the session does not hand it');

  // ⚠ Composed from featureAct rather than written again. A second
  // implementation of start/stop is how `Glob` ended up in five places.
  const restart = modal.match(/const featureRestart[\s\S]{0,320}?\n  \};/);
  assert.ok(restart, 'featureRestart must exist');
  assert.ok(restart[0].includes("featureAct('stopFeature')")
         && restart[0].includes("featureAct('startFeature'"),
    'restart must be stop-then-start through the one tested path');
  assert.ok(restart[0].indexOf("'stopFeature'") < restart[0].indexOf("'startFeature'"),
    'starting before stopping leaves the old process holding the port');
  assert.ok(restart[0].includes('keepLog'),
    'the second leg must keep the first leg\'s log, or a stop that failed is ' +
    'erased by the start that failed because of it');
});

test('the row re-asks when the ear is started or stopped from this panel', () => {
  const row = componentCode('EarSpeedRow.tsx');
  // The whole of トカゲくん's second sentence, in one dependency. Without
  // `running` here the first fetch is the only fetch, and it happens before
  // the ear exists.
  assert.ok(/void load\(\);\s*\}, \[load, running\]\)/.test(row),
    'the mount fetch must also fire when `running` flips');
});

// ── When to look again ───────────────────────────────────────────────────────

test('polling follows a window that closes, never a plain clock', () => {
  const booting = { model: 'cublas', phase: 'done', startedAt: 1 };

  // An ear that is up but has not answered yet: the engine returns 503 for
  // ~18 s while it loads the model, and 'unknown' in that window is a true
  // answer that must not be the last one.
  assert.equal(earSpeedPollMs(booting, true, 'unknown'), 3000);

  // Answered. Nothing will change on its own.
  assert.equal(earSpeedPollMs(booting, true, 'fast'), null);
  assert.equal(earSpeedPollMs(booting, true, 'slow-fixable'), null);

  // ⚠ No ear. 'unknown' here is permanent until somebody presses Start, and
  // that flips `running`, which re-fetches. Polling would be cost with no
  // reading.
  assert.equal(earSpeedPollMs(booting, false, 'unknown'), null);
  assert.equal(earSpeedPollMs(null, false, undefined), null);
});

test('an install is polled faster, and wins over a booting ear', () => {
  const running = { model: 'cublas', phase: 'running', startedAt: 1 };
  assert.equal(earSpeedPollMs(running, false, 'slow-fixable'), 2000);

  // Both true at once — the restart starts an ear while the job is settling.
  // pip's lines are the thing moving, so its cadence is the one to keep.
  assert.equal(earSpeedPollMs(running, true, 'unknown'), 2000);

  // A model download is somebody else's job; this row has nothing to add.
  assert.equal(earSpeedPollMs({ model: 'ja', phase: 'running' }, false, 'fast'), null);
});

// ── Whether to restart ───────────────────────────────────────────────────────

test('a finished install restarts a running ear exactly once', () => {
  const done = { model: 'cublas', phase: 'done', startedAt: 7 };

  const first = cudaRestartDecision(done, true, null);
  assert.deepEqual(first, { act: 'restart', claim: 7 });

  // ⚠ The second poll, two seconds later, sees the same `done`. Without the
  // claim this would restart the ear every two seconds, forever.
  assert.deepEqual(cudaRestartDecision(done, true, first.claim!), { act: 'none' });

  // A LATER install is a different one and gets its own restart.
  assert.deepEqual(
    cudaRestartDecision({ ...done, startedAt: 9 }, true, 7),
    { act: 'restart', claim: 9 });
});

test('an install that finished with no ear up claims its id anyway', () => {
  const done = { model: 'cublas', phase: 'done', startedAt: 7 };

  const d = cudaRestartDecision(done, false, null);
  assert.deepEqual(d, { act: 'idle', claim: 7 },
    'nothing to restart — and the next Start reads the DLLs by itself');

  // ⚠ The point of claiming it: an hour later somebody presses Start. That
  // must not be read as "the install just finished, restart the ear" — which
  // would stop the ear they just started, for no reason they could see.
  assert.deepEqual(cudaRestartDecision(done, true, 7), { act: 'none' });
});

test('nothing restarts for a job that is not a finished cuBLAS install', () => {
  for (const job of [
    null,
    undefined,
    { model: 'cublas', phase: 'running', startedAt: 1 },
    { model: 'cublas', phase: 'failed', startedAt: 1 },
    { model: 'ja', phase: 'done', startedAt: 1 },
  ]) {
    assert.deepEqual(cudaRestartDecision(job as any, true, null), { act: 'none' },
      `restarting a live microphone for ${JSON.stringify(job)} is unasked-for`);
  }
});

// ── The client-component rule ────────────────────────────────────────────────

test('the row\'s logic imports nothing, so a client component can reach it', () => {
  // ⚠ `AudioFeaturePanel` is `'use client'`, and a client component that
  // reaches a module pulling in `fs` or `path` is what broke the 3000 build on
  // 2026-12-18 — tsc passes and node --test passes, because tests run on the
  // Node side. The same reason audioOutputCollision.ts imports nothing.
  const lib = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'lib', 'earSpeedRow.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  const imports = [...lib.matchAll(/^\s*import\b[^\n]*/gm)].map(m => m[0].trim());
  assert.deepEqual(imports, [], `earSpeedRow.ts must import nothing: ${imports.join(' | ')}`);
});
