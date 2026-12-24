import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  EAR_MODELS, hfCacheFolder, earModelsDir, earModelPresent, describeEarsSetup,
  EAR_CUDA_PACKAGES, describeEarSpeed,
  type EarModelState,
} from '@/lib/earsSetup';
import { earsPanelVisible, earsSpeedRowVisible } from '@/lib/earsPanelGate';

/**
 * The panel with its comments removed.
 *
 * ⚠ Every source-reading check below strips first. Ten times this week an
 * instrument matched the prose that explains the rule instead of the code that
 * carries it — once a docstring written the same night. A comment naming
 * `setInterval` must not be able to satisfy a test that an interval exists.
 */
function panelCode(): string {
  return componentCode('EarsSetupPanel.tsx');
}

/** Same stripping, for any component this file has an opinion about. */
function componentCode(name: string): string {
  return fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', name), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
}

// ── 2026-12-20: the ears' models get a button ────────────────────────────────
// ふわふわ waited on one of the recognizer's silent first-run downloads and
// concluded it had broken ("900 MB is not a large file"). Nothing had broken.
// Everything below is injected rather than read off this disk: this machine has
// both models already, so every "missing" case would silently pass.

test('the cache folder name matches what HuggingFace actually writes', () => {
  // Not derived from documentation. Both caches on this machine — the
  // recognizer's .cache and local_data/ear_models — hold folders of exactly
  // this shape, measured side by side on 2026-12-21.
  assert.equal(hfCacheFolder('kotoba-tech/kotoba-whisper-v2.0-faster'),
    'models--kotoba-tech--kotoba-whisper-v2.0-faster');
  assert.equal(hfCacheFolder('Systran/faster-whisper-medium'),
    'models--Systran--faster-whisper-medium');
});

// ⚠ RETRACTED 2026-12-21. The test here was:
//
//   test('the download target is the recognizer\'s own cache, not local_data', ...
//     // recognize.exe hardcodes download_root to `<its own dir>/.cache`
//     // (__main__.py:251,257) with no flag to change it. Putting the bytes
//     // anywhere else would leave a model nothing reads.
//     assert.equal(earsCacheDir(''), null);
//
// Every clause was true and it is reversed anyway, because the reader changed.
// The bytes now feed `web-app/tools/ears/ear_engine.py`, which accepts a
// download_root, so they go under local_data. What the old test called the
// honest answer — null, no recognizer, nowhere to put them — was precisely the
// state that left ふわふわ's 180W with prose and no buttons.
test('the download target is a fact about this clone, never null', () => {
  assert.equal(
    earModelsDir('C:\\dev\\memorhiza\\web-app'),
    path.join('C:\\dev\\memorhiza\\web-app', '..', 'local_data', 'ear_models'));

  // Honoured so the button cannot keep serving the old place after someone
  // moves the engine's models with MEMORHIZA_EAR_MODELS.
  assert.equal(earModelsDir('C:\\anything', 'D:\\models'), 'D:\\models');
  assert.equal(earModelsDir('C:\\x\\web-app', '   '),
    path.join('C:\\x\\web-app', '..', 'local_data', 'ear_models'),
    'a blank override is not an override');
});

test('an interrupted download is not reported as a present model', () => {
  // HuggingFace creates `models--…/{blobs,refs,snapshots}` before it has the
  // bytes. Reading only the folder name would hand the recognizer a model it
  // cannot open — a true name over absent data.
  assert.equal(earModelPresent([]), false);
  assert.equal(earModelPresent(['.locks']), false, 'lock files alone are not a model');
  assert.equal(earModelPresent(['a1b2c3d4e5f6']), true);
});

