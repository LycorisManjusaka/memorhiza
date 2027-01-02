import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  FEATURES, EAR_MODEL_JA, EAR_MODEL_OTHER, SINK_PORT_MINE,
  expandFeature, featureSpec, isFeatureRow, isLegacyRow, modelForLanguage,
  normalizeFeature, collidesWithOutput, SINK_PORT_OTHERS,
  type FeatureConfig, type FeaturePaths,
} from '@/lib/audioFeatures';

// ── 2026-12-21: one functional service → one button ─────────────────────────
// audio_services.json is a list of PROCESSES. ふわふわ had to remember which
// combination of them made each of her four actual workflows, and the panel
// could not help because from its side a combination did not exist. The feature
// layer stores the CHOICE and derives the processes, so the two cannot drift.
//
// Everything below is injected. The machine this runs on has a working audio
// setup, so any "missing" or "wrong device" case would otherwise pass silently.

const PATHS: FeaturePaths = {
  earEngine: 'C:/x/web-app/tools/ears/ear_engine.py',
  voiceService: 'C:/x/web-app/tools/voicechanger/voice_service.py',
  voiceServiceConfirm: 'C:/x/web-app/tools/voicechanger/voice_service_confirm.py',
  voiceChanger: 'C:/x/web-app/tools/voicechanger/voice_changer.py',
  earService: 'C:/x/web-app/tools/voicechanger/ear_service.py',
};

test('every feature kind can actually be started', () => {
  // ⚠ The instrument for the whole layer. A kind in the union with no row in
  // FEATURES is a feature that can be saved from the panel and started by
  // nothing — the shape of last night's AskQuestion defect, where the AI Studio
  // route declared a tool it could not dispatch and the absence was silent
  // because nobody could call it to find out.
  const kinds: FeatureConfig['kind'][] = ['mic-transcribe', 'voicechanger', 'voicechanger-ears'];
  for (const k of kinds) {
    assert.ok(featureSpec(k), `FeatureKind "${k}" has no row in FEATURES`);
    const rows = expandFeature({ kind: k, language: 'ja' }, PATHS);
    assert.ok(rows.length >= 2, `"${k}" expands to ${rows.length} process(es)`);
  }
  assert.equal(FEATURES.length, kinds.length,
    'FEATURES and the FeatureKind union disagree on how many features exist');
});

test('the composition is a sink plus an ear, in that order', () => {
  // Order is load-bearing: startSession walks forwards, so the socket has to be
  // bound before the ear that pushes text at it comes up.
  const rows = expandFeature({ kind: 'mic-transcribe', language: 'ja' }, PATHS);
  assert.equal(rows[0].path, PATHS.voiceService);
  assert.equal(rows[1].path, PATHS.earEngine);
  assert.equal(rows[0].probe.port, SINK_PORT_MINE);
});

test('the ear is probed on its own status port, never on the sink', () => {
  // 13000 is held by the ear's CONSUMER. Probing it answers "is the thing that
  // receives transcripts up", which is true whenever a session runs — so a dead
  // ear would report green and Start would answer "already running".
  const rows = expandFeature({ kind: 'mic-transcribe', language: 'ja' }, PATHS);
  const ear = rows.find(r => r.path === PATHS.earEngine)!;
  assert.notEqual(ear.probe.port, SINK_PORT_MINE);
  assert.equal(ear.probe.type, 'tcp');
});

test('the microphone goes to the ear and to nothing else', () => {
  // Measured 2026-12-20: voice_service.py, voice_service_confirm.py and
  // voice_changer.py open no input device at all. Handing any of them a mic
  // would be an argument its program does not understand — and resolveArgs
  // would warn about a flag it never asked for.
  const rows = expandFeature(
    { kind: 'voicechanger', language: 'ja', micName: 'CABLE-A Output' }, PATHS);
  const withMic = rows.filter(r => r.micName);
  assert.equal(withMic.length, 1);
  assert.equal(withMic[0].path, PATHS.earEngine);
});

test('the beep checkbox swaps the sink, and always passes the language', () => {
  // ⚠ voice_service_confirm.py's --lang DEFAULTS TO RUSSIAN. A Japanese session
  // with the box ticked would announce itself in Russian if the flag were left
  // off, and nothing would error.
  const off = expandFeature({ kind: 'mic-transcribe', language: 'ja' }, PATHS);
  assert.equal(off[0].path, PATHS.voiceService);

  const on = expandFeature({ kind: 'mic-transcribe', language: 'ja', confirm: true }, PATHS);
  assert.equal(on[0].path, PATHS.voiceServiceConfirm);
  const i = on[0].args!.indexOf('--lang');
  assert.ok(i >= 0, '--lang was not passed');
  assert.equal(on[0].args![i + 1], 'ja');
});

