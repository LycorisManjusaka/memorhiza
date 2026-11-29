/**
 * One clock for everything a person reads on screen: the clock of the process
 * this Memorhiza runs in.
 *
 * Why (2026-11-29, measured on a second install): the server process and the
 * browser can sit in different time zones. A launcher may start the process
 * with `set TZ=Asia/Sakhalin` while Windows - and so every browser on that
 * machine - stays on Tokyo time. Everything a being reads is stamped by the
 * PROCESS (the `[YYYY-MM-DD HH:MM:SS]` line on received messages, wake slots,
 * `[->wakeup: HH:MM]`, read_conversation). Everything the screen showed was
 * formatted by the BROWSER. So the person and the being looked at the same
 * message and read two different times, and a wake booked for "11:30" fired at
 * what the screen called 09:30.
 *
 * The being's side is the one that drives behaviour (the wake clock runs on
 * it), so the screen follows it. The zone name comes from GET /api/clock; until
 * it arrives, or if it never does, the zone is undefined and every formatter
 * here falls back to the browser's own zone - exactly the old behaviour.
 *
 * Pure module (no React, no fetch) so the server can import the zone reader and
 * tests can drive the formatters. The React subscription is lib/useHouseClock.
 */

/** IANA zone of the current process, e.g. "Asia/Tokyo". Server-side use. */
export function processTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    return '';
  }
}

let zone: string | undefined;
const listeners = new Set<() => void>();

/** Accepts only a zone this runtime can format with; anything else leaves the browser fallback in place. */
export function setHouseTimeZone(z: unknown): boolean {
  if (typeof z !== 'string' || !z) return false;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: z });
  } catch {
    return false;
  }
  if (z === zone) return true;
  zone = z;
  for (const l of listeners) l();
  return true;
}

/** Test hook: back to "not known yet". */
export function resetHouseTimeZone(): void {
  zone = undefined;
  for (const l of listeners) l();
}

export function getHouseTimeZone(): string | undefined {
  return zone;
}

export function subscribeHouseTimeZone(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Adds the house zone to Intl options: `d.toLocaleTimeString([], houseOpts({ hour: '2-digit' }))`. */
export function houseOpts<T extends Intl.DateTimeFormatOptions>(opts?: T): T & { timeZone?: string } {
  return zone ? { ...(opts as T), timeZone: zone } : { ...(opts as T) };
}

export type ClockParts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

const partFormatters = new Map<string, Intl.DateTimeFormat>();

/** Wall-clock fields of `ms` in `z` (undefined = this runtime's own zone). */
export function partsInZone(ms: number, z: string | undefined): ClockParts {
  const key = z || '';
  let f = partFormatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      ...(z ? { timeZone: z } : {}),
      hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    partFormatters.set(key, f);
  }
  const out: ClockParts = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
  for (const p of f.formatToParts(new Date(ms))) {
    if (p.type in out) (out as Record<string, number>)[p.type] = Number(p.value);
  }
  return out;
}

export function houseParts(ms: number): ClockParts {
  return partsInZone(ms, zone);
}

const two = (n: number) => String(n).padStart(2, '0');

/** "HH:MM" on the house clock. */
export function houseHHMM(ms: number): string {
  const p = houseParts(ms);
  return `${two(p.hour)}:${two(p.minute)}`;
}

/** "M/D HH:MM" on the house clock. */
export function houseMDHHMM(ms: number): string {
  const p = houseParts(ms);
  return `${p.month}/${p.day} ${two(p.hour)}:${two(p.minute)}`;
}

/** Same calendar day on the house clock? */
export function houseSameDay(a: number, b: number): boolean {
  const x = houseParts(a);
  const y = houseParts(b);
  return x.year === y.year && x.month === y.month && x.day === y.day;
}

/** "HH:MM" today, "M/D HH:MM" on any other day - both judged on the house clock. */
export function houseWhen(at: number, now: number = Date.now()): string {
  return houseSameDay(at, now) ? houseHHMM(at) : houseMDHHMM(at);
}
