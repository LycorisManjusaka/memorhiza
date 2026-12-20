import path from 'path';

/**
 * One-button model download for the ears (recognize.exe).
 *
 * WHY THIS EXISTS
 * The recognizer downloads its own models on first use, from inside whisper's
 * and HuggingFace's loaders, into a stdio nobody is watching. ふわふわ named
 * exactly what that costs on 2026-12-20, after waiting on one:
 *
 *   "there is no way to tell whether the download is making progress or has
 *    stopped ... 900 MB is not a large file, so I concluded something broke."
 *
 * Nothing had broken. But a wait with no reading is indistinguishable from a
 * hang, so the work moves to a button that reports which model, how many bytes
 * are on disk, and the verbatim error if it stops.
 *
 * ⚠ WHERE THE MODELS GO — AND WHY THIS CODE CANNOT CHOOSE IT
 * recognize.exe hardcodes its download target (__main__.py:251,257):
 *
 *     download_root=f"{ilm_enviroment.root}{os.sep}.cache"
 *
 * There is no flag for it. So this button writes into the recognizer's own
 * `.cache`, beside the exe — not into local_data. That is measured, not
 * assumed: on 2026-12-20 a separate faster-whisper 1.2.1 opened
 * `models--Systran--faster-whisper-medium` out of that folder with
 * `local_files_only=True` in 2.30 s, which is the whole claim this button
 * rests on — what it downloads, the recognizer reads.
 *
 * ⚠ WHAT THIS BUTTON DOES NOT REACH
 * recognize.exe is built per machine (its README: ~10 GB of space, Visual C++,
 * Python 3.10-3.12). A fresh clone does not have it, so this button helps the
 * machines that already built it and does nothing for the ones that have not.
 * The native ear that would close that gap is a separate piece of work; the
 * protocol it has to speak is already measured (plain text, one line per
 * utterance, over the websocket on port 13000 that voice_service.py serves).
 */

export interface EarModel {
  /** Stable key used by the API and the UI. */
  key: 'ja' | 'other';
  /** HuggingFace repo id, passed to the downloader verbatim. */
  repoId: string;
  /**
   * The recognizer argument this model is for. Recorded so a reader can tell
   * which model a given recognize.exe invocation will actually load.
   *
   * ⚠ `kotoba_whisper` ignores --whisper_model entirely (it hardcodes
   * kotoba-whisper-v1.1 at recognition.py:240); `faster_whisper` takes
   * --whisper_model as a plain string — click.Choice is commented out at
   * __main__.py:72 — so it accepts any HuggingFace repo id.
   */
  method: 'kotoba_whisper' | 'faster_whisper';
  /** Rough on-disk size, measured 2026-12-20 on this machine. */
  approxMb: number;
}

/**
 * The two models the house actually runs today, measured on 2026-12-20.
 *
 * ⚠ WHY THE JAPANESE ONE IS v1.1 AND NOT THE BETTER v2.0-faster
 * kotoba-whisper-v2.0-faster is better on paper and smaller on disk — the
 * bilingual model card's own CER table (smaller is better) puts v2.0 at
 * 9.2 / 8.4 / 11.6 against v1.0's 9.4 / 8.5 / 12.2 on CommonVoice 8 / JSUT /
 * ReazonSpeech, v1.1 carries v1.0's normalized CER unchanged (its improvements
 * are punctuation and timestamps), and the CTranslate2 build measured 1,447 MB
 * against v1.1's 2,890 MB. It loaded and transcribed Japanese correctly here.
 *
 * It is still not what this button downloads, because nobody has yet run
 * recognize.exe itself with `--whisper_model kotoba-tech/kotoba-whisper-
 * v2.0-faster`. On a machine that has no model at all, a download that the
 * recognizer then cannot open leaves the ears with nothing. v1.1 is what the
 * recognizer loads today, so it is the one a button can promise.
 */
