/**
 * What a person actually wants to switch on, and which processes that is.
 *
 * WHY THIS LAYER EXISTS
 * audio_services.json is a flat list of processes. That shape is right for
 * starting and stopping things — see audioServices.ts — and wrong for choosing
 * what to run, because the useful unit is a COMBINATION. ふわふわ, 2026-12-21,
 * after four of them had accumulated:
 *
 *   "機能的な「サービス」は数字（1〜4）で書いたけれど、それを実行するには列挙した
 *    audio_services.json の中の物を正しい組み合わせとして実行しなければならなかっ
 *    たのよ。それが複雑で、おかしいの。一つの機能的なサービス→一つのボタンでやり
 *    たいの。"
 *
 * The combinations were never written down anywhere. They lived in her memory,
 * and the panel could not help, because from the panel's side there was no such
 * thing as a combination — only rows, each of which could be toggled
 * independently into a configuration that silently does nothing.
 *
 * ⚠ THE COMPOSITION IS DERIVED, NOT STORED
 * This is the whole point, and it is the reason this file is pure. What gets
 * saved is the CHOICE (kind + language + mic + confirm). The process list is
 * computed from it on every start. If it were stored, the two would drift — the
 * exact shape this house keeps finding (user_identity's two stores, the vosk
 * check that read one place while the data lived in another, the comment in one
 * file that justified a decision in another). A derived list cannot drift from
 * the choice it was derived from.
 *
 * ⚠ ONE FEATURE AT A TIME — A FACT, NOT A POLICY
 * Every feature's sink binds 13000. Nothing enforced this before, so the second
 * one launched, failed to bind, and left a console window open looking started.
 * The feature layer is what makes "stop the other one first" sayable at all.
 *
 * ⚠ WHAT IS MEASURED AND WHAT IS NOT, 2026-12-22
 * The third feature — the voice changer PLUS a second ear on what the machine is
 * playing — captures through WASAPI loopback rather than a second paid virtual
 * cable. What was measured on this machine: the loopback stream carries real
 * audio (peak RMS 6875 while a wav played, 0 empty reads), and an IDLE endpoint
 * returns no frames at all rather than quiet ones, which blocks the first read
 * indefinitely. install_loopback_pacer in ear_engine.py exists for the second of
 * those. What was NOT measured: any of it on a physical output endpoint — the
 * only loopback device visible from this session was the Remote Desktop one —
 * and nothing at all with real overlapping voices in a room.
 */

import type { ServiceDef } from './audioServices';
import { EAR_STATUS_PORT, nativeEarServiceDef } from './nativeEar';
// Re-exported, not re-implemented: the panel needs the same answer and
// cannot import this module. See audioOutputCollision.ts.
export { collidesWithOutput } from './audioOutputCollision';

export type FeatureKind = 'mic-transcribe' | 'voicechanger' | 'voicechanger-ears';

/** Where the second ear listens: 13001, which ear_service.py binds and logs. */
export const SINK_PORT_OTHERS = 13001;

export interface FeatureConfig {
  kind: FeatureKind;
  /** Recognition language. Picks the model; see modelForLanguage. */
  language: string;
  /** Microphone, BY NAME — never an index (nexus_identity.py's header). */
  micName?: string;
  /**
   * Beep before reading out, and confirm. voice_service_confirm.py instead of
   * voice_service.py.
   *
   * Orthogonal to language, which is why it is a checkbox and not a third
   * feature. トカゲくん, 2026-12-21: on the work PC he watches the text appear
   * and wants no beep; パイロット used transcription alone in VRChat with
   * ナビゲーター, where without the beep there is nothing to notice.
   *
   * Only meaningful for `mic-transcribe`: the voice changer is its own sink.
   */
  confirm?: boolean;
  /**
   * Fixed silence threshold in dB. 0 = measure the room at startup instead.
   *
   * ⚠ A PROPERTY OF THE MACHINE, NOT OF THE MICROPHONE.
   * ふわふわ, 2026-12-21: "同じマイクは、このPCでは暴走するけれど、180Wでは普通
   * に動くの。抑える必要があるのはこのPCだけよ" — and the VRChat side needs no
   * suppression on either. Settings live per host already (audio_services.json
   * is keyed by machine), so this field is in the right place to differ.
   *
   * The scale is recognize.exe's `--mic_db_threshold` with its conversion
   * (10**(db/20)), deliberately: a value that worked over there has to mean the
   * same thing here. 60 dB ≈ 1000, 85 dB ≈ 17783.
   */
  dbThreshold?: number;
  /**
   * Speech-detection strictness 0–3, the scale ふわふわ remembered from
   * recognize.exe's `--vad_google_mode`. 2 is the library default, so leaving
   * it alone changes nothing.
   */
  vadLevel?: number;
  /**
   * The OUTPUT device whose sound the second ear captures, by name.
   *
   * Only meaningful for `voicechanger-ears`. Empty means "whatever this machine
   * is playing through" — the default output's loopback.
   */
  outsideDevice?: string;
  /** Older choices used the microphone language for both inputs. */
  outsideLanguage?: string;
}

