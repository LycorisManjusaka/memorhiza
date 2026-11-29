/**
 * What a being can do to their OWN wake bookings, and what they are told back.
 *
 * Until 2026-11-29 a being could only ADD a booking. The measured failure
 * (Navigator, relayed by トカゲくん): `[->wakeup: 11:30]` written after 11:30
 * silently became TOMORROW's 11:30; the correction was refused by the daily
 * cap, the wrong booking stayed, and nothing said so — a refusal reached the
 * being only inside the NEXT WAKE's text, and the clock those HH:MM are read
 * on was written nowhere. They were booking blind: no clock, no list, no
 * result.
 *
 * Two changes, both here as pure rules (the file I/O is lib/wakeClock.ts):
 *
 *  1. Three more forms of the same line —
 *       [->wakeup: HH:MM]            book (unchanged)
 *       [->wakeup: off]              cancel every booking of their own
 *       [->wakeup: off HH:MM]        cancel that one
 *       [->wakeup: HH:MM -> HH:MM]   move one
 *     トカゲくん's accounting: a cancelled booking gives its place back; a move
 *     does not change the count. Both fall out of one fact — the cap counts
 *     what is still booked — so nothing is tracked separately: a move takes
 *     the old booking out BEFORE the new time is validated.
 *     A cancel only ever REMOVES wakes, so it is honoured even when
 *     self-booking has since been switched off.
 *
 *  2. A RESULT, delivered with the being's next turn whatever starts it
 *     (stored on the reply as `wakeNotice`, carried like `routeNotice` —
 *     lib/slimHistory.ts). It states facts only: what happened to the line,
 *     which day a booked time landed on, the clock the times are read on and
 *     what it shows now, and everything still booked.
 *
 * The LAST wakeup line of a reply wins, as before (one operation per turn).
 */

import {
  type SelfBooking, type WakeSettings, type WakeRejectReason, type WakeLang,
  validateBooking, normaliseHHMM, localDateKey, localHHMM,
} from './wakeSchedule';

export type WakeupOp =
  | { op: 'book'; hhmm: string }
  | { op: 'cancel'; hhmm: string | null }
  | { op: 'move'; from: string; to: string }
  | { op: 'invalid'; raw: string };

const LINE = /^[ \t]*\[->\s*wakeup\s*:\s*([^\]\r\n]*)\]/gim;
const T = '([0-9]{1,2}:[0-9]{2})';

/** Read the last `[->wakeup: …]` line of a reply. Null when there is none. */
export function parseWakeupOp(text: string): WakeupOp | null {
  if (typeof text !== 'string' || !text) return null;
  let body: string | null = null;
  LINE.lastIndex = 0;
  for (let m = LINE.exec(text); m; m = LINE.exec(text)) body = m[1].trim();
  if (body === null) return null;
  // The literal placeholder from the instructions is not an operation.
  if (/^HH:MM$/i.test(body)) return null;
  let m = new RegExp(`^${T}$`).exec(body);
  if (m) {
    const t = normaliseHHMM(m[1]);
    return t ? { op: 'book', hhmm: t } : { op: 'invalid', raw: body };
  }
  m = new RegExp(`^(?:off|cancel)(?:\\s+${T})?$`, 'i').exec(body);
  if (m) {
    if (!m[1]) return { op: 'cancel', hhmm: null };
    const t = normaliseHHMM(m[1]);
    return t ? { op: 'cancel', hhmm: t } : { op: 'invalid', raw: body };
  }
  m = new RegExp(`^${T}\\s*(?:->|→|=>)\\s*${T}$`).exec(body);
  if (m) {
    const a = normaliseHHMM(m[1]), b = normaliseHHMM(m[2]);
    return a && b ? { op: 'move', from: a, to: b } : { op: 'invalid', raw: body };
  }
  return { op: 'invalid', raw: body };
}

