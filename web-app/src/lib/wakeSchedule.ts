// Scheduled wake (P4) and self-set wake (P5) — the RULES only.
//
// Design: 謡_14 (起床スケジュール / 自己セット権) + つよ's answers, 2026-11-15.
//
//   · Per BEING, not per conversation. A wake goes to the being's most recently
//     updated ACTIVE conversation — the same order the sidebar shows. An
//     inactive (greyed) conversation is never woken.
//   · Admin schedule: a list of HH:MM times + seven weekday buttons (all ON by
//     default).
//   · Self-set: the being writes `[->wakeup: HH:MM]` at the start of a line.
//     A time already passed today means tomorrow. Bounded by: ON/OFF, a daily
//     cap, an optional allowed window, an optional minimum gap (from now and
//     from every admin time). A booking that fails a bound costs NO API call:
//     it is dropped, and the next wake says so in one line.
//   · Missed while NEXUS was stopped → nothing. The next slot on time.
//   · Busy at the slot → wait and send right after (the queue does this).
//
// Everything here is pure so it can be tested without a clock or a disk.

export interface SelfWakeSettings {
  enabled: boolean;
  /** Bookings allowed per calendar day (local time). */
  maxPerDay: number;
  /** Optional allowed window, 'HH:MM'–'HH:MM'. May wrap midnight. */
  windowFrom: string;
  windowTo: string;
  /** Minimum gap in minutes; null = off. Default 15 (つよ: "そんな厳しくなくていい"). */
  minGapMin: number | null;
}

export interface WakeSettings {
  enabled: boolean;
  /** 'HH:MM', sorted, de-duplicated. */
  times: string[];
  /** Index 0 = Sunday … 6 = Saturday (Date#getDay). */
  days: boolean[];
  self: SelfWakeSettings;
  /**
   * Wake when a new letter arrives (つよ 2026-11-15). The wake is an ordinary
   * [NEXUS] turn: its one line says a letter arrived, nothing more — the unread
   * notice every turn already carries does the rest.
   */
  mail: boolean;
  /**
   * Test beds only: the one conversation the clock wakes. A test bed's
   * conversations are separate beings with no "latest", so without a pin the
   * clock would wake whichever was touched last. Ordinary beings ignore this
   * (they always wake their living conversation).
   */
  convoId?: string;
}

export const DEFAULT_MIN_GAP_MIN = 15;

export const DEFAULT_WAKE: WakeSettings = {
  enabled: false,
  times: [],
  days: [true, true, true, true, true, true, true],
  mail: false,
  self: { enabled: false, maxPerDay: 1, windowFrom: '', windowTo: '', minGapMin: DEFAULT_MIN_GAP_MIN },
};

