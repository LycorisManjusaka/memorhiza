// "3/27 · ~2 min left" under the busy row, for a turn whose message carries
// hundreds of attachments.
//
// Asked for by トカゲくん 2026-12-16 after パイロット家 sat through one of these
// with nothing on screen but the bouncing dots, and by つよ in the same hour.
//
// WHAT IS HELD HERE, and why each one can fail:
//   1. the estimate is MEASURED, not a constant — the same count with a
//      different elapsed time gives a different answer (a hard-coded "~7 min"
//      like the compaction chip would pass a count test and fail this one);
//   2. no estimate before one file is done (nothing to extrapolate from);
//   3. the estimate FALLS as files land, so the row never reads as stuck;
//   4. the engine's line and the engine's file are read by ONE parser, so the
//      one-shot path and the server path cannot disagree about the numbers;
//   5. both run paths and the loop that emits it are still wired (source
//      checks: the engine half cannot be unit-tested from here, same as
//      aiStudioStop.test.ts holds its stop points by reading the source).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { attachEtaSeconds, formatAttachDetail, parseProgressLine } from '@/lib/attachProgress';

const SRC = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

test('the estimate comes from this run, not from a constant', () => {
  // Same 3/27. Ten times the elapsed time has to give ten times the estimate —
  // this is the assertion a fixed string cannot pass.
  const fast = attachEtaSeconds({ done: 3, total: 27, elapsedMs: 3_000 });
  const slow = attachEtaSeconds({ done: 3, total: 27, elapsedMs: 30_000 });
  assert.equal(fast, 24);   // 1 s/file * 24 left
  assert.equal(slow, 240);  // 10 s/file * 24 left
  assert.equal(slow, fast! * 10);
});

test('no estimate until one file is done, and none when the stage is over', () => {
  assert.equal(attachEtaSeconds({ done: 0, total: 27, elapsedMs: 9_000 }), null);
  assert.equal(attachEtaSeconds({ done: 27, total: 27, elapsedMs: 9_000 }), null);
  assert.equal(attachEtaSeconds({ done: 3, total: 0, elapsedMs: 9_000 }), null);
  // A clock that went backwards says nothing rather than something wrong.
  assert.equal(attachEtaSeconds({ done: 3, total: 27, elapsedMs: -5 }), null);
});

test('the estimate falls as files land at a steady rate', () => {
  // 2 s/file throughout: the remaining count is what shrinks.
  const at = (done: number) => attachEtaSeconds({ done, total: 10, elapsedMs: done * 2_000 })!;
  const seen = [at(1), at(3), at(5), at(9)];
  assert.deepEqual(seen, [18, 14, 10, 2]);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] < seen[i - 1], `${seen[i]} < ${seen[i - 1]}`);
});

test('the count is always shown; the estimate joins it once it is earned', () => {
  assert.equal(formatAttachDetail({ done: 0, total: 27, elapsedMs: 100 }, true), '0/27');
  assert.equal(formatAttachDetail({ done: 0, total: 27, elapsedMs: 100 }, false), '0/27');
  assert.equal(formatAttachDetail({ done: 3, total: 27, elapsedMs: 30_000 }, true), '3/27 · 残り約4分');
  assert.equal(formatAttachDetail({ done: 3, total: 27, elapsedMs: 30_000 }, false), '3/27 · ~4 min left');
  // Under 90 s it counts in seconds, coarsely — a per-second countdown invites
  // reading it as a promise.
  assert.equal(formatAttachDetail({ done: 8, total: 10, elapsedMs: 8_000 }, true), '8/10 · 残り約5秒');
  assert.equal(formatAttachDetail({ done: 5, total: 10, elapsedMs: 30_000 }, false), '5/10 · ~30s left');
  // Nothing to say when the message carries nothing.
  assert.equal(formatAttachDetail({ done: 0, total: 0, elapsedMs: 100 }, true), null);
});

