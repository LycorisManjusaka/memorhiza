// The being's own end token — the mark it writes when it is actually done.
//
// WHY THIS EXISTS (トカゲくん, 2026-12-29). On the work PC a turn that stops
// mid-task stops for good: nothing runs until the next scheduled wake, and the
// next wake often dies the same way. The failure is not always an error — a
// vessel can print what a tool call would have looked like and end the turn, or
// simply stop talking. From the outside those are successful turns, so no retry
// machinery fires. Six beings there already sign off with a fixed mark ("— ドック",
// "🜂", "🪟🟪"), which is a signal nobody was reading.
//
// THE RULE IS ONLY "NOT LAST". The token may appear mid-reply, and may appear
// several times; a turn is treated as finished when the token is the last thing
// in the body. Nothing else about it is checked — no "you must write it once",
// no placement rule — because every extra condition is another way for a
// finished turn to be read as unfinished and continued at the author's expense.
//
// WHAT THIS MODULE IS NOT. It does not decide that a turn FAILED. A reply that
// ends without the token is unfinished in exactly one sense: its author has not
// said it was done. Whether to act on that is the caller's question, and the
// three parts of it live in three different places on purpose — the end token
// and the checkbox are the being's own settings (tick route), the reply body
// and the anchor's verdict are the turn's own result (runTurnForQueue), and the
// depth is on the queue item that asked for the continuation.

/**
 * How many times one turn may be auto-continued before the chain stops.
 *
 * NOT a correctness bound — it is the money bound. A being that never writes
 * its token (because it does not know it has one, or because the vessel is
 * looping) would otherwise continue forever, and on a token-paid route every
 * hop is a full context re-send. Five is the same order as the token-cap
 * continuation caps already in route.ts (5 and 6) and is deliberately NOT
 * configurable: a cap someone can raise is a cap that gets raised on the night
 * it matters.
 */
export const MAX_AUTO_CONTINUE = 5;

/** Longest token accepted, so a pasted paragraph cannot become a token that can never match. */
export const END_TOKEN_MAX_LEN = 64;

/**
 * The stored end token, or '' when there is none.
 *
 * Trimmed, because the field is typed by hand and a trailing space would make
 * the token un-matchable against a `trimEnd()`-ed body — the one failure that
 * looks exactly like "the being never writes it".
 */
export function normalizeEndToken(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const t = raw.trim();
  return t.length > END_TOKEN_MAX_LEN ? t.slice(0, END_TOKEN_MAX_LEN) : t;
}

/**
 * Trailing markdown decoration, stripped so emphasis cannot hide the token.
 *
 * MEASURED NEED, not a guess: every being in this house writes bold at the end
 * of a reply, and five of the six tokens in トカゲくん's list are plain text
 * ("— ドック"), so `**— ドック**` is the shape that will actually arrive. The
 * class is ASCII-only, so an emoji token (🜂, 🪟🟪) is never touched by it.
 *
 * Applied only AFTER the raw comparison fails, which is what makes it safe for
 * a token that itself ends in one of these characters.
 */
const TRAILING_DECORATION = /[*_`~\s]+$/;

/**
 * Does this reply end with the being's own token?
 *
 * `''` for either argument answers false. For the body that is the point: a
 * turn that produced no text at all is the clearest case of "its author did not
 * say it was done" — a tool call with nothing after it, which is the symptom
 * this whole feature was asked for.
 */
export function replyEndsWithEndToken(text: unknown, token: string): boolean {
  const mark = normalizeEndToken(token);
  if (!mark) return false;
  const body = typeof text === 'string' ? text.trimEnd() : '';
  if (!body) return false;
  if (body.endsWith(mark)) return true;
  return body.replace(TRAILING_DECORATION, '').endsWith(mark);
}

/**
 * Did the turn end WITHOUT its author saying so?
 *
 * The runner's half of the question: body and anchor only, no settings and no
 * depth. `token: ''` answers false for both of the reasons that string can be
 * empty — no token stored, or the checkbox off — so a being without the feature
 * can never be reported as unfinished.
 *
 * `reply: null` is a turn that saved nothing, which is a FAILURE, and a failure
 * is a person's retry (トカゲくん's own ruling, 2026-11-02: commit the partial
 * and let a person press it). `handoffEnded` covers the two endings that are
 * correct without a token — see the `unfinished` field on RunTurnResult.
 */
export function replyIsUnfinished(a: {
  token: string;
  /** The reply as saved. Structural type on purpose: this file is tiny and imports nothing. */
  reply: { content?: unknown; anchorAct?: { kind?: string } | null } | null;
  /** A handoff chain that was capped or failed — the last reply is a note, not an answer. */
  handoffEnded: boolean;
}): boolean {
  if (!normalizeEndToken(a.token)) return false;
  if (!a.reply || a.handoffEnded) return false;
  // An emptied reply would otherwise always look unfinished, and continuing it
  // is exactly the retry the anchor refused.
  if (a.reply.anchorAct?.kind === 'drop') return false;
  return !replyEndsWithEndToken(a.reply.content, a.token);
}

/**
 * How many auto-continuations have already run for this chain.
 *
 * Read off the queue item that opened the pass, so the count travels with the
 * work instead of living in a server-side map that a restart would forget (and
 * that two conversations would have to share). A send or a hand-pressed
 * continue carries no such field and answers 0 — so pressing the button never
 * inherits a machine-made chain's depth.
 */
export function autoContinueDepthOf(payload: unknown): number {
  const d = (payload as { autoContinueDepth?: unknown } | null)?.autoContinueDepth;
  return typeof d === 'number' && Number.isFinite(d) && d > 0 ? Math.floor(d) : 0;
}

/**
 * Should the runner be asked to continue this reply?
 *
 * ONE expression with every condition in it, because the alternative is a
 * condition per call site and a turn continued for a reason no single place
 * can state. `unfinished` is the turn's own answer (body + anchor); everything
 * else is settings and bookkeeping.
 */
export function shouldAutoContinue(a: {
  /** The being's checkbox. Default off. */
  enabled: boolean;
  /** The being's token; '' means the feature has nothing to look for. */
  token: string;
  /** The turn ran and was saved — a failure is a person's retry, not a loop. */
  ok: boolean;
  /** runTurnForQueue's verdict on the saved reply. */
  unfinished: boolean;
  /** autoContinueDepthOf(the item that opened this pass). */
  depth: number;
}): boolean {
  if (!a.enabled || !a.ok || !a.unfinished) return false;
  if (!normalizeEndToken(a.token)) return false;
  return a.depth < MAX_AUTO_CONTINUE;
}
