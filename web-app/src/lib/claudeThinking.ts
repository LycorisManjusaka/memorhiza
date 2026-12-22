/**
 * Which Claude models accept which thinking shapes.
 *
 * Lives here, not in route.ts, because THREE call sites read the first
 * predicate — the API-key branch, the OAuth branch and the SSE `thinking`
 * flag — and until 2026-12-22 nothing checked that any of them was right. A
 * wrong answer here is a 400 on every turn of a listed model, or a toggle that
 * silently does nothing; both are only visible from a real turn. Pure, with no
 * imports, so a test can reach it (route.ts cannot be imported outside the
 * Next runtime — it pulls in next/server).
 *
 * The comments below are the measurement log. They are long on purpose: every
 * line of them was paid for with a live request, and the one thing that keeps
 * being relearned here is that a provider capability is a reading of a DATE,
 * not a property of the model.
 */

// Claude models on which thinking CANNOT be switched off: Anthropic answers
// `thinking: { type: 'disabled' }` with a 400. Measured 2026-10-01 for
// claude-opus-5-5 (API-key path):
//   "\"thinking.type.disabled\" is not supported for this model. Use
//    \"thinking.type.adaptive\" and \"output_config.effort\" …"
// Fable/Mythos 5 were measured earlier. Plain claude-opus-5 ACCEPTS disabled,
// and so do Opus 4.7, Opus 4.8 and Sonnet 5 (all re-measured the same day, each
// with the toggle off so `disabled` really went on the wire) — so this is a
// short deny-list, NOT "all adaptive models". (Sonnet 4.6 is not in that set:
// it is non-adaptive, so this branch never sends it `disabled` at all — its
// toggle-off turn carries `temperature` instead. Untested, by construction.)
//
// claude-sonnet-5-5 (added 2026-10-02) is in the deny-list BY ANALOGY, NOT by
// measurement. We have NOT sent it `disabled`. The analogy: every newest ".5"
// model that has been measured drops the classic `disabled` type (Opus 5.5,
// Fable 5, Mythos 5), and the Opus 5.5 error text ("use adaptive + effort")
// reads like a generation-wide direction. Note plain Sonnet 5 ACCEPTS disabled,
// so this is NOT "all Sonnet" — it is "the 5.5 bump, like Opus 5→5.5, probably
// flipped it". The direction is chosen to be SAFE: if 5.5 actually accepts
// `disabled`, including it here only means toggle-off sends adaptive+effort'low'
// instead of disabled (shallow thinking, no error); excluding it when it in
// fact rejects would be a 400 — the exact bug this guard exists to prevent.
//
// MEASURED 2026-10-21 (this replaces the analogy the previous paragraph asked
// to replace). Sonnet 5.5 + thinking:{type:'disabled'} -> 400, so the analogy's
// DIRECTION was right and this guard was doing real work. But the error named a
// shape neither hypothesis contained:
//
//   "To turn thinking off on this model, send \"thinking\": {\"type\":
//    \"between_tools\"} instead of {\"type\": \"disabled\"}. The model does not
//    think before responding. The short updates it writes between tool calls
//    come back as thinking blocks."
//
// There is a THIRD thinking type. Probed across the family the same day:
// between_tools returns 200 on claude-sonnet-5-5 and 400 ("not supported for
// this model") on opus-5-5, fable-5-1, haiku-5-5 AND opus-5 — it is specific to
// Sonnet 5.5, not a generation-wide replacement for `disabled`.
//
// NOT acted on yet, deliberately. Today Sonnet 5.5's toggle-off runs
// adaptive+effort'low', i.e. shallow thinking; between_tools would make OFF
// mean genuinely off. That is an improvement, but it changes what a toggle does
// on a model in daily use, so it wants a verified turn rather than a drive-by
// edit at the end of a long one. The measurement is the deliverable; the switch
// is a separate, checkable step.
//
// Also measured the same day: claude-haiku-5-5 ACCEPTS `disabled` (200), which
// is why it is absent here — it is adaptive-only in the OTHER two shapes
// (classic enabled, and temperature), handled by isHaiku55 in the Claude branch.
//
// `/v1/models` cannot be used to derive this: the catalog reports
// thinking.types = { enabled:false, adaptive:true } IDENTICALLY for Opus 5,
// Opus 5.5, Sonnet 5, Fable 5.1 and Opus 4.8. `disabled` is not one of the
// enumerated types, so the axis that actually differs is invisible there. A
// model's `disabled` support can only be learned by sending it.
//
// ⚠ THE PARAGRAPH ABOVE WAS TRUE THE DAY IT WAS WRITTEN AND IS FALSE NOW
// (re-measured 2026-12-22). The catalog grew the axis: /v1/models now
// enumerates `disabled` and `between_tools` as well, with explicit
// supported:true/false, and it agrees with every hand measurement this house
// ever paid for — 7 of 7:
//   opus-5-6  disabled:false   between_tools:false   (both 400, measured today)
//   sonnet-5-6 disabled:false  between_tools:false   (both 400, measured today)
//   opus-5-5  disabled:false   between_tools:false   (400 / 400, 2026-10-01+21)
//   sonnet-5-5 disabled:false  between_tools:TRUE    (400 / 200, 2026-10-21)
//   opus-5    disabled:TRUE                          (200, 2026-10-01)
//   haiku-5-5 disabled:TRUE                          (200, 2026-10-21)
//   fable-5-2 disabled:false                         (400, via Fable 5)
// Even the one asymmetry this house discovered by hand — between_tools being
// Sonnet 5.5 and nothing else — is in the catalog now.
//
// This deny-list is still a hand-written list, NOT derived from the catalog.
// Seven agreements are not a guarantee that the catalog leads rather than
// follows, and deriving it would mean a network call on a path that must not
// depend on one. But the next person asking "can this be read from /v1/models?"
// should know the answer changed: it can be READ there now. Whether to TRUST it
// as the source is a separate, checkable step (see pending-tasks).
//
// Opus 5.6 and Sonnet 5.6 (released 2026-12-21, added here 2026-12-22) are in
// this list BY MEASUREMENT, not by analogy — both answered
// thinking:{type:'disabled'} with the same 400 ("…is not supported for this
// model. Use \"thinking.type.adaptive\" and to minimize thinking, set
// \"output_config.effort\"…"), and both ALSO 400 on between_tools, so Sonnet
// 5.5's third type did not carry forward to Sonnet 5.6. Listed explicitly
// rather than widened to /5[-.][56]/ so that the next generation has to be
// measured before it is assumed.
//
// ONE definition on purpose. Three sites read it — the API-key branch, the
// OAuth branch, and the SSE `thinking` flag — and they must not drift apart.
// (A detector and its own audit copy once claimed to match, drifted, and the
// report printed an empty field while claiming a hit.)
export function claudeRejectsDisabledThinking(model: string): boolean {
  const m = (model || '').toLowerCase();
  return /fable-?5|mythos-?5/.test(m)
    || /opus-?5[-.]5|opus55/.test(m) || /sonnet-?5[-.]5|sonnet55/.test(m)
    || /opus-?5[-.]6|opus56/.test(m) || /sonnet-?5[-.]6|sonnet56/.test(m);
}

