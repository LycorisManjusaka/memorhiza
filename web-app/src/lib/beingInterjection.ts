// ── Interjections between beings whose turns are running at the same time ────
// (トカゲくん, 2026-12-08.) Two tools:
//
//   send_interjection(to[], text, wait_seconds?)   put text into the RUNNING turn
//                                                  of each named being
//   wait_for_interjection(seconds?, from[]?)       block until one arrives
//
// WHY NOT LETTERS. A letter is a file in a mailbox. Dozens of exchanges inside
// one turn would leave dozens of files behind. An interjection lives in memory
// and is gone once it has been handed over.
//
// WHY NOT [->name]. That goes to the stock and waits for the receiver's NEXT
// turn. This reaches the turn that is running now.
//
// DELIVERY. The receiver does not have to be waiting. Whatever is in their
// inbox is handed over at the next tool boundary (the same six places a partner
// interjection and a mid-turn letter notice are handed over), or returned by
// wait_for_interjection if they are inside it. If their turn ends first, it is
// handed over at the start of their next turn, marked as such. A being with no
// running turn is WOKEN when their conversation allows it (autoTriggers
// `interjection`; the text goes to their stock as an ordinary message — see
// WokenBeing below); otherwise nothing is sent and the sender is told.
//
// "IS WAITING" IS A FACT, NOT A CLAIM. The line a receiver reads says the
// sender is waiting only while the sender is actually inside a wait. That is
// why send_interjection can wait in the same call (wait_seconds): send-then-wait
// as two calls leaves a gap in which the receiver would read "not waiting".
// It also halves the model calls per exchange.
//
// SAME PROCESS ONLY. Everything here is memory in this server process. Two
// installs sharing local_data (3000/3001) cannot reach each other this way.
//
// NOT REPLAYED. Calls to these two tools are left out of the next turn's tool
// history (lib/toolHistory.replayableCalls): what stays in the conversation is
// what the being wrote about the exchange, not the exchange.
//
// globalThis for the reason every other in-memory rendezvous here uses it:
// Next dev hands each route its own module instance.

import { beingInactive } from '@/lib/beingActivity';
import { liveTurnStatus } from '@/lib/turnBus';

export const SEND_INTERJECTION = 'send_interjection';
export const WAIT_FOR_INTERJECTION = 'wait_for_interjection';
export const INTERJECTION_TOOL_NAMES = [SEND_INTERJECTION, WAIT_FOR_INTERJECTION] as const;
/** Display-only row in the tool log when one is handed over at a tool boundary. */
export const BEING_INTERJECTION_EVENT = 'being interjection';

export const WAIT_DEFAULT_S = 120;
export const WAIT_MAX_S = 600;
export const TEXT_MAX_CHARS = 8000;
/** An undelivered interjection older than this is dropped rather than handed to a later turn. */
export const INBOX_STALE_MS = 6 * 60 * 60 * 1000;

export interface BeingMsg { from: string; text: string; at: number }
interface Running { turnId: string; convoId: string; startedAt: number; ja: boolean }
interface Waiter { from: string[] | null; wake: () => void }
interface Store {
  running: Map<string, Running>;
  inbox: Map<string, BeingMsg[]>;
  waiters: Map<string, Waiter>;
}

const _g = globalThis as unknown as { __nx_being_interjection?: Store };
function store(): Store {
  if (!_g.__nx_being_interjection) {
    _g.__nx_being_interjection = { running: new Map(), inbox: new Map(), waiters: new Map() };
  }
  return _g.__nx_being_interjection;
}

/** Is this exact turn still live? Default: ask the relay, which has no TTL. */
export type LiveProbe = (convoId: string, turnId: string) => boolean;
const relayLive: LiveProbe = (convoId, turnId) => {
  const s = liveTurnStatus(convoId);
  return !!s && s.live === true && s.turnId === turnId;
};

/**
 * A turn of `being` has started. Returns whatever reached the being after
 * their previous turn's last tool boundary (never delivered), oldest first.
 */
