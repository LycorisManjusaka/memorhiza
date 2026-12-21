/**
 * The VOICEVOX voice list — asked of the engine, with the cache as a fallback.
 *
 * ⚠ WHY THIS EXISTS (ふわふわ's 180W, 2026-12-22)
 * She pointed Memorhiza at VOICEVOX's run.exe, started it, saw it run, then ran
 * run.exe herself with a visible console to be sure — and both voice pickers
 * still said:
 *
 *   「Voicevox の音声が見つかりません。…ボイスチェンジャーが
 *     local_data/voicechanger/speakers.json に書き出すカタログから
 *     読み込まれます。」
 *
 * The message was accurate, and that is the defect. Of the four TTS engines,
 * VOICEVOX was the only one Memorhiza never asked directly:
 *
 *   COEIROINK     → fetched live from :50032
 *   AivisSpeech   → fetched live from :10101
 *   vosk + RUAccent → fetched live from :50040
 *   VOICEVOX      → read from a FILE written by voice_changer.py
 *
 * So the voice list of a running engine depended on a *different program*
 * having run — one that needs five Python packages, on a machine that has no
 * Python for that account. Two unrelated things (a TTS engine, and the voice
 * changer's dependencies) were wired into one answer, and the half that failed
 * was not the half the reader was told about.
 *
 * ⚠ AND THE CACHE IS STILL WRITTEN, deliberately.
 * Five places read it: this route, /api/chara/styles, characterMap.ts,
 * ttsSynth.ts (which resolves a saved voice NAME to the engine's numeric id at
 * synthesis time) and voiceQuirks.ts. Making only the picker ask the engine
 * would have shown her the voices and then failed to speak them — a check whose
 * signal comes from a different object than the one being checked, which is the
 * shape this house keeps paying for. Whoever talks to the engine refreshes the
 * file, exactly as voice_changer.py has always done.
 *
 * The cache therefore keeps doing its original job unchanged: answering when
 * the engine is NOT running, which is what lets a saved voice name still
 * resolve on a machine where VOICEVOX is closed.
 */

export interface VoicevoxLoad {
  speakers: unknown[];
  /** Closed set, not prose: callers log it and tests assert on it. */
  source: 'engine' | 'cache' | 'none';
  /** The live list was written back to disk. False when the write failed —
   *  which is not fatal: the list in hand is still correct. */
  refreshed: boolean;
}

export interface VoicevoxDeps {
  /** Resolves to the parsed /speakers body, or rejects/returns null. */
  fetchLive: () => Promise<unknown>;
  readCache: () => string;
  writeCache: (text: string) => void;
}

/** A /speakers body is a non-empty array. Anything else is not an answer. */
export function isSpeakerList(v: unknown): v is unknown[] {
  return Array.isArray(v) && v.length > 0;
}

export async function loadVoicevoxSpeakers(deps: VoicevoxDeps): Promise<VoicevoxLoad> {
  let live: unknown = null;
  try {
    live = await deps.fetchLive();
  } catch {
    live = null;
  }

  if (isSpeakerList(live)) {
    let refreshed = false;
    try {
      deps.writeCache(JSON.stringify(live, null, 2));
      refreshed = true;
    } catch {
      // ⚠ Not fatal and not silent-by-accident: the caller logs it. The list
      //   is already correct in memory, so refusing to answer because the
      //   cache could not be updated would turn a stale-file problem into a
      //   no-voices problem.
      refreshed = false;
    }
    return { speakers: live, source: 'engine', refreshed };
  }

  try {
    const parsed = JSON.parse(deps.readCache());
    // An empty array from the cache is reported as `none`, not `cache`:
    // "the file exists and holds nothing" tells a reader the same thing as
    // "there is no file", and both mean the picker will be empty.
    if (isSpeakerList(parsed)) return { speakers: parsed, source: 'cache', refreshed: false };
  } catch {
    /* absent or unreadable — falls through to none */
  }

  return { speakers: [], source: 'none', refreshed: false };
}
