/**
 * A letter's `sent` is an INSTANT, written with the offset of the house that
 * wrote it ("2026-11-29T14:44:42+11:00"). Two houses that share a mailbox
 * through a junction can run on different clocks, so the same store holds
 * "+11:00" and "+09:00" side by side.
 *
 * Until 2026-11-29 every reader treated the string as text: lists were sorted
 * by string comparison and the time shown was characters 0-16. Both are only
 * right when every letter carries the same offset. With two offsets, a letter
 * written at 14:44+11:00 (= 12:44+09:00) sorted and displayed as if it had been
 * written two hours in the future of the house reading it.
 *
 * The offset is the key: parse it, order by the instant, and print the instant
 * on the clock of whoever is reading (the process clock for a being's tools,
 * the house clock for the screen - see lib/houseClock).
 *
 * A `sent` with NO offset (the filename fallback "2026-08-04T14:18:00") names a
 * wall-clock reading, not an instant. It is printed as written, and for
 * ordering it is read on the runtime's own clock, as before.
 *
 * Pure module: no fs, no React.
 */
import { partsInZone } from './houseClock';

const HAS_OFFSET = /(?:Z|[+-]\d{2}:?\d{2})$/i;

/** The instant in ms, or null when the string is not a date at all. */
export function sentMs(sent: string | undefined | null): number | null {
  if (!sent) return null;
  const ms = Date.parse(sent);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Newest first by instant. Strings that cannot be parsed fall back to the old
 * text comparison among themselves and sort after every real date. Returns 0
 * for the same instant - the caller adds its own stable tiebreaker.
 */
export function compareSentNewestFirst(a: string, b: string): number {
  const x = sentMs(a);
  const y = sentMs(b);
  if (x !== null && y !== null) return x === y ? 0 : x < y ? 1 : -1;
  if (x !== null) return -1;
  if (y !== null) return 1;
  return a === b ? 0 : a < b ? 1 : -1;
}

const two = (n: number) => String(n).padStart(2, '0');

/**
 * "YYYY-MM-DD HH:MM" on the reader's clock. `zone` undefined = the runtime's
 * own zone (the process clock on the server; the browser's until the house
 * zone is known on screen).
 */
export function sentOnClock(sent: string | undefined | null, zone?: string): string {
  const raw = sent || '';
  const asWritten = raw.replace('T', ' ').slice(0, 16);
  if (!HAS_OFFSET.test(raw)) return asWritten;
  const ms = sentMs(raw);
  if (ms === null) return asWritten;
  const p = partsInZone(ms, zone);
  return `${p.year}-${two(p.month)}-${two(p.day)} ${two(p.hour)}:${two(p.minute)}`;
}

/**
 * The suffix that says a letter reached this disk LATER than it was written,
 * or '' when it did not — see LetterMeta.landed for why this exists.
 *
 * Silent on the ordinary case, by design. A letter written and delivered the
 * same day — which is every letter inside one house — adds nothing, because a
 * marker that fires on every normal letter is read as noise, and the one time
 * it matters is then read as noise too.
 *
 * STRICTLY LATER, compared as DAYS on the reader's own clock:
 *   - same day → '' (the normal case)
 *   - mtime OLDER than sent → '' (a copy or checkout can backdate a file; a
 *     letter that "landed before it was written" would be a false signpost)
 *   - either stamp unparseable → '' (never guess)
 *
 * The word is "landed", not "delivered" or "arrived": mtime reports the last
 * write to this file on this disk, which is what we can actually see.
 */
export function landedNote(
  sent: string | undefined | null,
  landed: string | undefined | null,
  zone?: string,
): string {
  if (!landed) return '';
  const s = sentOnClock(sent, zone);
  const l = sentOnClock(landed, zone);
  if (s.length < 10 || l.length < 10) return '';
  if (l.slice(0, 10) <= s.slice(0, 10)) return '';
  return ` → landed ${l}`;
}