/** Fixed by the engines themselves — voice_service.py takes no --port at all. */
export const SINK_PORT_MINE = 13000;

export const EAR_MODEL_JA = 'kotoba-tech/kotoba-whisper-v2.0-faster';
export const EAR_MODEL_OTHER = 'Systran/faster-whisper-medium';

/**
 * Which model transcribes this language.
 *
 * The feature owns this mapping so the person never meets it. ふわふわ asked for
 * exactly that: "言語は指定できる、日本語だったら kotoba-whisper-v2.0-faster、
 * それ以外だと faster-whisper-medium".
 *
 * ⚠ Measured 2026-12-21, both on GPU with the same three sentences: medium
 * transcribes Japanese too, so this is a quality choice and not a capability
 * one — kotoba's published Japanese CER is 9.2/8.4/11.6 against medium's 33.2.
 * In the other direction kotoba is Japanese-only, and the bilingual build that
 * does speak Russian TRANSLATES it into English without erroring, which is why
 * that one is not in this table at all.
 */
export function modelForLanguage(language: string): string {
  return /^ja/i.test(String(language || '').trim()) ? EAR_MODEL_JA : EAR_MODEL_OTHER;
}

/** Absolute paths the composition needs. Resolved by the caller, not here. */
export interface FeaturePaths {
  earEngine: string;
  voiceService: string;
  voiceServiceConfirm: string;
  voiceChanger: string;
  earService: string;
}

export interface FeatureSpec {
  kind: FeatureKind;
  /** i18n key suffix; the panel renders the name and the one-line description. */
  key: 'micTranscribe' | 'voiceChanger' | 'voiceChangerEars';
  /** Does this feature read out through a TTS engine the panel should warm up? */
  usesVoice: boolean;
  /** Is the beep checkbox meaningful here? */
  supportsConfirm: boolean;
  /** Does it capture an output device, and so need one chosen? */
  needsOutsideDevice?: boolean;
}

/**
 * Every feature that can be switched on, in the order they are offered.
 *
 * Exhaustive over FeatureKind on purpose — `tests/audioFeatures.test.ts` fails
 * if a kind is added to the union without a row here, because a kind with no
 * row is a feature that can be saved and never started.
 */
export const FEATURES: readonly FeatureSpec[] = [
  { kind: 'mic-transcribe', key: 'micTranscribe', usesVoice: false, supportsConfirm: true },
  { kind: 'voicechanger', key: 'voiceChanger', usesVoice: true, supportsConfirm: false },
  {
    kind: 'voicechanger-ears',
    key: 'voiceChangerEars',
    usesVoice: true,
    supportsConfirm: false,
    needsOutsideDevice: true,
  },
] as const;

export function featureSpec(kind: FeatureKind): FeatureSpec | undefined {
  return FEATURES.find(f => f.kind === kind);
}

/**
 * Which engine receives this feature's transcripts on 13000.
 *
 * ⚠ voice_service.py hardcodes `PORT = 13000` and takes no arguments at all;
 * voice_service_confirm.py takes `--port` and `--lang`, and its --lang DEFAULTS
 * TO RUSSIAN. Leaving that default in place would mean a Japanese session with
 * the checkbox ticked quietly announces itself in Russian, so the language is
 * always passed explicitly.
 */
