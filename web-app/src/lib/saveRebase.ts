// ── Is a conflicting write on disk one we may safely build on? ──────────────
//
// REPORTED 2026-11-04 (津代): "my message and Cairn's reply both vanished the
// instant he finished writing. The files he changed are still there; the
// messages are not." MEASURED the same night: Cairn_60 was open in TWO
// installations at once (3000 and 3001, one store by junction). Both tabs
// mirror the log from disk and both save it back, so each one bumps
// `updatedAt` while a turn is in flight.
//
// The runner guards its save against the version it read when the turn
// STARTED (runTurnForQueue's `guardVersion`). A long turn — this house has
// measured one at seventy minutes — gives any other tab a wide window to
// write. When it does, fsStorage refuses the runner's save, and the refusal
// is total: the reply is dropped, the batch stays unconsumed, and the screen
// reloads to the state before the message was sent.
//
// The lock is RIGHT and stays. Its comment says why merging is not attempted:
// "nothing here can know whether two divergent message arrays are an append
// or a deletion." That is true of fsStorage, which sees two arrays and no
// history. The RUNNER does know: it is holding the array it last wrote. So
// the question it can answer, and fsStorage cannot, is narrower —
//
//     did the other writer change the conversation, or only re-save it?
//
// Only the second is safe to build on. This module is that one question, kept
// pure so the answer is testable without a store, and kept OUT of
// runTurnForQueue for the reason every rule in this tree is pulled out of its
// caller: a condition inside a function is a condition no test reaches.
// ───────────────────────────────────────────────────────────────────────────

/** Only the fields that decide identity. Everything else is metadata. */
type SpineMessage = {
  id?: unknown;
  role?: unknown;
  content?: unknown;
};

/**
 * The part of a message that another writer may NOT have changed under us.
 *
 * `content` is compared through JSON because it is a string for most messages
 * and an array of blocks for some; one derivation for both beats a `typeof`
 * ladder that would be wrong for exactly one shape.
 */
function spineOf(m: SpineMessage): string {
  return JSON.stringify([m?.id ?? null, m?.role ?? null, m?.content ?? null]);
}

/**
 * Do these two message arrays say the same thing?
 *
 * Compared on id, role and content ONLY — deliberately not on the whole
 * message. A tab that mirrors a turn also writes back `tokens`, `autoPlay`
 * and the rest of the per-message metadata, and refusing to rebase over a
 * changed token count would throw the turn away for a field nobody is reading.
 * Content is the thing a person would notice losing, so content is the thing
 * that blocks the rebase.
 *
 * Length first, so the common "someone appended a message" case costs one
 * comparison and never stringifies anything.
 */
export function sameMessageSpine(a: unknown, b: unknown): boolean {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (spineOf(a[i] as SpineMessage) !== spineOf(b[i] as SpineMessage)) return false;
  }
  return true;
}

/**
 * The head of the sentence a refused turn reports.
 *
 * One literal, three readers: runTurnForQueue prints it twice, and the runner
 * route has to RECOGNISE it to write the verdict into save_refusals.log. A
 * fourth copy living in the reader would be two strings nobody keeps in step —
 * and the reader would go quiet, not loud, when they drifted.
 */
export const SAVE_REFUSED_PREFIX = 'refused: ';

/** What `planRebase` decided, and why — the reason is for a person to read. */
export type RebasePlan =
  /**
   * Save again, guarded against `onto`. With `messages`, the other writer
   * changed history AROUND this turn and the retry must write that array (the
   * turn's own changes laid onto what is on disk) instead of the one refused.
   */
  | { retry: true; onto: number | undefined; messages?: unknown[] }
  /** Do not retry. `why` is reported as the save failure's reason. */
  | { retry: false; why: string };

const idOf = (m: unknown): string => {
  const id = (m as SpineMessage | null)?.id;
  return typeof id === 'string' && id ? id : '';
};

/**
 * Lay this turn's changes onto an array another writer has changed.
 *
 *   disk  what is on disk now
 *   mine  what THIS turn last knew to be on disk
 *   next  what this turn wants on disk (always `mine` plus its own changes)
 *
 * The turn's changes are read off the pair (mine → next) by id: a message it
 * dropped (a rerun's old answer) is dropped from `disk`; one it rewrote is
 * replaced in place; one it added goes on the end. Everything else on `disk`
 * is the other writer's and is kept exactly — INCLUDING its absences: a
 * message that was in `mine` and is gone from `disk` was removed by the other
 * writer (a trim) and is not put back.
 */
