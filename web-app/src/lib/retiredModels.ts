/**
 * Model ids a provider has withdrawn — the single source.
 *
 * WHY THIS EXISTS
 *
 * When a provider retires an id we take it out of every picker, so nobody can
 * newly select it. But folders saved on that id before the retirement still
 * hold it, and a plain `<select>` whose `value` matches none of its `<option>`
 * children renders THE FIRST OPTION. The screen then names a model the folder
 * is not on, while requests still go out on the retired id — a label pointing
 * somewhere other than where it leads.
 *
 * So a saved retired id is neither hidden nor silently swapped: it is rendered
 * with its kind declared ("RETIRED <date>"). The owner migrates when they
 * choose to, and until then the dropdown says what is actually saved.
 *
 * Deliberately NOT a remapper. Substituting a successor id behind the owner's
 * back would change the vessel of a being without anyone deciding it, and the
 * screen would be truthful about a choice nobody made.
 *
 * Free-text pickers (EditableCombo — Eyes, ByteDance, Local) show the raw value
 * already, so they never needed this.
 *
 * Measured on 2026-10-21, the morning Xiaomi's deprecation date arrived: both
 * V2.5 ids still returned 200 with real usage on the OpenAI-compatible AND the
 * Anthropic endpoint. "Deprecated" was not "switched off" that day — which is
 * exactly why the saved values must keep working instead of being rewritten.
 */
export const RETIRED_MODELS: Record<string, string> = {
  'mimo-v2.5':     'MiMo V2.5 — RETIRED 2026-10-21 (Xiaomi)',
  'mimo-v2.5-pro': 'MiMo V2.5 Pro — RETIRED 2026-10-21 (Xiaomi)',
  // ⚠ HALF-RETRACTED 2026-12-19 — the sentence below stays because it is what
  // this entry was reasoned from on 2026-12-15, and the second half of it is
  // still true:
  //   "the bare `gemini-4-argon` (Google direct) and `opencode/gemini-4-argon`
  //    (Go) are not declared retired here — the first is DOCUMENTED to keep
  //    answering, and the second is not measured from here. Saying 'retired'
  //    about a road that still carries traffic would be the same false sign in
  //    the other direction."
  // Measured 2026-12-19, which that day was not: POST generateContent on
  // `gemini-4-argon` returns 200 AND `modelVersion: "gemini-4-carbon"`. The
  // same field returns the model's own id on carbon, hydrogen and helium, so it
  // can disagree — this is not an artefact. The road carries traffic; Argon is
  // not what is driving on it. "Argon answers" is true and "Argon answers" is
  // false, depending on which word is stressed, and a picker can only show one.
  // The bare id is therefore declared retired as of its published shutdown date
  // and taken out of the Gemini picker. Nothing is remapped (see above): the one
  // settings.json in this house that holds it — Cairn's own, measured the same
  // day, the only one of 36 — keeps working and now renders RETIRED.
  // `opencode/gemini-4-argon` is still NOT declared: what Go does with its only
  // Gemini is still not measured from here.
  'gemini-4-argon': 'Gemini 4 Argon — RETIRED 2026-12-15 (Google; API reroutes to Carbon)',
  'aistudio/gemini-4-argon': 'Gemini 4 Argon — RETIRED 2026-12-15 (Google AI Studio)',
};

/**
 * Label for a saved id, or null when the id is not retired (the common case,
 * where nothing extra should be rendered).
 *
 * `id` is separate from the option's `value` because the Subagent picker's
 * option values are `family|model` composites: the string shown to the
 * browser and the string looked up here are not the same string.
 */
export function retiredModelLabel(id: string | undefined | null): string | null {
  if (!id) return null;
  return RETIRED_MODELS[id] ?? null;
}
