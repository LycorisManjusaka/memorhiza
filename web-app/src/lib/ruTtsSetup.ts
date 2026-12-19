import path from 'path';

/**
 * One-button setup for the Russian TTS engine (vosk-tts + RUAccent).
 *
 * WHY THIS EXISTS
 * The engine ships inside the repository, but a Python service is not usable
 * the way a bundled .exe is: it needs 48 packages (304 MB measured) and two
 * model downloads (893.5 MB + 9.6 MB). Before 2026-12-19 the instructions for
 * that were a sentence in an engineer's report — "run pip install -r
 * requirements.txt in that folder" — which, as ふわふわ put it, does not reach
 * a new user at all: there is no such file to find, and no reason they should
 * have to.
 *
 * So the work is the same, and a button does it.
 *
 * WHAT IS DELIBERATELY NOT HERE
 * No download progress bar. The two downloads are inside vosk's and
 * HuggingFace's own loaders, which report into a stdio this process discards;
 * inventing a percentage would be a number nobody measured. What is reported
 * instead is true: which stage is running, how long it has been running, and
 * the exact error text if it stops.
 */

export interface RuTtsPaths {
  /** Folder holding server.py, engines.py, requirements.txt. */
  engineDir: string;
  serverPy: string;
  requirements: string;
  /** Interpreter the setup creates; resolveLaunch() prefers it automatically. */
  venvDir: string;
  venvPython: string;
  /** Embeddable Python the setup fetches when the machine has none. */
  runtimeDir: string;
  runtimePython: string;
  /** The folder a person deletes to undo this — and where HF lands. */
  models: string;
  /**
   * Full output of the command that failed, written only on failure.
   *
   * The on-screen sentence is bounded — three lines, 300 chars each — because
   * it has to fit under a button. This file is not bounded, so the one case
   * that keeps happening (a failure on a machine the author cannot reach) has
   * somewhere to put its evidence. It lives inside `models`, so the folder a
   * person deletes to undo the setup also takes the log with it.
   */
  setupLog: string;
  /** HuggingFace cache, pointed inside `models` by engines.py. */
  hfCache: string;
  /**
   * Every folder vosk-tts itself will look in for the voice, newest-first.
   *
   * ⚠ WHY THIS IS A LIST AND NOT `models`
   * Until 2026-12-19 this code asked one question — "is there a vosk-model-*
   * directory under local_data/ru_tts_models?" — and the answer was NO on a
   * machine that has had the 894 MB voice since October 14. vosk-tts decides
   * its own location:
   *
   *   vosk_tts/model.py:19   MODEL_DIRS = [os.getenv("VOSK_MODEL_PATH"),
   *       Path("/usr/share/vosk"), Path.home()/"AppData/Local/vosk",
   *       Path.home()/".cache/vosk"]
   *
   * and that list is built when the module is IMPORTED, so setting the env var
   * afterwards (which engines.py did) changes nothing. Worse, the download
   * target is the loop variable left over after the search loop falls through
   * — always the LAST entry — so even a correctly-set VOSK_MODEL_PATH does not
   * move where a fresh download lands.
   *
   * So the location is vosk's to choose and ours to find. Read 2026-12-19 from
   * the installed vosk_tts; if upstream changes the list, this goes stale and
   * the symptom is a voice reported missing while it sits on disk.
   */
  voskDirs: string[];
}

export function ruTtsPaths(webAppDir: string, home: string): RuTtsPaths {
  const engineDir = path.join(webAppDir, 'tools', 'ru_tts');
  // local_data sits beside web-app, the same resolution DATA_DIR uses.
  const models = path.join(webAppDir, '..', 'local_data', 'ru_tts_models');
  const norm = path.normalize(models);
  return {
    engineDir,
    serverPy: path.join(engineDir, 'server.py'),
    requirements: path.join(engineDir, 'requirements.txt'),
    venvDir: path.join(engineDir, 'venv'),
    venvPython: path.join(engineDir, 'venv', 'Scripts', 'python.exe'),
    runtimeDir: path.join(engineDir, 'runtime'),
    runtimePython: path.join(engineDir, 'runtime', 'python.exe'),
    models: norm,
    setupLog: path.join(norm, 'setup-error.log'),
    hfCache: path.normalize(path.join(models, 'hf')),
    voskDirs: [
      norm,
      path.join(home, '.cache', 'vosk'),
      path.join(home, 'AppData', 'Local', 'vosk'),
      '/usr/share/vosk',
    ],
  };
}