test('one parser for the engine line, so the two run paths cannot disagree', () => {
  assert.deepEqual(parseProgressLine('[progress] attach 3/27'), { what: 'attach', done: 3, total: 27 });
  assert.deepEqual(parseProgressLine('  [progress] attach 0/272  '), { what: 'attach', done: 0, total: 272 });
  // Anything else is a log line and belongs in the log.
  assert.equal(parseProgressLine('[attach] uploaded 12-1.jpg (948585 bytes)'), null);
  assert.equal(parseProgressLine('[progress] attach 3'), null);
  assert.equal(parseProgressLine('[progress] attach 3/0'), null);
  assert.equal(parseProgressLine(''), null);
});

test('the engine reports the stage, counts failures as progress, and cleans up', () => {
  const py = SRC('tools/aistudio_web/aistudio.py');
  // The loop that can run for minutes is resolve_placeholders; the count is
  // taken before it so the row can start at 0/N.
  const loop = py.slice(py.indexOf('def resolve_placeholders'), py.indexOf('# ── browser ──'));
  assert.ok(/total\s*=\s*sum\(/.test(loop), 'resolve_placeholders counts the placeholders up front');
  assert.ok(/progress\("attach",\s*0,\s*total\)/.test(loop), 'it reports 0/N before the first file');
  assert.ok(/progress\("attach",\s*done\s*\+\s*len\(failed\),\s*total\)/.test(loop),
    'a failed attachment still advances the counter');
  // The function prints for the one-shot reader AND writes for the server one.
  const fn = py.slice(py.indexOf('def progress('), py.indexOf('class _NoStop'));
  assert.ok(/print\(f"\[progress\]/.test(fn), 'progress() prints the line the one-shot path reads');
  assert.ok(/progress_path/.test(fn) && /os\.replace/.test(fn), 'progress() writes the file the server path reads');
  // A CALL, not a mention: this very function explains in prose why it does not
  // call out(), and that sentence matched a bare /out\(/ on the first run. A
  // call to out() in python starts its own statement.
  assert.ok(!/^\s*out\(/m.test(fn), 'progress() does NOT go through out(): 272 files would be 272 log lines');
  // A stale prog_ file would be read as the new request's progress.
  assert.ok(/"prog_"/.test(py) || /prog_\{rid\}/.test(py), 'the server removes the progress file with the request');
  assert.ok(/startswith\(\("req_", "res_", "stop_", "prog_"\)\)/.test(py),
    'and sweeps leftovers at startup');
});

test('both run paths carry the callback, and the route turns it into the row', () => {
  const run = SRC('src/lib/aiStudioRun.ts');
  assert.ok(/function spawnTool\(\s*\n?\s*dataDir: string, argv: string\[\], signal\?: AbortSignal, onProgress\?: EngineProgress/.test(run),
    'the one-shot path takes the callback');
  assert.ok(/parseProgressLine\(l\)/.test(run), 'and reads it off stdout');
  assert.ok(/prog_\$\{rid\}\.json/.test(run), 'the server path reads the progress file');
  assert.ok(/if \(!srv\) return spawnTool\(dataDir, argv, signal, onProgress\)/.test(run),
    'runEngine hands it to whichever path it picks');
  assert.ok(/opts\.signal, opts\.onProgress\)/.test(run), 'runAiStudioOnce passes it to the engine');

  const route = SRC('src/app/api/chat/route.ts');
  assert.ok(/name: 'attach_media'/.test(route), 'the route emits the row');
  assert.ok(/formatAttachDetail\(/.test(route), 'with the measured detail');
  // And lets go of the row afterwards: the wait that follows is the model's.
  const after = route.slice(route.indexOf("name: 'attach_media'"));
  assert.ok(/tool_activity', tool: null, name: null/.test(after.slice(0, 1200)),
    'the row is cleared when the stage ends');
});

test('the action phrase exists in both languages, in each one\'s own shape', () => {
  const i18n = SRC('src/lib/i18n.tsx');
  // English is a bare infinitive (it renders after "to"); Japanese is て-form
  // (it renders before 「います」). Same rule the rest of the dictionary follows.
  assert.ok(/'chat\.toolAction\.attach_media': 'hand the attachments to Google Drive'/.test(i18n));
  assert.ok(/'chat\.toolAction\.attach_media': '添付を Google ドライブへ渡して'/.test(i18n));
});