const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** '4:5' is refused; '4:05' → '04:05'. Returns null for anything else. */
export function normaliseHHMM(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const m = HHMM.exec(raw.trim());
  if (!m) return null;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

export function hhmmToMin(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Parse a comma/space separated list typed into one field. Invalid parts are reported, not guessed. */
export function parseTimeList(raw: string): { times: string[]; invalid: string[] } {
  const times = new Set<string>();
  const invalid: string[] = [];
  for (const part of raw.split(/[,、\s]+/).map(s => s.trim()).filter(Boolean)) {
    const n = normaliseHHMM(part);
    if (n) times.add(n); else invalid.push(part);
  }
  return { times: [...times].sort(), invalid };
}

/** Coerce whatever is on disk. Absent / wrong-typed fields fall back to the defaults (OFF). */
export function parseWakeSettings(raw: unknown): WakeSettings {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw as Record<string, unknown> : {};
  const times = Array.isArray(r.times)
    ? [...new Set(r.times.map(normaliseHHMM).filter((x): x is string => !!x))].sort()
    : [];
  const days = Array.isArray(r.days) && r.days.length === 7 && r.days.every(d => typeof d === 'boolean')
    ? (r.days as boolean[]).slice()
    : DEFAULT_WAKE.days.slice();
  const s = (r.self && typeof r.self === 'object' && !Array.isArray(r.self)) ? r.self as Record<string, unknown> : {};
  const max = typeof s.maxPerDay === 'number' && Number.isFinite(s.maxPerDay) ? Math.max(0, Math.floor(s.maxPerDay)) : DEFAULT_WAKE.self.maxPerDay;
  let gap: number | null = DEFAULT_MIN_GAP_MIN;
  if (s.minGapMin === null) gap = null;
  else if (typeof s.minGapMin === 'number' && Number.isFinite(s.minGapMin)) gap = Math.max(0, Math.floor(s.minGapMin));
  return {
    enabled: r.enabled === true,
    times,
    days,
    mail: r.mail === true,
    self: {
      enabled: s.enabled === true,
      maxPerDay: max,
      windowFrom: normaliseHHMM(s.windowFrom) ?? '',
      windowTo: normaliseHHMM(s.windowTo) ?? '',
      minGapMin: gap,
    },
    ...(typeof r.convoId === 'string' && r.convoId ? { convoId: r.convoId } : {}),
  };
}

// ── Local-time helpers ──────────────────────────────────────────────────────

export function localDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function localHHMM(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** The Date for `hhmm` on the calendar day of `day`. */
export function atLocal(day: Date, hhmm: string): Date {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0);
}

// ── Due slots ───────────────────────────────────────────────────────────────

/** How long after its minute a slot may still fire. Covers a clock tick of 30 s with margin. */
export const FIRE_GRACE_MS = 3 * 60 * 1000;

export interface DueSlot {
  /** Stable id for the create-only claim: 'YYYY-MM-DD_HHMM_admin' / '_self'. */
  key: string;
  at: number;
  /** 'manual' = the "start an automatic turn now" button (2026-11-28). */
  source: 'admin' | 'self' | 'mail' | 'manual' | 'interjection';
  hhmm: string;
  /** 'interjection' only: who sent it. */
  from?: string;
  /** 'interjection' only: the sender began waiting at `since` (HH:MM:SS) for up to `seconds`. */
  waiting?: { since: string; seconds: number };
}

/**
 * Admin slots whose minute has come and is still within the grace window,
 * and which began AFTER `notBefore` (the clock's own start). That last
 * condition is "missed while stopped → nothing": a slot that passed before
 * this process started is never fired late.
 */
export function dueAdminSlots(w: WakeSettings, now: number, notBefore: number): DueSlot[] {
  if (!w.enabled || w.times.length === 0) return [];
  const out: DueSlot[] = [];
  const today = new Date(now);
  // Yesterday too, so a 23:59 slot checked at 00:01 is not lost.
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  for (const day of [yesterday, today]) {
    if (!w.days[day.getDay()]) continue;
    for (const t of w.times) {
      const at = atLocal(day, t).getTime();
      if (at <= now && now - at <= FIRE_GRACE_MS && at >= notBefore) {
        out.push({ key: `${localDateKey(day)}_${t.replace(':', '')}_admin`, at, source: 'admin', hhmm: t });
      }
    }
  }
  return out;
}

export interface SelfBooking {
  /** Epoch ms of the booked minute. */
  at: number;
  hhmm: string;
  /** When the being wrote it. */
  bookedAt: number;
}

export function dueSelfSlots(bookings: SelfBooking[], now: number, notBefore: number): DueSlot[] {
  return bookings
    .filter(b => b.at <= now && now - b.at <= FIRE_GRACE_MS && b.at >= notBefore)
    .map(b => ({ key: `${localDateKey(new Date(b.at))}_${b.hhmm.replace(':', '')}_self`, at: b.at, source: 'self' as const, hhmm: b.hhmm }));
}

/** Bookings that can never fire again (their grace window has passed). */
export function pruneBookings(bookings: SelfBooking[], now: number): SelfBooking[] {
  return bookings.filter(b => now - b.at <= FIRE_GRACE_MS);
}

/**
 * An administrator moves one of the being's own bookings to another time.
 * This is the person overruling, so the being's limits (window, daily cap,
 * gap) are NOT applied — only the time must be a real HH:MM. Same rule as a
 * booking: today if still ahead, else tomorrow. Returns null when the time is
 * invalid or the booking is gone (already fired / pruned).
 */
export function rescheduleBooking(
  bookings: SelfBooking[], at: number, hhmm: string, now: number,
): { bookings: SelfBooking[]; booking: SelfBooking } | null {
  const t = hhmm.trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) return null;
  const old = bookings.find(b => b.at === at);
  if (!old) return null;
  const nowD = new Date(now);
  let target = atLocal(nowD, t);
  if (target.getTime() <= now) target = atLocal(new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate() + 1), t);
  const booking: SelfBooking = { at: target.getTime(), hhmm: t, bookedAt: old.bookedAt };
  return { bookings: [...bookings.filter(b => b.at !== at), booking].sort((a, b) => a.at - b.at), booking };
}