export type SetupPhase = 'idle' | 'running' | 'done' | 'failed';

export interface RuTtsJob {
  phase: SetupPhase;
  /** The sentence a person reads. Never a guess. */
  detail: string;
  /**
   * Set only for failures Memorhiza AUTHORS, so the panel can say them in the
   * reader's language. Absent for anything quoted from pip, vosk or
   * HuggingFace: those are their words, and translating them would mean
   * inventing text nobody emitted.
   */
  code?: 'no-python';
  startedAt: number;
  endedAt?: number;
}

export interface RuTtsReadiness {
  /** The engine files themselves are present in this copy. */
  bundled: boolean;
  /** A virtualenv with the dependencies installed. */
  deps: boolean;
  /** The 893.5 MB vosk voice has been downloaded. */
  vosk: boolean;
  /** RUAccent's models have been downloaded. */
  ruaccent: boolean;
  /** Which of `voskDirs` the voice was found in — shown, because this house
   *  spent an evening believing a present model was absent. */
  voskDir?: string;
}

/** True when pressing Start will actually produce speech rather than a 90s
 *  wait followed by a timeout. */
export function ruTtsReady(r: RuTtsReadiness): boolean {
  return r.bundled && r.deps && r.vosk && r.ruaccent;
}

/**
 * Readiness from the filesystem. `exists` and `listDir` are injected so the
 * not-ready branches can be tested on a machine where everything is already
 * installed — this house's, where every one of these is true and has been
 * since October.
 *
 * Model presence is read as "a directory whose name carries the model's name",
 * not as an exact path: vosk and HuggingFace both version their folders
 * (`vosk-model-tts-ru-0.9-multi`, `models--ruaccent--accentuator`), and pinning
 * today's spelling would report "not downloaded" after an upgrade and send the
 * user to re-fetch 893 MB they already have.
 */
export function ruTtsReadiness(
  paths: RuTtsPaths,
  exists: (p: string) => boolean,
  listDir: (p: string) => string[],
): RuTtsReadiness {
  const hasNamed = (dir: string, needle: string): boolean => {
    try {
      return listDir(dir).some(n => n.toLowerCase().includes(needle));
    } catch {
      return false;
    }
  };
  const voskDir = paths.voskDirs.find(d => hasNamed(d, 'vosk-model'));
  return {
    bundled: exists(paths.serverPy) && exists(paths.requirements),
    // Either interpreter counts: a venv on a machine that had Python, or the
    // embeddable runtime on one that did not. Checking only the venv would
    // leave a fully-working ComfyUI-style install reported as "missing
    // dependencies" and send the reader to press the button forever.
    deps: exists(paths.venvPython) || exists(paths.runtimePython),
    vosk: voskDir !== undefined,
    voskDir,
    // HuggingFace stores under <cache>/hub/models--<org>--<name>.
    ruaccent: hasNamed(path.join(paths.hfCache, 'hub'), 'ruaccent'),
  };
}

/**
 * Bytes currently on disk across everything this setup fetches.
 *
 * ⚠ WHY THIS EXISTS, having argued against progress two hours earlier
 * The header above still says no percentage, and that stands: the byte counts
 * live inside vosk's and HuggingFace's loaders, which report into a stdio this
 * process discards. But ふわふわ pushed back with the question that had no
 * answer — "if you cannot show %, you can still show how many MB arrived,
 * can't you?" — and she was right. The downloads land in folders. Folders can
 * be measured. A size read off the disk is not an invented number; it is the
 * one honest progress signal available, and it is the difference between
 * "still working" and "stopped" that she asked for on 2026-12-17.
 *
 * `du` is injected so this stays testable where the folders already exist.
 */
export function setupBytes(
  paths: RuTtsPaths,
  state: RuTtsReadiness,
  du: (p: string) => number,
): number {
  // ⚠ The interpreter folders are in this list, and were not until 2026-12-19.
  // With only the two model folders, the FIRST half of the setup — fetching an
  // 11 MB runtime and installing 304 MB of packages, which is minutes of real
  // work — measured zero, and the panel printed「· 0.0 MB on disk」next to
  // "installing dependencies". ふわふわ read that line on her 180W while pip
  // was downloading at full speed. A true number about the wrong folder reads
  // exactly like a stalled download, which is the one thing this line exists
  // to rule out.
  //
  // So: everything this setup puts on disk, in one figure. Not labelled
  // "downloaded" — on a machine that already has the voice this starts near
  // 900 MB and that is honest, because the claim is only ever "this is what is
  // on disk now", and what the reader needs from it is that it MOVES.
  const dirs = [
    paths.hfCache,
    state.voskDir ?? paths.voskDirs[0],
    paths.venvDir,
    paths.runtimeDir,
  ];
  let total = 0;
  for (const d of dirs) {
    try { total += du(d); } catch { /* not created yet — contributes 0 */ }
  }
  return total;
}

