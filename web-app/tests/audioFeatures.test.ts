import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  FEATURES, EAR_MODEL_JA, EAR_MODEL_OTHER, SINK_PORT_MINE,
  expandFeature, featureSpec, isFeatureRow, isLegacyRow, modelForLanguage,
  normalizeFeature, type FeatureConfig, type FeaturePaths,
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
};

test('every feature kind can actually be started', () => {
  // ⚠ The instrument for the whole layer. A kind in the union with no row in
  // FEATURES is a feature that can be saved from the panel and started by
  // nothing — the shape of last night's AskQuestion defect, where the AI Studio
  // route declared a tool it could not dispatch and the absence was silent
  // because nobody could call it to find out.
  const kinds: FeatureConfig['kind'][] = ['mic-transcribe', 'voicechanger'];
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
  const n = normalizeFeature({ kind: 'voicechanger-ears', language: 'ja' })!;
  assert.equal(n.kind, FEATURES[0].kind);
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