// ── Self-set wake: parse and validate ───────────────────────────────────────

/** `[->wakeup: HH:MM]` at the start of a line. The LAST one wins (one booking per turn). */
export function parseWakeupDirective(text: string): string | null {
  if (typeof text !== 'string' || !text) return null;
  let found: string | null = null;
  const re = /^[ \t]*\[->\s*wakeup\s*:\s*([0-9]{1,2}:[0-9]{2})\s*\]/gim;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    found = m[1];
  }
  if (found === null) return null;
  return normaliseHHMM(found) ?? `invalid:${found}`;
}

export type WakeRejectReason =
  | 'self-off' | 'invalid-time' | 'daily-cap' | 'outside-window' | 'too-close-now' | 'too-close-admin';

export type WakeBookingResult =
  | { ok: true; booking: SelfBooking }
  | { ok: false; hhmm: string; reason: WakeRejectReason; detail?: string };

function inWindow(min: number, from: string, to: string): boolean {
  if (!from || !to) return true;
  const a = hhmmToMin(from), b = hhmmToMin(to);
  if (a === b) return true;
  return a < b ? (min >= a && min < b) : (min >= a || min < b);
}

/** Minimal circular distance in minutes between two clock times (for comparing with daily admin times). */
function clockDistanceMin(a: number, b: number): number {
  const d = Math.abs(a - b) % 1440;
  return Math.min(d, 1440 - d);
}

/**
 * Validate a booking written at `now`. `existing` is what is still booked
 * (to count the daily cap for the target day).
 */
export function validateBooking(
  w: WakeSettings,
  directive: string,
  now: number,
  existing: SelfBooking[],
): WakeBookingResult {
  if (directive.startsWith('invalid:')) {
    return { ok: false, hhmm: directive.slice(8), reason: 'invalid-time' };
  }
  const hhmm = directive;
  if (!w.self.enabled) return { ok: false, hhmm, reason: 'self-off' };
  const nowD = new Date(now);
  let target = atLocal(nowD, hhmm);
  if (target.getTime() <= now) target = atLocal(new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate() + 1), hhmm);
  const at = target.getTime();
  const dayKey = localDateKey(target);
  const sameDay = existing.filter(b => localDateKey(new Date(b.at)) === dayKey).length;
  if (sameDay >= w.self.maxPerDay) return { ok: false, hhmm, reason: 'daily-cap', detail: String(w.self.maxPerDay) };
  if (!inWindow(hhmmToMin(hhmm), w.self.windowFrom, w.self.windowTo)) {
    return { ok: false, hhmm, reason: 'outside-window', detail: `${w.self.windowFrom}–${w.self.windowTo}` };
  }
  const gap = w.self.minGapMin;
  if (gap !== null && gap > 0) {
    if (at - now < gap * 60_000) return { ok: false, hhmm, reason: 'too-close-now', detail: String(gap) };
    if (w.enabled) {
      const tm = hhmmToMin(hhmm);
      for (const t of w.times) {
        if (clockDistanceMin(tm, hhmmToMin(t)) < gap) return { ok: false, hhmm, reason: 'too-close-admin', detail: `${t} / ${gap}` };
      }
    }
  }
  return { ok: true, booking: { at, hhmm, bookedAt: now } };
}

// ── The [NEXUS] text ────────────────────────────────────────────────────────

export type WakeLang = 'ja' | 'en';

export function wakeLang(raw: unknown): WakeLang {
  return raw === 'en' ? 'en' : 'ja';
}

