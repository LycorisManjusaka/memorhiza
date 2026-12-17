/**
 * local_data/voicechanger/quirks.json — per-speaker text rewrites.
 *
 * ⚠ THIS MODULE IS IMPORTED BY A CLIENT COMPONENT (IdentityQuirksPanel). It
 * must stay pure: no `fs`, no `path`, no import of a module that reaches them.
 * The file's LOCATION lives in lib/voicechangerPaths.ts with its siblings
 * (speakersJsonPath, deviceSettingsPath). On 2026-12-18 a single
 * `quirksJsonPath` here dragged voicechangerPaths — and its `fs` — into the
 * browser bundle, and the dev server would not build at all.
 *
 * The voice changer applies these to a line of recognised speech before it is
 * synthesised, so one human can be spoken in several voices with several
 * manners: 「私」→「あたし」, 「でしょう」→「っしょ」.
 *
 * ── Why the key is an IDENTITY NAME ────────────────────────────────────────
 * voice_changer.py tries three keys, most specific first:
 *
 *     "おじいちゃん"           the Memorhiza identity   ← what this editor writes
 *     "voicevox_春日部つむぎ"   engine + character name
 *     "voicevox_15"            engine + slot index      ← legacy, unstable
 *
 * The index key points at whatever character sits in that slot TODAY.
 * Coeiroink and AivisSpeech renumber their entire speaker list whenever a new
 * voice is installed, silently repointing every saved key at a different
 * character — the exact instability that the 2026-08-13 rewrite removed from
 * every OTHER file (see lib/characterMap.ts and tools/voicechanger/
 * nexus_identity.py: "Everything is a NAME"). quirks.json was the one place
 * that still shipped numbers, because its defaults were written by hand inside
 * voice_changer.py and nobody re-derived them.
 *
 * The identity name is the most stable of the three: it survives changing the
 * engine, changing the character, and installing a new voice. It is also the
 * only key that works for an identity with NO voice at all.
 *
 * This module never deletes a key it did not write. A house that already has
 * "voicevox_15" keeps them — voice_changer.py still reads them — and the editor
 * reports how many it found instead of hiding them.
 */

/** One speaker's rewrites: regex pattern → replacement. */
export type QuirkRules = Record<string, string>;

/** The whole file: key (identity name, or a legacy engine_* key) → rules. */
export type QuirksFile = Record<string, QuirkRules>;

/**
 * A key written by this editor is a bare identity name. A key of the form
 * `<engine>_<something>` is one of the two older forms. This is a shape test,
 * not a lookup: an identity genuinely called "voicevox_15" would be misread,
 * and that is an acceptable trade for not needing the engine list here.
 */
const LEGACY_KEY = /^(voicevox|coeiroink|aivisspeech|vosk_ra)_/i;

export function isLegacyQuirkKey(key: string): boolean {
  return LEGACY_KEY.test(key);
}

/**
 * Parse whatever is on disk into the shape above, dropping anything that is not
 * a string→string map. A hand-edited file with one bad entry must not make the
 * other speakers' rules unreachable, so this filters rather than throws.
 */
export function parseQuirks(raw: unknown): QuirksFile {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: QuirksFile = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || !value || typeof value !== 'object' || Array.isArray(value)) continue;
    const rules: QuirkRules = {};
    for (const [pattern, repl] of Object.entries(value as Record<string, unknown>)) {
      if (typeof pattern !== 'string' || typeof repl !== 'string') continue;
      rules[pattern] = repl;
    }
    out[key] = rules;
  }
  return out;
}

export function rulesForIdentity(file: QuirksFile, name: string): QuirkRules {
  return file[name] ?? {};
}

/**
 * Replace one identity's rules, leaving every other key — including legacy
 * ones — exactly as it was. An empty rule set removes the identity's entry
 * rather than writing `{}`, so "I cleared my quirks" and "I never had any"
 * produce the same file.
 */
export function withIdentityRules(file: QuirksFile, name: string, rules: QuirkRules): QuirksFile {
  const next: QuirksFile = { ...file };
  const clean: QuirkRules = {};
  for (const [pattern, repl] of Object.entries(rules)) {
    if (!pattern.trim()) continue;
    clean[pattern] = repl;
  }
  if (Object.keys(clean).length === 0) delete next[name];
  else next[name] = clean;
  return next;
}

/**
 * Keys in the file that this editor cannot show: the two older forms, plus any
 * bare name that is not a known identity (a renamed or deleted person). The
 * panel prints the count. Silently skipping them would read as "this file has
 * nothing else in it", which is how a truncation becomes a false claim.
 */
export function unshownQuirkKeys(file: QuirksFile, identityNames: string[]): string[] {
  const known = new Set(identityNames);
  return Object.keys(file).filter(k => !known.has(k));
}

/**
 * Best-effort check that a pattern will compile. The authority is Python's
 * `re`, not JavaScript's RegExp — the two dialects differ (Python's `\1`
 * backreference in a replacement is `$1` here, named groups differ, and
 * Python accepts some constructs V8 rejects). So a failure here is reported as
 * a WARNING and never blocks a save: the editor must not refuse a pattern that
 * the engine would have accepted.
 */
export function warnOnPattern(pattern: string): string | null {
  if (!pattern.trim()) return null;
  if (pattern.startsWith('//')) return null; // comment convention, skipped by Python
  try {
    new RegExp(pattern);
    return null;
  } catch (e: any) {
    return e?.message || 'invalid pattern';
  }
}
