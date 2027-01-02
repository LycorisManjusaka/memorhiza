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
  // Standard library since 2.7. Added 2026-12-24 for add_nvidia_dll_dirs, which
  // asks it where site-packages is so pip-installed CUDA libraries can be put on
  // PATH. The scanner reported it as undeclared, which is this list's designed
  // behaviour for an UNKNOWN name — the safe direction, and it fired correctly.
  'sysconfig',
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

function isFirstPartyModule(top: string): boolean {
  // A module shipped inside this repo (tools/ears/*.py or the neighbouring
  // tools/voicechanger/*.py) is first-party code, not a PyPI package. Before
  // 2027-01-02 this scanner could only tell stdlib from non-stdlib, so sharing
  // transcript_filter.py between the ear and ear_service.py would have been
  // reported as an undeclared pip dependency.
  const earsLocal = path.join(ENGINE_DIR, `${top}.py`);
  const vcLocal = path.resolve(ENGINE_DIR, '..', 'voicechanger', `${top}.py`);
  return fs.existsSync(earsLocal) || fs.existsSync(vcLocal);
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
      if (top && !STDLIB.has(top) && !isFirstPartyModule(top)) names.add(top);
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

// ── ドック's company PC, 2026-12-24 ─────────────────────────────────────────
// A working microphone, a working level meter, phase "listening", and this once
// per utterance for a whole session:
//   transcribe: RuntimeError: Library cublas64_12.dll is not found or cannot be loaded
// while the ladder had reported cuda ACCEPTED. Both were telling the truth.
// Measured in the ear's own venv by listing the DLLs mapped into the process:
//   after import faster_whisper  cudnn64_9.dll
//   after WhisperModel(cuda)     cudnn64_9.dll          <- no cuBLAS
//   after one transcribe()       + cublas64_12, cublaslt64_12
// cuDNN ships inside the ctranslate2 wheel; cuBLAS comes from the CUDA Toolkit.
// So CONSTRUCTION CANNOT FAIL ON ITS ABSENCE, and "it loaded" answers a
// different question than "it runs".
test('a candidate is not accepted until it has actually transcribed something', () => {
  const src = fs.readFileSync(ENGINE, 'utf8');

  const probe = src.match(/def prove_inference[\s\S]*?\n    for _ in segments:\n        pass/);
  assert.ok(probe, 'prove_inference is gone — the ladder is back to trusting construction');

  // ⚠ THE GENERATOR MUST BE DRAINED. transcribe() returns a lazy generator and
  // does no work at all until it is consumed, so a probe that throws the result
  // away would pass on every machine including the broken one. This is the
  // instrument's own failure mode and it leaves no trace anywhere.
  assert.match(
    probe[0], /for _ in segments:\n        pass/,
    'the probe no longer drains the generator: transcribe() is lazy, so nothing runs ' +
    'and the check passes on exactly the machine it was written to catch',
  );

  // ⚠ vad_filter MUST STAY FALSE. With the VAD on, a second of digital silence
  // is discarded before the encoder runs — no matrix multiply, no cuBLAS, and
  // the probe passes while proving nothing.
  assert.match(
    probe[0], /vad_filter=False/,
    'the probe turned the VAD on: silence would be filtered out before the encoder ' +
    'runs, so the cuBLAS path is never touched',
  );

  // And the loader must USE it, with the two failures named differently: a load
  // failure is about the precision this card supports, an inference failure is
  // about a library that is not on the machine.
  const loader = src.match(/def load_working_model[\s\S]*?\n    return None,/);
  assert.ok(loader, 'load_working_model is gone');
  assert.match(loader[0], /prove_inference\(model\)/, 'the loader no longer proves the candidate runs');
  assert.match(loader[0], /refused at load/, 'the two failure kinds are no longer distinguished');
  assert.match(loader[0], /loaded but failed at inference/, 'the inference failure has lost its own wording');
});

test('a missing CUDA library skips the remaining GPU rungs instead of hanging', () => {
  // ⚠ NOT AN OPTIMISATION, AND THE FIRST VERSION OF TONIGHT'S FIX HAD THIS BUG.
  // With cuBLAS unreachable the first cuda candidate loaded and raised at
  // inference in ~3 s — and constructing a SECOND cuda model after that never
  // returned: ten minutes, 30 threads, 2% CPU, killed. So walking the rest of
  // the cuda rungs hangs the ear at startup, which is strictly worse for ドック
  // than the per-utterance failure. With the skip: 23.2 s to a working
  // cpu/int8, measured end to end against the real ladder.
  const src = fs.readFileSync(ENGINE, 'utf8');
  const loader = src.match(/def load_working_model[\s\S]*?\n    return None,/);
  assert.ok(loader, 'load_working_model is gone');
  assert.match(
    loader[0], /if dev in \("cuda", "auto"\) and cuda_library_missing:/,
    'the skip is gone — the second cuda rung is reached again, which is the hang',
  );
  assert.match(loader[0], /names_missing_cuda_library\(str\(e\)\)/,
    'the skip is no longer gated on the failure actually naming a missing library');

  // ⚠ And the gate must stay NARROW. An out-of-memory on int8_float16 can
  // succeed on int8, so "any cuda error skips cuda" would throw away the rung
  // 式's Pascal card depends on. Both halves: a library name AND language about
  // it not being loadable.
  const fn = src.match(/def names_missing_cuda_library[\s\S]*?\n    return named and absent/);
  assert.ok(fn, 'names_missing_cuda_library is gone');
  assert.match(fn[0], /named and absent/,
    'the match widened to the library name alone: an OOM mentioning cublas would now ' +
    'skip the int8 rung that Pascal needs');
});

test('transcription failing on every utterance reaches the status, not just the console', () => {
  // ⚠ ドック had to open the engine's own console window to find out his ear was
  // dead. The status read phase "listening", device named, heard 0 —
  // indistinguishable from a room where nobody spoke. The level meter worked the
  // whole time, which made it look MORE alive, not less.
  const src = fs.readFileSync(ENGINE, 'utf8');
  const branch = src.match(/except Exception as e:\n                # ⚠ A TRANSCRIBE FAILURE[\s\S]*?\n                continue/);
  assert.ok(branch, 'the transcribe failure handler is gone');
  assert.match(branch[0], /STATE\.set\(\s*\n?\s*phase="failed"/,
    'a transcribe failure that repeats no longer reaches the status: a broken ear and a ' +
    'quiet room are indistinguishable again');
  assert.match(branch[0], /bad_transcribe\.hit\(detail\)/,
    'the per-utterance line is not folded, or is not keyed on the failure text');

  // ⚠ And the flag must be able to come back DOWN, from the branch that proves
  // the model RAN — which includes a chunk that transcribed to nothing.
  assert.match(src, /if fails:\n                if fails >= 3:/,
    'a recovered ear stays labelled broken: the same lie with the sign flipped');
  assert.match(src, /transcription recovered after/, 'and the recovery is not announced');
});

test('the console cannot kill the engine on a Japanese code page', () => {
  // ⚠ Measured 2026-12-24 in this venv:
  //   PYTHONIOENCODING=cp932  print("\u2014")    -> UnicodeEncodeError
  //   PYTHONIOENCODING=cp932  print("こんにちは")  -> fine
  // Japanese encodes in cp932; an em dash does not. log() writes to the console
  // with a bare print, OUTSIDE the try that guards the file — and every em dash
  // in this engine sits in a FAILURE message, so the hazard is invisible while
  // things work and fires exactly when something has already gone wrong.
  // `--help` was already dying of it, through argparse, which never touches log.
  const src = fs.readFileSync(ENGINE, 'utf8');
  assert.match(
    src, /_stream\.reconfigure\(errors="replace"\)/,
    'stdout is no longer tolerant of characters the console cannot encode: a diagnostic ' +
    'message can kill the thing it was sent to diagnose',
  );
  // ⚠ Before anything can print. A guard installed after the first log line is a
  // guard that was not there for the line most likely to need it.
  const guard = src.indexOf('_stream.reconfigure');
  const firstLog = src.indexOf('def log(');
  assert.ok(guard > 0 && guard < firstLog,
    'the console guard is installed after log() is defined — it must come first');
});

test('CUDA libraries installed by pip are put where ctranslate2 looks', () => {
  // ⚠ MEASURED BOTH WAYS, 2026-12-24, and the official call is the one that
  // FAILED:
  //   os.add_dll_directory(.../nvidia/cublas/bin)  -> still fell to cpu/int8
  //   PATH = .../nvidia/cublas/bin + PATH          -> cuda, 4s of audio in 0.11s
  // add_dll_directory is what PyTorch calls, and it only affects loads that ask
  // for the altered search path; ctranslate2 uses the plain LoadLibrary, which
  // reads PATH. faster-whisper has no torch — deliberately, it is why this
  // engine's dependency set is 183 MB — so nothing was doing either, and
  // pip-installing nvidia-cublas-cu12 by itself changes nothing at all.
  const src = fs.readFileSync(ENGINE, 'utf8');
  const fn = src.match(/def add_nvidia_dll_dirs[\s\S]*?\n    return added/);
  assert.ok(fn, 'add_nvidia_dll_dirs is gone — a pip-installed cuBLAS would not be found');
  assert.match(
    fn[0], /os\.environ\["PATH"\] = str\(binn\) \+ os\.pathsep/,
    'the directory is no longer prepended to PATH. add_dll_directory was measured ' +
    'NOT to work here; PATH was measured to work',
  );
  // It must run before faster_whisper can be imported, and that import is inside
  // main(), so module scope is early enough — but the call must exist at module
  // scope, not be left defined and unused.
  assert.match(src, /^_NVIDIA_DLL_DIRS = add_nvidia_dll_dirs\(\)$/m,
    'the function is defined but never called: a pip-installed cuBLAS stays invisible');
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

test('the CPU fall-back takes half the cores, never fewer than the library would', () => {
  // ⚠ MEASURED 2026-12-24, AND faster-whisper's DEFAULT WAS LEAVING THE
  // MACHINE IDLE. One 4-second utterance, kotoba-whisper, cpu/int8, 20 cores:
  //   default 9.08s   4 -> 9.25s   8 -> 6.20s   10 -> 5.34s
  //   12 5.20s   14 4.98s   16 5.14s   18 5.05s   20 -> 5.59s
  // Flat from ten up, and twenty is WORSE than sixteen. End to end through the
  // real loader: library default 8.71s, engine default (10) 5.26s, and cuda
  // unchanged at 0.17s.
  const src = fs.readFileSync(ENGINE, 'utf8');
  const fn = src.match(/def cpu_thread_default[\s\S]*?\n    return [^\n]+/);
  assert.ok(fn, 'cpu_thread_default is gone');

  // ⚠ THE FLOOR IS THE LOAD-BEARING HALF, and the first version lacked it.
  // A plain `cores // 2` hands a 4-core machine two threads, and ctranslate2
  // documents its own default as nothing but "0 to use a default value" —
  // measured to behave like four here. So a rule that can return less than
  // four is SLOWER than passing nothing at all, on exactly the small machines
  // least able to afford it.
  assert.match(
    fn[0], /min\(cores, 4\)/,
    'the floor is gone: on a 4-core machine this now asks for fewer threads than ' +
    'ctranslate2 would have chosen by itself, which is a regression, not a fix',
  );
  assert.match(
    fn[0], /min\(cores, cores \/\/ 2\)/,
    'the half-the-cores rule is gone, or it is no longer clamped to the core count',
  );

  // ⚠ Deliberately not the maximum, for a reason this machine cannot test: the
  // capture thread runs while this one transcribes, there is no microphone in
  // an RDP session, so audio lost to a starved capture thread is invisible here.
  assert.match(fn[0], /capture/,
    'the reason for not taking the whole machine is gone — the next reader will ' +
    'raise it to os.cpu_count() and lose audio on a machine nobody here can test');
});

test('the thread count is resolved once and the log cannot disagree with the model', () => {
  // ⚠ A LINE THAT REPORTS A NUMBER THE ENGINE DID NOT USE IS WORSE THAN NO
  // LINE. The first version of this computed the value twice — once for
  // WhisperModel and once for the message naming it — which is one question
  // with two answers, and the family this house keeps finding (the MCP panel
  // deriving a row's kind, 2026-12-23).
  const src = fs.readFileSync(ENGINE, 'utf8');
  const run = src.match(/threads = int\(getattr\(args, "cpu_threads", 0\)\)[\s\S]*?model ready and proven/);
  assert.ok(run, 'the single resolution in run() is gone');
  assert.match(run[0], /args\.compute_type, threads\)/,
    'the resolved value is no longer what the loader is given');
  assert.match(run[0], /using \{threads\} of \{os\.cpu_count\(\)\} cores/,
    'the log no longer prints the same variable that was passed to the model');

  // And the loader must actually hand it to the constructor.
  const loader = src.match(/def load_working_model[\s\S]*?\n    return None,/);
  assert.ok(loader, 'load_working_model is gone');
  assert.match(loader[0], /cpu_threads=threads/,
    'the constructor stopped receiving cpu_threads: the dial is dead and the log lies');
});

test('the CPU cost is reported per utterance, not as a ratio to its length', () => {
  // ⚠ CORRECTED 2026-12-24, FROM ドック's LOG. The first version reported an
  // RTF ("4s took 8.7s", 2.16) and told the reader to watch the BACKLOG. His
  // log had no backlog on any line and 4.29-4.55s on every utterance, for texts
  // as different as あ、あ、あ and 結構遅くなった気がする — and he still said
  // 遅い. Measured here, cpu/int8: 1s of audio 9.27s, 2s 8.97, 4s 9.01, 8s 9.30,
  // 16s 9.49. Sixteen times the audio for 2% more time, because whisper's
  // encoder runs over a fixed 30-second window. An RTF is that constant divided
  // by whatever arrived, so a short utterance scores terribly and costs no more
  // than a long one. Latency is the first symptom; the backlog is the second.
  const src = fs.readFileSync(ENGINE, 'utf8');
  assert.match(src, /costs about the same for every utterance/,
    'the fall-back warning is back to a ratio: it will understate a short utterance ' +
    'and point the reader at a backlog that stays empty');
  assert.match(src, /9\.0-9\.5s whether the audio was 1s or 16s/,
    'the measurement that makes the claim checkable is gone');
  assert.match(src, /arrives that many seconds late/,
    'latency has dropped out of the warning, which is the symptom a person feels first');

  // ⚠ And beam size must stay named as NOT being the dial, or the next person
  // to meet a slow ear will lower it and report a fix: 5/3/1 measured
  // 8.94/9.10/9.01s on the same clip, because the encoder dominates either way.
  assert.match(src, /Beam size is NOT the dial here/,
    'nothing warns that lowering --beam does nothing, so it will be tried and believed');
});

// ── 2027-01-02: shared hallucination filter wiring ([人] loopback) ──────────
// Pinned against the failure that started it: [人] received
// "ご視聴 ご視聴", "ごちそう ご視聴" and "Thanks for watching! Thanks for watching!"
// while mic side stayed clean.
test('first-party helper is not mistaken for a PyPI package, and the scanner still catches unknown packages', () => {
  assert.equal(isFirstPartyModule('transcript_filter'), true,
    'tools/voicechanger/transcript_filter.py exists and must count as first-party');
  assert.equal(isFirstPartyModule('definitely_not_a_real_package_xyz'), false,
    'unknown package names must still be reported as third-party');
  const imported = thirdPartyImports('ear_engine.py');
  assert.ok(!imported.includes('transcript_filter'), 'shared filter leaked into requirements check');
});

test('loopback ear wires both defences and never lets an optional filter kill capture', () => {
  const src = fs.readFileSync(ENGINE, 'utf8');
  assert.match(src, /except Exception as _tf_err:/,
    'TranscriptFilter import must be guarded so a missing helper cannot crash the ear');
  assert.match(src, /no_speech_threshold = 0\.90 if loopback else 0\.0/,
    'no_speech gate default must be loopback-only (mic behaviour stays untouched)');
  assert.match(src, /transcript_filter\.check\(text\)/,
    'transcribed loopback text must pass through the shared boilerplate filter before sending');
  assert.match(src, /filter_segments_by_no_speech\(seg_list, no_speech_threshold\)/,
    'segment no_speech_prob gate must be called on transcribed segments');
  assert.match(src, /"filtered": self\.filtered/,
    'filtered count must be published in status JSON alongside blank/dropped');
});