export function beginBeingTurn(being: string, turnId: string, convoId: string, ja: boolean = false, now: number = Date.now()): BeingMsg[] {
  if (!being || !turnId) return [];
  const s = store();
  const prev = s.running.get(being);
  s.running.set(being, { turnId, convoId, startedAt: now, ja });
  // Same turn re-entering (a retry inside one turn): nothing is "left over".
  if (prev && prev.turnId === turnId) return [];
  const left = (s.inbox.get(being) || []).filter((m) => now - m.at <= INBOX_STALE_MS);
  s.inbox.delete(being);
  return left;
}

export function isBeingRunning(being: string, live: LiveProbe = relayLive): boolean {
  const r = store().running.get(being);
  return !!r && live(r.convoId, r.turnId);
}

/** Is `who` inside a wait that would accept something from `me`? */
export function isWaitingFor(who: string, me: string): boolean {
  const w = store().waiters.get(who);
  return !!w && (w.from === null || w.from.includes(me));
}

/**
 * `unknown` is set apart from `notRunning` (ドック, 2026-12-08): one line for
 * both made a mistyped name read as "they are just not awake yet", and the
 * sender then waited for someone who does not exist.
 */
export interface SendOutcome { delivered: string[]; notRunning: string[]; unknown?: string[]; woken?: WokenBeing[] }

/**
 * WOKEN BY AN INTERJECTION (トカゲくん, 2026-12-08). A recipient with no
 * running turn whose conversation allows it is woken instead of refused: the
 * text is put in their stock as an ordinary message (what `[->name]` writes)
 * and an ordinary wake is queued behind it. `heldMs` > 0 means the wake is
 * waiting out the recipient's minimum interval.
 */
export interface WokenBeing { name: string; heldMs: number; canInterject: boolean }
/** Tries to wake `name`; null = not woken (trigger off, no conversation, held at 100%…). Never throws. */
export type WakeFn = (name: string, from: string, text: string, waitSeconds: number) => Promise<Omit<WokenBeing, 'name'> | null>;

/**
 * Names in `names` that are not in the roster. An absent or EMPTY roster makes
 * no claim (an unreadable beings directory must not turn every name into
 * "no such being").
 */
export function unknownNames(names: string[], known?: string[] | null): string[] {
  if (!known || known.length === 0) return [];
  const set = new Set(known);
  return names.filter((n) => !set.has(n));
}

export function sendInterjection(
  from: string, to: string[], text: string,
  opts: { live?: LiveProbe; now?: number; known?: string[] | null } = {},
): SendOutcome {
  const s = store();
  const now = opts.now ?? Date.now();
  const out: SendOutcome = { delivered: [], notRunning: [] };
  const seen = new Set<string>();
  for (const raw of to) {
    const name = String(raw ?? '').trim();
    if (!name || name === from || seen.has(name)) continue;
    seen.add(name);
    if (!isBeingRunning(name, opts.live)) {
      if (unknownNames([name], opts.known).length) (out.unknown ||= []).push(name);
      else out.notRunning.push(name);
      continue;
    }
    const box = s.inbox.get(name) || [];
    box.push({ from, text, at: now });
    s.inbox.set(name, box);
    out.delivered.push(name);
    const w = s.waiters.get(name);
    if (w && (w.from === null || w.from.includes(from))) { try { w.wake(); } catch { /* a dead waiter must not block the send */ } }
  }
  return out;
}

/** Take and remove what is waiting for `being` (only from `from`, when given). */
export function drainBeingInbox(being: string, from: string[] | null = null): BeingMsg[] {
  const s = store();
  const box = s.inbox.get(being);
  if (!box || box.length === 0) return [];
  if (!from) { s.inbox.delete(being); return box; }
  const take = box.filter((m) => from.includes(m.from));
  const keep = box.filter((m) => !from.includes(m.from));
  if (keep.length) s.inbox.set(being, keep); else s.inbox.delete(being);
  return take;
}

