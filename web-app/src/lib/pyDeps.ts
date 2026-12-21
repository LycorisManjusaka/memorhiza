/**
 * "Can this interpreter import what this engine needs?" — one answer, asked of
 * the interpreter itself.
 *
 * ⚠ WHY THIS IS SEPARATE FROM ruTtsSetup.ts (2026-12-22)
 * That file grew the first version of this question and answered it by listing
 * `site-packages` directories and parsing `.dist-info` names off them. Correct,
 * and it needs to know the LAYOUT of every interpreter it might meet — a venv
 * keeps packages one level up from `Scripts/`, an embeddable runtime keeps them
 * beside `python.exe`, and a PATH install can also have a per-user
 * `site-packages` under AppData that neither pattern covers. 1000W is exactly
 * that third case:
 *
 *   C:\Users\user\AppData\Roaming\Python\Python310\site-packages
 *
 * — which is where voice_changer.py's five packages have lived since August,
 * and which neither of ru_tts's two hardcoded layouts would have found.
 *
 * So this asks the interpreter instead. `importlib.metadata.distributions()` is
 * stdlib, enumerates exactly the distributions that interpreter can import, and
 * needs no knowledge of where they sit. The instrument cannot disagree with the
 * thing it predicts, because it IS the thing: the same import machinery the
 * launch will use.
 */

/** PEP 503 normalisation — also how pip names its `.dist-info`:
 *  `vosk-tts` installs as `vosk_tts-0.9.dist-info`, `SpeechRecognition` as
 *  `speechrecognition-3.18.0.dist-info`. */
export function normalizeDist(name: string): string {
  return name.trim().toLowerCase().replace(/[-_.]+/g, '_');
}

/** Requirement lines reduced to bare distribution names. */
export function parseRequirements(requirementsText: string): string[] {
  return requirementsText
    .split(/\r?\n/)
    .map(l => l.replace(/#.*$/, '').trim())
    .filter(l => l.length > 0)
    // Strip extras and any version specifier: `vosk-tts[foo]>=0.9` → `vosk-tts`.
    .map(l => l.split(/[[<>=!~;]/)[0].trim())
    .filter(l => l.length > 0);
}

/**
 * Which requirements are absent, given the distribution names an interpreter
 * reports. Names, not paths — the caller got these from the interpreter.
 */
export function missingFromNames(requirementsText: string, installedNames: string[]): string[] {
  const have = new Set(installedNames.map(normalizeDist));
  return parseRequirements(requirementsText).filter(w => !have.has(normalizeDist(w)));
}

/**
 * The one-liner that asks an interpreter what it has.
 *
 * Printed as JSON on a single line so the caller parses a value rather than
 * scraping prose, and wrapped in a marker so a runtime that greets stdout with
 * a banner (or a `._pth` warning) does not become part of the answer.
 *
 * ⚠ Not `pip list`: pip can be absent from an interpreter whose packages are
 * perfectly importable, and "pip is missing" would then be reported as "nothing
 * is installed" — the convenient zero this house has paid for before. An
 * interpreter that cannot even run this snippet is reported as NOT MEASURED,
 * which is a third state and not the same as empty.
 */
export const DIST_PROBE_CODE =
  'import json;' +
  'from importlib.metadata import distributions as _d;' +
  'print("@@DISTS@@" + json.dumps(sorted({(x.metadata["Name"] or "") for x in _d()})))';

export const DIST_PROBE_MARKER = '@@DISTS@@';

/**
 * Pull the list back out of the probe's stdout.
 *
 * Returns null — "not measured" — when the marker never appeared, so a crashed
 * or silent interpreter can never be mistaken for one with no packages.
 */
export function parseDistProbe(stdout: string): string[] | null {
  const i = String(stdout || '').lastIndexOf(DIST_PROBE_MARKER);
  if (i < 0) return null;
  const rest = stdout.slice(i + DIST_PROBE_MARKER.length);
  const line = rest.split(/\r?\n/)[0] ?? '';
  try {
    const parsed = JSON.parse(line);
    if (!Array.isArray(parsed)) return null;
    return parsed.map(String).filter(s => s.length > 0);
  } catch {
    return null;
  }
}
