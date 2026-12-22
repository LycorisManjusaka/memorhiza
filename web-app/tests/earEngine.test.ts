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
  // ⚠ Standard library up to 3.12 and REMOVED in 3.13 — but not a new
  // constraint and not something to pin here, because SpeechRecognition's own
  // metadata already carries `audioop-lts; python_version >= "3.13"` (read off
  // this venv's dist-info, 2026-12-21). pip resolves it on a 3.13 machine
  // before the engine ever imports it. The venv measured here is 3.10.11.
  'audioop',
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
  // ⚠ The NAME only. A requirement line may carry an environment marker or a
  // version specifier — `PyAudioWPatch; sys_platform == "win32"` is in there
  // because the loopback capture is Windows-only — and comparing whole lines
  // made this test fail on 2026-12-22 for a package that was correctly
  // declared. It would have done the same to the first pinned version.
  const declared = new Set(
    req.split(/\r?\n/)
      .map((l) => l.replace(/#.*$/, '').split(';')[0])
      .map((l) => l.split(/[<>=!~[]/)[0])
      .map((l) => normalise(l))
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

// ── The level meter ─────────────────────────────────────────────────────────
// ふわふわ asked for it on 2026-12-21, having had it from recognize.exe: "can
// you make that magic where the console shows the volume from the microphone
// level instantly?" Measured working the same evening through the virtual
// cable: 157 reads, rms tracking speech from 0 to 8957.
//
// Everything below guards the same thing from different sides — that a volume
// DISPLAY can never cost the engine its actual job.
test('the meter tees the microphone read and hands the bytes back untouched', () => {
  const src = fs.readFileSync(ENGINE, 'utf8');
  const fn = src.slice(src.indexOf('def install_meter'));
  const body = fn.slice(0, fn.indexOf('\n\n\n') + 1 || fn.length);
  assert.ok(body.includes('original(self, size)'),
    'install_meter no longer calls the original read — it is replacing capture, not watching it');
  assert.match(body, /return data/,
    'the wrapped read must return the real bytes; anything else changes what is transcribed');

  // The feed is advisory. An exception while computing a number for the screen
  // must not reach the capture thread.
  const feedLine = body.indexOf('METER.feed');
  assert.ok(feedLine > 0, 'the tee is gone');
  assert.match(body.slice(body.indexOf('def read'), feedLine + 200), /try:[\s\S]*except Exception/,
    'the level computation is not guarded: a display error would break capture');

  // And no second audio stream. A parallel capture would cost a device handle
  // and measure something adjacent to what the recogniser decides on.
  assert.ok(!/PyAudio\(\)/.test(body),
    'the meter opened its own audio stream instead of reading the recogniser\'s');
});

test('a meter that cannot attach is logged, never raised', () => {
  const src = fs.readFileSync(ENGINE, 'utf8');
  const fn = src.slice(src.indexOf('def install_meter'));
  const body = fn.slice(0, fn.indexOf('\nMETER') + 1 || fn.length);
  assert.match(body, /except Exception[\s\S]*return False/,
    'install_meter can now raise: SpeechRecognition moving its internals would ' +
    'trade the whole job for an ornament');
});

test('log() ends a pending bar line instead of printing over it', () => {
  // The bar is drawn with a bare \r and no newline, so two writers on one
  // console splice their output together. Single writer, measured by reading
  // the code rather than the comment above it.
  const src = fs.readFileSync(ENGINE, 'utf8');
  const fn = src.slice(src.indexOf('def log('));
  const body = fn.slice(0, fn.indexOf('\n\n\n') + 1 || fn.length);
  assert.match(body, /_BAR_PENDING/, 'log() no longer terminates the meter line');
  assert.match(body, /_CONSOLE_LOCK/, 'the console has two unsynchronised writers again');

  // ⚠ And the bar must never reach the log FILE: twelve lines a second is a
  // file nobody greps.
  const draw = src.slice(src.indexOf('def _draw'), src.indexOf('METER = Meter'));
  assert.ok(!/LOG_FILE|open\(/.test(draw), 'the bar is being written to the log file');
});

test('the level is reported on read count, not on being non-zero', () => {
  // ⚠ Digital silence on a virtual cable is exactly 0, and so is a meter that
  // was never attached. A probe on 2026-12-21 returned `rms 0 peak 0` and only
  // a read count proved it had seen 158 frames. Gating the status fields on the
  // values would hide the level during exactly the silence a person is trying
  // to explain.
  const src = fs.readFileSync(ENGINE, 'utf8');
  const snap = src.slice(src.indexOf('def snapshot'), src.indexOf('STATE = State()'));
  assert.ok(snap.includes('METER.reads'),
    'the snapshot no longer carries the read count, so a measured zero cannot be told ' +
    'apart from an unattached meter');
  assert.ok(!/if\s+METER\.rms\s+or\s+METER\.peak/.test(snap),
    'the level fields are gated on the values again — the convenient-zero shape');
});

// 394 MB of venv and a 1.4 GB model must never reach a commit. The ru_tts
// runtime nearly did on 2026-12-19 (355 MB), caught by reading `git status`
// rather than by any rule.
test('the ear venv and runtime are ignored by git', () => {
  const ignore = fs.readFileSync(path.resolve(process.cwd(), '..', '.gitignore'), 'utf8');
  assert.match(ignore, /web-app\/tools\/ears\/venv\//, 'the ear venv is not ignored (394 MB)');
  assert.match(ignore, /web-app\/tools\/ears\/runtime\//, 'the ear runtime is not ignored');
});

test('an unsupported compute type degrades instead of killing the ear', () => {
  // ふわふわ's 180W, 2026-12-21, after a 1,447 MB download finished:
  //   ValueError: Requested float16 compute type, but the target device or
  //   backend do not support efficient float16 computation.
  //   "(ja) 13000" exited with code 4
  // 式 had named that card in May — a GTX 1060, Pascal, with no modern tensor
  // path. So the refusal is correct and permanent on that machine, and asking
  // for float16 can only ever be a PREFERENCE. A single hardcoded compute type
  // makes it a requirement, and the ear dies after the download rather than
  // before it.
  const src = fs.readFileSync(ENGINE, 'utf8');

  const ladder = src.match(/def compute_ladder[\s\S]*?\n    return out/);
  assert.ok(ladder, 'the ladder is gone — a single compute type is a requirement, not a preference');
  for (const ct of ['int8_float16', 'int8_float32', 'int8']) {
    assert.ok(ladder[0].includes(ct), `${ct} must be a fallback — it is what Pascal can actually run`);
  }
  assert.ok(/\("cpu", "int8"\)/.test(ladder[0]), 'a machine with no usable GPU must still get ears');

  // And the load must WALK it. A ladder nothing iterates is a comment.
  const load = src.match(/for dev, ct in compute_ladder\([\s\S]*?model ready/);
  assert.ok(load, 'the loader must walk the ladder');
  assert.match(load[0], /continue/, 'a refused combination must be tried past, not raised');
  assert.match(load[0], /if model is None/, 'exhausting every candidate must still fail loudly');

  // ⚠ And say which one answered. cpu/int8 runs ~20x slower than cuda/float16;
  // a silent fall-back turns "the ears are slow" into a mystery with no
  // evidence anywhere on the machine.
  assert.match(load[0], /using \{dev\}\/\{ct\} instead of/, 'a degraded choice must be announced');
  assert.match(src, /"device_compute": self\.device_compute/, 'and published in the status');
});

test('an utterance that transcribed to nothing is reported, not swallowed', () => {
  // ふわふわ, 2026-12-21, after watching the level bar move for sixteen
  // seconds: "I can't tell whether any words were recognised at all". Her log
  // had no `heard` line and no error — and until tonight it could not have had
  // anything else, because a blank transcription hit a bare `continue`.
  //
  // The retracted comment on that branch said a blank was "not worth a line" on
  // the grounds that whisper returns nothing for silence. Both halves were
  // true; the conclusion was not. A chunk only REACHES that branch if the level
  // crossed the energy threshold, so silence never gets there — a cut utterance
  // that transcribed to nothing does. Staying quiet made "nobody spoke" and
  // "something was heard and could not be written down" identical from the one
  // window a person has.
  const src = fs.readFileSync(ENGINE, 'utf8');

  const branch = src.match(/if not text:[\s\S]*?\n                continue/);
  assert.ok(branch, 'the blank-transcription branch is gone');
  assert.match(branch[0], /log\(/, 'a blank utterance must say so — silence here is indistinguishable from no speech at all');
  assert.match(branch[0], /STATE\.blank \+= 1/, 'and must be counted where the status port can see it');

  // ⚠ Counted SEPARATELY from heard. heard=0/blank=0 means the level never
  // crossed; heard=0/blank=7 means it crossed seven times and nothing came
  // back. One number cannot carry both answers.
  assert.match(src, /"blank": self\.blank/, 'blank must ship in the snapshot');
  assert.match(src, /"heard": self\.heard/, 'alongside heard, not merged into it');

  // And it must fold, or a noisy room prints a line every two seconds and the
  // display ふわふわ already called dirty gets dirtier.
  assert.match(branch[0], /blanks\.hit\(\)/, 'blank reports must be folded');
  assert.match(src, /blanks\.reset\(\)/, 'and the run must reset once words come through');
});

test('a socket with no listener says it once, not every retry', () => {
  // ふわふわ's log, 2026-12-21: nine lines in sixteen seconds, four of them the
  // same ConnectionRefusedError between redraws of the level bar. Nothing was
  // wrong — she had started the ear alone, with no voice_service.py on 13000 —
  // so this is a warning firing on a NORMAL condition, which the house already
  // knows gets read as noise, taking the real warnings with it.
  const src = fs.readFileSync(ENGINE, 'utf8');

  const handler = src.match(/except Exception as e:\n                    self\.connected = False[\s\S]*?backoff = min/);
  assert.ok(handler, 'the sender error handler is gone');
  assert.match(handler[0], /if fold\.hit\(/, 'repeated identical failures must be folded');
  assert.ok(!/log\(f"websocket: \{type\(e\)\.__name__\}: \{e\} — retrying/.test(src),
    'the per-retry line is what made the display dirty');

  // ⚠ Keyed on the exception type: a DIFFERENT failure arriving mid-run is the
  // one line worth having, and an unkeyed fold would swallow exactly that.
  assert.match(handler[0], /fold\.hit\(type\(e\)\.__name__\)/, 'the fold must restart on a different failure');

  // The sentence must tell a non-technical reader what to DO. "[WinError 1225]"
  // names the mechanism and not the remedy.
  assert.match(src, /nothing is listening on \{url\}/, 'the reader must be told what is missing');
  assert.match(src, /voice_service\.py or voice_changer\.py/, 'and which program supplies it');
  assert.match(src, /Listening and transcribing continue/, 'and that nothing heard is being lost');

  // ⚠ The OS's own wording is quoted verbatim exactly once, never rewritten:
  // on her machine it arrives in Japanese from Windows, and translating output
  // nobody produced invents a sentence.
  assert.match(handler[0], /if fold\.n == 1:/, 'the verbatim error belongs to the first occurrence only');
});

test('the fold reports the first, the doublings, and nothing else', () => {
  // Measured against the engine itself on 2026-12-21: hit() returns
  // 1, 2, 0, 4, 0, 0, 0, 8, ... and a changed key restarts the run.
  const src = fs.readFileSync(ENGINE, 'utf8');
  const cls = src.match(/class Folded:[\s\S]*?\n    def reset/);
  assert.ok(cls, 'Folded is gone');
  assert.match(cls[0], /if key != self\.key:/, 'a different event must not be folded into the previous one');
  assert.match(cls[0], /self\.n == 1 or self\.n >= self\.said \* 2/, 'the doubling schedule is the whole point: it carries "still happening"');
});