test('the beep is ignored for the voice changer, which is its own sink', () => {
  const rows = expandFeature({ kind: 'voicechanger', language: 'ja', confirm: true }, PATHS);
  assert.equal(rows[0].path, PATHS.voiceChanger);
  assert.equal(normalizeFeature({ kind: 'voicechanger', language: 'ja', confirm: true })!.confirm,
    undefined, 'a confirm flag was stored for a feature that cannot use it');
});

test('language picks the model, and the person never sees the mapping', () => {
  assert.equal(modelForLanguage('ja'), EAR_MODEL_JA);
  assert.equal(modelForLanguage('ru'), EAR_MODEL_OTHER);
  assert.equal(modelForLanguage('en'), EAR_MODEL_OTHER);
  assert.equal(modelForLanguage(''), EAR_MODEL_OTHER);

  const ru = expandFeature({ kind: 'mic-transcribe', language: 'ru' }, PATHS);
  const ear = ru.find(r => r.path === PATHS.earEngine)!;
  const m = ear.args!.indexOf('--model');
  assert.equal(ear.args![m + 1], EAR_MODEL_OTHER);
});

test('the models named here are the ones the engine actually loads', () => {
  // ⚠ The same drift this house already paid for once: a button that downloads
  // one model while the engine loads another spends ~1.4 GB and leaves the ears
  // exactly as deaf. earsSetup.test.ts holds the download side; this holds the
  // launch side, because the feature layer passes --model explicitly.
  const engine = fs.readFileSync(
    path.join(process.cwd(), 'tools', 'ears', 'ear_engine.py'), 'utf-8');
  assert.ok(engine.includes(EAR_MODEL_JA),
    `ear_engine.py does not mention ${EAR_MODEL_JA}`);
});

test('derived rows are distinguishable from hand-registered ones', () => {
  // The prefix is what lets "stop the previous feature" avoid touching the work
  // PC's teams_bridge.py. Without it the only alternative is "stop everything
  // the feature did not generate", which is exactly that row.
  for (const r of expandFeature({ kind: 'voicechanger', language: 'ja' }, PATHS)) {
    assert.ok(isFeatureRow(r), `${r.id} is not marked as a feature row`);
  }
  assert.equal(isFeatureRow({ id: 'teams_bridge' }), false);
  assert.equal(isFeatureRow(null), false);
});

test('the legacy sweep names programs, and spares anything it does not know', () => {
  // ⚠ トカゲくん, 2026-12-21: this PC's list can go, but the work PC's
  // teams_bridge.py was registered by hand and must survive. A rule of the form
  // "drop what the feature does not generate" would delete precisely that.
  assert.equal(isLegacyRow({ path: 'C:/dev/recognize-main/dist/recognize/recognize.exe' }), true);
  assert.equal(isLegacyRow({ path: 'C:/x/web-app/tools/voicechanger/voice_changer.py' }), true);
  assert.equal(isLegacyRow({ path: 'C:/x/web-app/tools/voicechanger/ear_service.py' }), true);
  assert.equal(isLegacyRow({ path: '"C:/x/tools/ears/ear_engine.py"' }), true);

  assert.equal(isLegacyRow({ path: 'C:/work/teams_bridge.py' }), false);
  assert.equal(isLegacyRow({ path: 'C:/x/some_other_tool.exe' }), false);
  assert.equal(isLegacyRow({ path: '' }), false);
  assert.equal(isLegacyRow(undefined), false);
});

test('a saved choice from a newer Memorhiza does not wedge this one', () => {
  // audio_services.json is rclone-synced between machines. A kind this build
  // does not know has to read as the first feature, not throw on load.
  // ⚠ This fixture WAS 'voicechanger-ears' and the test failed on 2026-12-22
  // when that kind shipped — correctly: it had stopped being unknown. The name
  // below is deliberately not a feature, and if it ever becomes one this test
  // will say so again rather than quietly asserting nothing.
  const n = normalizeFeature({ kind: 'telepathy', language: 'ja' })!;
  assert.equal(n.kind, FEATURES[0].kind);
  assert.ok(!FEATURES.some(f => f.kind === ('telepathy' as any)));
  assert.equal(normalizeFeature(null), null);
  assert.equal(normalizeFeature({ kind: 'mic-transcribe' })!.language, 'ja');
});

test('every catalog row has both of its sentences in both languages', () => {
  // ふわふわ was handed one untranslated English line on 2026-12-19. A feature
  // whose description falls through to English is the same defect, one layer up.
  const src = fs.readFileSync(path.join(process.cwd(), 'src', 'lib', 'i18n.tsx'), 'utf-8');
  for (const f of FEATURES) {
    for (const suffix of ['', 'Desc']) {
      const key = `'audio.feature.${f.key}${suffix}'`;
      const hits = src.split(key).length - 1;
      assert.equal(hits, 2, `${key} appears ${hits} time(s); both ja and en need it`);
    }
  }
});