export const EAR_MODELS: readonly EarModel[] = [
  { key: 'ja', repoId: 'kotoba-tech/kotoba-whisper-v1.1', method: 'kotoba_whisper', approxMb: 2890 },
  { key: 'other', repoId: 'Systran/faster-whisper-medium', method: 'faster_whisper', approxMb: 1460 },
] as const;

/**
 * HuggingFace's on-disk folder name for a repo id.
 *
 * Not a guess: the recognizer's cache holds `models--Systran--faster-whisper-
 * medium` and `models--kotoba-tech--kotoba-whisper-v1.1` right now.
 */
export function hfCacheFolder(repoId: string): string {
  return 'models--' + repoId.replace(/\//g, '--');
}

/**
 * The recognizer's cache folder, derived from wherever its exe is configured.
 *
 * Returns null when no recognizer is configured — the honest answer, since
 * without an exe there is no `.cache` to fill and no reader for it.
 */
export function earsCacheDir(recognizerPath: string | null | undefined): string | null {
  const p = String(recognizerPath || '').trim();
  if (!p) return null;
  return path.join(path.dirname(p), '.cache');
}

export type EarsPhase = 'idle' | 'running' | 'done' | 'failed';

export interface EarsJob {
  phase: EarsPhase;
  /** Which model this job is for, so two buttons cannot be confused. */
  model: EarModel['key'];
  detail: string;
  startedAt: number;
  endedAt?: number;
  code?: number;
}

export interface EarModelState {
  key: EarModel['key'];
  repoId: string;
  /** True when the cache folder for this repo exists AND holds blobs. */
  present: boolean;
  /** Bytes on disk, or undefined when not measured. */
  bytes?: number;
}

/**
 * Decides whether a model is really there.
 *
 * ⚠ WHY `blobs` AND NOT JUST THE FOLDER
 * An interrupted download leaves `models--…/` behind with refs and an empty
 * blobs directory. Reading only the folder name would report a model that
 * cannot load — the same shape as the vosk defect of 2026-12-19, where the
 * check looked at one place and the data lived in another, except inverted:
 * here the name is present and the bytes are not.
 */
export function earModelPresent(blobEntries: string[]): boolean {
  return blobEntries.some((e) => !!e && !e.startsWith('.'));
}

/** Human-readable size, same wording as the TTS panel. */
export function earsMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

/**
 * ⚠ The panel's visibility gate does NOT live here. It is in
 * `src/lib/earsPanelGate.ts`, with no imports, because this file imports `path`
 * and the gate is read by a `'use client'` component. The reasoning for both
 * the split and the gate itself is in that file.
 */

/**
 * The sentence under the buttons.
 *
 * Codes, not prose, for anything Memorhiza itself asserts — the panel says it
 * in the reader's language. Text that came from pip, HuggingFace or the
 * recognizer is carried verbatim: translating output nobody produced would
 * invent a sentence.
 */
export function describeEarsSetup(
  state: EarModelState[],
  job: EarsJob | null,
  cacheDir: string | null,
  bytesNow?: number,
): {
  code: 'no-recognizer' | 'ready' | 'partial' | 'none' | 'running' | 'failed';
  missing: EarModel['key'][];
  detail?: string;
  elapsed?: number;
  bytes?: number;
} {
  if (job?.phase === 'running') {
    return {
      code: 'running',
      missing: [],
      detail: job.detail,
      elapsed: Math.max(0, Math.round((Date.now() - job.startedAt) / 1000)),
      bytes: bytesNow && bytesNow > 0 ? bytesNow : undefined,
    };
  }
  if (job?.phase === 'failed') return { code: 'failed', missing: [], detail: job.detail };
  if (!cacheDir) return { code: 'no-recognizer', missing: [] };

  const missing = state.filter((s) => !s.present).map((s) => s.key);
  if (missing.length === 0) return { code: 'ready', missing };
  if (missing.length === state.length) return { code: 'none', missing };
  return { code: 'partial', missing };
}