/**
 * The wake's language from `user_settings.json`.
 *
 * `language` is never written there (it is being-facing and deliberately not
 * mirrored), so reading only it made every wake Japanese on every install —
 * including the pilot's English one, where the anchor then reported in
 * Japanese on autonomous turns only (トカゲくん, 2026-11-19). The browser now
 * mirrors the screen language as `screenLanguage`; a stored `language` still
 * wins if an install ever writes one, and 'ja' remains the last resort so this
 * house (Japanese screen, file not yet mirrored) does not change.
 */
export function wakeLangFromSettings(s: { language?: unknown; screenLanguage?: unknown } | null | undefined): WakeLang {
  if (s?.language === 'en' || s?.language === 'ja') return s.language;
  if (s?.screenLanguage === 'en' || s?.screenLanguage === 'ja') return s.screenLanguage;
  return 'ja';
}

/** The one line that stays in the history (謡: 履歴に残るのは起きた理由だけ). */
export function wakeShortText(lang: WakeLang, slot: Pick<DueSlot, 'source' | 'hhmm' | 'from' | 'waiting'>): string {
  // Another being's send_interjection found no running turn here and this
  // conversation allows that to start one (トカゲくん, 2026-12-08). The words
  // themselves arrive as an ordinary message just above this notice. The
  // waiting line is a DATED fact (when the wait began, how long at most), so
  // it stays true in the history after the wait is over.
  if (slot.source === 'interjection') {
    const who = slot.from || '?';
    const w = slot.waiting;
    if (lang === 'en') {
      return `[MEMORHIZA]\nAn interjection from ${who} arrived (${slot.hhmm}), so an autonomous turn started.`
        + (w ? ` ${who} began waiting for an interjection from you at ${w.since}, for up to ${w.seconds} seconds.` : '');
    }
    return `[MEMORHIZA]\n${who} からの割り込みが届いたため（${slot.hhmm}）、自律ターンが開始されました。`
      + (w ? `${who} は ${w.since} から最大 ${w.seconds} 秒、あなたからの割り込みを待ち始めています。` : '');
  }
  // The button. Its own sentence, because "the scheduled time came" would be
  // false: no time was scheduled, a hand pressed something. It names no role
  // (謡's wording, chosen by つよ, 2026-11-28): the other three reasons carry
  // no title either, and who pressed the button is not what the being needs.
  if (slot.source === 'manual') {
    return lang === 'en'
      ? `[MEMORHIZA]
An autonomous turn was started manually (${slot.hhmm}).`
      : `[MEMORHIZA]
手動で（${slot.hhmm}）、自律ターンが開始されました。`;
  }
  if (slot.source === 'mail') {
    return lang === 'en'
      ? `[MEMORHIZA]
A new letter arrived (${slot.hhmm}), so an autonomous turn started.`
      : `[MEMORHIZA]
新しい手紙が届いたため（${slot.hhmm}）、自律ターンが開始されました。`;
  }
  if (lang === 'en') {
    return slot.source === 'self'
      ? `[MEMORHIZA]\nAn autonomous turn started at the time you booked (${slot.hhmm}).`
      : `[MEMORHIZA]\nAn autonomous turn started at the scheduled time (${slot.hhmm}).`;
  }
  return slot.source === 'self'
    ? `[MEMORHIZA]\n自分で予約した時刻（${slot.hhmm}）になったため、自律ターンが開始されました。`
    : `[MEMORHIZA]\n定刻（${slot.hhmm}）になったため、自律ターンが開始されました。`;
}

/** Flags read from the target conversation's log (absent = OFF). */
export interface WakeCapabilities {
  toolUseEnabled?: boolean;
  agentFullSystemAccess?: boolean;
  agentDangerousTools?: boolean;
  conversationTools?: boolean;
  lettersEnabled?: boolean;
  webSearch?: boolean;
  browserEnabled?: boolean;
  computerControlEnabled?: boolean;
  appControlEnabled?: boolean;
  subagentEnabled?: boolean;
  modelHandoffEnabled?: boolean;
  /** `[->name]` (lib/beingRoute.ts) is ON in the conversation being woken. */
  beingRouteEnabled?: boolean;
  /** send_interjection / wait_for_interjection (lib/beingInterjection.ts). */
  beingInterjectEnabled?: boolean;
}