test('the status code separates "none", "partial" and "ready"', () => {
  const both: EarModelState[] = [
    { key: 'ja', repoId: 'x', present: true },
    { key: 'other', repoId: 'y', present: true },
  ];
  const half: EarModelState[] = [
    { key: 'ja', repoId: 'x', present: true },
    { key: 'other', repoId: 'y', present: false },
  ];
  const none: EarModelState[] = [
    { key: 'ja', repoId: 'x', present: false },
    { key: 'other', repoId: 'y', present: false },
  ];
  assert.equal(describeEarsSetup(both, null).code, 'ready');
  assert.deepEqual(describeEarsSetup(half, null).missing, ['other']);
  assert.equal(describeEarsSetup(half, null).code, 'partial');
  assert.equal(describeEarsSetup(none, null).code, 'none');
});

test('a failure carries the downloader\'s own words, and a run carries bytes', () => {
  const st: EarModelState[] = [{ key: 'ja', repoId: 'x', present: false }];
  const failed = describeEarsSetup(st, {
    phase: 'failed', model: 'ja', detail: 'downloading x: [Errno 11001] getaddrinfo failed',
    startedAt: 1, endedAt: 2,
  });
  assert.equal(failed.code, 'failed');
  assert.match(failed.detail!, /getaddrinfo failed/,
    'the reason from pip/HuggingFace must survive to the screen verbatim');

  const running = describeEarsSetup(st, {
    phase: 'running', model: 'ja', detail: 'fetching', startedAt: Date.now() - 5000,
  }, 412 * 1024 * 1024);
  assert.equal(running.code, 'running');
  assert.ok(running.bytes! > 0, 'MB-on-disk is the measurable half of progress');

  // ⚠ A measured zero is withheld, not printed: ふわふわ read "0.0 MB on disk"
  // as "stopped" when it meant "nothing probed yet".
  const zero = describeEarsSetup(st, {
    phase: 'running', model: 'ja', detail: 'fetching', startedAt: Date.now(),
  }, 0);
  assert.equal(zero.bytes, undefined);
});

test('a download run keeps the byte baseline across its own steps', () => {
  // ⚠ The counter is growth, not a total, because the weights land in a store
  // shared by every model: a total opens at "2900 MB" one second into a fresh
  // 1,447 MB fetch. The baseline is read once at POST and has to survive every
  // step() and fail() in between — each of those used to rebuild the job object
  // from scratch and drop it, which is the same "whole object plus one field"
  // shape that has quietly eaten keys out of being settings.
  const route = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'app', 'api', 'ears', 'setup', 'route.ts'), 'utf8');

  const rebuilds = [...route.matchAll(/setJob\(\{[^}]*\}\)/g)].map(m => m[0]);
  // ⚠ The cuBLAS install is excluded here, and NOT because the rule is
  // inconvenient — it measures a different thing. `bytesAtStart` is a baseline
  // for the MODEL cache, and pip's wheels land in site-packages, so carrying it
  // through a pip job would be a number that never moves. The check below is
  // the replacement obligation: that job must report pip's own progress
  // instead, or it is a 630 MB wait with no reading, which is the exact defect
  // ふわふわ named on 2026-12-20.
  const running = rebuilds
    .filter(s => /phase: 'running'|phase: 'failed'/.test(s))
    .filter(s => !/model: 'cublas'/.test(s));
  assert.ok(running.length >= 2, `expected the job to be rewritten in several places, saw ${running.length}`);
  for (const s of running) {
    assert.ok(/bytesAtStart|\.\.\.keep\(\)/.test(s),
      'a job rewrite that omits bytesAtStart silently turns the MB counter off:\n' + s);
  }

  // The cuBLAS job's own progress: pip's last line, verbatim, as the detail.
  assert.ok(/onProgress/.test(route) && /setJob\(\{ \.\.\.j, detail: line/.test(route),
    'the 630 MB install must carry pip\'s own progress, or it is a silent wait');
});

// ⚠ RETRACTED 2026-12-21, one day after it was written:
//
//   test('the Japanese model is the one recognize.exe actually loads today', ...
//     // nobody has yet run recognize.exe itself against [v2.0-faster], and on a
//     // machine with no model at all, a download the recognizer cannot open
//     // leaves the ears with nothing.
//     assert.equal(ja.repoId, 'kotoba-tech/kotoba-whisper-v1.1');
//
// Retired by one measurement, not by an argument: ふわふわ spoke into VRChat
// through the native ear running v2.0-faster on the evening of 2026-12-20 and
// every sentence came back, punctuated, 0.4–0.9 s each, zero errors. "What
// recognize.exe can open" stopped being the question when the reader changed.

