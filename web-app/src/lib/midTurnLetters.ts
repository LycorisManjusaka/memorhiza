// ── Letters that arrive while a turn is running ──────────────────────────────
// Before 2026-12-08 a letter was announced only at the START of a turn
// (announceLetters, appended to the last user message). A being that wrote to
// someone and kept working could not learn that the answer had come until the
// turn ended and another one began. This tells them at the next tool boundary:
// the same places a partner interjection is handed over.
//
// WHAT IS DELIVERED is the notice — who, title, id, when — never the body. The
// being opens it with read_letter if and when they choose, exactly as with the
// start-of-turn notice. One mid-turn mention per letter per turn; the letter
// stays "unread" and the start-of-turn notice keeps repeating on later turns
// (unread is a state, not an event — see letters.ts).
//
// WHY THIS POLLS THE MAILBOX instead of being pushed by write_letter: a letter
// reaches a mailbox by several roads that do not pass through this process —
// the other install sharing local_data (3000/3001), the letter_bridge junction
// from another house, the Mail window, a file dropped by hand. A push from
// writeLetter would cover one of those and look as if it covered all. The
// mailbox on disk is the one place every road ends.
//
// ONLY AT A TOOL BOUNDARY. A turn that makes no further tool call after the
// letter lands has nowhere to receive this, and gets the ordinary notice on its
// next turn instead. Nothing is lost either way.
//
// Stored on globalThis for the same reason the interjection queue is: Next dev
// hands each route its own module instance.

import { unreadFor, letterNoticeLines, type LetterMeta } from '@/lib/letters';

interface Watch {
  me: string;
  /** Ids already told to the being this turn (start-of-turn notice + mid-turn). */
  known: Set<string>;
  lineTpl?: string;
  ja: boolean;
  lastPoll: number;
  startedAt: number;
}

const _g = globalThis as any;
if (!_g.__nx_letter_watch) _g.__nx_letter_watch = new Map<string, Watch>();
const watches: Map<string, Watch> = _g.__nx_letter_watch;

/** A turn has no end hook on every exit path, so old entries are dropped here. */
const WATCH_STALE_MS = 6 * 60 * 60 * 1000;
/** Tool boundaries can be milliseconds apart; the mailbox is not read more often than this. */
export const LETTER_POLL_MIN_MS = 2000;

function prune(now: number): void {
  for (const [k, v] of watches) {
    if (now - v.startedAt > WATCH_STALE_MS) watches.delete(k);
  }
}

/**
 * Begin watching `me`'s mailbox for this turn. `knownIds` are the letters the
 * being has already been told about (the unread set at turn start).
 */
export function startLetterWatch(
  turnId: string,
  me: string,
  opts: { knownIds: string[]; lineTpl?: string; ja: boolean },
): void {
  if (!turnId || !me) return;
  const now = Date.now();
  prune(now);
  watches.set(turnId, {
    me,
    known: new Set(opts.knownIds),
    lineTpl: opts.lineTpl,
    ja: opts.ja,
    lastPoll: 0,
    startedAt: now,
  });
}

export function stopLetterWatch(turnId: string): void {
  if (turnId) watches.delete(turnId);
}

/** Pure: which waiting letters has this turn not been told about yet. */
export function newArrivals<T extends { id: string }>(known: ReadonlySet<string>, waiting: T[]): T[] {
  return waiting.filter((l) => !known.has(l.id));
}

/**
 * Pure: the text the being reads. Facts only — what arrived and how to open it.
 * It does not say what to do with it, and it does not say anyone is waiting:
 * this process cannot know that.
 */
export function midTurnLetterNote(lines: string, ja: boolean): string {
  return ja
    ? `[MEMORHIZA]\nこのターンの途中で手紙が届きました：\n${lines}\nread_letter に id を渡すと開けます。`
    : `[MEMORHIZA]\nA letter arrived while this turn was running:\n${lines}\nread_letter with the id opens it.`;
}

export interface MidTurnLetters {
  text: string;
  letters: { id: string; from: string; title: string }[];
}

/**
 * Ask whether anything new is waiting for the being who owns this turn.
 * Returns null when nothing is watched, nothing is new, or it was asked less
 * than LETTER_POLL_MIN_MS ago. A letter returned here is marked as told, so
 * the next call does not return it again.
 */
export async function pollLetterArrivals(
  turnId: string,
  deps: { unread?: (me: string) => Promise<LetterMeta[]>; now?: () => number } = {},
): Promise<MidTurnLetters | null> {
  if (!turnId) return null;
  const w = watches.get(turnId);
  if (!w) return null;
  const now = (deps.now ?? Date.now)();
  if (now - w.lastPoll < LETTER_POLL_MIN_MS) return null;
  w.lastPoll = now;
  const waiting = await (deps.unread ?? unreadFor)(w.me);
  const fresh = newArrivals(w.known, waiting);
  if (fresh.length === 0) return null;
  for (const l of fresh) w.known.add(l.id);
  return {
    text: midTurnLetterNote(letterNoticeLines(fresh, w.lineTpl), w.ja),
    letters: fresh.map((l) => ({ id: l.id, from: l.from, title: l.title })),
  };
}

/** Name of the display-only event row in the tool log. */
export const LETTER_ARRIVAL_EVENT = 'letter arrived mid-turn';
