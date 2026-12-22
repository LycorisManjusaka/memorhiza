import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { missingFromNames, parseRequirements, parseDistProbe, DIST_PROBE_MARKER } from '@/lib/pyDeps';
import { pyDepsPhase, pyDepsActionable } from '@/lib/audioPyGate';
import { loadVoicevoxSpeakers, isSpeakerList } from '@/lib/voicevoxSpeakers';

// ── 2026-12-22: the voice services' Python packages, and VOICEVOX's voices ───
// Three nights of ふわふわ's 180W walking one import forward at a time
// (nexus_identity → pyperclip), and a VOICEVOX that was running while both
// pickers said its voices did not exist. Everything here is injected: this
// machine has all five packages and a cache file, so every failing branch
// would pass by accident.

/** Comments removed, so a cross-file instrument reads behaviour and not prose. */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '');
}

// ── pyDeps ───────────────────────────────────────────────────────────────────

test('requirement specifiers reduce to bare distribution names', () => {
  const req = [
    'requests',
    'SpeechRecognition',
    'pyaudio  # measured: cp312 win_amd64 wheel exists',
    '',
    'vosk-tts[extra]>=0.9',
    '# a whole-line comment',
    'websockets ; python_version >= "3.8"',
  ].join('\n');
  assert.deepEqual(parseRequirements(req),
    ['requests', 'SpeechRecognition', 'pyaudio', 'vosk-tts', 'websockets']);
});

test('matching is PEP 503 normalised in both directions', () => {
  // `SpeechRecognition` is reported by importlib as `SpeechRecognition` and
  // installs as `speechrecognition-…`; `vosk-tts` becomes `vosk_tts`. A
  // case-sensitive or dash-sensitive compare reports an installed package as
  // missing, which arms the button forever on a working machine.
  assert.deepEqual(
    missingFromNames('SpeechRecognition\nvosk-tts\npyperclip',
      ['speechrecognition', 'VOSK_TTS', 'pyperclip']),
    []);
  assert.deepEqual(
    missingFromNames('requests\npyperclip', ['requests']),
    ['pyperclip'],
    'a genuinely absent package must still be named');
});

test('an interpreter that could not be asked reads as NOT MEASURED, not empty', () => {
  // ⚠ The whole point. `null` and `[]` must never be confused: one means
  // "nobody looked", the other means "looked, nothing is absent". Reporting a
  // crashed interpreter as "all five missing" arms a button that cannot help;
  // reporting it as "none missing" hides the only real problem.
  assert.equal(parseDistProbe(''), null);
  assert.equal(parseDistProbe('Traceback (most recent call last): ...'), null);
  assert.equal(parseDistProbe(`${DIST_PROBE_MARKER}not json`), null);
  assert.equal(parseDistProbe(`${DIST_PROBE_MARKER}{"a":1}`), null,
    'a non-array answer is not a package list');
  assert.deepEqual(parseDistProbe(`${DIST_PROBE_MARKER}[]`), [],
    'an interpreter with genuinely nothing installed is [] — measured and empty');
});

test('a runtime banner before the answer does not become part of it', () => {
  // The embeddable runtime greets stdout with warnings on some machines. The
  // marker exists so the answer survives that.
  const out = `Python 3.12.8 warning: blah\n${DIST_PROBE_MARKER}["requests","pyaudio"]\nbye`;
  assert.deepEqual(parseDistProbe(out), ['requests', 'pyaudio']);
});

// ── the panel's gate ─────────────────────────────────────────────────────────

test('ready is a sentence, not a silence', () => {
  // ⚠ 2026-12-21: the ears panel put "which Python runs this engine" under a
  // gate that returns null when nothing is wrong, so the answer was invisible
  // on exactly the two machines that asked for it. This gate has no hidden
  // state: `ready` is a phase with text.
  assert.equal(pyDepsPhase({ bundled: true, missing: [] }, null), 'ready');
  assert.equal(pyDepsActionable('ready'), false, 'but the BUTTON still goes away');
});

test('every not-ready state is distinguishable', () => {
  assert.equal(pyDepsPhase({ bundled: true, missing: ['pyperclip'] }, null), 'missing');
  assert.equal(pyDepsPhase({ bundled: true, missing: null, code: 'no-python' }, null), 'no-python');
  assert.equal(pyDepsPhase({ bundled: true, missing: null, code: 'unreadable' }, null), 'unreadable');
  assert.equal(pyDepsPhase({ bundled: false, missing: [] }, null), 'absent');
  assert.equal(pyDepsPhase(null, null), 'unreadable',
    'no answer from the server is "not measured", never "ready"');
  // A missing field is as unmeasured as an explicit null.
  assert.equal(pyDepsPhase({ bundled: true }, null), 'unreadable');
});