test('the button downloads exactly what the engine loads', () => {
  // ⚠ The instrument that matters most in this file. A button fetching one repo
  // id while ear_engine.py defaults to another spends ~1.4 GB and leaves the
  // ears exactly as deaf — and both files read correctly on their own, which is
  // the shape that hid `engines.vosk_obj` for a day and the AskQuestion gap for
  // a week. Two files, one claim, checked across the language boundary.
  const engine = fs.readFileSync(
    path.resolve(process.cwd(), 'tools', 'ears', 'ear_engine.py'), 'utf8');

  const ja = EAR_MODELS.find(m => m.key === 'ja')!;
  const defaultModel = /--model["'],\s*default=["']([^"']+)["']/.exec(engine)?.[1]
    ?? /default=["']([^"']*kotoba[^"']*)["']/.exec(engine)?.[1];
  assert.ok(defaultModel, 'could not find the engine\'s --model default to compare against');
  assert.equal(ja.repoId, defaultModel,
    'the Japanese button and the engine default must name the same repo id');

  // And the folder both sides compute has to be the same one.
  assert.match(engine, /ear_models/,
    'the engine must still put its models in local_data/ear_models');
  assert.match(engine, /MEMORHIZA_EAR_MODELS/,
    'the override the TS side honours must still exist on the engine side');

  const other = EAR_MODELS.find(m => m.key === 'other')!;
  assert.equal(other.method, 'faster_whisper');
  assert.equal(ja.method, 'faster_whisper',
    'both go through faster-whisper now; kotoba_whisper was the recognizer path');
});

test('every string the ears panel shows exists in both languages', () => {
  // Same instrument as the ru_tts `via.*` check: adding a state without
  // translating it must fail here, not on someone else\'s machine. ふわふわ was
  // handed one untranslated English line on 2026-12-19 and could not read it.
  const panel = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'EarsSetupPanel.tsx'), 'utf8');
  const i18n = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'lib', 'i18n.tsx'), 'utf8');

  const keys = [...panel.matchAll(/t\('(settings\.ears\.[a-zA-Z-]+)'\)/g)].map(m => m[1]);
  assert.ok(keys.length >= 5, `expected the panel to name its strings, found ${keys.length}`);

  for (const k of new Set(keys)) {
    const hits = i18n.split(`'${k}':`).length - 1;
    assert.equal(hits, 2, `${k} must exist in both ja and en (found ${hits})`);
  }
});

// ⚠ RETRACTED the same evening, 2026-12-20. This file used to end with:
//
//   test('the panel stays silent when both models are present', ...
//     assert.match(panel, /code === 'ready'\)\s*return null/,
//       'removing this gate puts a permanently green control in Preferences');
//
// and its comment recorded the cost in full ("a line added inside this
// component ... never appeared on either of ふわふわ's machines, because both
// were ready and idle") before pinning the behaviour that caused it. She came
// back within the hour: "there is no download button at all." Both machines hid
// it, for two different reasons. The copied TTS gate was the defect; the tests
// below pin the opposite.

test('a ready machine still shows the model area', () => {
  // The question a person arrives here holding is "which model am I running,
  // and can I change it" — which a panel that disappears once everything is
  // present cannot answer. ふわふわ was deciding exactly that (v1.1 vs
  // v2.0-faster) on the evening the panel hid itself from her.
  assert.equal(earsPanelVisible('ready'), true);
  assert.equal(earsPanelVisible('partial'), true);
  assert.equal(earsPanelVisible('none'), true);
  assert.equal(earsPanelVisible('running'), true);
  assert.equal(earsPanelVisible('failed'), true);

  // Hidden only while nothing is known yet — before the first fetch answers.
  assert.equal(earsPanelVisible(null), false);
  assert.equal(earsPanelVisible(undefined), false);
  assert.equal(earsPanelVisible(''), false);

  // A state this file has never heard of renders. An unknown state shown is a
  // question; an unknown state hidden is the defect above, again.
  assert.equal(earsPanelVisible('some-future-code'), true);
});

