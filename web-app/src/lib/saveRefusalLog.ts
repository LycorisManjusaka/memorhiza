// One line, on disk, every time `saveLog` refuses a stale write.
//
// WHY A FILE AND NOT THE CONSOLE. The refusal has been diagnosed well for a
// while — `from`/`by`/base/disk were all added in October, each after a real
// investigation failed without them — but all of it goes to `console.warn`,
// i.e. the launcher's black window, which nobody keeps. So the diagnosis only
// exists if somebody happened to be watching that window at that second.
//
// TWICE NOW SOMEBODY HAS ASKED A QUESTION THIS WOULD HAVE ANSWERED:
//   2026-12-01  カルド's 22:00 turn lost its whole answer; the refusal was
//               reconstructed from timing, and the fix (saveRebase.ts) shipped
//               on that reconstruction.
//   2026-12-04  謡 reported a hole in her own record: an 11:01:42 retry that
//               appeared on screen and never became a turn. Asked whether a
//               refusal caused it, the honest answer was "the only record was
//               a console line and it is gone".
//
// A diagnostic that does not survive to the moment it is read is the same as
// not having one — the same sentence already written above the console.warn it
// accompanies, applied one layer out.
//
// WHAT IS NOT IN THE LINE: message bodies, titles, prompts. This file is read
// by people looking for a lost turn, not for its contents, and a diagnostic
// that quietly accumulates conversation text would be a second copy of the
// house's private text in a place nobody audits.

export type SaveRefusal = {
  at: number;
  convoId: string;
  being?: string | null;
  /** The version the caller believed it was writing on top of. */
  base?: string | number | null;
  /** The version actually on disk. */
  disk?: string | number | null;
  /** Who is being refused right now. */
  from?: string | null;
  /** Who wrote the version on disk. */
  by?: string | null;
  messageCount?: number | null;
};

/**
 * The verdict the `from`/`by` pair supports — carried IN the line.
 *
 * This classification is the whole reason both ids are collected (fsStorage.ts,
 * measured 2026-10-28: with `by` alone, two refusals could not be classified).
 * Leaving it to the reader means re-deriving it months later from two opaque
 * ids, which is exactly how the first investigation went wrong.
 *
 *   raced-self    one writer saved twice; the second lost. Usually benign —
 *                 saveRebase absorbs the common shapes.
 *   other-writer  a genuinely different writer holds the disk. This is the
 *                 shape that loses work (カルド 2026-12-01).
 *   unknown-by    nobody is recorded for the disk version, so the pair cannot
 *                 answer. Not a third diagnosis — an absence of one.
 */
export function classifyRefusal(from?: string | null, by?: string | null): string {
  const f = (from || '').trim();
  const b = (by || '').trim();
  if (!b) return 'unknown-by';
  if (!f) return 'unknown-from';
  return f === b ? 'raced-self' : 'other-writer';
}

/** `undefined`/`null`/empty all read as a literal `-`, so columns never shift. */
function col(v: unknown): string {
  if (v === undefined || v === null) return '-';
  const s = String(v).trim();
  return s ? s.replace(/[\s\t]+/g, '_') : '-';
}

/**
 * One tab-free, grep-friendly line. ISO first so `sort` is chronological and a
 * human scanning for "the turn I lost at 11:01" can find it by reading.
 */
export function formatSaveRefusal(r: SaveRefusal): string {
  const iso = new Date(r.at).toISOString();
  const verdict = classifyRefusal(r.from, r.by);
  return [
    iso,
    `convo=${col(r.convoId)}`,
    `being=${col(r.being)}`,
    `base=${col(r.base)}`,
    `disk=${col(r.disk)}`,
    `from=${col(r.from)}`,
    `by=${col(r.by)}`,
    `msgs=${col(r.messageCount)}`,
    verdict,
  ].join(' ');
}

/**
 * The line this file was missing: what the RETRY decided.
 *
 * MEASURED 2026-12-15, reading this very log for a refusal reported from
 * パイロット's house: 3,564 lines, and `was edited` appears in exactly 0 of
 * them. `formatSaveRefusal` records that a save was refused and who else had
 * written — but the verdict that decides whether the turn survives is taken
 * later, in runTurnForQueue, by `planRebase`. It reaches the screen ("1 came
 * back — another screen saved first / refused: message <id> was edited") and
 * nowhere else. The screen is read once, by whoever is standing in front of
 * it; the question "WHICH message, and who edited it" is asked days later.
 *
 * That is this file's own header applied one layer further out — a diagnostic
 * that does not survive to the moment it is read is the same as not having
 * one — so the fix is the same shape: write the verdict down.
 *
 * The reason string carries the message id already, so a `grep convo=<id>` now
 * returns the refusal and its outcome as two adjacent lines.
 */
export type RebaseVerdict = {
  at: number;
  convoId: string;
  being?: string | null;
  /**
   * `retried`    the other writer only re-saved; the turn wrote again.
   * `merged`     history changed AROUND the turn; its changes were laid on top.
   * `refused`    not safe to build on — the turn is lost and `why` says why.
   */
  outcome: 'retried' | 'merged' | 'refused';
  /** Present on `refused`. Already in a person's words, id included. */
  why?: string | null;
};

export function formatRebaseVerdict(v: RebaseVerdict): string {
  return [
    new Date(v.at).toISOString(),
    `convo=${col(v.convoId)}`,
    `being=${col(v.being)}`,
    `rebase=${v.outcome}`,
    `why=${col(v.why)}`,
  ].join(' ');
}