test('the panel does not reach a module that imports path or fs', () => {
  // ⚠ 2026-12-18 broke the 3000 build exactly this way: a client component
  // reached `fs` transitively. `tsc` passes and `node --test` passes, because
  // the tests run on the Node side — so the only guard is structural.
  const panel = fs.readFileSync(
    path.join(process.cwd(), 'src', 'components', 'AudioFeaturePanel.tsx'), 'utf-8');
  assert.ok(panel.includes("'use client'") || panel.includes('"use client"'));

  // Read the import SPECIFIERS, not the whole file: a substring search would
  // also hit the header comment, which names every one of these on purpose.
  const specifiers = [...panel.matchAll(/^\s*import[^'"]*['"]([^'"]+)['"]/gm)].map(m => m[1]);
  assert.ok(specifiers.length > 0, 'no imports were parsed — the regex has rotted');
  const forbidden = ['fs', 'path', 'child_process',
    '@/lib/audioFeatures', '@/lib/audioServices', '@/lib/nativeEar'];
  for (const s of specifiers) {
    assert.ok(!forbidden.includes(s), `AudioFeaturePanel.tsx imports ${s}`);
  }
});

// ── 2026-12-22: the third feature, and the ear that hears the room ───────────

test('the outside-voice feature is a voice changer plus a second sink and ear', () => {
  const rows = expandFeature(
    { kind: 'voicechanger-ears', language: 'ja', micName: 'My Mic', outsideDevice: 'Headphones' },
    PATHS,
  );
  assert.deepEqual(rows.map(r => r.id), [
    'feature-voice-changer', 'feature-ear-mine', 'feature-ear-service', 'feature-ear-others',
  ]);
  // Order is load-bearing in both halves: each sink must be bound before the
  // ear that pushes text at it, and startSession walks this array forwards.
  assert.ok(rows.indexOf(rows.find(r => r.id === 'feature-ear-service')!)
    < rows.indexOf(rows.find(r => r.id === 'feature-ear-others')!));
  const others = rows.find(r => r.id === 'feature-ear-others')!;
  assert.ok(others.args?.includes('--loopback'),
    'the outside ear captures a microphone instead of the room');
  assert.equal(others.args?.[others.args.indexOf('--port') + 1], String(SINK_PORT_OTHERS));
  assert.equal(rows.find(r => r.id === 'feature-ear-service')!.probe?.port, SINK_PORT_OTHERS);
});

test('two ears never share a status port', () => {
  // ⚠ The false green this whole layer can produce. Both ears are probed on
  // their status port, so one shared port makes the second one's probe answer
  // for the first — Start reports "already running" about a process that never
  // launched, and the room is never transcribed.
  const rows = expandFeature({ kind: 'voicechanger-ears', language: 'ja' }, PATHS);
  const ports = rows.map(r => r.probe?.port).filter(Boolean);
  assert.equal(new Set(ports).size, ports.length, `status/sink ports collide: ${ports}`);
});

test('the outside ear takes the OUTPUT device, and the mic stays with the mic', () => {
  // Two devices, two meanings. Handing the microphone's name to the loopback ear
  // would transcribe the speaker twice and the room never.
  const rows = expandFeature(
    { kind: 'voicechanger-ears', language: 'ja', micName: 'My Mic', outsideDevice: 'Headphones' },
    PATHS,
  );
  assert.equal((rows.find(r => r.id === 'feature-ear-mine') as any).micName, 'My Mic');
  assert.equal((rows.find(r => r.id === 'feature-ear-others') as any).micName, 'Headphones');
  // And the plain voice changer grows neither of the extra rows nor the flag.
  const plain = expandFeature({ kind: 'voicechanger', language: 'ja' }, PATHS);
  assert.equal(plain.length, 2);
  assert.ok(!plain.some(r => r.args?.includes('--loopback')));
});

test('an endpoint Memorhiza plays to is named as a collision', () => {
  const outs = ['X2483/2481 (NVIDIA High Definition Audio)', 'Speakers (USB PnP Sound Device)'];
  // The suffix PyAudioWPatch adds must not defeat the comparison.
  assert.equal(
    collidesWithOutput('Speakers (USB PnP Sound Device) [Loopback]', outs),
    'Speakers (USB PnP Sound Device)',
  );
  // Truncated both ways: PortAudio cuts at 31 characters, device_settings.json
  // holds a hand-written keyword. Neither side is reliably the longer one.
  assert.ok(collidesWithOutput('X2483/2481 (NVIDIA High Definit [Loopback]', outs));
  assert.ok(collidesWithOutput('Speakers', outs));
  // A genuinely separate endpoint is clean, and so is "no choice made".
  assert.equal(collidesWithOutput('CABLE-B Output [Loopback]', outs), null);
  assert.equal(collidesWithOutput('', outs), null);
  assert.equal(collidesWithOutput('[Loopback]', outs), null);
  // ⚠ An empty output list means "nothing known to collide with", not "unknown":
  // a fresh install has no voice changer configured and must not be warned.
  assert.equal(collidesWithOutput('Anything', []), null);
  assert.equal(collidesWithOutput('Anything', [null, undefined, '  ']), null);
});

test('the collision check is shared, not copied', () => {
  // ⚠ The instrument for the boundary itself. If this module ever imports
  // anything, it stops being reachable from the client component and the twelve
  // lines get written a second time — which is how they drift.
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src', 'lib', 'audioOutputCollision.ts'), 'utf-8');
  const imports = [...src.matchAll(/^\s*import\b/gm)];
  assert.equal(imports.length, 0, 'audioOutputCollision.ts has grown an import');
  const panel = fs.readFileSync(
    path.join(process.cwd(), 'src', 'components', 'AudioFeaturePanel.tsx'), 'utf-8');
  assert.ok(panel.includes("from '@/lib/audioOutputCollision'"),
    'the panel no longer uses the shared check');
});

test('every row accepts the flags the composition sends it, checked against ITS OWN script', () => {
  // ⚠ TS writes these; Python decides whether they exist. No compiler looks at
  // this boundary, and a flag the script does not know makes argparse exit 2 —
  // in a console window, after the panel has reported a successful start.
  //
  // 2027-01-02: this used to pool every row's flags and check them all against
  // ear_engine.py alone. That both failed on flags belonging to a sibling sink
  // (ear_service.py's --lang) and would have waved through a missing flag on a
  // sink that happened to share names with the ear. Check each row against the
  // file that row actually launches.
  const scriptFile = (p: string): string => {
    const base = path.basename(p);
    if (base === 'ear_engine.py') return path.join('tools', 'ears', base);
    return path.join('tools', 'voicechanger', base);
  };
  const rows = [
    ...expandFeature(
      { kind: 'voicechanger-ears', language: 'ja', micName: 'M', outsideDevice: 'H',
        dbThreshold: 85, vadLevel: 1 }, PATHS),
    ...expandFeature({ kind: 'mic-transcribe', language: 'en', confirm: true }, PATHS),
    ...expandFeature({ kind: 'mic-transcribe', language: 'ja' }, PATHS),
  ];
  const sources = new Map<string, string>();
  let checkedFlags = 0;
  for (const r of rows) {
    const file = path.join(process.cwd(), scriptFile(r.path));
    if (!sources.has(file)) sources.set(file, fs.readFileSync(file, 'utf-8'));
    const src = sources.get(file)!;
    for (const a of r.args || []) {
      if (!a.startsWith('--')) continue;
      checkedFlags += 1;
      assert.ok(src.includes(`"${a}"`), `${path.basename(r.path)} has no ${a} (row ${r.id})`);
    }
  }
  assert.ok(checkedFlags >= 8, `only ${checkedFlags} flags checked — the fixture went blind`);
  // Pin explicitly: the outside logger receives the outside language via --lang.
  const outsideSvc = rows.find(r => r.id === 'feature-ear-service')!;
  const i = outsideSvc.args!.indexOf('--lang');
  assert.ok(i >= 0 && outsideSvc.args![i + 1] === 'ja', 'outside logger must receive --lang ja');
});

test('the ear reports how much silence it supplied, even when none', () => {
  // ⚠ A convenient zero, 2026-12-19's rule applied to this engine: on a loopback
  // capture "0 padded" and "this build cannot pad" are different facts, and a
  // missing key makes them the same absence. Reported inside the block that
  // already fires once any read has happened.
  const engine = fs.readFileSync(
    path.join(process.cwd(), 'tools', 'ears', 'ear_engine.py'), 'utf-8');
  assert.ok(engine.includes('"padded_reads"'), 'the status snapshot dropped padded_reads');
  assert.ok(/METER\.padded \+= 1/.test(engine), 'nothing increments the padded counter');
});

test('the two ears select their languages and models independently after saving', () => {
  for (const [mic, outside] of [['ja', 'en'], ['en', 'ja'], ['ru', '']]) {
    const cfg = normalizeFeature({ kind: 'voicechanger-ears', language: mic, outsideLanguage: outside || undefined })!;
    const rows = expandFeature(cfg, PATHS);
    for (const [index, lang] of [[1, mic], [3, outside || mic]] as const) {
      const args = rows[index].args!;
      assert.equal(args[args.indexOf('--language') + 1], lang);
      assert.equal(args[args.indexOf('--model') + 1], lang === 'ja' ? EAR_MODEL_JA : EAR_MODEL_OTHER);
    }
  }
});