export function mergeTurnOnto(disk: unknown[], mine: unknown[], next: unknown[]): unknown[] {
  const mineIds = new Set(mine.map(idOf));
  const nextById = new Map(next.map(m => [idOf(m), m] as const));
  const diskIds = new Set(disk.map(idOf));
  const out: unknown[] = [];
  for (const m of disk) {
    const id = idOf(m);
    if (mineIds.has(id) && !nextById.has(id)) continue; // the turn dropped it
    out.push(nextById.has(id) ? nextById.get(id) : m);
  }
  for (const m of next) {
    const id = idOf(m);
    if (!diskIds.has(id) && !mineIds.has(id)) out.push(m); // the turn added it
  }
  return out;
}

/**
 * Did the other writer change history only AROUND this turn?
 *
 * REPORTED 2026-12-01 (トカゲくん, the work PC): Cardo's 22:00 turn ran three
 * minutes, was judged and rewritten by the anchor — and vanished. The server
 * log had the whole story: a tab OPENED the conversation at t+106s and saved
 * it (`POST /api/logs`, beside a `restore-handover`), and the runner's final
 * save was refused: "the conversation changed on disk while this turn ran".
 * The wake item was never consumed, so it ran AGAIN 30 minutes later.
 *
 * `planRebase` used to accept one case only: the disk says exactly what we
 * last said. A tab that restores trimmed history, or trims it, changes the
 * array without touching anything this turn is about. With ids that IS
 * knowable (the 2026-11-04 comment said "nothing can know an append from a
 * deletion" — true of two bare arrays, not of two arrays plus the one we last
 * wrote). Safe exactly when:
 *   - every message has an id, on both sides;
 *   - every message present on BOTH sides says the same thing (no edit);
 *   - the shared messages are in the same order;
 *   - our last message is still the LAST one on disk — nothing was written
 *     after the point this turn answers. A real new message at the tail still
 *     refuses: the reply must not land behind words it never saw.
 * Returns null when safe, else the reason.
 */
function aroundOnly(disk: unknown[], mine: unknown[]): string | null {
  if (mine.length === 0) return 'this turn had nothing on disk to build on';
  if (disk.some(m => !idOf(m)) || mine.some(m => !idOf(m))) return 'a message without an id';
  const mineSpine = new Map(mine.map(m => [idOf(m), spineOf(m as SpineMessage)] as const));
  if (disk.length === 0 || idOf(disk[disk.length - 1]) !== idOf(mine[mine.length - 1])) {
    return 'something was written after the message this turn answers';
  }
  const sharedOnDisk: string[] = [];
  for (const m of disk) {
    const id = idOf(m);
    if (!mineSpine.has(id)) continue;
    if (mineSpine.get(id) !== spineOf(m as SpineMessage)) return `message ${id} was edited`;
    sharedOnDisk.push(id);
  }
  const diskIds = new Set(sharedOnDisk);
  const sharedInMine = mine.map(idOf).filter(id => diskIds.has(id));
  if (sharedInMine.join('\n') !== sharedOnDisk.join('\n')) return 'the messages were reordered';
  return null;
}

/**
 * Decide whether a refused save may be repeated against the version now on
 * disk.
 *
 * `mine` is the array THIS turn last put on disk (or the array it loaded, if
 * it has not saved yet) — not the array it is trying to write. That is the
 * whole premise: the runner compares disk against its own last word, so
 * "unchanged" means "the other writer added nothing of mine and removed
 * nothing of mine".
 *
 * Returns the version to guard the retry against rather than a bare boolean,
 * because a retry guarded against the OLD version would be refused again for
 * the same reason, and a retry guarded against NOTHING would be an unguarded
 * write — the lock deleted at exactly the moment it is being tested.
 */
export function planRebase(
  freshLog: Record<string, unknown> | null,
  mine: unknown,
  /** What the refused save was writing. Without it only the exact case retries. */
  next?: unknown,
): RebasePlan {
  if (!freshLog) {
    return { retry: false, why: 'the conversation could not be re-read after the refusal' };
  }
  let merged: unknown[] | undefined;
  if (!sameMessageSpine(freshLog.messages, mine)) {
    const disk = freshLog.messages;
    const reason = Array.isArray(disk) && Array.isArray(mine) && Array.isArray(next)
      ? aroundOnly(disk, mine)
      : 'not comparable';
    if (reason !== null) {
      // The reason rides in the sentence: "changed" alone took a whole evening
      // to read on 2026-12-01.
      return { retry: false, why: `the conversation changed on disk while this turn ran (${reason})` };
    }
    merged = mergeTurnOnto(disk as unknown[], mine as unknown[], next as unknown[]);
  }
  const v = freshLog.updatedAt;
  // A fresh log with no readable version cannot be guarded against, and this
  // is not the place to start writing unguarded. Refusing here costs the turn;
  // writing would cost whatever the other tab just saved.
  if (typeof v !== 'number') {
    return { retry: false, why: 'the conversation on disk carries no version to build on' };
  }
  return merged ? { retry: true, onto: v, messages: merged } : { retry: true, onto: v };
}