/** MB, one decimal, for a line a person reads. */
export function mb(bytes: number): string {
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

/** The stages, in order, with the sentence each one shows while it runs. */
export const RU_TTS_STAGES = [
  { key: 'runtime', detail: 'fetching a Python runtime for the engine (11 MB)' },
  { key: 'venv', detail: 'creating a Python environment for the engine' },
  { key: 'pip', detail: 'installing dependencies (48 packages, about 304 MB)' },
  // ⚠ NOT "downloading". This stage calls engines.warm(), which downloads the
  //   models only if they are absent and otherwise just loads them — and the
  //   two are indistinguishable from out here, because the single thing this
  //   process sees is the loader taking a long time. On 2026-12-19 this house
  //   watched "downloading the voice models" sit at 43s while nothing was
  //   being downloaded at all: the 894 MB voice had been in ~/.cache/vosk
  //   since October and the loader was reading 280 MB of onnx and dictionary
  //   off local disk. A stage name that asserts which one is happening is a
  //   claim nobody measured.
  { key: 'models', detail: 'fetching and loading the voice models (about 900 MB on a first run) — this is the long one' },
] as const;

export type RuTtsStageKey = typeof RU_TTS_STAGES[number]['key'];

/**
 * The embeddable Python the setup unpacks when the machine has none.
 *
 * Pinned, not "latest": a version that moves under us turns a working install
 * into a bug report nobody can reproduce, and the two things that have to keep
 * working here (get-pip, and onnxruntime wheels for cp312) are properties of a
 * specific build. 3.12.8 was measured end-to-end on 2026-12-19 — zip 11.09 MB,
 * pip 26.3.1 bootstrapped, `pip install vosk-tts ruaccent` resolved 44
 * packages, `import vosk_tts, ruaccent` returned clean, 355 MB unpacked.
 *
 * `._pth` must have `import site` uncommented or pip is installed and then
 * unimportable: the embeddable build ships with site disabled, which is what
 * makes it embeddable and also what makes it refuse its own site-packages.
 */
export const RU_TTS_RUNTIME = {
  url: 'https://www.python.org/ftp/python/3.12.8/python-3.12.8-embed-amd64.zip',
  getPip: 'https://bootstrap.pypa.io/get-pip.py',
  pthFile: 'python312._pth',
  /** Measured; used only to reject a truncated or redirected download. */
  approxBytes: 11094114,
} as const;

/** The `._pth` edit, as a pure string transform so it can be tested without a
 *  download. Returns null when the file already allows site (idempotent). */
export function enableSiteInPth(contents: string): string | null {
  if (/^import site$/m.test(contents)) return null;
  if (!/^#\s*import site$/m.test(contents)) {
    // Unknown layout — append rather than guess at an edit.
    return `${contents.replace(/\s*$/, '')}\nimport site\n`;
  }
  return contents.replace(/^#\s*import site$/m, 'import site');
}

/**
 * The one-liner that downloads/loads both models.
 *
 * ⚠ WHY IT STARTS BY EDITING sys.path
 * Until 2026-12-19 this was just `import engines; engines.warm()`, which is
 * correct for every Python this house has and wrong for the one Memorhiza
 * fetches. An embeddable build carries a `._pth` file, and when that file is
 * present CPython builds sys.path from it ALONE: the current directory is not
 * added, PYTHONPATH is ignored, and the registry is ignored. So `-c` ran from
 * inside the engine folder and still could not see engines.py:
 *
 *   ModuleNotFoundError: No module named 'engines'
 *
 * — ふわふわ's 180W, 2026-12-19, after the runtime and 304 MB of dependencies
 * had already installed. The third wall in a row that exists only on a machine
 * without a system Python, and therefore cannot be seen from here at all.
 *
 * `os.getcwd()` rather than a baked-in absolute path: `run()` sets cwd to the
 * engine directory, and a literal Windows path inside a `-c` string is one
 * trailing backslash away from being a quoting bug.
 *
 * server.py does not need this — it has carried `sys.path.insert(0, HERE)`
 * since it was written, because a script knows its own location and `-c` does
 * not.
 *
 * ⚠ The text `engines.warm()` is checked against engines.py by
 * ruTtsEngine.test.ts. No compiler reads both sides of this boundary.
 */
export const WARM_CODE =
  'import sys, os; sys.path.insert(0, os.getcwd()); import engines; engines.warm()';

export function stageDetail(key: RuTtsStageKey): string {
  return RU_TTS_STAGES.find(s => s.key === key)?.detail ?? key;
}

/** Lines that carry a cause rather than a verdict. */
const CAUSE = /\b(errno|refused|timed?\s*out|unreachable|certificate|ssl|tls|proxy|getaddrinfo|resolve|denied|permission|no space|disk|403|404|407|502|503|connection|network)\b/i;

/**
 * Turn the captured output of a failed command into the sentence a person
 * reads — the CAUSE plus the verdict, not the verdict alone.
 *
 * ⚠ WHY THE LAST LINE IS NOT ENOUGH
 * Until 2026-12-19 this took `lines[lines.length - 1]`, which is correct for
 * most tools and structurally wrong for pip. pip always ends with a verdict
 * that names no reason:
 *
 *   WARNING: Retrying (...) after connection broken by 'NewConnectionError(
 *       ... [Errno 11001] getaddrinfo failed)': /simple/pip/
 *   ERROR: Could not find a version that satisfies the requirement pip
 *   ERROR: No matching distribution found for pip
 *
 * ふわふわ's 180W reported exactly that last line, four words long, and it is
 * compatible with: no network, a proxy, a dead DNS, a blocked index, a wrong
 * Python version. The reason was two lines up and in this process's own buffer
 * the whole time — captured, then discarded on the way to the screen. A
 * silent truncation of the one thing the reader needed.
 *
 * Retry storms repeat the same cause four times, so identical causes collapse
 * to one; the full text goes to disk either way (see `setupLog`).
 */
export function summarizeFailure(tail: string, maxLines = 3): string {
  const lines = tail.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (!lines.length) return 'no output';
  const verdict = lines[lines.length - 1];
  const causes: string[] = [];
  const seen = new Set<string>();
  for (const line of lines.slice(0, -1)) {
    if (!CAUSE.test(line)) continue;
    // Retry storms differ only in the countdown; the first 60 chars after the
    // level prefix are enough to recognise a repeat.
    const fingerprint = line.replace(/\(Retry\([^)]*\)\)/g, '').slice(0, 80);
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    causes.push(line.length > 300 ? `${line.slice(0, 300)}…` : line);
    if (causes.length >= maxLines - 1) break;
  }
  const verdictText = verdict.length > 300 ? `${verdict.slice(0, 300)}…` : verdict;
  return [...causes, verdictText].join(' | ');
}

/**
 * The line shown under the button. Pure, because this is the whole point of
 * the feature: ふわふわ asked for a failed download to be VISIBLE, and "visible"
 * means this string differs between "still working" and "stopped".
 */
export function describeSetup(
  r: RuTtsReadiness,
  job: RuTtsJob | null,
  bytes?: number,
): string {
  if (job && job.phase === 'running') {
    const secs = Math.max(0, Math.round((Date.now() - job.startedAt) / 1000));
    // The size is appended only when it was actually measured AND is non-zero.
    // Both halves matter: an absent measurement and a measured zero print
    // nothing, because「0.0 MB」reads as a stalled download in both cases while
    // meaning "nobody looked" in one and "nothing has landed yet" in the other.
    // ⚠ The zero half was written as a comment on 2026-12-19 and not as code;
    // the panel shipped printing「· 0.0 MB on disk」during pip that same night.
    const size = typeof bytes === 'number' && bytes > 0 ? ` · ${mb(bytes)} on disk` : '';
    return `working (${secs}s): ${job.detail}${size}`;
  }
  if (job && job.phase === 'failed') return `failed: ${job.detail}`;
  if (!r.bundled) return 'the engine files are missing from this copy of Memorhiza';
  if (ruTtsReady(r)) return 'ready';
  const missing: string[] = [];
  if (!r.deps) missing.push('dependencies');
  if (!r.vosk) missing.push('voice model');
  if (!r.ruaccent) missing.push('stress model');
  return `not set up yet — missing: ${missing.join(', ')}`;
}
