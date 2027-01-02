/**
 * COEIROINK interrogative (question-tone) pitch lift.
 *
 * WHY THIS EXISTS (measured 2027-01-02, COEIROINK 2.13.0 on :50032)
 *
 * VOICEVOX 0.25 (Style-Bert-VITS2) is BERT-based: feeding `そうなの？` lifts
 * the tail pitch from ~446 Hz down-slope to 462→558 Hz and lengthens the last
 * mora. COEIROINK's ESPnet-VITS voices have NO BERT input — they receive phoneme
 * tokens only. `estimate_prosody` maps both `?` and `？` to `？`, and on voices
 * whose training data rarely raises pitch on `?` (measured on リリン `のーまる`
 * styleId 90: 249 Hz plain vs 280 Hz `？` — audibly flat, identical to the
 * partner) `？` alone does not sound like a question. By contrast `メスガキ`
 * (styleId 92) already jumps 279→679 Hz on `？` alone, so the stock synthesis
 * itself is left untouched when it already works well — see below.
 *
 * HOW THIS WORKS — using ONLY COEIROINK's public HTTP API
 *
 * Nothing inside COEIROINK (engine.exe, models, bundled python) is modified,
 * patched, injected, or even read. INSTALL.bat users who only point Memorhiza
 * at their COEIROINK exe get this out of the box.
 *
 *   1. Caller synthesises `/v1/synthesis` as usual (`stockWav`).
 *      Non-question text NEVER makes an extra HTTP call — zero latency change.
 *   2. For a question ending in `？` / `?`: `/v1/predict_with_duration` →
 *      `/v1/estimate_f0` → shape only the tail of the last vowel's F0 →
 *      `/v1/process` (`processingAlgorithm: "world"`) with the adjusted F0.
 *   3. Fall-back is unconditional: any HTTP error, timeout, missing field,
 *      non-2xx response, or unchanged curve returns `stockWav` verbatim.
 *      A question must NEVER come out silent just because prosody polish failed.
 *
 * The lift curve and trim buffers (`startTrimBuffer: 0.0`, `endTrimBuffer: 0.1`)
 * mirror COEIROINK's own default synthesis path (measured: an unmodified
 * `process` round-trip on the same parameters matches `/v1/synthesis` byte for
 * byte).
 */

export const COEIROINK_DEFAULT_BASE = 'http://127.0.0.1:50032';
export const DEFAULT_QUESTION_RISE_SEMITONES = 4.0;

// Trailing punctuation that may close a question without ending it: quotes,
// brackets, emphasis marks, and the question mark itself.
const CLOSING_WRAP_RE = /[\s　。．、，．!！～~…‥」』）)\]】"'\x60”’]+$/u;
const QUESTION_END_RE = /[?？]/;

/** True when a segment ends on a question mark (`？` / `?`), allowing closing quotes/parens. */
export function isQuestionText(text: string): boolean {
  const t = (text || '').replace(CLOSING_WRAP_RE, '');
  return QUESTION_END_RE.test(t);
}