// Sonnet models whose top effort tier is 'xhigh', so 'max' has to be clamped to
// avoid an invalid-effort 400. This used to be the inline test
// `isSonnet5 && effort === 'max'`, which matched every id containing 'sonnet-5'
// — including, by prefix, claude-sonnet-5-6.
//
// ⚠ MEASURED 2026-12-22, all three with thinking:{type:'adaptive'} +
// output_config:{effort:'max'} + max_tokens 128000 on the live API:
//   claude-sonnet-5-6 -> 200     claude-sonnet-5-5 -> 200     claude-sonnet-5 -> 200
// The 400 that this clamp was built for (measured mid-2026) no longer
// reproduces on ANY of them, and /v1/models reports effort.max.supported=true
// for all three. A published ceiling is a reading of the provider's CURRENT
// state, never a law — the same shape as every "cannot be done" in this file
// that later returned 200.
//
// Only 5.6 is excluded here, deliberately. Dropping the clamp for Sonnet 5 and
// 5.5 would change what the effort control does on models in daily use (today
// their 'max' quietly runs as 'xhigh' — the picker says max, the wire says
// xhigh, which is a false signpost and should be fixed), and that wants its own
// verified turn rather than a drive-by edit inside a different change. The
// measurement is the deliverable; the switch is a separate, checkable step.
export function claudeClampsMaxEffort(model: string): boolean {
  const m = (model || '').toLowerCase();
  if (/sonnet-?5[-.]6|sonnet56/.test(m)) return false;
  return /sonnet-?5|sonnet5/.test(m);
}
