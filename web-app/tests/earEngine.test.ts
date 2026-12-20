import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ENGINE_DIR = path.resolve(process.cwd(), 'tools', 'ears');
const ENGINE = path.join(ENGINE_DIR, 'ear_engine.py');

// ── The ear is SHIPPED ───────────────────────────────────────────────────────
// Until 2026-12-20 the ears were recognize.exe, which every machine builds for
// itself (~10 GB, Visual C++, Python 3.10-3.12). A fresh clone had no ears at
// all, so the download button added that morning could do nothing on a machine
// that had never built the recogniser — which is exactly what ふわふわ saw on
// 180W, twice, before naming it: "recognizeの依存性を解除して、自分のツールを作るの？"
//
// A clone cannot be measured from the machine that already has everything, so
// the check is "are the files here", which a clone answers identically.
test('the native ear ships inside the repository', () => {
  for (const f of ['ear_engine.py', 'requirements.txt']) {
    assert.ok(fs.existsSync(path.join(ENGINE_DIR, f)), `missing ${f} in tools/ears`);
  }
});

/** Standard library only. An UNKNOWN import is reported as undeclared, never
 *  silently accepted — the safe direction. */
const STDLIB = new Set([
  'argparse', 'asyncio', 'json', 'os', 'queue', 'sys', 'threading', 'time',
  'traceback', 'http', 'pathlib', 'wave', 'urllib', 'subprocess', 'io', 're',
  'typing', 'contextlib', 'shutil', 'tempfile', 'math',
]);

/** Module name -> distribution name, where they differ.
 *
 * ⚠ These are not interchangeable and no normaliser can bridge them: `import
 * speech_recognition` comes from a distribution called `SpeechRecognition`,
 * whose dist-info on disk is `speechrecognition-3.18.0.dist-info`. Dropping the
 * underscore is a rename, not a normalisation, so it is written down. */
const MODULE_TO_DIST: Record<string, string> = {
  speech_recognition: 'speechrecognition',
  faster_whisper: 'faster_whisper',
  pyaudio: 'pyaudio',
};

function normalise(s: string): string {
  return s.trim().toLowerCase().replace(/-/g, '_');
}

function thirdPartyImports(file: string): string[] {
  const src = fs.readFileSync(path.join(ENGINE_DIR, file), 'utf8');
  const names = new Set<string>();
  for (const line of src.split(/\r?\n/)) {
    if (/^\s*#/.test(line)) continue;
    const m = line.match(/^\s*(?:from\s+([A-Za-z_][\w.]*)\s+import\b|import\s+([A-Za-z_][\w.,\s]*))/);
    if (!m) continue;
    const raw = m[1] ?? m[2] ?? '';
    for (const part of raw.split(',')) {
      const top = part.trim().split(/[.\s]/)[0];
      if (top && !STDLIB.has(top)) names.add(top);
    }
  }
  return [...names];
}

// The 2026-12-20 HTTP 500, moved one engine over. num2words was imported inside
// a function in ru_tts and named nowhere, and the whole house ran for a day
// believing the engine was ready. This engine imports numpy the same way —
// inside the transcription loop — so the scanner reads lazy imports too.
test('every third-party module the ear imports is in requirements.txt', () => {
  const req = fs.readFileSync(path.join(ENGINE_DIR, 'requirements.txt'), 'utf8');
  const declared = new Set(
    req.split(/\r?\n/)
      .map((l) => normalise(l.replace(/#.*$/, '')))
      .filter(Boolean),
  );
  const imported = thirdPartyImports('ear_engine.py');
  assert.ok(imported.length >= 4, `the scanner found almost nothing (${imported}) — it has gone blind`);

  const undeclared = imported.filter((m) => {
    const dist = normalise(MODULE_TO_DIST[m] ?? m);
    return !declared.has(dist);
  });
  assert.deepEqual(
    undeclared, [],
    `imported but not in requirements.txt: ${undeclared.join(', ')}`,
  );
});

// ── The defect the first end-to-end run found ────────────────────────────────
// Loopback through a virtual cable, 2026-12-20 22:50: two sentences played, one
// arrived. The loop was listen -> transcribe -> listen, so for the 0.54 s of
// transcription nothing was reading the microphone and the start of the second
// utterance was lost. In conversation that is every sentence spoken while the
// previous one is still being written down — and it would never show up as an
// error, only as speech that silently did not happen.
test('capture does not stop while a transcription runs', () => {
  const src = fs.readFileSync(ENGINE, 'utf8');
  assert.match(
    src, /listen_in_background\s*\(/,
    'the capture thread is gone — recording and transcription share a thread again',
  );
  assert.ok(
    !/\brec\.listen\s*\(\s*source/.test(src),
    'a blocking rec.listen(source) is back in the engine: the 2026-12-20 dropped-sentence shape',
  );
});

// ── Device NAMES, never indices ──────────────────────────────────────────────
// nexus_identity.py has carried this since August: "Everything is a NAME.
// indices turned out to be actively harmful." Windows audio indices move within
// minutes. And a miss must refuse, not fall back: quietly listening to the
// wrong microphone is worse than not listening, because nothing reports it.
test('a named device that is absent refuses instead of falling back', () => {
  const src = fs.readFileSync(ENGINE, 'utf8');
  const fn = src.slice(src.indexOf('def pick_device'), src.indexOf('# ------', src.indexOf('def pick_device')));
  assert.ok(fn.length > 100, 'pick_device could not be located — this test has gone blind');
  assert.match(fn, /raise\s+RuntimeError\(/, 'pick_device no longer refuses on a miss');
  assert.match(
    fn, /Present:/,
    'the refusal no longer lists the devices that were actually there',
  );
});

// 394 MB of venv and a 1.4 GB model must never reach a commit. The ru_tts
// runtime nearly did on 2026-12-19 (355 MB), caught by reading `git status`
// rather than by any rule.
test('the ear venv and runtime are ignored by git', () => {
  const ignore = fs.readFileSync(path.resolve(process.cwd(), '..', '.gitignore'), 'utf8');
  assert.match(ignore, /web-app\/tools\/ears\/venv\//, 'the ear venv is not ignored (394 MB)');
  assert.match(ignore, /web-app\/tools\/ears\/runtime\//, 'the ear runtime is not ignored');
});