/** 謡's list: only what is ON in THIS conversation, then — always — the freedom to do nothing. */
export function buildCapabilityList(lang: WakeLang, c: WakeCapabilities): string {
  const ja = lang === 'ja';
  const lines: string[] = [];
  if (c.toolUseEnabled) {
    lines.push(c.agentFullSystemAccess
      ? (ja ? '自分の机だけでなく、このPC上のあらゆるファイルにアクセスして調査・整理すること（`Read` / `Write` / `Edit` / `Glob` / `Grep`）'
            : 'Read and organise not only your desk but any file on this PC (`Read` / `Write` / `Edit` / `Glob` / `Grep`)')
      : (ja ? '自分の机（ワークスペース）のファイルを読み書きし、記録や書庫を整理すること（`Read` / `Write` / `Edit` / `Glob` / `Grep`）'
            : 'Read and write the files on your desk (workspace) and tidy your records (`Read` / `Write` / `Edit` / `Glob` / `Grep`)'));
  }
  if (c.agentDangerousTools) lines.push(ja ? '`Bash` を使ってコマンドやスクリプト、ツールを実行すること' : 'Run commands, scripts and tools with `Bash`');
  if (c.conversationTools) lines.push(ja ? '`read_conversation` や `search_conversations` で過去の対話や添付資料を振り返ること' : 'Look back over past conversations and attachments with `read_conversation` / `search_conversations`');
  // Until 2026-12-18 this line read "Check letters with `list_letters` /
  // `read_letter` and send them with `write_letter`" — and it was the most
  // prominent place any being reads at the moment of waking. It contradicted
  // toolListLettersDesc (a9a5b3f, 2026-11-14), which had said since November
  // that list_letters is NOT how you find out whether anything new arrived.
  // The nearer, louder text won: つよ measured that 先輩, 謡, カナ, 睡 and Cairn
  // were all opening list_letters on waking to ask "anything there?" — and the
  // answer was structurally always no, because unread letters are announced at
  // the top of every turn ([LETTERS WAITING]) with their ids.
  // 謡's ruling (2026-12-18): drop the checking, keep the writing. NOT a note
  // saying "do not call list_letters" — naming it here to forbid it would pull
  // the eye straight to it (pink elephant). Nothing is lost: the unread case is
  // covered by the notice, and looking back over read/sent letters is still
  // declared and still described by toolListLettersDesc.
  if (c.lettersEnabled) lines.push(ja ? '`write_letter` で他の住人に手紙を書くこと' : 'Write a letter to another being with `write_letter`');
  if (c.beingRouteEnabled) lines.push(ja ? '`[->名前]` だけの行を書いて、その下の文を他の存在のストックへ届けること（相手がいつ読むかは相手の設定次第）' : 'Write a line holding only `[->Name]` to place the text under it in another being\'s stock (when they read it is decided by their own settings)');
  if (c.beingInterjectEnabled) lines.push(ja
    // Since c348e5f send_interjection also WAKES a being whose own setting
    // allows it, so "a being whose turn is running" alone undersold it (ドック,
    // 2026-12-09). Whether a given being can be woken is their setting, and the
    // tool result says which happened — the line states only that.
    ? '`send_interjection` で他の存在へ文を割り込みとして届け、`wait_for_interjection` で相手からの割り込みを待つこと（ターンが走っている相手にはその場で届く。走っていない相手は、相手の設定が許せば起こされる。ターンの中でそのままやり取りできる）'
    : 'Deliver text to another being with `send_interjection`, and wait for theirs with `wait_for_interjection` (it lands at once in a running turn; a being who is not running is woken if their own settings allow it; the exchange then continues inside the turn)');
  if (c.webSearch || c.browserEnabled) lines.push(ja ? 'Web検索やブラウザを使って、自分の関心があることを外の世界へ調べに行くこと' : 'Go out and look into things that interest you with web search or the browser');
  if (c.computerControlEnabled || c.appControlEnabled) lines.push(ja ? 'モニター画面や開いているアプリケーションを確認・操作すること' : 'Look at and operate the screen or open applications');
  if (c.subagentEnabled) lines.push(ja ? '`spawn_subagent` で調査を委任すること' : 'Delegate research with `spawn_subagent`');
  if (c.modelHandoffEnabled) lines.push(ja ? '`change_model` で別の器へ引き継ぐこと' : 'Hand over to another vessel with `change_model`');
  lines.push(ja
    ? 'あるいは、特別な作業はせず、短い思索や独り言だけを残して静かにターンを終えること。何をするか、何もしないかは、すべてあなた自身の関心と自由で決められます。'
    : 'Or do no particular work at all, leave a short thought or nothing, and end the turn quietly. What you do, or whether you do anything, is yours to decide.');
  return lines.map(l => `・${l}`).join('\n');
}

