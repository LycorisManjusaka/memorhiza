import path from 'path';

/**
 * One-button model download for the ears.
 *
 * WHY THIS EXISTS
 * The models download themselves on first use, from inside whisper's and
 * HuggingFace's loaders, into a stdio nobody is watching. ふわふわ named exactly
 * what that costs on 2026-12-20, after waiting on one:
 *
 *   "there is no way to tell whether the download is making progress or has
 *    stopped ... 900 MB is not a large file, so I concluded something broke."
 *
 * Nothing had broken. But a wait with no reading is indistinguishable from a
 * hang, so the work moves to a button that reports which model, how many bytes
 * have arrived, and the verbatim error if it stops.
 *
 * ⚠ WHO READS WHAT THIS DOWNLOADS — CHANGED 2026-12-21
 * It used to be recognize.exe, which hardcodes its download target
 * (`download_root=f"{ilm_enviroment.root}{os.sep}.cache"`, __main__.py:251) with
 * no flag to move it. So this button wrote beside that exe, and derived its
 * folder from the configured recognizer path — which meant it could do nothing
 * at all on a machine that had never built one. ふわふわ's 180W said exactly
 * that, in prose, with no buttons under it.
 *
 * The reader is now `web-app/tools/ears/ear_engine.py`, which CAN be told where
 * to put them, so they go under `local_data` where a person can find and delete
 * them. recognize.exe is untouched and still downloads its own models on first
 * use, exactly as it did before this button existed — nothing regressed for it;
 * this just stops pretending to serve it.
 *
 * ⚠ THE LAYOUT IS THE SAME IN THE PART THAT MATTERS, AND DIFFERENT ELSEWHERE
 * Measured 2026-12-21, both caches side by side: each holds
 * `models--org--name/{blobs,refs,snapshots}`, so the presence check below is
 * unchanged. But `local_data/ear_models` (huggingface_hub 2.8.0) keeps the big
 * weights in a shared content-addressed store at the cache ROOT and leaves
 * symlinks in each model's `blobs/`, while the recognizer's older cache stores
 * them per model. Two consequences, both load-bearing:
 *   - per-model size cannot be measured by walking that model's folder. It
 *     reported 4 MB for a 1,447 MB model.
 *   - deleting one `models--…/` frees no space; the bytes stay in the shared
 *     store. The sentence on screen has to say so.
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
 * The two models the native ear actually loads, measured on 2026-12-20.
 *
 * ⚠ RETRACTED THE SAME EVENING IT WAS WRITTEN. This list held v1.1, under a
 * header that said:
 *
 *   "WHY THE JAPANESE ONE IS v1.1 AND NOT THE BETTER v2.0-faster ... nobody has
 *    yet run recognize.exe itself with `--whisper_model kotoba-tech/kotoba-
 *    whisper-v2.0-faster`. On a machine that has no model at all, a download
 *    that the recognizer then cannot open leaves the ears with nothing. v1.1 is
 *    what the recognizer loads today, so it is the one a button can promise."
 *
 * Every clause of that was true when written, and the whole of it was retired a
 * few hours later by one measurement: ふわふわ spoke into VRChat through the
 * native ear running v2.0-faster, and every sentence came back — with its
 * punctuation, at 0.4–0.9 s each, zero errors. The reader this button serves is
 * no longer recognize.exe, so "what the recognizer can open" stopped being the
 * question. What the native engine loads is now the thing a button can promise,
 * and it is also better on paper: the bilingual card's own CER table (smaller is
 * better) puts v2.0 at 9.2 / 8.4 / 11.6 against v1.0's 9.4 / 8.5 / 12.2 on
 * CommonVoice 8 / JSUT / ReazonSpeech, and the CTranslate2 build is 1,447 MB
 * against v1.1's 2,890 MB.
 *
 * ⚠ These repo ids must stay equal to `ear_engine.py`'s own defaults. A button
 * that downloads one model while the engine loads another spends ~1.4 GB and
 * leaves the ears exactly as deaf; `tests/earsSetup.test.ts` reads both files
 * and fails if they drift.
 */
