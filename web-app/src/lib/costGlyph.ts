/**
 * The glyph on a message's cost chip: "¢" when at least half of the turn's
 * input tokens were served from the provider's cache, "$" otherwise.
 *
 * Asked for by Fuwafuwa (2026-12-08) as a glance-level "this turn came out a
 * bit cheaper / it did not" mark for long sessions. Deliberately only the
 * glyph changes: no colour, no extra chip. A colour change would read as a
 * warning, and a cold turn is not a fault.
 *
 * What it does NOT say: that the turn was cheap. The ratio is cached input
 * over total input, so a tool-heavy turn that re-reads a warm prefix ten times
 * shows "¢" while costing more than a cold one. That is the rule as asked; the
 * real figure stays in the tip.
 *
 * The comparison uses the raw ratio, not the rounded percentage shown beside
 * it: 49.6% displays as "50%" but is still under half.
 *
 * No usage record (the cost was estimated from visible tokens) means nothing
 * is known about the cache, so the glyph stays "$".
 *
 * U+00A2 is in Latin-1, Shift_JIS, and every system font on Windows, Android
 * and iOS; the file is served as UTF-8.
 */
export const CACHE_HIT_GLYPH_THRESHOLD = 0.5;

export function costGlyph(
  cacheUsage: { totalInputTokens?: number; cachedInputTokens?: number } | null | undefined,
): '$' | '¢' {
  const total = Number(cacheUsage?.totalInputTokens) || 0;
  const cached = Number(cacheUsage?.cachedInputTokens) || 0;
  if (total <= 0 || cached <= 0) return '$';
  return cached / total >= CACHE_HIT_GLYPH_THRESHOLD ? '¢' : '$';
}
