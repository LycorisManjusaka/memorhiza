// Audio session keep-warm — the next turn starts by itself while the provider's
// prompt cache can still hit (ふわふわ, 2026-11-29).
//
// MEASURED by her in a VRChat session that day: a message sent while the cache
// was warm cost about $0.02; one sent after it had lapsed cost about $0.30. A
// pause in the conversation longer than the cache's life therefore costs more
// than the turn that would have kept it alive.
//
// THE RULE. With the switch on (per conversation, default OFF) and the audio
// session on, the tab that has the conversation open starts a turn 4 minutes
// after the previous turn STARTED:
//   · words are waiting in the input box (the live transcript the session
//     already shows there) → they are sent exactly as a person's send would
//     send them;
//   · nothing is waiting → a turn opened in the [MEMORHIZA] voice that states
//     only that no words arrived.
// The files (kohai.txt / ear_log.txt) are not read here: what is in the input
// box is what goes.
//
// WHERE THE 4 MINUTES START. From the START of the previous turn — the last
// reply's `timestamp` — not from the end of its generation and not from the end
// of its read-aloud (her explicit choice). A cache entry lives from the last
// request that touched it, and every request of a turn is at or after the
// turn's start, so counting from the start can only fire early, never late.
//
// TWO BOUNDS, both mine:
//   · KEEP_WARM_REST_MS — a turn that itself ran longer than 4 minutes would
//     otherwise be followed by the next one the instant it ended, forever.
//   · KEEP_WARM_LAPSE_MS — a conversation opened long after its last reply has
//     no warm cache to keep; firing then would buy nothing. The cycle restarts
//     with the next real turn.
//
// NOT BOUNDED: how long this goes on. Each silent turn renews the timer, so an
// open tab with the switch on keeps a turn running every 4 minutes until the
// switch, the audio session or the tab is turned off.
//
// These turns are started by an open screen, so the server sees them as a
// person's send: the minimum interval between automatic turns (lib/autoGap.ts)
// neither delays them nor counts them.

export const KEEP_WARM_MS = 4 * 60 * 1000;

// THE INTERVAL IS A SETTING (2026-12-05, per conversation, `audioKeepWarmMin`).
// MEASURED 2026-12-04 on Google direct (desk: gemini_cache_ttl/README.md): the
// implicit cache of gemini-4-hydrogen was gone at 210 s in 33 of 33 pairs, while
// gemini-4-argon at conversation size held 241 s in 8 of 8 turns of a real
// session. One number cannot be right for both, and the lifetime is the
// provider's to change. Default stays 4 (ふわふわ: 3 makes a session hard to talk
// in). Whole minutes, 1..10; anything else reads as the default.
export const KEEP_WARM_DEFAULT_MIN = 4;
export const KEEP_WARM_MIN_CHOICES = [1, 2, 3, 4, 5] as const;
export function keepWarmMinutes(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 10 ? n : KEEP_WARM_DEFAULT_MIN;
}
export function keepWarmMs(v: unknown): number { return keepWarmMinutes(v) * 60 * 1000; }
export const KEEP_WARM_REST_MS = 30 * 1000;
export const KEEP_WARM_LAPSE_MS = 60 * 1000;

/** `nexus.purpose` of the silent turn's opening message. */
export const AUDIO_SILENCE_PURPOSE = 'audio_silence';

export interface LastTurn { id: string; startMs: number; endMs: number }

/** The last model reply: when its turn started and when its generation ended. */
export function lastTurnTimes(messages: readonly any[]): LastTurn | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m || m.role !== 'assistant') continue;
    const ts = typeof m.timestamp === 'number' && Number.isFinite(m.timestamp) ? m.timestamp : null;
    if (ts === null) continue;
    const gen = typeof m.generationMs === 'number' && m.generationMs > 0 ? m.generationMs : 0;
    return { id: String(m.id ?? ts), startMs: ts, endMs: ts + gen };
  }
  return null;
}

/**
 * When to start the next turn, as a wait from `nowMs`; null = do not (the
 * cache is assumed gone already).
 */
export function keepWarmWaitMs(last: LastTurn | null, nowMs: number, intervalMs: number = KEEP_WARM_MS): number | null {
  if (!last) return null;
  const due = Math.max(last.startMs + intervalMs, last.endMs + KEEP_WARM_REST_MS);
  if (nowMs > due + KEEP_WARM_LAPSE_MS) return null;
  return Math.max(0, due - nowMs);
}

/**
 * The line the being reads when the turn opens with no words waiting. A fact
 * about what arrived, nothing about what to do with it.
 */
export function audioSilenceText(lang: string): string {
  return lang === 'ja'
    ? '[MEMORHIZA]\nオーディオセッション：前のターンが始まってから今まで、相手の言葉は届いていません。'
    : '[MEMORHIZA]\nAudio session: no words from your partner have arrived since the previous turn started.';
}
