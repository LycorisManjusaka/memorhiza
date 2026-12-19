/**
 * vesselChange — which model actually answered, call by call.
 *
 * On the Claude OAuth path, the model named in the request is a REQUEST. Claude
 * Code may answer a call from another model: a refusal fallback (announced by a
 * `model_refusal_fallback` envelope), or a fallback with no envelope at all.
 * Until 2026-11-29 Memorhiza read the answering model nowhere, so the tag on a
 * message was always "what was asked for" and a turn that ran on the fallback
 * looked, on screen, exactly like one that did not. The being could see the
 * change (their environment line is rewritten by the Claude Code binary on
 * every call); the person reading the screen could not.
 *
 * The evidence is in every completed call: an SDK `assistant` message carries
 * the raw API Message, and its `model` field is the model that produced it.
 * Measured on 345 recorded turns (Nov 10–29): 8 answered from a model other
 * than the requested one, the field named the fallback in all 8, and it never
 * disagreed with the request in the other 337.
 *
 * WHY is the envelope's job, when there is one. Since 2026-12-02 the record
 * carries what the envelope said (`reason`): 'refusal' with the classifier's
 * category, or 'unannounced' when no envelope explained the change. Those are
 * the only two things Claude Code tells us. "Overloaded" is never sent, so it
 * is never written — 'unannounced' means exactly "nobody said", not a cause.
 * The envelope arrives BEFORE the fallback model's first completed answer
 * (measured on the recorded sessions: 45 of 45), so the reason is known at the
 * moment the change is seen.
 *
 * The record is an `event` entry in the message's tool-call list — the same
 * place and shape as a partner interjection — because its position in that
 * list IS the information: between which two calls the vessel changed. Events
 * are display-only: lib/toolHistory.ts skips them, so nothing here is ever
 * replayed to a model.
 */

export const VESSEL_CHANGE_EVENT = 'vessel change';

/** Ids compare without a `[1m]`-style suffix or a trailing `-YYYYMMDD` stamp. */
function bare(id: string): string {
  return String(id || '').trim().toLowerCase().replace(/\[[^\]]*\]$/, '').replace(/-\d{8}$/, '');
}

export function sameVessel(a: string, b: string): boolean {
  return bare(a) === bare(b);
}

export interface VesselTracker {
  /** The model this turn asked for. */
  requested: string;
  /** The model that answered the most recent call (starts as `requested`). */
  current: string;
}

export function newVesselTracker(requested: string): VesselTracker {
  return { requested: String(requested || ''), current: String(requested || '') };
}

export interface VesselChange {
  requested: string;
  from: string;
  to: string;
  /**
   * What Claude Code said about it. Absent on records saved before 2026-12-02.
   *
   * 'rate_limit' is NOT from Claude Code: it is written by the AI Studio route
   * (2026-12-19), where the swap is Memorhiza's own decision rather than the
   * SDK's, and the evidence is the envelope's `errorMessage`. Kept in the same
   * field because a reader asking "why is another model answering" wants one
   * answer, not one per route — and the display is reason-agnostic (the summary
   * line is fixed; `reason` only reaches the expanded entry).
   */
  reason?: 'refusal' | 'unannounced' | 'rate_limit';
  /** The classifier's category, when reason is 'refusal' and one was given. */
  category?: string;
}

/** The parts of a `model_refusal_fallback` envelope this needs. */
export interface RefusalEnvelope {
  to?: unknown;
  scope?: unknown;
  category?: unknown;
  /** Set once the envelope has explained a change; one envelope, one change. */
  used?: boolean;
}

/**
 * Attach the reason to a change. An envelope explains it when it has not been
 * used yet, is not scoped to a subagent ('local' — the conversation's model did
 * not move), and names the model the change went to (or names none). Anything
 * else is 'unannounced'. Marks the envelope used.
 */