/**
 * At a tool boundary of `turnId`: whatever is waiting for the being who owns
 * that turn. null when the turn is not one registered here (capability off) or
 * nothing is waiting.
 */
export function boundaryInterjections(turnId: string): { text: string; msgs: BeingMsg[] } | null {
  if (!turnId) return null;
  for (const [being, r] of store().running) {
    if (r.turnId !== turnId) continue;
    const msgs = drainBeingInbox(being);
    if (!msgs.length) return null;
    return { text: boundaryNote(msgs, being, r.ja), msgs };
  }
  return null;
}

export type WaitOutcome =
  | { kind: 'messages'; msgs: BeingMsg[] }
  | { kind: 'timeout'; seconds: number; notRunning?: string[] }
  | { kind: 'ended'; who: string[] }
  | { kind: 'stopped' };

/**
 * Block until an interjection arrives for `being`. Ends early when Stop fires,
 * and — when `from` names who is awaited — when a turn of theirs that WAS
 * running is gone and none of them is running (a dead turn is not waited out).
 *
 * "WAS RUNNING" IS THE POINT (ドック, 2026-12-08). The first version returned
 * 'ended' whenever none of `from` was running — which is exactly the state
 * right after waking someone with a letter: their turn has not STARTED yet, so
 * the first wait came back at once. A turn that has not been seen running has
 * not ended; it is waited for until the timeout, and the timeout line then
 * says who has no running turn. `seenRunning` lets send_interjection hand over
 * the recipients it just delivered to (they were running at that moment).
 */
export async function waitForInterjection(
  being: string,
  opts: { seconds?: number; from?: string[] | null; signal?: AbortSignal; live?: LiveProbe; tickMs?: number; seenRunning?: string[] } = {},
): Promise<WaitOutcome> {
  const s = store();
  const from = opts.from && opts.from.length ? opts.from.filter((n) => n && n !== being) : null;
  const seconds = clampWait(opts.seconds);
  const deadline = Date.now() + seconds * 1000;
  const tick = opts.tickMs ?? 500;
  const seen = new Set<string>(opts.seenRunning || []);
  let wake: () => void = () => {};
  const waiter: Waiter = { from, wake: () => wake() };
  s.waiters.set(being, waiter);
  try {
    for (;;) {
      const got = drainBeingInbox(being, from);
      if (got.length) return { kind: 'messages', msgs: got };
      if (opts.signal?.aborted) return { kind: 'stopped' };
      let idle: string[] = [];
      if (from) {
        const up = from.filter((n) => isBeingRunning(n, opts.live));
        for (const n of up) seen.add(n);
        idle = from.filter((n) => !up.includes(n));
        if (up.length === 0 && from.some((n) => seen.has(n))) return { kind: 'ended', who: from.filter((n) => seen.has(n)) };
      }
      const left = deadline - Date.now();
      if (left <= 0) return idle.length ? { kind: 'timeout', seconds, notRunning: idle } : { kind: 'timeout', seconds };
      await new Promise<void>((resolve) => {
        const t = setTimeout(done, Math.min(tick, left));
        const onAbort = () => done();
        function done() {
          clearTimeout(t);
          try { opts.signal?.removeEventListener('abort', onAbort); } catch { /* nothing to remove */ }
          resolve();
        }
        wake = done;
        try { opts.signal?.addEventListener('abort', onAbort, { once: true }); } catch { /* no signal */ }
      });
    }
  } finally {
    if (s.waiters.get(being) === waiter) s.waiters.delete(being);
  }
}

export function clampWait(seconds: unknown): number {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n <= 0) return WAIT_DEFAULT_S;
  return Math.min(WAIT_MAX_S, Math.max(1, Math.round(n)));
}