function sinkFor(cfg: FeatureConfig, paths: FeaturePaths): ServiceDef {
  if (cfg.kind === 'voicechanger' || cfg.kind === 'voicechanger-ears') {
    return {
      id: 'feature-voice-changer',
      label: `STTS voice changer → ${SINK_PORT_MINE}`,
      kind: 'python',
      path: paths.voiceChanger,
      args: [],
      // ⚠ Probed by COMMAND LINE, not by port. voice_changer.py binds 13000 as
      // a websocket server, but an earlier session's orphaned socket can hold
      // that port after the process itself is gone — and then Start answers
      // "already running" about nothing. The live config has used a process
      // probe for this one since August.
      probe: { type: 'process', match: 'voice_changer.py' },
      enabled: true,
      showConsole: true,
    };
  }
  if (cfg.confirm) {
    return {
      id: 'feature-voice-service-confirm',
      label: `Voice logger + beep (${cfg.language}) → ${SINK_PORT_MINE}`,
      kind: 'python',
      path: paths.voiceServiceConfirm,
      args: ['--port', String(SINK_PORT_MINE), '--lang', cfg.language],
      probe: { type: 'tcp', port: SINK_PORT_MINE },
      enabled: true,
      showConsole: true,
    };
  }
  return {
    id: 'feature-voice-service',
    label: `Voice logger → ${SINK_PORT_MINE}`,
    kind: 'python',
    path: paths.voiceService,
    args: [],
    probe: { type: 'tcp', port: SINK_PORT_MINE },
    enabled: true,
    showConsole: true,
  };
}

/**
 * The processes this feature is made of, in launch order.
 *
 * Order is load-bearing and the reason this returns an array rather than a set:
 * startSession walks it forwards so a sink is listening before the ear that
 * pushes text at it, and stopSession walks it backwards.
 *
 * ⚠ Every row's id is prefixed `feature-`. That prefix is what lets the runtime
 * tell a derived row from one a person registered by hand, which is the only
 * way "stop the previous feature" can avoid touching somebody's custom service.
 *
 * ⚠ The mic goes to the EAR, not to the sink. Measured 2026-12-20:
 * voice_service.py, voice_service_confirm.py and voice_changer.py open no input
 * device at all (`input=True` appears zero times in any of them); only the
 * recognizer does. So one microphone is the right question for every feature
 * here, and `micName` on any other row would be an argument its program does
 * not understand.
 */
export function expandFeature(cfg: FeatureConfig, paths: FeaturePaths): ServiceDef[] {
  const language = String(cfg.language || 'ja').trim() || 'ja';
  const normalized: FeatureConfig = { ...cfg, language };
  const tuning = {
    ...(Number(cfg.dbThreshold) > 0 ? { dbThreshold: Number(cfg.dbThreshold) } : {}),
    ...(Number.isFinite(Number(cfg.vadLevel)) ? { vadLevel: Number(cfg.vadLevel) } : {}),
  };
  const rows: ServiceDef[] = [
    sinkFor(normalized, paths),
    nativeEarServiceDef(paths.earEngine, {
      id: 'feature-ear-mine',
      label: `耳 (${language}) → ${SINK_PORT_MINE}`,
      language,
      model: modelForLanguage(language),
      sinkPort: SINK_PORT_MINE,
      statusPort: EAR_STATUS_PORT,
      ...tuning,
      ...(cfg.micName ? { micName: cfg.micName } : {}),
    }) as ServiceDef,
  ];
  if (cfg.kind !== 'voicechanger-ears') return rows;

  const outsideLanguage = cfg.outsideLanguage?.trim() || language;
  rows.push({
    id: 'feature-ear-service',
    label: `Outside-voice logger → ${SINK_PORT_OTHERS}`,
    kind: 'python',
    path: paths.earService,
    // Pass the outside language so ear_service.py loads the matching block in
    // hallucinations.json alongside the cross-language subtitle boilerplate.
    args: ['--lang', outsideLanguage],
    probe: { type: 'tcp', port: SINK_PORT_OTHERS },
    enabled: true,
    showConsole: true,
  });
  rows.push(nativeEarServiceDef(paths.earEngine, {
    id: 'feature-ear-others',
    label: `耳・外 (${outsideLanguage}) → ${SINK_PORT_OTHERS}`,
    language: outsideLanguage,
    model: modelForLanguage(outsideLanguage),
    sinkPort: SINK_PORT_OTHERS,
    // ⚠ A SECOND STATUS PORT. Two ear processes sharing one would make the
    // second one's probe answer for the first, so Start would report "already
    // running" about a process that never launched — see nextFreeStatusPort.
    statusPort: EAR_STATUS_PORT + 1,
    loopback: true,
    ...tuning,
    ...(cfg.outsideDevice ? { micName: cfg.outsideDevice } : {}),
  }) as ServiceDef);
  return rows;
}