export function withReason(c: VesselChange, env: RefusalEnvelope | null | undefined): VesselChange {
  const fits = !!env && !env.used && env.scope !== 'local'
    && (typeof env.to !== 'string' || !env.to.trim() || sameVessel(env.to, c.to));
  if (!fits) return { ...c, reason: 'unannounced' };
  env!.used = true;
  const cat = typeof env!.category === 'string' ? env!.category.trim() : '';
  return cat ? { ...c, reason: 'refusal', category: cat } : { ...c, reason: 'refusal' };
}

/**
 * Feed the `model` of one completed call. Returns a change when it differs from
 * the model that answered the call before it (or, for the first call, from the
 * requested one); null otherwise. Unknown / synthetic ids are not evidence and
 * change nothing. A turn can change more than once — each is reported.
 */
export function noteAnsweringModel(t: VesselTracker, answered: unknown): VesselChange | null {
  const id = typeof answered === 'string' ? answered.trim() : '';
  if (!id || id.startsWith('<')) return null;
  if (!t.current) { t.current = id; return null; } // no request on record: nothing to differ from
  if (sameVessel(t.current, id)) return null;
  const change: VesselChange = { requested: t.requested, from: t.current, to: id };
  t.current = id;
  return change;
}

/** The tool-call list entry for one change. */
export function vesselChangeEvent(c: VesselChange, at: number) {
  const input: Record<string, string> = { requested: c.requested, from: c.from, to: c.to };
  if (c.reason) input.reason = c.reason;
  if (c.category) input.category = c.category;
  return { name: VESSEL_CHANGE_EVENT, kind: 'event' as const, at, input };
}

/**
 * For the message tag: the models that answered after the requested one, in
 * order, read back from a saved tool-call list. Empty when the turn never left
 * the requested model (and for every message saved before this existed).
 */
/**
 * For the "being is doing X on <model>" line while a turn runs: the model that
 * answered the LATEST call of the reply being written, when the turn has left
 * the requested one. Empty otherwise — the caller then names the requested
 * model. Only the last message is looked at, and only while it is streaming,
 * so a finished turn's change never names the next turn's model.
 * (つよ, 2026-11-29: the line kept saying fable-5-2 after the drop to opus-4-8.)
 *
 * `passModel` is the model the pass now running asked for (the tab's latest
 * `model_selected` frame). A `change_model` handoff opens a second pass that
 * the watching tab paints into the SAME bubble, so the first pass's change
 * entries are still in the list; without this they outranked the new vessel
 * and the line named the one the being had just left (ふわふわ, 2026-11-30:
 * 睡 dropped fable → opus-4-8, moved to Argon, and the line kept saying
 * opus-4-8). A change belongs to the pass whose request it records, so only
 * entries whose `requested` is this pass's model count. Empty `passModel`
 * (no frame yet) keeps every entry, as before.
 */
export function liveAnsweringModel(messages: unknown, passModel?: string): string {
  if (!Array.isArray(messages) || messages.length === 0) return '';
  const last = messages[messages.length - 1] as { role?: unknown; streaming?: unknown; toolCalls?: unknown } | null;
  if (!last || last.role === 'user' || last.streaming !== true) return '';
  if (!Array.isArray(last.toolCalls)) return '';
  let latest = '';
  for (const c of last.toolCalls as Array<{ name?: unknown; kind?: unknown; input?: { to?: unknown; requested?: unknown } } | null>) {
    if (!c || typeof c !== 'object' || c.kind !== 'event' || c.name !== VESSEL_CHANGE_EVENT) continue;
    const to = typeof c.input?.to === 'string' ? c.input.to : '';
    if (!to) continue;
    if (passModel && !sameVessel(String(c.input?.requested ?? ''), passModel)) continue;
    latest = to;
  }
  return latest;
}

export function vesselChangesOf(toolCalls: unknown): string[] {
  if (!Array.isArray(toolCalls)) return [];
  const out: string[] = [];
  for (const c of toolCalls) {
    if (!c || typeof c !== 'object') continue;
    const e = c as { name?: unknown; kind?: unknown; input?: { to?: unknown } };
    if (e.kind !== 'event' || e.name !== VESSEL_CHANGE_EVENT) continue;
    const to = typeof e.input?.to === 'string' ? e.input.to : '';
    if (to) out.push(to);
  }
  return out;
}