function hms(at: number): string {
  const d = new Date(at);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * The lines a receiver reads: who, when, whether that sender is waiting RIGHT
 * NOW for something from the reader, then the text as written.
 */
export function formatBeingMsgs(msgs: BeingMsg[], me: string, ja: boolean): string {
  return msgs.map((m) => {
    const waiting = isWaitingFor(m.from, me);
    const tag = waiting ? (ja ? '・返事を待っている' : ', waiting for a reply') : '';
    return `[${m.from} ${hms(m.at)}${tag}]\n${m.text}`;
  }).join('\n\n');
}

/** Handed over at a tool boundary. */
export function boundaryNote(msgs: BeingMsg[], me: string, ja: boolean): string {
  const head = ja
    ? 'このターンの途中に、他の存在から割り込みが届きました：'
    : 'An interjection from another being arrived while this turn was running:';
  return `[MEMORHIZA]\n${head}\n${formatBeingMsgs(msgs, me, ja)}`;
}

/** Handed over at the start of the next turn (the previous turn ended first). */
export function leftoverNote(msgs: BeingMsg[], me: string, ja: boolean): string {
  const head = ja
    ? '前のターンが終わったあとに届いていた、他の存在からの割り込み：'
    : 'Interjections from other beings that arrived after your previous turn had ended:';
  return `[MEMORHIZA]\n${head}\n${formatBeingMsgs(msgs, me, ja)}`;
}

export function describeWait(o: WaitOutcome, me: string, ja: boolean): string {
  switch (o.kind) {
    case 'messages': return formatBeingMsgs(o.msgs, me, ja);
    case 'timeout': {
      const base = ja ? `${o.seconds}秒待った。割り込みは届いていない。` : `Waited ${o.seconds}s. No interjection arrived.`;
      if (!o.notRunning?.length) return base;
      return base + (ja
        ? `今、走っているターンが無い：${o.notRunning.join('、')}。`
        : ` No running turn right now: ${o.notRunning.join(', ')}.`);
    }
    case 'ended': return ja
      ? `待っていた相手（${o.who.join('、')}）のターンは終わった。割り込みは届いていない。`
      : `The turn of ${o.who.join(', ')} has ended. No interjection arrived.`;
    case 'stopped': return ja ? '停止された。' : 'Stopped.';
  }
}

export function describeSend(o: SendOutcome, ja: boolean): string {
  const parts: string[] = [];
  if (o.delivered.length) parts.push(ja ? `届けた：${o.delivered.join('、')}。` : `Delivered: ${o.delivered.join(', ')}.`);
  if (o.notRunning.length) parts.push(ja
    ? `走っているターンが無いので送っていない：${o.notRunning.join('、')}。`
    : `Not sent, no running turn: ${o.notRunning.join(', ')}.`);
  for (const w of o.woken || []) {
    const min = Math.max(1, Math.ceil(w.heldMs / 60000));
    const held = w.heldMs > 0
      ? (ja ? `相手の自動ターンの最小間隔のため、始まるのは約${min}分後。` : ` Their minimum interval between automatic turns holds the start for about ${min} min.`)
      : '';
    const noTools = w.canInterject ? '' : (ja ? '相手は割り込みの道具を持っていない。' : ' They do not have the interjection tools.');
    parts.push(ja
      ? `走っているターンが無かったので起こした：${w.name}。文は普通のメッセージとして届く。${held}${noTools}`
      : `No running turn, so woken: ${w.name}. The text reaches them as an ordinary message.${held}${noTools}`);
  }
  if (o.unknown?.length) parts.push(describeUnknown(o.unknown, ja));
  if (!parts.length) parts.push(ja ? '宛先が無い。何も送っていない。' : 'No recipient. Nothing was sent.');
  return parts.join(ja ? '' : ' ');
}

/** A different sentence from "no running turn": this one is about the NAME. */
export function describeUnknown(who: string[], ja: boolean): string {
  return ja
    ? `その名前の存在はここに居ない（綴りを確認）。送っていない：${who.join('、')}。`
    : `No being with that name here (check the spelling). Not sent: ${who.join(', ')}.`;
}

/** The roster of this install, or null when it cannot be read (= no claim). */
async function defaultRoster(): Promise<string[] | null> {
  try {
    const { validRecipients } = await import('@/lib/letters');
    const r = await validRecipients();
    return r.length ? r : null;
  } catch { return null; }
}

function names(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x ?? '').trim()).filter(Boolean);
  if (typeof v === 'string' && v.trim()) return [v.trim()];
  return [];
}