test('the panel asks the tested gate instead of deciding inside JSX', () => {
  // Not style. A visibility condition written as an `if` in the component can
  // only be checked by rendering, and nothing in this repo renders it — which
  // is why the wrong one shipped and survived a full test run.
  const panel = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'EarsSetupPanel.tsx'), 'utf8');
  assert.ok(panel.includes('earsPanelVisible(code)'),
    'the panel must route its visibility through the gate that has tests');

  // And no second, untested gate beside it. `!data` (nothing fetched yet) is
  // the one allowed early return; anything else keying off `code` is a hidden
  // rule. Measured by behaviour, not spelling: this finds `return null` lines
  // that mention the status at all.
  const strayGates = [...panel.matchAll(/if\s*\([^)]*\bcode\b[^)]*\)\s*return null/g)]
    .filter(m => !m[0].includes('earsPanelVisible'));
  assert.deepEqual(strayGates.map(m => m[0]), [],
    'a second visibility rule in the component is invisible to every instrument here');
});

test('the client component does not pull a lib that imports a Node builtin', () => {
  // ⚠ This is why the gate is its own file. On 2026-12-18 a client bundle
  // reached `fs` and killed the 3000 build; `tsc` passed and `node --test`
  // passed, because the tests run on the Node side where it resolves. Adding
  // `earsPanelVisible` to earsSetup.ts (which imports `path`) would have been
  // the first client component in this house to do the same thing.
  const root = path.resolve(process.cwd(), 'src');
  const panel = fs.readFileSync(path.join(root, 'components', 'EarsSetupPanel.tsx'), 'utf8');
  assert.match(panel, /^'use client'/, 'this check only means anything for a client component');

  const libs = [...panel.matchAll(/from '@\/lib\/([a-zA-Z0-9_]+)'/g)].map(m => m[1]);
  assert.ok(libs.includes('earsPanelGate'), 'expected the panel to import the gate');

  for (const lib of libs) {
    if (lib === 'i18n') continue; // the house-wide client provider, already in every bundle
    for (const ext of ['.ts', '.tsx']) {
      const p = path.join(root, 'lib', lib + ext);
      if (!fs.existsSync(p)) continue;
      const src = fs.readFileSync(p, 'utf8');
      assert.doesNotMatch(src, /from '(node:)?(fs|path|child_process|os)'/,
        `${lib}${ext} imports a Node builtin and is pulled into a client bundle`);
    }
  }
});

// ── 2026-12-24: GPU or CPU, on screen ───────────────────────────────────────
// ドック's company PC ran the native ear on the CPU for a day at ~9 s per
// utterance. The engine printed the whole diagnosis — the missing DLL, the
// cost, the pip line — into a console. トカゲくん: "a normal user cannot even
// open cmd. They do not know what a command line IS."

test('speed comes from what the ear ACCEPTED, never from the disk', () => {
  // ⚠ THE CASE THAT KILLS THE OBVIOUS IMPLEMENTATION. This desk has the CUDA
  // Toolkit v12.8 on PATH and ZERO nvidia pip packages, and its ear runs on the
  // GPU at 0.16 s per clip (measured 2026-12-24). A panel keyed on "is the pip
  // package installed" would offer it a 630 MB download. The only instrument
  // that is right for all three sources of cuBLAS — Toolkit, pip, nowhere — is
  // the device the ladder accepted after proving inference.
  assert.equal(describeEarSpeed([{ deviceCompute: 'cuda/float16', cudaHint: 'ok' }]).code, 'fast');

  // Verbatim from ドック's log, 11:37:19.
  assert.equal(describeEarSpeed([
    { deviceCompute: 'cpu/int8', cudaHint: 'cublas-missing' },
  ]).code, 'slow-fixable');

  // ⚠ Must NOT offer the download: pip cannot conjure a graphics card, and ten
  // minutes spent proving that is ten minutes with no explanation at the end.
  assert.equal(describeEarSpeed([
    { deviceCompute: 'cpu/int8', cudaHint: 'no-gpu' },
  ]).code, 'slow-no-gpu');

  // A CPU fall-back for a reason nobody has classified yet is still slow, and
  // still must not grow a button.
  assert.equal(describeEarSpeed([{ deviceCompute: 'cpu/int8', cudaHint: '' }]).code, 'slow');
});

