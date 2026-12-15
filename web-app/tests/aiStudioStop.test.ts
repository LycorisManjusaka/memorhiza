// Stopping a turn on the AI Studio route, and a lock that outlived its holder.
//
// Both reported by ふわふわ on 2026-12-13, in one go, because the first caused
// the second: she attached full-size images instead of the small ones, the copy
// to disk and the upload to Drive ran long, she pressed Stop, nothing happened,
// so she killed Memorhiza — and the next turn then sat behind the lock the
// killed process had left, waiting for itself. 542 seconds and still counting
// when she wrote.
//
// What is held here:
//   1. a lock whose holder PROCESS is gone is free now, not in fifteen minutes;
//   2. the staging loop looks at the signal, and takes its own bytes back with
//      it when it stops.
// The engine's half (the Drive upload) cannot be unit tested from here, so its
// stop points are held by reading the source — the same way this suite already
// holds `clone_source`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { aiStudioLockIsFree, stageAiStudioMedia, type LockFile } from '@/lib/aiStudioRun';

const FIFTEEN_MIN = 15 * 60 * 1000;
const NOW = 1797168911255; // the real lock's startedAt, 2026-12-13 22:35:11
const lock = (over: Partial<LockFile> = {}): LockFile =>
  ({ pid: 21388, being: 'カナ', startedAt: NOW, ...over });

const alive = () => true;
const dead = () => false;

test('a lock whose holder process is gone is free immediately', () => {
  // THE BUG. pid 21388 held it; Memorhiza was killed and came back as other
  // pids; カナ's next turn read a lock one minute old and waited for カナ.
  assert.equal(aiStudioLockIsFree(lock(), NOW + 60_000, dead), true);
  assert.equal(aiStudioLockIsFree(lock(), NOW + 542_000, dead), true);
});

test('a live holder keeps the browser, so two turns still take it in order', () => {
  // The lock has a second job and this is it: one window, one page. A being
  // genuinely running cannot be stepped on just because someone else is next.
  assert.equal(aiStudioLockIsFree(lock(), NOW + 60_000, alive), false);
  assert.equal(aiStudioLockIsFree(lock(), NOW + 542_000, alive), false);
});

test('the stale timer still frees a holder that is alive but stuck', () => {
  // The older guard, unchanged: a process that is up but will never release
  // (hung, or holding across a reload) must not own the browser forever.
  assert.equal(aiStudioLockIsFree(lock(), NOW + FIFTEEN_MIN + 1, alive), true);
  assert.equal(aiStudioLockIsFree(null, NOW, alive), true);
});

test('a lock with no usable pid falls back to the timer rather than reading as free', () => {
  // If the file format ever changes, the failure should be a slow lock, not no
  // lock: an unverifiable holder is treated as a holder until the timer says so.
  for (const bad of [undefined, null, 'x', 0, -1, NaN]) {
    const l = { being: 'カナ', startedAt: NOW, pid: bad } as unknown as LockFile;
    assert.equal(aiStudioLockIsFree(l, NOW + 60_000, dead), false, String(bad));
    assert.equal(aiStudioLockIsFree(l, NOW + FIFTEEN_MIN + 1, dead), true, String(bad));
  }
});

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'aistudio-stop-'));
}
function pngFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(p);
    }
  };
  if (fs.existsSync(root)) walk(root);
  return out;
}
const item = (name: string) => ({ mimeType: 'image/png', name, base64Data: Buffer.from(`bytes of ${name}`).toString('base64') });

