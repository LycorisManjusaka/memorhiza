import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  EAR_MODELS, hfCacheFolder, earModelsDir, earModelPresent, describeEarsSetup,
  type EarModelState,
} from '@/lib/earsSetup';
import { earsPanelVisible } from '@/lib/earsPanelGate';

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
  const running = rebuilds.filter(s => /phase: 'running'|phase: 'failed'/.test(s));
  assert.ok(running.length >= 2, `expected the job to be rewritten in several places, saw ${running.length}`);
  for (const s of running) {
    assert.ok(/bytesAtStart|\.\.\.keep\(\)/.test(s),
      'a job rewrite that omits bytesAtStart silently turns the MB counter off:\n' + s);
  }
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