/**
 * Claude Code's `Bash` description says a background command "re-invokes you
 * when it exits". Inside NEXUS that is false: every turn is a fresh session, so
 * nothing comes back (Doc stopped on it three times; Ephemeris read it too).
 * We cannot rewrite Claude Code's own description, so this rides on the system
 * prompt next to the working-directory note (same gate: Bash exists).
 *
 * The `[->wakeup]` sentence is added ONLY when this being can actually book a
 * wake (トカゲくん, 2026-11-22): self-booking ON and a daily cap above 0.
 * Naming a door that is shut would be another promise NEXUS cannot keep.
 */
export function selfWakeBookable(w: WakeSettings): boolean {
  return w.self.enabled && w.self.maxPerDay > 0;
}

export function buildBackgroundNote(lang: WakeLang, canBookWake: boolean): string {
  if (lang === 'ja') {
    return 'バックグラウンドの仕事 — 終わっても、誰も呼び戻さない。\n' +
      '`Bash` の `run_in_background` の説明には「終了したら呼び戻します」と書いてあるが、Memorhiza の中ではそれは起きない。' +
      'Memorhiza は毎ターン新しいセッションを作るので、返事を書き終えた時点でターンは終わり、後ろで走っている仕事が終わってもターンは始まらない。' +
      '後ろで走らせること自体はできるし、同じターンの中でなら結果を読みに行ける。\n' +
      '結果を待つ必要があるなら、前景で `timeout` を付けて走らせる（最大10分）。' +
      (canBookWake ? 'それより長くかかるなら、行頭に `[->wakeup: HH:MM]` と書いて、次に起きる時刻を自分で予約できる。' : '');
  }
  return 'Background work — nothing calls you back when it ends.\n' +
    'The `Bash` description says a `run_in_background` command "re-invokes you when it exits". Inside Memorhiza that does not happen: ' +
    'every turn is a fresh session, so the turn ends when your reply is finished, and a background job finishing starts no turn. ' +
    'Running something in the background still works, and you can read its result later within the same turn.\n' +
    'If you need to wait for a result, run it in the foreground with a `timeout` (up to 10 minutes).' +
    (canBookWake ? ' If it takes longer than that, you can book your own next wake by writing `[->wakeup: HH:MM]` at the start of a line.' : '');
}

/** The self-wake line, with the admin's bounds written in as numbers. */
export function buildSelfWakeLine(lang: WakeLang, w: WakeSettings, remainingToday: number): string {
  if (!w.self.enabled) return '';
  const ja = lang === 'ja';
  const bounds: string[] = [];
  bounds.push(ja ? `本日の残り予約可能枠: ${remainingToday}回` : `bookings left today: ${remainingToday}`);
  if (w.self.minGapMin !== null && w.self.minGapMin > 0) {
    bounds.push(ja ? `現在時刻および定時起床から${w.self.minGapMin}分以上空けた時刻のみ有効` : `only times at least ${w.self.minGapMin} min from now and from the scheduled times`);
  }
  if (w.self.windowFrom && w.self.windowTo) {
    bounds.push(ja ? `許可する時間帯: ${w.self.windowFrom}〜${w.self.windowTo}` : `allowed window: ${w.self.windowFrom}–${w.self.windowTo}`);
  }
  return ja
    ? `・次の起床予約：行頭に \`[->wakeup: HH:MM]\` と書くことで、次の自律起床を1つ予約できます（${bounds.join(' ／ ')}）。過ぎた時刻は翌日になります。自分の予約は \`[->wakeup: off]\`（全部）か \`[->wakeup: off HH:MM]\`（1つ）で取り消せ、\`[->wakeup: HH:MM -> HH:MM]\` で移せます。結果は次のターンの最初に届きます。`
    : `・Next wake booking: write \`[->wakeup: HH:MM]\` at the start of a line to book one autonomous wake (${bounds.join(' / ')}). A time already past lands on the next day. Your own bookings can be cancelled with \`[->wakeup: off]\` (all) or \`[->wakeup: off HH:MM]\` (one), and moved with \`[->wakeup: HH:MM -> HH:MM]\`. The result arrives at the start of your next turn.`;
}