test('no running ear reads as unknown, never as fine', () => {
  // ⚠ The direction matters. 'fast' here would be the same false green the
  // status probe was moved off the sink port to avoid: a claim about a machine
  // nobody measured. The panel draws nothing at all in this state.
  assert.equal(describeEarSpeed([]).code, 'unknown');
  assert.equal(describeEarSpeed([{}]).code, 'unknown');
  assert.equal(describeEarSpeed([{ deviceCompute: '  ' }]).code, 'unknown');
  assert.equal(describeEarSpeed([{ cudaHint: 'ok' }]).code, 'unknown',
    'a hint with no device is not evidence that an ear is running');
});

test('any slow ear makes the whole answer slow', () => {
  // Two ears is the normal case — ふわふわ asked for Japanese and non-Japanese
  // separately on 2026-12-20, and they get 13002 and 13003. A person whose
  // Japanese ear lags nine seconds is not helped by hearing the other is fine.
  const r = describeEarSpeed([
    { deviceCompute: 'cuda/float16', cudaHint: 'ok' },
    { deviceCompute: 'cpu/int8', cudaHint: 'cublas-missing' },
  ]);
  assert.equal(r.code, 'slow-fixable');
  assert.equal(r.deviceCompute, 'cpu/int8', 'the slow one is the one worth printing');
});

test('a python mismatch is reported, and letter case is not a mismatch', () => {
  // ⚠ The 180W pyperclip shape of 2026-12-22: the fix landed in an environment
  // the program never read, and everything reported success. If the engine runs
  // on one interpreter and pip is aimed at another, installing 630 MB changes
  // nothing and says so nowhere.
  assert.equal(describeEarSpeed(
    [{ deviceCompute: 'cuda/float16', cudaHint: 'ok', python: 'C:\\a\\python.exe' }],
    'C:\\b\\python.exe').pythonMismatch, 'C:\\a\\python.exe');

  // Windows hands back both spellings for one file. A warning that fired on
  // this would be noise on every machine — and noise is how a real warning
  // later gets read as noise too.
  assert.equal(describeEarSpeed(
    [{ deviceCompute: 'cuda/float16', python: 'C:\\A\\Python.exe' }],
    'c:/a/python.exe').pythonMismatch, undefined);

  // Nothing to compare against is not a mismatch.
  assert.equal(describeEarSpeed([{ deviceCompute: 'cuda/float16' }], 'C:\\b\\python.exe')
    .pythonMismatch, undefined);
});

test('the engine and this file agree on the words the screen branches on', () => {
  // ⚠ TWO FILES, ONE VOCABULARY. `cuda_hint()` in ear_engine.py returns these
  // strings and describeEarSpeed branches on them; a rename on either side is a
  // panel that silently stops offering the button. The behaviour of the Python
  // side was measured separately on 2026-12-24, against the verbatim failure
  // text from ドック's PC, from this desk with CUDA_VISIBLE_DEVICES=-1, and
  // 式's float16 refusal — 6 of 6. This check is only that the WORDS still line
  // up, which is the half a test on this side can see.
  const engine = fs.readFileSync(
    path.resolve(process.cwd(), 'tools', 'ears', 'ear_engine.py'), 'utf8');

  // ⚠ `return "x"`, not `includes("x")`. The first version of this check was
  // the house's tenth instrument-hits-its-own-docstring of the week, and the
  // docstring it hit was written the same night: renaming the returned string
  // to "cublas-absent" left every word still present in the prose above it, so
  // the check passed while the panel's button could never appear again.
  const returned = [...engine.matchAll(/return "([a-z-]+)"/g)].map((m) => m[1]);
  for (const word of ['ok', 'cublas-missing', 'no-gpu']) {
    assert.ok(returned.includes(word),
      `ear_engine.py no longer RETURNS ${word} — returns found: ${returned.join(', ')}`);
  }
  assert.match(engine, /"cuda_hint": self\.cuda_hint/,
    'the hint must still ship on the status port, or the panel has nothing to read');
  assert.match(engine, /"python": self\.python/,
    'the interpreter must still ship, or the mismatch warning can never fire');
});

