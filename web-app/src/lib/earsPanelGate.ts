/**
 * Whether the ears' model area should be on screen at all.
 *
 * ⚠ WHY THIS IS ITS OWN FILE, WITH NO IMPORTS
 * It is read by a `'use client'` component. Its sibling `earsSetup.ts` imports
 * `path`, and on 2026-12-20 a measurement found this would have been the first
 * place in the house where a client component pulled a lib that imports a Node
 * builtin — the same shape that killed the 3000 build two days earlier, when
 * `fs` reached a client bundle. `tsc` passes either way and `node --test` runs
 * on the Node side, so neither instrument would have said a word. Splitting the
 * gate out costs one file and removes the question.
 *
 * ⚠ WHY IT IS A FUNCTION AND NOT AN `if` IN THE COMPONENT
 * Because the `if` was wrong for three hours that evening and no test could see
 * it. The component returned null on `ready`, copied from the TTS setup panel,
 * and ふわふわ — who had asked for these buttons by name — could not find them
 * on either machine:
 *
 *   1000W: both models present  → 'ready'          → whole panel gone
 *   180W : no recognize.exe     → 'no-recognizer'  → buttons gone, prose only
 *
 * A rendering condition living inside JSX can only be checked by rendering.
 * Out here it is one boolean a test can disagree with.
 *
 * ⚠ AND WHY `ready` NOW RENDERS, WHEN THE TTS PANEL STILL HIDES
 * The TTS gate is right for the TTS panel: that setup happens once, and a
 * control that is green on every install trains people to stop reading the
 * area. It is wrong here, and copying it was the defect. These models are
 * plural and swappable — on the same evening, ふわふわ was deciding whether to
 * replace kotoba-whisper-v1.1 with v2.0-faster. A panel that vanishes once
 * both are present cannot answer that question, which is the question a person
 * actually arrives at this area holding.
 *
 * So: hidden only while nothing is known yet. Never hidden for being fine.
 */
// ⚠ 'no-recognizer' was removed from this union on 2026-12-21, when the models
// stopped living beside recognize.exe and the download target became a fact
// about the clone rather than a path a person had to supply first. The code is
// unreachable now; leaving it listed would describe a case that no longer
// exists to a reader who has no way to find that out. The gate still accepts
// any string, so an old server sending it renders rather than vanishing.
export type EarsStatusCode =
  | 'ready' | 'partial' | 'none' | 'running' | 'failed';

/**
 * ⚠ Takes a plain string, not just `EarsStatusCode`. The value arrives over
 * HTTP, so the union is a claim about the server, not a guarantee here, and
 * narrowing the parameter would only move the cast into the component where
 * nothing checks it. Any code this file has never heard of renders the panel,
 * which is the safe direction: an unknown state shown is a question, an
 * unknown state hidden is this evening's defect again.
 */
export function earsPanelVisible(code: string | null | undefined): boolean {
  return !!code;
}