test('a running job outranks a status measured before pip started', () => {
  // The status says "missing" for the entire install — it was taken first.
  assert.equal(
    pyDepsPhase({ bundled: true, missing: ['pyperclip'] }, { phase: 'running' }),
    'installing');
  assert.equal(
    pyDepsPhase({ bundled: true, missing: ['pyperclip'] }, { phase: 'failed', detail: 'pip said no' }),
    'failed');
  assert.equal(pyDepsActionable('failed'), true, 'a failure must be retryable');
  assert.equal(pyDepsActionable('no-python'), false,
    'the button cannot install into an interpreter that does not exist');
});

// ── VOICEVOX voices ──────────────────────────────────────────────────────────

test('a live list wins and is written back to the cache', () => {
  // The write-back is not tidiness: ttsSynth.ts resolves a saved voice NAME to
  // the engine's numeric id through that file. A picker that works and a voice
  // that cannot be spoken would otherwise have the same cause.
  let written: string | null = null;
  return loadVoicevoxSpeakers({
    fetchLive: async () => [{ name: 'ずんだもん', styles: [{ id: 3 }] }],
    readCache: () => { throw new Error('must not be consulted when the engine answered'); },
    writeCache: (t) => { written = t; },
  }).then(r => {
    assert.equal(r.source, 'engine');
    assert.equal(r.refreshed, true);
    assert.ok(written && written.includes('ずんだもん'));
  });
});

test('a failed write-back still returns the voices', async () => {
  const r = await loadVoicevoxSpeakers({
    fetchLive: async () => [{ name: 'a' }],
    readCache: () => '[]',
    writeCache: () => { throw new Error('read-only disk'); },
  });
  assert.equal(r.source, 'engine');
  assert.equal(r.refreshed, false);
  assert.equal(r.speakers.length, 1,
    'refusing to answer because a cache could not be updated would turn a stale file into no voices');
});

test('the cache answers when the engine does not', async () => {
  const r = await loadVoicevoxSpeakers({
    fetchLive: async () => { throw new Error('ECONNREFUSED'); },
    readCache: () => JSON.stringify([{ name: 'cached' }]),
    writeCache: () => { throw new Error('must not write while falling back'); },
  });
  assert.equal(r.source, 'cache');
  assert.equal(r.refreshed, false);
});

test('an engine answering with nothing is not an answer', async () => {
  // A 200 with `[]` (an engine still loading its voices) must fall through to
  // the cache rather than overwrite it with emptiness.
  let written = false;
  const r = await loadVoicevoxSpeakers({
    fetchLive: async () => [],
    readCache: () => JSON.stringify([{ name: 'cached' }]),
    writeCache: () => { written = true; },
  });
  assert.equal(r.source, 'cache');
  assert.equal(written, false, 'an empty live list must never replace a good cache');

  const none = await loadVoicevoxSpeakers({
    fetchLive: async () => null,
    readCache: () => '[]',
    writeCache: () => { written = true; },
  });
  assert.equal(none.source, 'none', 'an empty cache is "none", which reads the same to a user as absent');
  assert.equal(isSpeakerList([]), false);
});

// ── instruments across the language boundary ─────────────────────────────────

test('the panel and the engine agree on the default VAD level', () => {
  // ⚠ Two files, one claim, no compiler on either side. Shipped 2026-12-21
  // defaulting to the library's 2; ふわふわ measured on BOTH her machines that
  // 2 suppresses nearly everything in this pipeline, so the default is 0. If
  // one side moves without the other, the panel shows a strictness the engine
  // is not using — and the reader has no way to see the difference.
  const panel = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'AudioFeaturePanel.tsx'), 'utf8');
  const engine = fs.readFileSync(
    path.resolve(process.cwd(), 'tools', 'ears', 'ear_engine.py'), 'utf8');

  const enginePart = /--vad-level["'],\s*type=int,\s*default=(\d+)/.exec(engine)?.[1];
  assert.ok(enginePart, 'could not find the engine\'s --vad-level default');
  const panelPart = /Number\(feature\?\.vadLevel\)\)\s*\?\s*Number\(feature\.vadLevel\)\s*:\s*(\d+)/
    .exec(panel)?.[1];
  assert.ok(panelPart, 'could not find the panel\'s vadLevel default');
  assert.equal(panelPart, enginePart,
    'the panel default and ear_engine.py --vad-level default must be the same number');

  // And the「（既定）」marker has to point at that same option, or it labels a
  // setting nobody defaults to.
  assert.match(panel, new RegExp(`n === ${enginePart} \\? t\\('audio\\.feature\\.vadDefault'\\)`),
    'the (default) marker must sit on the option that IS the default');
});

