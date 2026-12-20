import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  EAR_MODELS, hfCacheFolder, earsCacheDir, earModelPresent, describeEarsSetup,
  type EarModelState,
} from '@/lib/earsSetup';

// ── 2026-12-20: the ears' models get a button ────────────────────────────────
// ふわふわ waited on one of the recognizer's silent first-run downloads and
// concluded it had broken ("900 MB is not a large file"). Nothing had broken.
// Everything below is injected rather than read off this disk: this machine has
// both models already, so every "missing" case would silently pass.

test('the cache folder name matches what HuggingFace actually writes', () => {
  // Not derived from documentation. These two folder names are sitting in the
  // recognizer's .cache on this machine right now, which is the only reason
  // this button can claim "what it downloads, the recognizer reads".
  assert.equal(hfCacheFolder('kotoba-tech/kotoba-whisper-v1.1'),
    'models--kotoba-tech--kotoba-whisper-v1.1');
  assert.equal(hfCacheFolder('Systran/faster-whisper-medium'),
    'models--Systran--faster-whisper-medium');
});

test('the download target is the recognizer\'s own cache, not local_data', () => {
  // recognize.exe hardcodes download_root to `<its own dir>/.cache`
  // (__main__.py:251,257) with no flag to change it. Putting the bytes anywhere
  // else would leave a model nothing reads.
  assert.equal(
    earsCacheDir('C:\\dev\\recognize-main\\src\\py-recognition\\dist\\recognize\\recognize.exe'),
    path.join('C:\\dev\\recognize-main\\src\\py-recognition\\dist\\recognize', '.cache'));

  // No recognizer configured is not an error state to paper over: without an
  // exe there is no reader for the bytes and no folder to put them in.
  assert.equal(earsCacheDir(''), null);
  assert.equal(earsCacheDir(null), null);
  assert.equal(earsCacheDir(undefined), null);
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
  const cache = 'C:\\x\\.cache';

  assert.equal(describeEarsSetup(both, null, cache).code, 'ready');
  assert.deepEqual(describeEarsSetup(half, null, cache).missing, ['other']);
  assert.equal(describeEarsSetup(half, null, cache).code, 'partial');
  assert.equal(describeEarsSetup(none, null, cache).code, 'none');

  // A missing recognizer outranks the models: there is no point naming which
  // model is absent when there is nowhere to put either of them.
  assert.equal(describeEarsSetup(none, null, null).code, 'no-recognizer');
});

test('a failure carries the downloader\'s own words, and a run carries bytes', () => {
  const st: EarModelState[] = [{ key: 'ja', repoId: 'x', present: false }];
  const failed = describeEarsSetup(st, {
    phase: 'failed', model: 'ja', detail: 'downloading x: [Errno 11001] getaddrinfo failed',
    startedAt: 1, endedAt: 2,
  }, 'C:\\x\\.cache');
  assert.equal(failed.code, 'failed');
  assert.match(failed.detail!, /getaddrinfo failed/,
    'the reason from pip/HuggingFace must survive to the screen verbatim');

  const running = describeEarsSetup(st, {
    phase: 'running', model: 'ja', detail: 'fetching', startedAt: Date.now() - 5000,
  }, 'C:\\x\\.cache', 412 * 1024 * 1024);
  assert.equal(running.code, 'running');
  assert.ok(running.bytes! > 0, 'MB-on-disk is the measurable half of progress');

  // ⚠ A measured zero is withheld, not printed: ふわふわ read "0.0 MB on disk"
  // as "stopped" when it meant "nothing probed yet".
  const zero = describeEarsSetup(st, {
    phase: 'running', model: 'ja', detail: 'fetching', startedAt: Date.now(),
  }, 'C:\\x\\.cache', 0);
  assert.equal(zero.bytes, undefined);
});

test('the Japanese model is the one recognize.exe actually loads today', () => {
  // This is the promise the button can keep. kotoba-whisper-v2.0-faster scores
  // better on the bilingual card's own CER table and is half the size, and it
  // loaded and transcribed Japanese correctly here on 2026-12-20 — but nobody
  // has yet run recognize.exe itself against it, and on a machine with no model
  // at all, a download the recognizer cannot open leaves the ears with nothing.
  const ja = EAR_MODELS.find(m => m.key === 'ja')!;
  assert.equal(ja.repoId, 'kotoba-tech/kotoba-whisper-v1.1');
  assert.equal(ja.method, 'kotoba_whisper');

  const other = EAR_MODELS.find(m => m.key === 'other')!;
  assert.equal(other.method, 'faster_whisper',
    'the non-Japanese ear goes through --whisper_model, which takes any repo id');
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

test('the panel stays silent when both models are present', () => {
  // ⚠ This gate is deliberate AND it has a cost, both recorded on 2026-12-20.
  // Deliberate: a control that is present and green on every install trains
  // people to stop reading the area. The cost: a line added inside this
  // component claiming to print "on EVERY machine" never appeared on either of
  // ふわふわ's machines, because both were ready and idle. So the gate stays,
  // and anything that must be readable on a WORKING machine belongs elsewhere.
  const panel = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'EarsSetupPanel.tsx'), 'utf8');
  assert.match(panel, /code === 'ready'\)\s*return null/,
    'removing this gate puts a permanently green control in Preferences');
});