/** True for rows this layer generated, false for anything hand-registered. */
export function isFeatureRow(s: { id?: string } | null | undefined): boolean {
  return String(s?.id || '').startsWith('feature-');
}

/**
 * Rows the feature layer has made redundant: the programs a feature now
 * composes by itself.
 *
 * ⚠ DELIBERATELY A WHITELIST OF PROGRAMS, NOT "EVERYTHING ELSE".
 * トカゲくん, 2026-12-21: this PC's list can go, but the work PC has
 * `teams_bridge.py` registered by hand — Doc wrote it, it carries Teams
 * transcripts into kohai.txt, and it must survive. A rule of the form "drop
 * what the feature does not generate" would delete exactly that. So this names
 * the four old programs and nothing more; anything unrecognised is somebody's
 * own service and is left where it is.
 *
 * ⚠ And it does not run by itself. The panel counts these and offers a button;
 * a person presses it. An automatic migration that deletes rows would be this
 * house's own "a convenient zero" — quiet, irreversible, and discovered later.
 */
export function isLegacyRow(s: { path?: string } | null | undefined): boolean {
  const p = String(s?.path || '').replace(/^["']|["']$/g, '');
  return /(^|[\\/])(recognize(-gui)?\.exe|voice_changer\.py|voice_service(_confirm)?\.py|ear_service\.py|ear_engine\.py)$/i
    .test(p);
}

/**
 * The saved choice, cleaned. Unknown kinds fall back to the first feature
 * rather than throwing: this reads a synced file that another machine's newer
 * Memorhiza may have written.
 */
export function normalizeFeature(raw: any, fallbackLanguage = 'ja'): FeatureConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const kind: FeatureKind = FEATURES.some(f => f.kind === raw.kind) ? raw.kind : FEATURES[0].kind;
  const spec = featureSpec(kind)!;
  const db = Number(raw.dbThreshold);
  const vad = Number(raw.vadLevel);
  return {
    kind,
    // ⚠ The fallback is a PARAMETER, not the literal 'ja' that was here.
    // ふわふわ, 2026-12-21: "言語が決まっていないなら、初期値として Memorhiza の
    // 言語を読めばいいの". A hard-coded 'ja' makes a Russian-speaking install
    // transcribe its first session in Japanese and say nothing about why, and
    // the house already knows which language this install speaks.
    language: String(raw.language || fallbackLanguage || 'ja').trim() || 'ja',
    ...(raw.micName ? { micName: String(raw.micName) } : {}),
    ...(spec.needsOutsideDevice && String(raw.outsideLanguage || '').trim()
      ? { outsideLanguage: String(raw.outsideLanguage).trim() } : {}),
    ...(spec.needsOutsideDevice && raw.outsideDevice
      ? { outsideDevice: String(raw.outsideDevice) }
      : {}),
    ...(spec.supportsConfirm && raw.confirm ? { confirm: true } : {}),
    // Clamped rather than rejected: this file is synced between machines, and a
    // value out of range is still a statement of intent about the direction.
    ...(Number.isFinite(db) && db > 0 ? { dbThreshold: Math.min(96, Math.round(db)) } : {}),
    ...(Number.isFinite(vad) ? { vadLevel: Math.min(3, Math.max(0, Math.round(vad))) } : {}),
  };
}