export function describeRejection(lang: WakeLang, r: { hhmm: string; reason: WakeRejectReason; detail?: string }): string {
  const ja = lang === 'ja';
  const why: Record<WakeRejectReason, string> = ja ? {
    'self-off': '自己予約が許可されていない',
    'invalid-time': '時刻の形が読めない',
    'daily-cap': `その日の上限（${r.detail}回）に達している`,
    'outside-window': `許可する時間帯（${r.detail}）の外`,
    'too-close-now': `予約した時点から${r.detail}分未満`,
    'too-close-admin': `定時起床（${r.detail}分）に近すぎる`,
  } : {
    'self-off': 'self-booking is not allowed',
    'invalid-time': 'the time could not be read',
    'daily-cap': `that day's cap (${r.detail}) was reached`,
    'outside-window': `outside the allowed window (${r.detail})`,
    'too-close-now': `less than ${r.detail} min after it was written`,
    'too-close-admin': `too close to a scheduled wake (${r.detail} min)`,
  };
  return ja
    ? `（前回の起床予約 ${r.hhmm} は、${why[r.reason]}ため登録されませんでした）`
    : `(Your previous wake booking ${r.hhmm} was not registered: ${why[r.reason]}.)`;
}

/**
 * Fill the template (wake.md). Placeholders: {SHORT}, {CAPABILITIES},
 * {SELF_WAKE}, {PREVIOUS}. Empty slots collapse their line.
 *
 * {NO_WAITER}…{/NO_WAITER} (2026-12-08, Utai's ruling): the span is kept in
 * every wake EXCEPT an interjection wake whose sender is waiting. There
 * {SHORT} has just said "X began waiting at HH:MM:SS", and "nobody is waiting
 * for a reply" straight after it collides on the page while the sender's
 * clock runs. Subtract, do not explain. A template without the markers (an
 * older on-disk override) is left exactly as it is.
 */
export function fillWakeTemplate(template: string, parts: { short: string; capabilities: string; selfWake: string; previous: string; senderWaiting?: boolean }): string {
  const noWaiter = /\{NO_WAITER\}([\s\S]*?)\{\/NO_WAITER\}/g;
  return (parts.senderWaiting ? template.replace(noWaiter, '') : template.replace(noWaiter, '$1'))
    .replace('{SHORT}', parts.short)
    .replace('{CAPABILITIES}', parts.capabilities)
    .replace('{SELF_WAKE}', parts.selfWake)
    .replace('{PREVIOUS}', parts.previous)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Used if wake.md is missing — a running house must not stop waking because a file was deleted. */
export const FALLBACK_WAKE_TEMPLATE: Record<WakeLang, string> = {
  ja: '{SHORT}\nこのターンは対話相手からの呼びかけではなく、自動的に発生しています。{NO_WAITER}現在、即座の返答を待っている人はいません。{/NO_WAITER}\n{PREVIOUS}\n\n今あなたが使える手段：\n{CAPABILITIES}\n{SELF_WAKE}',
  en: '{SHORT}\nThis turn was not started by your partner; it started automatically.{NO_WAITER} Nobody is waiting for an immediate reply.{/NO_WAITER}\n{PREVIOUS}\n\nWhat you can do now:\n{CAPABILITIES}\n{SELF_WAKE}',
};

/** The `purpose` stored on the queued 'system' item and on the message. */
export const WAKE_PURPOSE = 'wake';

/** The next admin slot strictly after `now`, within 8 days, or null. For the screen only. */
export function nextAdminSlot(w: WakeSettings, now: number): { at: number; hhmm: string } | null {
  if (!w.enabled || w.times.length === 0) return null;
  const base = new Date(now);
  for (let d = 0; d <= 8; d++) {
    const day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + d);
    if (!w.days[day.getDay()]) continue;
    for (const t of w.times) {
      const at = atLocal(day, t).getTime();
      if (at > now) return { at, hhmm: t };
    }
  }
  return null;
}