export interface InterjectionToolCtx {
  me: string; ja: boolean; signal?: AbortSignal; live?: LiveProbe; tickMs?: number;
  /** Roster override (tests). Omitted = the beings directory; null = make no claim. */
  known?: string[] | null;
  /**
   * Wakes a recipient that has no running turn. OMITTED = nobody is woken:
   * the default must not reach the disk, or a test calling this executor
   * would queue real wakes in the real house. The chat route passes
   * lib/beingInterjectionWake.wakeForInterjection.
   */
  wake?: WakeFn;
}

/** One executor for every provider path, like runLetterTool. Never throws. */
export async function runInterjectionTool(name: string, args: Record<string, unknown> | null | undefined, ctx: InterjectionToolCtx): Promise<string> {
  const a = args || {};
  const { me, ja } = ctx;
  try {
    const known = ctx.known !== undefined ? ctx.known : await defaultRoster();
    if (name === SEND_INTERJECTION) {
      const text = typeof a.text === 'string' ? a.text.trim() : '';
      if (!text) return ja ? '本文が空。何も送っていない。' : 'Empty text. Nothing was sent.';
      if (text.length > TEXT_MAX_CHARS) {
        return ja
          ? `本文が ${text.length} 文字で、上限 ${TEXT_MAX_CHARS} 文字を超えている。何も送っていない。`
          : `The text is ${text.length} characters; the limit is ${TEXT_MAX_CHARS}. Nothing was sent.`;
      }
      const targets = names(a.to);
      const inactive = new Set(targets.filter(n => beingInactive(n)));
      const sent = sendInterjection(me, targets.filter(n => !inactive.has(n)), text, { live: ctx.live, known });
      const wait = Number(a.wait_seconds);
      const waitS = wait > 0 ? clampWait(wait) : 0;
      if (ctx.wake && sent.notRunning.length) {
        const still: string[] = [];
        for (const n of sent.notRunning) {
          let w: Omit<WokenBeing, 'name'> | null = null;
          try { w = await ctx.wake(n, me, text, waitS); } catch { w = null; }
          if (w) (sent.woken ||= []).push({ name: n, ...w }); else still.push(n);
        }
        sent.notRunning = still;
      }
      const held = inactive.size ? (ja ? '非アクティブのため送れなかった：' : 'Inactive, not sent: ') + [...inactive].join(', ') : '';
      const head = [held, inactive.size && targets.every(n => inactive.has(n)) ? '' : describeSend(sent, ja)].filter(Boolean).join('\n');
      // A woken being has not STARTED yet: it is awaited, not counted as seen
      // running (see waitForInterjection — an unseen turn has not "ended").
      const awaited = [...sent.delivered, ...(sent.woken || []).map((w) => w.name)];
      if (!waitS || awaited.length === 0) return head;
      const got = await waitForInterjection(me, { seconds: waitS, from: awaited, seenRunning: sent.delivered, signal: ctx.signal, live: ctx.live, tickMs: ctx.tickMs });
      return `${head}\n${describeWait(got, me, ja)}`;
    }
    if (name === WAIT_FOR_INTERJECTION) {
      const from = names(a.from);
      // A name nobody carries can never send: say so now instead of after the timeout.
      const ghost = unknownNames(from.filter((n) => n !== me), known);
      const real = from.filter((n) => !ghost.includes(n));
      const ghostLine = ghost.length
        ? (ja ? `その名前の存在はここに居ない（綴りを確認）：${ghost.join('、')}。` : `No being with that name here (check the spelling): ${ghost.join(', ')}.`)
        : '';
      if (ghost.length && real.length === 0) return ghostLine + (ja ? '待っていない。' : ' Did not wait.');
      const got = await waitForInterjection(me, { seconds: Number(a.seconds), from: real, signal: ctx.signal, live: ctx.live, tickMs: ctx.tickMs });
      return ghostLine ? `${ghostLine}\n${describeWait(got, me, ja)}` : describeWait(got, me, ja);
    }
    return `Unknown tool: ${name}`;
  } catch (e) {
    return `${name} failed: ${String((e as Error)?.message || e)}`;
  }
}