test('the install and the undo name the same packages', () => {
  // ⚠ Measured 2026-12-24 by installing for real: `pip install
  // nvidia-cublas-cu12` resolves to TWO packages, and uninstalling only the
  // first leaves nvidia-cuda-nvrtc-cu12 behind as an orphan. The engine's log
  // said "553 MB" for a month — one wheel reported as the whole cost.
  assert.deepEqual([...EAR_CUDA_PACKAGES],
    ['nvidia-cublas-cu12', 'nvidia-cuda-nvrtc-cu12']);

  const route = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'app', 'api', 'ears', 'setup', 'route.ts'), 'utf8');
  // Both sides must take the list from the constant rather than spelling it
  // out, or they drift the day a third package appears.
  assert.match(route, /'install',\s*'--disable-pip-version-check',\s*\.\.\.EAR_CUDA_PACKAGES/,
    'the install must use the shared list');
  assert.match(route, /pip uninstall -y \$\{EAR_CUDA_PACKAGES\.join\(' '\)\}/,
    'the undo line must use the shared list');
  // ⚠ CODE ONLY. The comments in that file name the packages on purpose — the
  // measurement that found there were two of them is written down there — and a
  // check that forbade the name everywhere would forbid explaining it.
  //
  // ⚠ And `assert.ok`, not `assert.doesNotMatch`: the first version of this
  // line printed the ENTIRE route file on failure, which is the instrument
  // breaking its own readability for the second time today.
  const code = route
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n')
    .replace(/EAR_CUDA_PACKAGES/g, '');
  const spelled = [...code.matchAll(/nvidia-c[a-z0-9-]+/g)].map((m) => m[0]);
  assert.deepEqual(spelled, [],
    `package names spelled out in code rather than taken from the constant: ${spelled.join(', ')}`);
});

test('every new string exists in both languages', () => {
  const i18n = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'lib', 'i18n.tsx'), 'utf8');
  for (const key of ['gpuFast', 'cpuSlow', 'getCuda', 'noGpu', 'cudaUndo',
                     'pyMismatch', 'cudaWait', 'speedUnknown', 'speedBooting',
                     'cudaRestarting', 'cudaRestarted', 'cudaDoneIdle']) {
    const hits = [...i18n.matchAll(
      new RegExp(`'settings\\.ears\\.${key}':`, 'g'))].length;
    assert.equal(hits, 2, `settings.ears.${key} should be in en and ja, found ${hits}`);
  }
});

// ── 2026-12-24: the row that was nowhere ─────────────────────────────────────
// トカゲくん updated both trees and reported "これはどこにもない。更新しても。"
// Everything measured whole: 316cb38 was in 3001's tree, Turbopack had rebuilt
// (`gpuFast` in 18 compiled files), the engine's port and the route's port both
// read 13002/13003, and the real describeEarSpeed answered `slow-fixable` WITH
// the button against a stub shaped exactly like ドック's CPU ear.
//
// No ear was running, and the row said `speed.code !== 'unknown'` inside JSX.
//
// ⚠ The existing stray-gate test could not have caught it: it looks for
// `if (...code...) return null`, and this was an inline `&&` in the markup. An
// early return and a JSX condition hide a rule equally well, and only one of
// them was being watched.