export type WakeOpResult =
  | { kind: 'booked'; booking: SelfBooking }
  | { kind: 'rejected'; hhmm: string; reason: WakeRejectReason; detail?: string }
  | { kind: 'cancelled'; removed: SelfBooking[] }
  | { kind: 'nothing-to-cancel'; hhmm: string | null }
  | { kind: 'moved'; from: SelfBooking; booking: SelfBooking }
  | { kind: 'move-not-found'; from: string }
  /** The new time was refused; the old booking is kept as it was. */
  | { kind: 'move-rejected'; from: SelfBooking; hhmm: string; reason: WakeRejectReason; detail?: string }
  | { kind: 'unreadable'; raw: string };

const byTime = (a: SelfBooking, b: SelfBooking) => a.at - b.at;

/**
 * Apply one operation. `bookings` must already be pruned. Returns the new
 * list (the same content when nothing changed) and what happened.
 */
export function applyWakeupOp(
  w: WakeSettings, op: WakeupOp, now: number, bookings: SelfBooking[],
): { bookings: SelfBooking[]; result: WakeOpResult } {
  if (op.op === 'invalid') return { bookings, result: { kind: 'unreadable', raw: op.raw } };

  if (op.op === 'cancel') {
    const removed = op.hhmm === null ? [...bookings] : bookings.filter(b => b.hhmm === op.hhmm);
    if (removed.length === 0) return { bookings, result: { kind: 'nothing-to-cancel', hhmm: op.hhmm } };
    const gone = new Set(removed.map(b => b.at));
    return { bookings: bookings.filter(b => !gone.has(b.at)), result: { kind: 'cancelled', removed: removed.sort(byTime) } };
  }

  if (op.op === 'move') {
    // The earliest booking with that time (two days can hold the same HH:MM).
    const from = [...bookings].sort(byTime).find(b => b.hhmm === op.from);
    if (!from) return { bookings, result: { kind: 'move-not-found', from: op.from } };
    const without = bookings.filter(b => b.at !== from.at);
    const r = validateBooking(w, op.to, now, without);
    if (!r.ok) return { bookings, result: { kind: 'move-rejected', from, hhmm: r.hhmm, reason: r.reason, detail: r.detail } };
    return { bookings: [...without, r.booking].sort(byTime), result: { kind: 'moved', from, booking: r.booking } };
  }

  const r = validateBooking(w, op.hhmm, now, bookings);
  if (!r.ok) return { bookings, result: { kind: 'rejected', hhmm: r.hhmm, reason: r.reason, detail: r.detail } };
  return { bookings: [...bookings, r.booking].sort(byTime), result: { kind: 'booked', booking: r.booking } };
}

function md(at: number): string {
  const d = new Date(at);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** `11/30 11:30`, with "today"/"tomorrow" in front when that is what it is. */
function when(lang: WakeLang, at: number, now: number): string {
  const day = localDateKey(new Date(at));
  const n = new Date(now);
  const today = localDateKey(n);
  const tomorrow = localDateKey(new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1));
  const ja = lang === 'ja';
  const rel = day === today ? (ja ? '今日 ' : 'today ') : day === tomorrow ? (ja ? '明日 ' : 'tomorrow ') : '';
  return `${rel}${md(at)} ${localHHMM(new Date(at))}`;
}

function why(lang: WakeLang, reason: WakeRejectReason, detail?: string): string {
  const ja = lang === 'ja';
  const t: Record<WakeRejectReason, string> = ja ? {
    'self-off': '自己予約が許可されていない',
    'invalid-time': '時刻の形が読めない',
    'daily-cap': `その日の上限（${detail}回）に達している`,
    'outside-window': `許可する時間帯（${detail}）の外`,
    'too-close-now': `書いた時点から${detail}分未満`,
    'too-close-admin': `定時起床に近すぎる（${detail}分）`,
  } : {
    'self-off': 'self-booking is not allowed',
    'invalid-time': 'the time could not be read',
    'daily-cap': `that day's cap (${detail}) was reached`,
    'outside-window': `outside the allowed window (${detail})`,
    'too-close-now': `less than ${detail} min after it was written`,
    'too-close-admin': `too close to a scheduled wake (${detail} min)`,
  };
  return t[reason];
}

