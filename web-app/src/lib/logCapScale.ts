/**
 * logCapScale — in WHICH tokenizer the conversation-log cap is written.
 *
 * THE PROBLEM (つよ・ふわふわ・トカゲくん, 2026-11-29; first raised 2026-11-08)
 * A being's cap ("80,000 tokens") was read in the tokenizer of whatever vessel
 * the conversation was on. The same log weighs ~1.5x more on Claude than on
 * Gemini (Japanese: 1.00 vs 0.65 tokens per character, lib/tokenEstimate), so
 * the same 80,000 kept a third less history on Claude, and "100%" came a third
 * sooner. People compensated by hand — 80k on Gemini, 120k on Claude — every
 * time a being changed vessel.
 *
 * THE RULE
 * With the switch ON (the default; absent = ON), the cap is a number of GEMINI
 * tokens whatever the vessel. Every DECISION the cap makes — what auto-trim
 * removes, how much restore puts back, the elapsed %, the 100% hold, the
 * automatic soul update — measures the log on that one scale. So the same
 * messages are kept and the day is the same length on every vessel.
 *
 * WHAT THE SCREEN SHOWS
 * The gauge keeps counting in the CURRENT vessel's tokens (those are the
 * numbers the provider's real window is compared against, and they must not
 * lie). The cap is shown converted into that same scale:
 *
 *     effective cap = cap x (log in vessel tokens) / (log in Gemini tokens)
 *
 * measured on this conversation's own log, not rounded. `log/effective cap`
 * is then exactly `log-in-Gemini/cap`, so the red line on screen sits where the
 * decision is made.
 *
 * WHY DECISIONS ARE NOT MADE AGAINST THE CONVERTED NUMBER
 * The ratio depends on which messages are in the log (a digit-heavy message is
 * 0.3x, prose is 1.5x). Trim against a cap that moves when a message leaves,
 * and removing one message can open exactly enough room to restore it — the
 * trimmer and the restorer would hand it back and forth. Measuring on the
 * fixed scale has no such loop; the converted number is display only.
 *
 * WHAT THIS DOES NOT TOUCH
 * The provider's hard window (1M) is checked elsewhere with the vessel's own
 * count. A cap of 920k Gemini tokens on a Claude vessel shows as ~1.38M on the
 * gauge — over the window, visibly, before anything is sent.
 *
 * Pure and browser-safe.
 */

import { tokenFamilyFor } from './tokenEstimate';

/** The scale the cap is written in when the switch is on. */
export const LOG_CAP_FIXED_SCALE = 'Gemini';

/** Stored on the being (settings.json) as `logCapGeminiScale`. Absent = ON. */
export function logCapGeminiFixed(beingSettings: { logCapGeminiScale?: unknown } | null | undefined): boolean {
  return beingSettings?.logCapGeminiScale !== false;
}

/**
 * The model/family name to hand `messageTextTokens` when measuring the log
 * AGAINST THE CAP. Not for display, billing, or the provider window.
 */
export function capScaleModel(fixed: boolean, vessel: string | null | undefined): string | null {
  return fixed ? LOG_CAP_FIXED_SCALE : (vessel ?? null);
}

/** True when measuring on the cap scale would give the vessel's own numbers. */
export function capScaleIsVessel(fixed: boolean, vessel: string | null | undefined): boolean {
  return !fixed || tokenFamilyFor(vessel) === tokenFamilyFor(LOG_CAP_FIXED_SCALE);
}

/**
 * The cap expressed in the vessel's tokens, for the gauge. Not rounded.
 * Falls back to the cap itself when there is nothing to measure a ratio on
 * (an empty log) or no ceiling at all (cap <= 0).
 */
export function effectiveLogCap(cap: number, vesselLogTokens: number, scaleLogTokens: number): number {
  if (!(cap > 0)) return cap;
  if (!(vesselLogTokens > 0) || !(scaleLogTokens > 0)) return cap;
  return cap * (vesselLogTokens / scaleLogTokens);
}