test('the GPU-or-CPU row speaks when nothing is known yet', () => {
  // The retraction, pinned. Refusing to GUESS and refusing to SPEAK are
  // different refusals; the row shipped with the second while meaning the
  // first. A person deciding about a 630 MB download needs to be told the
  // question is open — silence tells them the area does not exist.
  assert.equal(earsSpeedRowVisible('unknown'), true);

  assert.equal(earsSpeedRowVisible('fast'), true);
  assert.equal(earsSpeedRowVisible('slow'), true);
  assert.equal(earsSpeedRowVisible('slow-fixable'), true);
  assert.equal(earsSpeedRowVisible('slow-no-gpu'), true);

  // Only before the first answer arrives.
  assert.equal(earsSpeedRowVisible(null), false);
  assert.equal(earsSpeedRowVisible(undefined), false);
  assert.equal(earsSpeedRowVisible(''), false);

  // A code this file has never heard of renders, same direction as the panel.
  assert.equal(earsSpeedRowVisible('some-future-code'), true);
});

test('the row asks the tested function instead of deciding inside JSX', () => {
  // ⚠ MOVED 2026-12-24, the day after. The row left Preferences for the audio
  // session — see EarSpeedRow.tsx — so this now reads the component that holds
  // it. The rule is unchanged; only the address is.
  const panel = componentCode('EarSpeedRow.tsx');
  assert.ok(panel.includes('earsSpeedRowVisible(speed.code)'),
    'the row must route its visibility through the function that has tests');

  // And the condition that shipped must not come back.
  //
  // ⚠ NARROWED, and the first version of this line was wrong in the other
  // direction: it banned every mention of 'unknown' in the component, which
  // also outlawed the ternary that picks WHICH sentence to show. Those are
  // different rules with different failure modes — a wrong gate shows nothing
  // and no instrument can see it, a wrong sentence is wrong on screen where
  // anyone looking will say so. A test that forbids correct code is its own
  // defect, so this bans the gate shape only.
  const gateShapes = [...panel.matchAll(/!==\s*['"]unknown['"]/g)].map(m => m[0]);
  assert.deepEqual(gateShapes, [],
    "`!== 'unknown'` is the condition that hid this row; visibility belongs in the gate");
});

test('the row is refreshed while the screen stays open', () => {
  // The second defect, and the one that would have survived the first fix: the
  // ears are STARTED from this same screen, so the ordinary order is open
  // Preferences → press the feature button → look. A single fetch on mount
  // happens before the ear exists, and "not known yet" would then sit there
  // until somebody thought to close Preferences and open it again.
  const panel = panelCode();

  // An interval installed by an effect — not the 2 s job poll, which lives in
  // the `poll` callback and only starts after a POST.
  const effects = [...panel.matchAll(/useEffect\(\(\)\s*=>\s*\{[\s\S]*?\}, \[[^\]]*\]\);/g)]
    .map(m => m[0]);
  const watchers = effects.filter(e => e.includes('setInterval') && e.includes('load()'));
  assert.equal(watchers.length, 1,
    'exactly one effect must keep this screen up to date while it is open');

  // ⚠ And it must stand down while the job poll owns the refresh, so an
  // install does not race two fetches of the same endpoint into one state.
  assert.ok(watchers[0].includes('pollRef.current'),
    'the watcher must yield to the job poll rather than double-fetch');

  // It must also be cleared, or leaving Preferences leaves a timer behind.
  assert.ok(watchers[0].includes('clearInterval'),
    'the watcher must be cleared when the panel unmounts');
});

test('the unknown row has a sentence in both languages', () => {
  const i18n = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'lib', 'i18n.tsx'), 'utf8');
  const hits = [...i18n.matchAll(/'settings\.ears\.speedUnknown':/g)].length;
  assert.equal(hits, 2, `settings.ears.speedUnknown should be in en and ja, found ${hits}`);

  // ⚠ And it must not claim a speed. The whole point of this state is that the
  // machine has not been measured yet.
  for (const bad of ['0.2', '5〜9', 'graphics card (fast']) {
    const line = i18n.split('\n').filter(l => l.includes('settings.ears.speedUnknown'));
    for (const l of line) {
      assert.ok(!l.includes(bad), `the unknown sentence must not assert a speed: ${bad}`);
    }
  }
});
