/**
 * When a save is refused as stale and the writer on disk turns out to be THIS
 * TAB (`raced-self`), the auto-save effect adopts the disk version and asks to
 * run again — the state on screen is the state that should be on disk, so a
 * retry is right. What was missing is WHO gets to ask and HOW OFTEN.
 *
 * ⚠ MEASURED 2026-12-13 (Lizard-kun: "Node.js is running away"). The 3001 dev
 * server was burning 4.65 cores, flat at 7.9 GB, reading 8.4 MB/s, for eleven
 * minutes. One browser tab with 謡's 153-message conversation open was POSTing
 * the whole log ~2x/second and being refused every time:
 *
 *   refused stale write to 8d4aaf60 ... from tab_4htsiawfmcz6, by tab_4htsiawfmcz6
 *
 * 1235 refusals from that one tab, all `raced-self`. The healthy baseline in
 * the same log is 1-3 refusals per tab, ever.
 *
 * The shape is multiplication, not a cycle. Several saves may be in flight at
 * once (ChatArea holds `savesInFlightRef`), each refusal scheduled ANOTHER
 * save, and each of those could refuse in turn. Every POST re-serialises and
 * the server re-reads and re-parses the file, which is where the cores went.
 * It does not converge on its own: by the time an adopted base is used, one of
 * the tab's own other saves has moved disk past it again.
 *
 * Two rules, and the first is the one that matters:
 *
 *   1. ONLY THE LAST SAVE IN FLIGHT MAY RETRY. A save created later read the
 *      component state later, so it carries state >= ours. If it lands, disk
 *      holds our content and there is nothing to retry; if it is refused, it
 *      is by then the last in flight and retries itself. So dropping the
 *      earlier asks loses nothing — it only stops N refusals from becoming N
 *      saves.
 *   2. A FLOOR BETWEEN RETRIES. Rule 1 should make this unreachable; it is
 *      here because rule 1 reasons about a premise (later save => newer state)
 *      that a future edit could break, and the cost of being wrong is this bug
 *      again. The retry is DELAYED, never dropped — dropping it would leave
 *      work on screen that never reaches the file.
 *
 * Pure, so the storm can be replayed in a test without a browser.
 */

export const SELF_RACE_MIN_INTERVAL_MS = 1000;

export type SelfRaceRetry =
  | { retry: false; reason: 'other-save-in-flight' | 'already-scheduled' }
  | { retry: true; delayMs: number };

export function decideSelfRaceRetry(opts: {
  /** In-flight saves INCLUDING the one whose 409 is being handled (the
   *  counter is released in `.finally`, which runs after `.then`). */
  savesInFlight: number;
  /** When this tab last actually bumped the save nonce, or null if never. */
  lastRetryAt: number | null;
  /** A delayed retry is already waiting on a timer. */
  retryScheduled: boolean;
  now: number;
  minIntervalMs?: number;
}): SelfRaceRetry {
  if (opts.retryScheduled) return { retry: false, reason: 'already-scheduled' };
  if (opts.savesInFlight > 1) return { retry: false, reason: 'other-save-in-flight' };
  const min = opts.minIntervalMs ?? SELF_RACE_MIN_INTERVAL_MS;
  if (opts.lastRetryAt === null) return { retry: true, delayMs: 0 };
  const since = opts.now - opts.lastRetryAt;
  return { retry: true, delayMs: since >= min ? 0 : min - since };
}
