/**
 * What the audio panel says about the voice services' Python packages.
 *
 * ⚠ WHY THIS IS A PURE FUNCTION IN ITS OWN FILE
 * Two lessons, both paid for this week.
 *
 * 1. It must be testable from a machine where everything is installed. Every
 *    branch below except `ready` is unreachable on this desk, and those are the
 *    only branches ふわふわ ever sees.
 *
 * 2. It must not import `path` or `fs`. AudioFeaturePanel is a client
 *    component, and on 2026-12-18 a lib reached by one of those pulled `fs`
 *    into the browser bundle and took the whole app down — while `tsc` and
 *    `node --test` both stayed green, because tests run on the Node side.
 *
 * ⚠ AND IT NEVER RETURNS "SAY NOTHING" WHEN READY.
 * On 2026-12-21 the ears panel answered "which Python runs this engine?" with a
 * line placed under a gate that returns null when nothing is wrong — so the
 * answer existed and was invisible on exactly the two machines that asked. A
 * button with nothing to do should disappear; a question somebody keeps asking
 * should not. So `ready` is a state with a sentence, not an absence.
 */

export type PyDepsPhase =
  /** Installing right now. */
  | 'installing'
  /** The last attempt stopped; `detail` carries pip's own words. */
  | 'failed'
  /** Named packages are absent — the button can fix this. */
  | 'missing'
  /** No interpreter at all. The button cannot help; ru_tts's setup fetches one. */
  | 'no-python'
  /** An interpreter exists but could not be asked. NOT the same as empty. */
  | 'unreadable'
  /** Everything importable. Still says so. */
  | 'ready'
  /** The engine files are not in this copy — nothing to install for. */
  | 'absent';

export interface PyDepsStatus {
  bundled?: boolean;
  python?: string | null;
  via?: string | null;
  /** `null` means NOT MEASURED. `[]` means measured and complete. */
  missing?: string[] | null;
  code?: string;
  detail?: string;
}

export interface PyDepsJobView {
  phase: 'idle' | 'running' | 'done' | 'failed';
  detail?: string;
}

export function pyDepsPhase(s: PyDepsStatus | null, job: PyDepsJobView | null): PyDepsPhase {
  // A running job outranks the status: the status was measured before pip
  // started and will keep saying "missing" for the whole install.
  if (job && job.phase === 'running') return 'installing';
  if (job && job.phase === 'failed') return 'failed';
  if (!s) return 'unreadable';
  if (!s.bundled) return 'absent';
  if (s.missing === null || s.missing === undefined) {
    return s.code === 'no-python' ? 'no-python' : 'unreadable';
  }
  return s.missing.length > 0 ? 'missing' : 'ready';
}

/** The button does something only in these two states. */
export function pyDepsActionable(phase: PyDepsPhase): boolean {
  return phase === 'missing' || phase === 'failed';
}