test('pip installs into the interpreter the launcher will start', () => {
  // ⚠ THE instrument for this change. On 2026-12-20 a button fetched one ear
  // model while the engine read another, and nothing in either log was wrong.
  // The same shape here would be: packages installed into one Python, service
  // started with a different one, pip exits 0, the window still dies on import.
  //
  // So the route must take its script path from featurePaths() — the same
  // function launchService() uses — and must resolve the interpreter with
  // resolvePythonInterpreter, not pick one of its own.
  // ⚠ CODE ONLY. The first run of this test passed against a deliberately
  // broken route, because the sentence it was looking for also appears in the
  // comment explaining why the route does it that way. An instrument that reads
  // its own docstring is green on a dead function — the ninth time this week.
  const route = stripComments(fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'app', 'api', 'audio', 'py-setup', 'route.ts'), 'utf8'));
  // ⚠ Updated 2026-12-22, when the ear became a SECOND target with its own
  // requirements.txt and its own interpreter. The purpose is unchanged — pip
  // must reach whatever the launcher will start — but there are two of them
  // now, so "the script" became "each target's script".
  assert.match(route, /featurePaths\(\)/,
    'the scripts asked about must come from featurePaths(), not be rebuilt here');
  for (const key of ['voiceChanger', 'earEngine']) {
    assert.ok(route.includes(`fp.${key}`) || route.includes(`featurePaths().${key}`),
      `the dependency check no longer covers ${key}`);
  }
  assert.match(route, /resolvePythonInterpreter\(\s*p\.script/,
    'the interpreter must be resolved from that same script path');
  // Twice: once where the status is read and once where pip is run. Both walk
  // the target list, so both must resolve from the target's own script — one
  // resolution shared between them is the 2026-12-20 defect (button succeeds,
  // engine dies on import, they were never the same Python).
  assert.equal(
    [...route.matchAll(/resolvePythonInterpreter\(\s*\n?\s*p\.script/g)].length, 2,
    'the status path and the install path no longer each resolve per target');
  // pip must be invoked on the resolved interpreter, never on a bare `python`.
  assert.ok(!/spawn\(\s*['"]python/.test(route) && !/run\(\s*['"]python['"]/.test(route),
    'pip must run as `<resolved>/python.exe -m pip`, never a bare `python` from PATH');
  assert.match(route, /\bcmd,\s*\n?\s*\[['"]-m['"],\s*['"]pip['"]/,
    'pip must be run through the resolved interpreter');
  // And success is decided by asking again, not by pip's exit code.
  assert.match(route, /const after = await status\(\)/,
    'pip exiting 0 is not proof the launch can import them — re-measure');
});

test('every state the packages row can show exists in both languages', () => {
  const panel = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'AudioFeaturePanel.tsx'), 'utf8');
  const i18n = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'lib', 'i18n.tsx'), 'utf8');
  const keys = [...panel.matchAll(/t\('(audio\.feature\.py[A-Za-z]+)'\)/g)].map(m => m[1]);
  assert.ok(keys.length >= 7, `expected the py* states to be shown; found ${keys.length}`);
  for (const k of new Set(keys)) {
    const hits = [...i18n.matchAll(new RegExp(`'${k.replace(/\./g, '\\.')}':`, 'g'))].length;
    assert.equal(hits, 2, `${k} must have both a ja and an en string (found ${hits})`);
  }
});

test('the Voicevox "not found" message no longer sends the reader to a cache file', () => {
  // ⚠ On 2026-12-22 this was the most misleading sentence in the app: ふわふわ
  // had VOICEVOX running and was told to go look at speakers.json, a file
  // written only by a program needing five Python packages she did not have.
  const i18n = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'lib', 'i18n.tsx'), 'utf8');
  const lines = i18n.split(/\r?\n/);
  const idx = lines.findIndex(l => l.includes("'voice.noVoicevox'"));
  assert.ok(idx >= 0);
  const body = lines.slice(idx, idx + 4).join('\n');
  assert.ok(!/speakers\.json/.test(body.replace(/^\s*\/\/.*$/gm, '')),
    'the user-facing string must not name the cache file as the source');
});

// ── 2026-12-22: the ear is a second target, not the same one ─────────────────

test('the dependency check asks BOTH audio folders, with each folder\'s own script', () => {
  // ⚠ The false green this would otherwise print. tools/ears has its own
  // requirements.txt and resolves its own interpreter — on 180W the sinks and
  // the ear ran from different Pythons — and PyAudioWPatch is the first package
  // only the ear needs. Asking the voice changer alone would answer "✓ 準備済み"
  // about a feature that cannot start.
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src', 'app', 'api', 'audio', 'py-setup', 'route.ts'), 'utf8');

  // Structural, not spelling: both engine paths must reach the target list, and
  // the resolution must be per-target.
  const list = src.match(/function targets\(\)[\s\S]*?\n}/);
  assert.ok(list, 'targets() has been renamed or removed');
  assert.ok(/voiceChanger/.test(list![0]) && /earEngine/.test(list![0]),
    'targets() no longer covers both the sinks and the ear');

  // pip must be run once per target, against that target's own interpreter —
  // a single resolution shared by both is the 2026-12-20 defect (the button
  // succeeds, the engine dies on import, they were never the same Python).
  assert.ok(/for \(const \{ p, r \} of resolvedAll\)/.test(src),
    'the install no longer walks the targets one at a time');
  // Which interpreter each target gets is pinned by the test above; this one
  // only holds that the loop exists at all.

  // And the merge has to be pessimistic: one half unmeasured cannot read as
  // "nothing missing".
  assert.ok(/unmeasured[\s\S]{0,120}\?\s*null/.test(src),
    'an unmeasured half no longer wins over "nothing missing"');
});
