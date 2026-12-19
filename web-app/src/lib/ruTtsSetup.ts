import path from 'path';

/**
 * One-button setup for the Russian TTS engine (vosk-tts + RUAccent).
 *
 * WHY THIS EXISTS
 * The engine ships inside the repository, but a Python service is not usable
 * the way a bundled .exe is: it needs 48 packages (304 MB measured) and two
 * model downloads (893.5 MB + 9.6 MB). Before 2026-12-19 the instructions for
 * that were a sentence in an engineer's report — "run pip install -r
 * requirements.txt in that folder" — which, as ふわふわ put it, does not reach
 * a new user at all: there is no such file to find, and no reason they should
 * have to.
 *
 * So the work is the same, and a button does it.
 *
 * WHAT IS DELIBERATELY NOT HERE
 * No download progress bar. The two downloads are inside vosk's and
 * HuggingFace's own loaders, which report into a stdio this process discards;
 * inventing a percentage would be a number nobody measured. What is reported
 * instead is true: which stage is running, how long it has been running, and
 * the exact error text if it stops.
 */

export interface RuTtsPaths {
  /** Folder holding server.py, engines.py, requirements.txt. */
  engineDir: string;
  serverPy: string;
  requirements: string;
  /** Interpreter the setup creates; resolveLaunch() prefers it automatically. */
  venvPython: string;
  /** Where the voice model lands — the folder a person deletes to undo this. */
  models: string;
  /** HuggingFace cache, pointed inside `models` by engines.py. */
  hfCache: string;
}

export function ruTtsPaths(webAppDir: string): RuTtsPaths {
  const engineDir = path.join(webAppDir, 'tools', 'ru_tts');
  // local_data sits beside web-app, the same resolution DATA_DIR uses.
  const models = path.join(webAppDir, '..', 'local_data', 'ru_tts_models');
  return {
    engineDir,
    serverPy: path.join(engineDir, 'server.py'),
    requirements: path.join(engineDir, 'requirements.txt'),
    venvPython: path.join(engineDir, 'venv', 'Scripts', 'python.exe'),
    models: path.normalize(models),
    hfCache: path.normalize(path.join(models, 'hf')),
  };
}

export type SetupPhase = 'idle' | 'running' | 'done' | 'failed';

export interface RuTtsJob {
  phase: SetupPhase;
  /** The sentence a person reads. Never a guess. */
  detail: string;
  /**
   * Set only for failures Memorhiza AUTHORS, so the panel can say them in the
   * reader's language. Absent for anything quoted from pip, vosk or
   * HuggingFace: those are their words, and translating them would mean
   * inventing text nobody emitted.
   */
  code?: 'no-python';
  startedAt: number;
  endedAt?: number;
}

export interface RuTtsReadiness {
  /** The engine files themselves are present in this copy. */
  bundled: boolean;
  /** A virtualenv with the dependencies installed. */
  deps: boolean;
  /** The 893.5 MB vosk voice has been downloaded. */
  vosk: boolean;
  /** RUAccent's models have been downloaded. */
  ruaccent: boolean;
}

/** True when pressing Start will actually produce speech rather than a 90s
 *  wait followed by a timeout. */
export function ruTtsReady(r: RuTtsReadiness): boolean {
  return r.bundled && r.deps && r.vosk && r.ruaccent;
}

/**
 * Readiness from the filesystem. `exists` and `listDir` are injected so the
 * not-ready branches can be tested on a machine where everything is already
 * installed — this house's, where every one of these is true and has been
 * since October.
 *
 * Model presence is read as "a directory whose name carries the model's name",
 * not as an exact path: vosk and HuggingFace both version their folders
 * (`vosk-model-tts-ru-0.9-multi`, `models--ruaccent--accentuator`), and pinning
 * today's spelling would report "not downloaded" after an upgrade and send the
 * user to re-fetch 893 MB they already have.
 */
export function ruTtsReadiness(
  paths: RuTtsPaths,
  exists: (p: string) => boolean,
  listDir: (p: string) => string[],
): RuTtsReadiness {
  const hasNamed = (dir: string, needle: string): boolean => {
    try {
      return listDir(dir).some(n => n.toLowerCase().includes(needle));
    } catch {
      return false;
    }
  };
  return {
    bundled: exists(paths.serverPy) && exists(paths.requirements),
    deps: exists(paths.venvPython),
    vosk: hasNamed(paths.models, 'vosk-model'),
    // HuggingFace stores under <cache>/hub/models--<org>--<name>.
    ruaccent: hasNamed(path.join(paths.hfCache, 'hub'), 'ruaccent'),
  };
}

/** The stages, in order, with the sentence each one shows while it runs. */
export const RU_TTS_STAGES = [
  { key: 'venv', detail: 'creating a Python environment for the engine' },
  { key: 'pip', detail: 'installing dependencies (48 packages, about 304 MB)' },
  { key: 'models', detail: 'downloading the voice models (about 900 MB) — this is the long one' },
] as const;

export type RuTtsStageKey = typeof RU_TTS_STAGES[number]['key'];

export function stageDetail(key: RuTtsStageKey): string {
  return RU_TTS_STAGES.find(s => s.key === key)?.detail ?? key;
}

/**
 * The line shown under the button. Pure, because this is the whole point of
 * the feature: ふわふわ asked for a failed download to be VISIBLE, and "visible"
 * means this string differs between "still working" and "stopped".
 */
export function describeSetup(r: RuTtsReadiness, job: RuTtsJob | null): string {
  if (job && job.phase === 'running') {
    const secs = Math.max(0, Math.round((Date.now() - job.startedAt) / 1000));
    return `working (${secs}s): ${job.detail}`;
  }
  if (job && job.phase === 'failed') return `failed: ${job.detail}`;
  if (!r.bundled) return 'the engine files are missing from this copy of Memorhiza';
  if (ruTtsReady(r)) return 'ready';
  const missing: string[] = [];
  if (!r.deps) missing.push('dependencies');
  if (!r.vosk) missing.push('voice model');
  if (!r.ruaccent) missing.push('stress model');
  return `not set up yet — missing: ${missing.join(', ')}`;
}