/** Strip trailing question marks and spaces for duration prediction (same as the measured demo). */
export function stripTrailingQuestionMarks(text: string): string {
  return (text || '').replace(/[?？\s\u3000]+$/, '');
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export interface MoraPitchEntry {
  phoneme?: string;
  wavRange?: { start?: number; end?: number };
}

export interface MoraDurationEntry {
  mora?: string;
  phonemePitches?: MoraPitchEntry[];
  wavRange?: { start?: number; end?: number };
}

const VOWELS = new Set(['a', 'i', 'u', 'e', 'o']);

/**
 * Smoothly raise the tail of the LAST vowel by `riseSemitones` above its
 * starting reference pitch. Pure: returns a new array, never mutates `origF0`.
 *
 * Measured contract on COEIROINK 2.13.0 (6/6 phrases × multiple speeds, verified
 * via independent ACF pitch tracking on the resulting WAV):
 *   - Operate on the last non-`pau` mora from `moraDurations` returned by
 *     `/v1/estimate_f0`, scaled into the F0 sample index range by `len(f0) / endOfLastMora`.
 *   - Reference pitch = median of the first ~15% of that vowel's voiced samples
 *     (the pitch BEFORE it drops into a falling declarative contour).
 *   - Raise smoothly from `startFrac` (default 0.15) through the end of that
 *     vowel using smoothstep + a 10 ms cosine-like blend ramp.
 * (Relying on `max(f0[i] > 0)` for the end position FAILS: harvest also emits
 * non-zero pitch values over the trailing silence, placing the lift after the
 * voice has already stopped.)
 */
export function shapeLastVowelF0(
  origF0: number[],
  moraDurations: MoraDurationEntry[],
  riseSemitones: number = DEFAULT_QUESTION_RISE_SEMITONES,
  startFrac: number = 0.15,
): number[] {
  const f0 = Array.isArray(origF0) ? [...origF0] : [];
  if (!f0.length || !Array.isArray(moraDurations) || !moraDurations.length) return f0;

  let lastMora: MoraDurationEntry | undefined;
  for (let i = moraDurations.length - 1; i >= 0; i--) {
    const m = moraDurations[i];
    if (m && m.mora && m.mora !== 'pau') { lastMora = m; break; }
  }
  if (!lastMora || !lastMora.wavRange) return f0;

  const endRefMs = Number(moraDurations[moraDurations.length - 1]?.wavRange?.end) || Number(lastMora.wavRange.end);
  if (!(endRefMs > 0)) return f0;
  const scaleIdx = f0.length / endRefMs;

  const vRange = (lastMora.phonemePitches || []).find(
    (p) => p && typeof p.phoneme === 'string' && VOWELS.has(p.phoneme) && p.wavRange,
  )?.wavRange;
  if (!vRange || vRange.start === undefined) return f0;

  const i0 = Math.max(0, Math.min(f0.length - 1, Math.round(Number(vRange.start) * scaleIdx)));
  const rawI1 = Math.round(Number(lastMora.wavRange.end) * scaleIdx);
  let i1 = Math.min(f0.length - 1, Math.max(i0, rawI1));
  if (i1 <= i0) return f0;

  const voiced: number[] = [];
  for (let i = i0; i <= i1; i++) if (f0[i] > 0) voiced.push(i);
  if (!voiced.length) return f0;
  i1 = voiced[voiced.length - 1];

  const span = Math.max(1, i1 - i0);
  const rStart = i0 + Math.floor(span * startFrac);
  const refVals: number[] = [];
  for (let i = i0; i < Math.max(i0 + 1, rStart); i++) if (f0[i] > 0) refVals.push(f0[i]);
  const refF0 = refVals.length ? median(refVals) : f0[i0];
  if (!(refF0 > 0)) return f0;

  const safeSemis = Number.isFinite(riseSemitones) ? riseSemitones : DEFAULT_QUESTION_RISE_SEMITONES;
  const targetEnd = refF0 * Math.pow(2, safeSemis / 12);
  const logStart = Math.log(Math.max(1.0, refF0));
  const logEnd = Math.log(Math.max(1.0, targetEnd));

  for (let i = Math.max(i0, rStart - 10); i < Math.min(i1, f0.length); i++) {
    if (f0[i] <= 0) continue;
    const u = Math.max(0, (i - rStart) / Math.max(1.0, i1 - rStart));
    const s = u * u * (3 - 2 * u);
    const desired = Math.exp(logStart + (logEnd - logStart) * s);
    const blend = Math.max(0, Math.min(1, (i - (rStart - 10)) / 20.0));
    f0[i] = (1 - blend) * f0[i] + blend * desired;
  }
  return f0;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface InterrogativeLiftOptions {
  baseUrl?: string;
  stockWav: ArrayBuffer;
  speakerUuid: string;
  styleId: number;
  text: string;
  speed?: number;
  pitch?: number;
  riseSemitones?: number;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  onFallback?: (reason: string) => void;
}

async function postJson(url: string, body: unknown, fetchImpl: FetchLike, timeoutMs: number): Promise<any> {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`${url} HTTP ${res.status}`);
  return await res.json();
}

async function postArrayBuffer(url: string, body: unknown, fetchImpl: FetchLike, timeoutMs: number): Promise<ArrayBuffer> {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`${url} HTTP ${res.status}`);
  return await res.arrayBuffer();
}