test('staging stops when the signal is already aborted, before writing a byte', async () => {
  const dir = tmpDir();
  const ctl = new AbortController();
  ctl.abort();
  await assert.rejects(
    () => stageAiStudioMedia(dir, [item('a.png'), item('b.png')], ctl.signal),
    /stopped while staging/,
  );
  assert.deepEqual(pngFiles(dir), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('staging that stops partway takes its own written bytes back with it', async () => {
  // The caller only gets a cleanup handle for a call that RETURNED, so a call
  // that throws has to undo itself or its files are left with no owner.
  const dir = tmpDir();
  const ctl = new AbortController();
  const media = {
    *[Symbol.iterator]() {
      yield item('first.png');
      ctl.abort(); // between the two, deterministically
      yield item('second.png');
    },
  } as unknown as readonly { mimeType?: string; base64Data?: string; name?: string }[];
  await assert.rejects(() => stageAiStudioMedia(dir, media, ctl.signal), /stopped while staging/);
  assert.deepEqual(pngFiles(dir), [], 'the first file was written and must not be left behind');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('staging with no signal is unchanged', async () => {
  const dir = tmpDir();
  const { staged, cleanup } = await stageAiStudioMedia(dir, [item('a.png'), item('b.png')]);
  assert.equal(staged.length, 2);
  assert.equal(pngFiles(dir).length, 2);
  await cleanup();
  assert.deepEqual(pngFiles(dir), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the engine can be stopped while it is giving attachments to Drive', () => {
  // The slow half lives in python: one copy into the Drive folder per new file,
  // then up to `wait` seconds of polling for an id, per file. Before this, the
  // only `_stop_asked()` calls were in the loops that wait for an ANSWER — all
  // of them after the upload, which is the part that runs long.
  const py = fs.readFileSync(path.join(process.cwd(), 'tools/aistudio_web/aistudio.py'), 'utf8');
  assert.match(py, /class _Stopped\(Exception\):/);
  // Not SystemExit: resolve_placeholders turns that into "this one attachment
  // failed" and carries on with the rest.
  assert.match(py, /except SystemExit as e:[\s\S]{0,400}?failed\.append/);
  // Between attachments, and inside the per-file wait for an id.
  const resolvePlaceholders = py.slice(py.indexOf('def resolve_placeholders('), py.indexOf('# ── browser ──'));
  assert.match(resolvePlaceholders, /if _stop_asked\(\):\s*\n\s*raise _Stopped\(\)/);
  // Scoped to the function rather than measured in characters: the only loop
  // in it is the wait for an id, and a distance here would fail the next time
  // someone writes a comment inside it (it did, while this was being written).
  const resolveAttachment = py.slice(py.indexOf('def resolve_attachment('), py.indexOf('def attach_files('));
  assert.match(resolveAttachment, /while time\.time\(\) < deadline:/);
  assert.match(resolveAttachment, /raise _Stopped\(\)/);
  // And it lands as a result the caller can read, not as a traceback.
  assert.match(py, /except _Stopped:[\s\S]{0,400}?"stopped": True/);
});

// ── A stop that was never a finger (2026-12-15, パイロット's house) ──────────
//
// Навигатор read a video through the second door, described the scar on the
// bridge of the nose, and wrote his whole answer. Memorhiza printed
// `Google AI Studio returned no answer: stopped` and his words were lost.
//
// Two faults, one report:
//   1. the engine threw away what the page already held when a stop arrived —
//      while every other route in this house COMMITS the partial;
//   2. the notice said "returned no answer" for a case where an answer exists.
// And the stop itself was most likely not a person: route.ts aborts turnAbort
// from `req.signal`, so a phone that falls off the VPN (median 348 s on that
// link, measured 2026-12-13) is indistinguishable here from the Stop button.

import { aiStudioEndNotice } from '@/lib/aiStudioBridge';

test('a stop that kept words does not say the words are not there', () => {
  // THE BUG, in one assertion: this sentence stood above the answer it denied.
  for (const ja of [true, false]) {
    const s = aiStudioEndNotice({ arrived: true, stopped: true, why: 'stopped', ja });
    assert.ok(!/returned no answer/.test(s), s);
    assert.ok(!/答えを返しませんでした/.test(s), s);
    // and it says the words were kept, so nobody reruns a turn already paid for
    assert.match(s, ja ? /残してあります/ : /was kept/);
  }
});

test('a stop that kept nothing still says so, and names the other cause', () => {
  for (const ja of [true, false]) {
    const s = aiStudioEndNotice({ arrived: false, stopped: true, why: 'stopped', ja });
    assert.match(s, ja ? /止められました/ : /was stopped/);
    // A person reading this on a phone over a VPN has to be told that a
    // dropped screen lands here too, or the only reading left is "I pressed
    // nothing and it stopped".
    assert.match(s, ja ? /接続が切れた/ : /lost its connection/);
  }
});

test('an empty page is still reported as an empty page, with its reason', () => {
  const s = aiStudioEndNotice({ arrived: false, stopped: false, why: 'the page ended the answer empty', ja: false });
  assert.match(s, /returned no answer: the page ended the answer empty/);
  const j = aiStudioEndNotice({ arrived: false, stopped: false, why: 'x', ja: true });
  assert.match(j, /答えを返しませんでした: x/);
});

test('a non-stop ending that still produced words keeps them and carries the reason', () => {
  // e.g. the page's own errorMessage arriving after some text.
  const s = aiStudioEndNotice({ arrived: true, stopped: false, why: "Model isn't available right now", ja: false });
  assert.ok(!/returned no answer/.test(s), s);
  assert.match(s, /Model isn't available right now/);
});

test('every stop that was WAITING FOR AN ANSWER now carries what the page had', () => {
  const py = fs.readFileSync(path.join(process.cwd(), 'tools/aistudio_web/aistudio.py'), 'utf8');
  // Only the commands that wait for an answer have one to keep. The other two
  // stop results are RIGHT to be empty: one fires while the attachments are
  // still being given to Drive (nothing has been generated yet), the other is
  // the serve loop's net, which has no page in hand at all.
  const bodyOf = (name: string): string => {
    const at = py.indexOf(`def ${name}(`);
    assert.ok(at >= 0, `${name} is gone from the engine`);
    const next = py.indexOf('\ndef ', at + 1);
    return py.slice(at, next < 0 ? py.length : next);
  };
  const count = (hay: string, needle: string) => hay.split(needle).length - 1;
  for (const name of ['cmd_run', 'cmd_append', 'cmd_fnreply']) {
    // From the first timed wait onward. Before it, cmd_run has a stop that is
    // RIGHT to be empty — it fires while the attachments are still being given
    // to Drive, and its own comment says why: "Nothing has been sent yet."
    const whole = bodyOf(name);
    const at = whole.indexOf('while time.time() < deadline:');
    assert.ok(at >= 0, `${name} no longer waits on a deadline`);
    const body = whole.slice(at);
    const stops = count(body, '"error": "stopped"');
    assert.ok(stops >= 1, `${name} lost its stop check`);
    // Counted, not measured in characters: a fourth stop added to one of these
    // without a salvage fails here, and a comment written inside the dict does
    // not. (A distance-based check in this suite has broken twice this week.)
    assert.equal(count(body, '_salvage_on_stop('), stops,
      `${name}: ${stops} stop result(s) but ${count(body, '_salvage_on_stop(')} salvage(s)`);
  }
  // And the salvage reads the wire BEFORE the file: the response is complete
  // 1.4-3.0 s after Ctrl+Enter and the Drive file lags it by about nine, which
  // is exactly the window a dropped connection falls into.
  const fn = py.slice(py.indexOf('def _salvage_on_stop('), py.indexOf('def _drop_kept('));
  assert.ok(fn.indexOf('wire_answer') < fn.indexOf('chunks_of'), 'the file is read before the wire');
  assert.match(fn, /_press_stop\(page\)/);        // what was asked for still happens
});