export const EAR_MODELS: readonly EarModel[] = [
  { key: 'ja', repoId: 'kotoba-tech/kotoba-whisper-v2.0-faster', method: 'faster_whisper', approxMb: 1447 },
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
 * Where the ear models live: the folder `ear_engine.py` hands to faster-whisper
 * as its `download_root`.
 *
 * ⚠ This MUST agree with the engine, which computes it as
 * `os.environ["MEMORHIZA_EAR_MODELS"] or HERE.parents[2]/"local_data"/
 * "ear_models"` (ear_engine.py:70-71). Two files deciding the same path
 * separately is the shape where a button fills one folder while the engine
 * reads another, and both files look right on their own. The env var is
 * honoured here for the same reason: if someone moves it for the engine, the
 * button has to follow or it silently serves the old place.
 *
 * Unlike the recognizer's `.cache`, this never returns null — the path is a
 * fact about this clone, not a question the person has to answer first. That is
 * the whole difference ふわふわ's 180W was failing on.
 */
export function earModelsDir(webAppDir: string, envOverride?: string | null): string {
  const override = String(envOverride || '').trim();
  if (override) return override;
  return path.join(webAppDir, '..', 'local_data', 'ear_models');
}

export type EarsPhase = 'idle' | 'running' | 'done' | 'failed';

export interface EarsJob {
  phase: EarsPhase;
  /**
   * Which model this job is for, so two buttons cannot be confused.
   *
   * ⚠ `'cublas'` shares this job rather than getting its own, 2026-12-24. Both
   * run pip against the same interpreter, and two pips in one environment at
   * once is a corrupted install nobody asked for. Sharing the job means the
   * existing 409 ("a download is already running") covers the pair for free.
   */
  model: EarModel['key'] | 'cublas';
  detail: string;
  startedAt: number;
  endedAt?: number;
  code?: number;
  /**
   * Bytes in the whole model cache when this job started, so progress can be
   * reported as growth. Recorded at start because afterwards it is unknowable:
   * the shared weight store makes "how big is this model" unanswerable, and
   * subtracting a remembered baseline is the only honest measure left.
   */
  bytesAtStart?: number;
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
 * The pip packages that make the GPU reachable, and the exact cost.
 *
 * ⚠ TWO, NOT ONE, MEASURED 2026-12-24 BY INSTALLING FOR REAL.
 * `pip install nvidia-cublas-cu12` resolves to two packages — it requires
 * nvidia-cuda-nvrtc-cu12 — and that changes the UNINSTALL, not just the size:
 * removing only the first leaves the second behind as an orphan that nothing
 * will ever ask for again. The engine's log said "553 MB" for a month; that
 * was one wheel reported as the whole cost.
 *
 *   wheels   553 MB + 76 MB
 *   on disk  915 MB (measured with du after installing)
 *   effect   4s of audio: 5.3s on this CPU -> 0.16s on the 3090
 */
export const EAR_CUDA_PACKAGES: readonly string[] = [
  'nvidia-cublas-cu12', 'nvidia-cuda-nvrtc-cu12',
] as const;
export const EAR_CUDA_APPROX_MB = 630;

/** One running ear, as read from its own status port. */
export interface EarRuntimeStatus {
  /** `cuda/float16`, `cpu/int8`, … — what the ladder actually accepted. */
  deviceCompute?: string;
  /** `ok` | `cublas-missing` | `no-gpu` | `''` — see cuda_hint() in the engine. */
  cudaHint?: string;
  /** The interpreter running that engine (`sys.executable`). */
  python?: string;
}

export type EarSpeedCode =
  | 'fast'          // on the GPU
  | 'slow-fixable'  // on the CPU, and 630 MB of pip would fix it
  | 'slow-no-gpu'   // on the CPU, and no amount of pip will help
  | 'slow'          // on the CPU for a reason not in the list
  | 'unknown';      // no ear is running, so nothing is measured

/**
 * Is the ear fast or slow, and can a button do anything about it.
 *
 * ⚠ WHY THIS IS NOT "IS THE PIP PACKAGE INSTALLED", MEASURED 2026-12-24.
 * That was the obvious check and it is wrong on this very machine. cuBLAS
 * reaches an ear from THREE different places:
 *
 *   1. the CUDA Toolkit, via PATH      <- this desk (v12.8), no pip package
 *   2. the pip package, via the engine's own add_nvidia_dll_dirs()
 *   3. nowhere                         <- ドック's company PC
 *
 * A panel keyed on the package would offer this desk a 630 MB download for a
 * GPU it is already using. The only instrument that is right in all three
 * cases is what the engine ACCEPTED after proving inference, which is why the
 * answer comes from the status port rather than from the disk.
 *
 * ⚠ WHY 'unknown' IS A STATE AND NOT A DEFAULT TO ONE OF THE OTHERS.
 * Nothing here can tell "fast" from "slow" while no ear is running. Rendering
 * either guess would be a reading of a machine nobody measured — and 'fast' in
 * particular would be the kind of false green the status-port probe was moved
 * off the sink port to avoid.
 *
 * ⚠ ANY slow ear makes the whole answer slow. Two ears is the normal case
 * here, and a person whose Japanese ear lags by nine seconds is not helped by
 * being told the other one is fine.
 */
export function describeEarSpeed(
  statuses: readonly EarRuntimeStatus[],
  memorhizaPython?: string,
): {
  code: EarSpeedCode;
  /** What the ear bound to, for printing verbatim. Empty when unknown. */
  deviceCompute: string;
  /** Set only when the engine's interpreter differs from the one pip would use. */
  pythonMismatch?: string;
} {
  const live = (statuses || []).filter((s) => !!s && !!String(s.deviceCompute || '').trim());
  if (live.length === 0) return { code: 'unknown', deviceCompute: '' };

  const slow = live.filter((s) => String(s.deviceCompute).toLowerCase().startsWith('cpu'));
  const pick = slow[0] || live[0];
  const deviceCompute = String(pick.deviceCompute || '');

  // ⚠ Compared case-insensitively and only when BOTH are known. Windows hands
  // back `C:\…\python.exe` and `c:\…\Python.exe` for the same file, and a
  // warning that fires on letter case would be noise on every machine — the
  // shape where a real warning later reads as noise too.
  const enginePy = String(pick.python || '').trim();
  const ours = String(memorhizaPython || '').trim();
  const pythonMismatch = enginePy && ours
      && enginePy.toLowerCase().replace(/\//g, '\\') !== ours.toLowerCase().replace(/\//g, '\\')
    ? enginePy : undefined;

  if (slow.length === 0) return { code: 'fast', deviceCompute, pythonMismatch };

  const hint = String(pick.cudaHint || '');
  if (hint === 'cublas-missing') return { code: 'slow-fixable', deviceCompute, pythonMismatch };
  if (hint === 'no-gpu') return { code: 'slow-no-gpu', deviceCompute, pythonMismatch };
  return { code: 'slow', deviceCompute, pythonMismatch };
}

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
  bytesDownloaded?: number,
): {
  code: 'ready' | 'partial' | 'none' | 'running' | 'failed';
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
      // ⚠ GROWTH, not the folder's total. The weights land in a store shared by
      // every model, so a total would open at "2900 MB" one second into a fresh
      // 1,447 MB download — a true number answering a question nobody asked.
      // Zero stays absent rather than printing "0.0 MB", which reads as stalled
      // when it means not-yet-measured.
      bytes: bytesDownloaded && bytesDownloaded > 0 ? bytesDownloaded : undefined,
    };
  }
  if (job?.phase === 'failed') return { code: 'failed', missing: [], detail: job.detail };

  const missing = state.filter((s) => !s.present).map((s) => s.key);
  if (missing.length === 0) return { code: 'ready', missing };
  if (missing.length === state.length) return { code: 'none', missing };
  return { code: 'partial', missing };
}