/**
 * Lift the tail of `text` when it is a question; otherwise return `stockWav`
 * untouched (with zero extra HTTP calls). On ANY failure returns `stockWav`.
 */
export async function applyInterrogativePitchLift(opts: InterrogativeLiftOptions): Promise<ArrayBuffer> {
  const {
    stockWav,
    speakerUuid,
    styleId,
    text,
    speed = 1.0,
    pitch = 0.0,
    riseSemitones = DEFAULT_QUESTION_RISE_SEMITONES,
    fetchImpl = fetch as FetchLike,
    timeoutMs = 20000,
    onFallback,
  } = opts;
  const base = (opts.baseUrl || COEIROINK_DEFAULT_BASE).replace(/\/+$/, '');
  const fallback = (reason: string): ArrayBuffer => {
    try { onFallback?.(reason); } catch { /* logging never breaks speech */ }
    return stockWav;
  };

  if (!isQuestionText(text)) return stockWav;

  try {
    const clean = stripTrailingQuestionMarks(text);
    if (!clean) return fallback('empty question text after stripping punctuation');

    const stb = 0.0;
    const etb = 0.1;
    const wd = await postJson(`${base}/v1/predict_with_duration`, {
      speakerUuid,
      styleId,
      text: clean,
      speedScale: speed,
    }, fetchImpl, timeoutMs);

    if (!wd?.wavBase64 || !Array.isArray(wd.moraDurations)) {
      return fallback('predict_with_duration response missing wavBase64/moraDurations');
    }

    const ef0 = await postJson(`${base}/v1/estimate_f0`, {
      wavBase64: wd.wavBase64,
      moraDurations: wd.moraDurations,
      startTrimBuffer: stb,
      endTrimBuffer: etb,
    }, fetchImpl, timeoutMs);

    if (!Array.isArray(ef0?.f0) || !Array.isArray(ef0.moraDurations)) {
      return fallback('estimate_f0 response missing f0/moraDurations');
    }

    const adj = shapeLastVowelF0(ef0.f0, ef0.moraDurations, riseSemitones);
    // If the curve did not actually change (e.g. unvoiced tail), prefer stock.
    let maxDelta = 0;
    for (let i = 0; i < adj.length; i++) {
      const d = Math.abs((adj[i] || 0) - (ef0.f0[i] || 0));
      if (d > maxDelta) maxDelta = d;
    }
    if (maxDelta < 1.0) return fallback('shaped F0 curve unchanged');

    const procBuf = await postArrayBuffer(`${base}/v1/process`, {
      wavBase64: wd.wavBase64,
      speedScale: 1.0,
      volumeScale: 1.0,
      pitchScale: pitch,
      intonationScale: 1.0,
      prePhonemeLength: 0.1,
      postPhonemeLength: 0.1,
      outputSamplingRate: 24000,
      adjustedF0: adj,
      processingAlgorithm: 'world',
      startTrimBuffer: stb,
      endTrimBuffer: etb,
    }, fetchImpl, timeoutMs);

    // Never hand back an empty or degenerate WAV over a working stock synth.
    if (!procBuf || procBuf.byteLength < 44) {
      return fallback('process returned empty/truncated audio');
    }
    return procBuf;
  } catch (e: any) {
    return fallback(e?.message || String(e));
  }
}