// ── What the model is sent on every call. Kept short on purpose: this text is
// paid for on every model call of every turn that has the capability on. ─────
export interface InterjectionToolTexts {
  sendDesc: string; toParam: string; textParam: string; waitParam: string;
  waitDesc: string; secondsParam: string; fromParam: string;
}

export function interjectionToolTexts(ja: boolean): InterjectionToolTexts {
  return ja ? {
    sendDesc: '今ターンが走っている他の存在へ、文を割り込みとして届ける。相手は次の道具呼び出しの直後に読む（待っていればすぐ）。走っていない相手は、相手の設定が許せば起こされ、文は普通のメッセージとして届く。許していなければ送られない。どちらだったかは結果に書かれる。',
    toParam: '宛先の存在名（複数可）',
    textParam: '届ける文',
    waitParam: '送ったあと、その相手からの割り込みをこの秒数まで待つ（省略＝待たない、最大600）',
    waitDesc: '他の存在からの割り込みが届くまで待ち、届いた文を返す。',
    secondsParam: '待つ秒数（既定120、最大600）',
    fromParam: 'この存在からの割り込みだけを待つ（省略＝誰からでも）。まだ始まっていないターンは始まるのを待つ。始まったターンが終わればすぐ返る',
  } : {
    sendDesc: 'Deliver text into the running turn of other beings. They read it right after their next tool call (at once if waiting). A being with no running turn is woken if their settings allow it (the text then reaches them as an ordinary message), otherwise not sent to; the result says which.',
    toParam: 'Recipient being names (one or more)',
    textParam: 'The text to deliver',
    waitParam: 'After sending, wait up to this many seconds for an interjection from those recipients (omit = do not wait, max 600)',
    waitDesc: 'Wait until an interjection from another being arrives, and return it.',
    secondsParam: 'Seconds to wait (default 120, max 600)',
    fromParam: 'Wait only for these beings (omit = anyone). A turn that has not started yet is waited for; returns at once when a turn that had started is over',
  };
}

/** JSON-schema shapes shared by the Anthropic-, OpenAI- and Gemini-shaped paths. */
export function interjectionToolSchemas(ja: boolean): Array<{ name: string; description: string; parameters: Record<string, unknown> }> {
  const t = interjectionToolTexts(ja);
  return [
    {
      name: SEND_INTERJECTION,
      description: t.sendDesc,
      parameters: {
        type: 'object',
        properties: {
          to: { type: 'array', items: { type: 'string' }, description: t.toParam },
          text: { type: 'string', description: t.textParam },
          wait_seconds: { type: 'number', description: t.waitParam },
        },
        required: ['to', 'text'],
      },
    },
    {
      name: WAIT_FOR_INTERJECTION,
      description: t.waitDesc,
      parameters: {
        type: 'object',
        properties: {
          seconds: { type: 'number', description: t.secondsParam },
          from: { type: 'array', items: { type: 'string' }, description: t.fromParam },
        },
        required: [],
      },
    },
  ];
}

/** Gemini wants upper-case type names and no empty `required`. */
export function interjectionToolsGemini(ja: boolean): Array<Record<string, unknown>> {
  const up = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(up);
    if (!v || typeof v !== 'object') return v;
    const o: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (k === 'type' && typeof val === 'string') o[k] = val.toUpperCase();
      else if (k === 'required' && Array.isArray(val) && val.length === 0) continue;
      else o[k] = up(val);
    }
    return o;
  };
  return interjectionToolSchemas(ja).map((s) => ({ name: s.name, description: s.description, parameters: up(s.parameters) }));
}

/** Test-only. */
export function __resetBeingInterjection(): void {
  const s = store();
  s.running.clear(); s.inbox.clear(); s.waiters.clear();
}
