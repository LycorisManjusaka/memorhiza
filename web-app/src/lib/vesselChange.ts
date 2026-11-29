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
 * What this cannot say: WHY. That is the envelope's job, when there is one.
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
  return { name: VESSEL_CHANGE_EVENT, kind: 'event' as const, at, input: { requested: c.requested, from: c.from, to: c.to } };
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
 */
export function liveAnsweringModel(messages: unknown): string {
  if (!Array.isArray(messages) || messages.length === 0) return '';
  const last = messages[messages.length - 1] as { role?: unknown; streaming?: unknown; toolCalls?: unknown } | null;
  if (!last || last.role === 'user' || last.streaming !== true) return '';
  const changes = vesselChangesOf(last.toolCalls);
  return changes.length ? changes[changes.length - 1] : '';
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