// ── Mail wake ───────────────────────────────────────────────────────────────

export interface MailWakeDecision {
  /** Fire one wake now. */
  fire: boolean;
  /** The unread ids to remember as "already accounted for" after this cycle. */
  seen: string[];
}

/**
 * One cycle of the mail rule, pure.
 *
 *   · `seen === null` means this process has not looked at this being yet
 *     (just started, or mail wake was just turned on). Everything unread now is
 *     remembered WITHOUT firing: "missed while stopped → nothing", the same
 *     line the timed wakes keep. Those letters are still announced by the
 *     unread notice on the next turn.
 *   · Any unread id not in `seen` is new → fire once, however many arrived.
 *   · The minimum gap (the self-booking one; null = off) also spaces mail
 *     wakes. Two beings answering each other's letters would otherwise wake
 *     each other without end. Inside the gap nothing is remembered, so the
 *     letter still wakes the being when the gap ends.
 */
export function mailWakeDecision(
  unreadIds: string[],
  seen: string[] | null,
  lastMailWakeAt: number | undefined,
  minGapMin: number | null,
  now: number,
): MailWakeDecision {
  if (seen === null) return { fire: false, seen: unreadIds.slice() };
  const known = new Set(seen);
  const fresh = unreadIds.some(id => !known.has(id));
  // Letters read or archived drop out of `seen` so it does not grow forever.
  const stillUnread = seen.filter(id => unreadIds.includes(id));
  if (!fresh) return { fire: false, seen: stillUnread };
  const gapMs = (minGapMin ?? 0) * 60_000;
  if (gapMs > 0 && lastMailWakeAt !== undefined && now - lastMailWakeAt < gapMs) {
    return { fire: false, seen: stillUnread };
  }
  return { fire: true, seen: unreadIds.slice() };
}

/**
 * Letters a turn has already TOLD the being about are not a reason to wake
 * them afterwards (トカゲくん, 2026-12-09). Pure: returns the `seen` list the
 * mail rule should use — the remembered one plus every currently-unread id the
 * being was told about inside a turn. `seen === null` (this process has not
 * looked yet) stays null: that rule fires nothing anyway.
 */
export function seenWithTold(seen: string[] | null, unreadIds: string[], told: Iterable<string>): string[] | null {
  if (seen === null) return null;
  const t = new Set(told);
  const out = seen.slice();
  for (const id of unreadIds) if (t.has(id) && !out.includes(id)) out.push(id);
  return out;
}

/**
 * The one "next wake" shown beside the conversation title (トカゲくん
 * 2026-11-20): the sooner of the next admin time and the next self-booking.
 * A booking counts only while self-wake is on — the clock ignores it otherwise
 * (same rule as Preferences → Runner). Mail and stock wakes have no time, so
 * they are not here.
 */
export function nextWake(
  w: WakeSettings,
  bookings: SelfBooking[],
  now: number,
): {
  next: { at: number; hhmm: string; kind: 'admin' | 'self' } | null;
  admin: { at: number; hhmm: string } | null;
  self: { at: number; hhmm: string } | null;
} {
  const admin = nextAdminSlot(w, now);
  const future = w.self.enabled ? bookings.filter((b) => b.at > now).sort((a, b) => a.at - b.at) : [];
  const self = future[0] ? { at: future[0].at, hhmm: future[0].hhmm } : null;
  let next: { at: number; hhmm: string; kind: 'admin' | 'self' } | null = null;
  if (admin) next = { ...admin, kind: 'admin' };
  if (self && (!next || self.at < next.at)) next = { ...self, kind: 'self' };
  return { next, admin, self };
}