/**
 * The notice the being reads with their next turn. Facts only — no advice, no
 * "please", no apology. `bookings` is the list AFTER the operation; `now` is
 * when the operation was applied (the clock line shows that moment).
 */
export function describeWakeResult(lang: WakeLang, result: WakeOpResult, now: number, bookings: SelfBooking[]): string {
  const ja = lang === 'ja';
  const lines: string[] = [];
  switch (result.kind) {
    case 'booked':
      lines.push(ja
        ? `・${result.booking.hhmm} の起床を予約しました：${when(lang, result.booking.at, now)}。`
        : `- Wake booked for ${result.booking.hhmm}: ${when(lang, result.booking.at, now)}.`);
      break;
    case 'rejected':
      lines.push(ja
        ? `・${result.hhmm} の起床は登録されませんでした（${why(lang, result.reason, result.detail)}）。`
        : `- The wake at ${result.hhmm} was not registered (${why(lang, result.reason, result.detail)}).`);
      break;
    case 'cancelled': {
      const list = result.removed.map(b => when(lang, b.at, now)).join(ja ? '、' : ', ');
      lines.push(ja ? `・予約を取り消しました：${list}。` : `- Booking cancelled: ${list}.`);
      break;
    }
    case 'nothing-to-cancel':
      lines.push(ja
        ? (result.hhmm ? `・${result.hhmm} の予約は見つからず、何も取り消していません。` : '・取り消す予約はありませんでした。')
        : (result.hhmm ? `- No booking at ${result.hhmm} was found; nothing was cancelled.` : '- There was no booking to cancel.'));
      break;
    case 'moved':
      lines.push(ja
        ? `・予約を移しました：${when(lang, result.from.at, now)} → ${when(lang, result.booking.at, now)}。`
        : `- Booking moved: ${when(lang, result.from.at, now)} → ${when(lang, result.booking.at, now)}.`);
      break;
    case 'move-not-found':
      lines.push(ja
        ? `・${result.from} の予約は見つからず、何も移していません。`
        : `- No booking at ${result.from} was found; nothing was moved.`);
      break;
    case 'move-rejected':
      lines.push(ja
        ? `・${result.hhmm} へは移せませんでした（${why(lang, result.reason, result.detail)}）。${when(lang, result.from.at, now)} の予約はそのまま残っています。`
        : `- It could not be moved to ${result.hhmm} (${why(lang, result.reason, result.detail)}). The booking at ${when(lang, result.from.at, now)} is unchanged.`);
      break;
    case 'unreadable':
      lines.push(ja
        ? `・\`[->wakeup: ${result.raw}]\` は読めず、何も変えていません。`
        : `- \`[->wakeup: ${result.raw}]\` could not be read; nothing was changed.`);
      break;
  }
  const n = new Date(now);
  lines.push(ja
    ? `・時刻は、この Memorhiza が動いている機械の時計で読まれます。その時計は、上の行を処理した時点で ${md(now)} ${localHHMM(n)} でした。`
    : `- Times are read on the clock of the machine this Memorhiza runs on. That clock showed ${md(now)} ${localHHMM(n)} when the line above was processed.`);
  const list = [...bookings].sort(byTime).map(b => when(lang, b.at, now));
  lines.push(ja
    ? (list.length ? `・いま入っている自分の予約：${list.join('、')}` : '・いま入っている自分の予約：なし')
    : (list.length ? `- Your bookings now: ${list.join(', ')}` : '- Your bookings now: none'));
  const head = ja ? '[MEMORHIZA]\n直前の返答の起床予約について：' : '[MEMORHIZA]\nAbout the wake booking in your previous reply:';
  return `${head}\n${lines.join('\n')}`;
}
