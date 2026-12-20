import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bundledEnginePaths, effectiveEnginePaths } from '@/lib/ttsEngines';
import { defaultVrchatPath } from '@/lib/machineDefaults';
import {
  ruTtsPaths, ruTtsReadiness, ruTtsReady, describeSetup, setupBytes,
  RU_TTS_RUNTIME, enableSiteInPth, summarizeFailure, WARM_CODE, missingPackages,
  RU_TTS_STAGES, stageDetail,
} from '@/lib/ruTtsSetup';
import { resolvePythonInterpreter } from '@/lib/audioServices';

// ── 2026-12-19: "install Memorhiza and it works" ─────────────────────────────
// ふわふわ installed a fresh clone on the 180W machine and found three things
// that a report could not have caught, because this development machine cannot
// show any of them: the VRChat folder field offered somebody else's account
// name, the Russian engine's path field still asked for a path to a folder
// that is in no clone, and the only instructions for its 900 MB of models were
// a shell command in an engineer's report.
//
// Everything below is injected rather than read off this disk, because on THIS
// machine every "missing" case is already satisfied and would silently pass.

// ── The bundled engine fills the blank ───────────────────────────────────────
test('a bundled engine is offered when the user has typed no path', () => {
  const exists = (p: string) => p.endsWith(path.join('tools', 'ru_tts', 'server.py'));
  const bundled = bundledEnginePaths('C:\\clone\\web-app', exists);
  assert.equal(bundled.vosk_ra, 'C:\\clone\\web-app\\tools\\ru_tts\\server.py');

  // The blank field now means "use what ships here" — which is what makes
  // Start reachable on a fresh clone.
  const eff = effectiveEnginePaths({}, bundled);
  assert.equal(eff.vosk_ra, bundled.vosk_ra);
});

test('a path the user typed always wins over the bundled one', () => {
  const bundled = { vosk_ra: 'C:\\clone\\web-app\\tools\\ru_tts\\server.py' };
  const eff = effectiveEnginePaths({ vosk_ra: 'D:\\my\\own\\server.py' }, bundled);
  assert.equal(eff.vosk_ra, 'D:\\my\\own\\server.py');
});

test('an empty string is not a choice — it falls back to the bundled engine', () => {
  // The Settings field sends '' for a box the user cleared; treating that as a
  // configured path would make Start fail with "executable not found at """.
  const bundled = { vosk_ra: 'C:\\clone\\web-app\\tools\\ru_tts\\server.py' };
  assert.equal(effectiveEnginePaths({ vosk_ra: '   ' }, bundled).vosk_ra, bundled.vosk_ra);
});

test('nothing is offered when the engine folder was deleted', () => {
  // "Not configured" is the honest answer; a path that fails at launch is not.
  assert.deepEqual(bundledEnginePaths('C:\\clone\\web-app', () => false), {});
});

// ── The VRChat folder belongs to whoever is running this ─────────────────────
test("the VRChat default follows the account, not this house's", () => {
  assert.equal(defaultVrchatPath('C:\\Users\\Goro'), path.join('C:\\Users\\Goro', 'Pictures', 'VRChat'));
  assert.equal(defaultVrchatPath('C:\\Users\\pilot'), path.join('C:\\Users\\pilot', 'Pictures', 'VRChat'));
});

test('no source file hands out this account name as a VRChat default', () => {
  // The regression that matters, and the one this machine cannot feel: until
  // today four places carried the literal below, so every other install was
  // shown a folder belonging to an account that may not exist there.
  //
  // Comment lines are stripped first: this very fix is DESCRIBED in several of
  // those files, and a test that reads prose instead of code goes green when
  // the code comes back (five times this week).
  const roots = ['src/components', 'src/lib', 'src/app'];
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!/\.tsx?$/.test(e.name)) continue;
      const code = fs.readFileSync(p, 'utf8')
        .split(/\r?\n/)
        .filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l))
        .join('\n');
      if (/Users\\{1,2}user\\{1,2}Pictures/.test(code)) offenders.push(p);
    }
  };
  for (const r of roots) walk(path.resolve(process.cwd(), r));
  assert.deepEqual(offenders, [], `these still default to this account's folder: ${offenders.join(', ')}`);
});

// ── The setup button says something true ─────────────────────────────────────
const PATHS = ruTtsPaths('C:\\clone\\web-app', 'C:\\Users\\someone');

const readinessWith = (present: string[]) =>
  ruTtsReadiness(
    PATHS,
    (p: string) => present.some(n => p.includes(n)),
    (d: string) => (d.includes('hf') ? (present.includes('ruaccent') ? ['models--ruaccent--accentuator'] : [])
      : (present.includes('vosk') ? ['vosk-model-tts-ru-0.9-multi'] : [])),
    () => '',
  );

test('every download lands under one deletable folder', () => {
  // ふわふわ asked where the files go "so I can delete them by hand". Before
  // today RUAccent went to ~/.cache/huggingface, shared with every other
  // HF-based tool on the machine, so the answer was two places and one of them
  // could not be deleted safely.
  assert.ok(PATHS.hfCache.startsWith(PATHS.models), 'the HF cache escaped the models folder');
});

test('a fresh install reports what is missing, by name', () => {
  const msg = describeSetup(readinessWith(['server.py', 'requirements.txt']), null);
  assert.match(msg, /dependencies/);
  assert.match(msg, /voice model/);
  assert.match(msg, /stress model/);
});

test('"still downloading" and "download failed" are different sentences', () => {
  // The whole of ふわふわ's first request: a failed download has to be visible.
  // A single "not ready" for both states is what the 503 did before, and it is
  // the shape where the control and the treatment look identical.
  const r = readinessWith(['server.py', 'requirements.txt', 'venv']);
  const working = describeSetup(r, {
    phase: 'running', detail: 'downloading the voice models', startedAt: Date.now() - 31_000,
  });
  const failed = describeSetup(r, {
    phase: 'failed', detail: 'downloading the models: Connection refused', startedAt: Date.now() - 31_000,
  });
  assert.match(working, /working \(3\ds\)/);
  assert.doesNotMatch(working, /failed/);
  assert.match(failed, /^failed: /);
  assert.match(failed, /Connection refused/, 'the reason must survive to the screen');
});

test('ready only when all four parts are there', () => {
  assert.equal(ruTtsReady(readinessWith(['server.py', 'requirements.txt', 'venv', 'vosk', 'ruaccent'])), true);
  // Partial installs are the ones that waste 90 seconds on a Start timeout.
  assert.equal(ruTtsReady(readinessWith(['server.py', 'requirements.txt', 'venv', 'vosk'])), false);
  assert.equal(ruTtsReady(readinessWith(['server.py', 'requirements.txt', 'vosk', 'ruaccent'])), false);
});

test('a missing engine folder is reported as that, not as a missing download', () => {
  assert.match(describeSetup(readinessWith([]), null), /missing from this copy/);
});

// ── A voice already on disk is found where vosk actually keeps it ────────────
test('the voice is looked for in every folder vosk-tts itself searches', () => {
  // ⚠ The failure this replaces: on 2026-12-19 this house had the 894 MB voice
  //   in ~/.cache/vosk since October, and the panel said "missing: voice model"
  //   while the loader sat at 43s doing nothing but READING it. The readiness
  //   check asked about one folder; vosk-tts chooses among four, builds that
  //   list at import time, and downloads into the last one regardless of what
  //   VOSK_MODEL_PATH says.
  const onlyCache = (dir: string) =>
    dir.includes('.cache') ? ['vosk-model-tts-ru-0.9-multi'] : [];
  const r = ruTtsReadiness(PATHS, () => true, onlyCache, () => '');
  assert.equal(r.vosk, true, 'a voice in ~/.cache/vosk was reported as absent');
  assert.ok(r.voskDir?.includes('.cache'), 'the panel must be able to say WHERE it found it');

  // And the opposite answer is still reachable, or this test proves nothing.
  const nowhere = ruTtsReadiness(PATHS, () => true, () => [], () => '');
  assert.equal(nowhere.vosk, false);
  assert.equal(nowhere.voskDir, undefined);
});

test('the search list still contains the folder vosk downloads into', () => {
  // Read from vosk_tts/model.py on 2026-12-19. If upstream moves it, the
  // symptom is silent: a present voice reported missing, forever.
  assert.ok(
    PATHS.voskDirs.some(d => d.includes('.cache') && d.includes('vosk')),
    "~/.cache/vosk is vosk-tts's download target and must stay in the list",
  );
});

// ── Progress a person can read ───────────────────────────────────────────────
test('a running setup reports megabytes on disk, not a percentage', () => {
  // ふわふわ, 2026-12-19: "if you cannot show %, you can still show how many MB
  // arrived, can't you?" — the question that had no answer, against a header
  // in ruTtsSetup.ts arguing no progress was measurable at all. The bytes are
  // not in the loader's stdout, but they are on the disk.
  const r = readinessWith(['server.py', 'requirements.txt', 'venv']);
  const job = { phase: 'running' as const, detail: 'fetching', startedAt: Date.now() - 31_000 };

  const withSize = describeSetup(r, job, 432 * 1048576);
  assert.match(withSize, /432\.0 MB on disk/);
  assert.doesNotMatch(withSize, /%/, 'a percentage would be a number nobody measured');

  // Unmeasured prints nothing rather than "0 MB", which reads as a stall.
  assert.doesNotMatch(describeSetup(r, job), /MB on disk/);
});

test('setupBytes adds the folders the downloads actually land in', () => {
  const seen: string[] = [];
  const total = setupBytes(
    PATHS,
    { bundled: true, deps: true, vosk: true, ruaccent: false, voskDir: 'C:\\Users\\someone\\.cache\\vosk' },
    (p: string) => { seen.push(p); return 1048576; },
  );
  // Summed, not sampled — every folder probed contributes.
  // ⚠ Until 2026-12-19 this read `assert.equal(total, 2 * 1048576)`, which
  // pinned the NUMBER of folders rather than the property. Adding the two
  // interpreter folders (so that pip's 304 MB stops reading as 0.0 MB) made it
  // fail for a change that was entirely correct. The count was never the
  // thing worth defending.
  assert.equal(total, seen.length * 1048576);
  assert.ok(seen.length >= 2, seen.join('\n'));
  assert.ok(seen.some(p => p.includes('.cache')), 'the real voice folder was not measured');
  assert.ok(seen.some(p => p.includes('hf')), 'the HF cache was not measured');
});

// ── The ComfyUI shape: Memorhiza brings its own Python ───────────────────────
test('the embeddable runtime is pinned, not "latest"', () => {
  // A version that moves turns a working install into an unreproducible bug
  // report. 3.12.8 was measured end-to-end on 2026-12-19.
  assert.match(RU_TTS_RUNTIME.url, /python-3\.12\.8-embed-amd64\.zip$/);
  assert.match(RU_TTS_RUNTIME.url, /^https:\/\/www\.python\.org\//);
});

test('the runtime gets site enabled, or pip installs and then cannot be imported', () => {
  // The embeddable build ships `#import site`. That single comment character
  // is the difference between a runtime that takes packages and one that
  // accepts get-pip and then raises ModuleNotFoundError for everything.
  const shipped = 'python312.zip\n.\n\n# Uncomment to run site.main() automatically\n#import site\n';
  const fixed = enableSiteInPth(shipped);
  assert.ok(fixed !== null);
  assert.match(fixed!, /^import site$/m);
  assert.doesNotMatch(fixed!, /^#\s*import site$/m);

  // Idempotent: pressing the button twice must not append a second line.
  assert.equal(enableSiteInPth(fixed!), null);
});

test('a bundled runtime counts as dependencies being installed', () => {
  // Otherwise a working ComfyUI-style install reads as "missing dependencies"
  // and the reader presses the button forever.
  const runtimeOnly = ruTtsReadiness(
    PATHS,
    (p: string) => p.includes('server.py') || p.includes('requirements') || p.includes('runtime'),
    () => [],
    () => '',
  );
  assert.equal(runtimeOnly.deps, true);

  const neither = ruTtsReadiness(
    PATHS,
    (p: string) => p.includes('server.py') || p.includes('requirements'),
    () => [],
    () => '',
  );
  assert.equal(neither.deps, false);
});

test('resolvePythonInterpreter finds the bundled runtime when the machine has no Python', () => {
  // ふわふわ's 180W: `where python` -> "could not find files", and no winget.
  const serverPy = path.join(PATHS.engineDir, 'server.py');
  const found = resolvePythonInterpreter(
    serverPy,
    'C:\\Windows\\System32',
    (p: string) => p.toLowerCase().includes(`runtime${path.sep}python.exe`.toLowerCase()),
  );
  assert.ok('cmd' in found, 'the bundled runtime was not reachable');
  assert.match((found as { via: string }).via, /bundled/);

  // A venv the user made still outranks it.
  const withVenv = resolvePythonInterpreter(
    serverPy,
    'C:\\Windows\\System32',
    () => true,
  );
  assert.match((withVenv as { via: string }).via, /venv/);
});

test('the shared runtime is reachable, and the per-engine one still wins', () => {
  // ふわふわ, 2026-12-20: "the Python we installed is limited to ru_tts, but
  // the VoiceChanger and the ears would use the same Python, wouldn't they?"
  // So a runtime outside any one engine's folder has to be findable from a
  // script that is nowhere near it — here, the voice changer's.
  const shared = path.join('C:', 'clone', 'local_data', 'python_runtime', 'python.exe');
  const faraway = path.join('C:', 'clone', 'web-app', 'tools', 'voicechanger', 'voice_service.py');

  const viaShared = resolvePythonInterpreter(faraway, 'C:\\Windows\\System32', p => p === shared, shared);
  assert.ok('cmd' in viaShared, 'the shared runtime was not reachable from another engine');
  assert.equal((viaShared as { cmd: string }).cmd, shared);

  // ⚠ And the older per-engine runtime must still win where it exists. One
  //   machine has 304 MB inside `tools/ru_tts/runtime` right now; preferring
  //   the shared folder there would orphan all of it and re-download.
  const legacy = path.join(PATHS.engineDir, 'runtime', 'python.exe');
  const both = resolvePythonInterpreter(
    PATHS.serverPy, 'C:\\Windows\\System32',
    p => p === legacy || p === shared, shared,
  );
  assert.equal((both as { cmd: string }).cmd, legacy);
});

test('the setup writes only to the shared runtime, but reads both', () => {
  const p = ruTtsPaths(path.join('C:', 'x', 'web-app'), path.join('C:', 'home'));
  // Written: outside the repository, so deleting a clone does not cost 355 MB.
  assert.ok(!p.runtimeFetchDir.includes(`${path.sep}web-app${path.sep}`), p.runtimeFetchDir);
  assert.ok(p.runtimeFetchDir.includes('python_runtime'), p.runtimeFetchDir);
  // Read: both, and each one's packages are counted as installed.
  assert.equal(p.runtimePythons.length, 2);
  for (const dir of p.runtimeDirs) {
    assert.ok(
      p.sitePackages.some(s => s.startsWith(dir + path.sep)),
      `no site-packages registered for ${dir}`,
    );
  }
  // Either runtime alone satisfies `deps`, so a machine that took the old
  // route is not sent back to the button.
  for (const py of p.runtimePythons) {
    const r = ruTtsReadiness(p, f => f === py, () => [], () => '');
    assert.equal(r.deps, true, py);
  }
});

// ── A saved path that points at nothing loses to the bundled engine ──────────
test('a stale saved engine path does not beat a working bundled one', () => {
  // ふわふわ's panel on 2026-12-19 still pointed at the laboratory copy that
  // moved into the repository that morning. The dead value won silently.
  const bundled = { vosk_ra: 'C:\\clone\\web-app\\tools\\ru_tts\\server.py' };
  const stale = { vosk_ra: 'C:\\gone\\ru_tts_lab\\server.py' };
  const live = (p: string) => p.startsWith('C:\\clone');

  assert.equal(effectiveEnginePaths(stale, bundled, live).vosk_ra, bundled.vosk_ra);

  // A path the user set deliberately still wins whenever it is real.
  const real = { vosk_ra: 'C:\\clone\\elsewhere\\server.py' };
  assert.equal(effectiveEnginePaths(real, bundled, live).vosk_ra, real.vosk_ra);

  // And with no way to check, the saved value is respected as before.
  assert.equal(effectiveEnginePaths(stale, bundled).vosk_ra, stale.vosk_ra);
});

// ── The engine points HuggingFace at the shared folder ───────────────────────
test('engines.py redirects the HuggingFace cache into the models folder', () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), 'tools', 'ru_tts', 'engines.py'), 'utf8');
  const code = src.split(/\r?\n/).filter(l => !/^\s*#/.test(l)).join('\n');
  assert.match(code, /setdefault\(\s*["']HF_HOME["']/, 'HF_HOME is no longer redirected');
  // setdefault, not assignment: an operator who set it keeps theirs.
  assert.doesNotMatch(code, /environ\[\s*["']HF_HOME["']\s*\]\s*=/, 'HF_HOME is being overwritten');
});

// ── 2026-12-19 late: the verdict that names no cause ─────────────────────────
// ふわふわ's 180W reached the runtime fetch and died with:
//
//   installing pip into the runtime: ERROR: No matching distribution found for pip
//
// Four words that fit every one of: no network, a proxy, dead DNS, a blocked
// index, a wrong Python. pip ALWAYS ends that way; the cause sits in the
// retry lines above it, and this process had them in a buffer and threw them
// away on the way to the screen — a silent truncation of exactly the part the
// reader needed. These pin the fix so it cannot quietly come back.

const PIP_NETWORK_FAILURE = [
  "WARNING: Retrying (Retry(total=4, connect=None, read=None, redirect=None, status=None)) after connection broken by 'NewConnectionError(\"<pip._vendor.urllib3.connection.HTTPSConnection object at 0x000001>: Failed to establish a new connection: [Errno 11001] getaddrinfo failed\")': /simple/pip/",
  "WARNING: Retrying (Retry(total=3, connect=None, read=None, redirect=None, status=None)) after connection broken by 'NewConnectionError(\"<pip._vendor.urllib3.connection.HTTPSConnection object at 0x000002>: Failed to establish a new connection: [Errno 11001] getaddrinfo failed\")': /simple/pip/",
  "WARNING: Retrying (Retry(total=2, connect=None, read=None, redirect=None, status=None)) after connection broken by 'NewConnectionError(\"<pip._vendor.urllib3.connection.HTTPSConnection object at 0x000003>: Failed to establish a new connection: [Errno 11001] getaddrinfo failed\")': /simple/pip/",
  'ERROR: Could not find a version that satisfies the requirement pip (from versions: none)',
  'ERROR: No matching distribution found for pip',
].join('\n');

test('summarizeFailure keeps the cause pip buries above its verdict', () => {
  const out = summarizeFailure(PIP_NETWORK_FAILURE);
  // The verdict is still there — it is what the tool decided.
  assert.ok(out.includes('No matching distribution found for pip'), out);
  // ...and so is the thing that actually went wrong, which the old
  // last-line-only form dropped every single time.
  assert.ok(/getaddrinfo failed/.test(out), out);
});

test('summarizeFailure collapses a retry storm instead of printing it four times', () => {
  const out = summarizeFailure(PIP_NETWORK_FAILURE);
  const hits = out.match(/getaddrinfo failed/g) || [];
  assert.equal(hits.length, 1, out);
});

test('summarizeFailure still works when the last line IS the whole story', () => {
  // Most tools are not pip. A single-line failure must not be padded with
  // invented context.
  const out = summarizeFailure('AttributeError: module \'engines\' has no attribute \'vosk_obj\'');
  assert.equal(out, "AttributeError: module 'engines' has no attribute 'vosk_obj'");
});

test('summarizeFailure says so when a command produced nothing at all', () => {
  // "no output" is a measurement. An empty string would read as success.
  assert.equal(summarizeFailure('   \n\n  '), 'no output');
});

test('the failure log lives inside the folder that undoes the setup', () => {
  // Otherwise "delete this folder to undo" would leave a file behind, and the
  // sentence on screen would be false.
  const p = ruTtsPaths(path.join('C:', 'x', 'web-app'), path.join('C:', 'home'));
  assert.ok(
    path.normalize(p.setupLog).startsWith(path.normalize(p.models) + path.sep),
    `${p.setupLog} is not inside ${p.models}`,
  );
});

// ── 2026-12-19 late: the embeddable runtime's own sys.path ───────────────────
// Three walls in a row on ふわふわ's 180W, each visible only from a machine
// with no system Python. The third was this one.

test('the warm command puts the engine folder on sys.path itself', () => {
  // An embeddable Python carries a `._pth`, and with that file present CPython
  // builds sys.path from it ALONE — no current directory, no PYTHONPATH, no
  // registry. `python.exe -c "import engines"` run from inside the engine
  // folder therefore fails, which is what ふわふわ's log said verbatim after
  // the runtime and 304 MB of packages had already installed:
  //     ModuleNotFoundError: No module named 'engines'
  // Setting cwd is not enough. The code has to say where it is.
  assert.ok(/sys\.path\.insert/.test(WARM_CODE), WARM_CODE);
  assert.ok(/os\.getcwd\(\)/.test(WARM_CODE), WARM_CODE);
  // ...and it still calls the one name that crosses into engines.py.
  assert.ok(/engines\.warm\(\)/.test(WARM_CODE), WARM_CODE);
});

test('the setup route runs the shared warm command, not an ad-hoc string', () => {
  // Two call sites use it — the run and the failure record — and they have to
  // be the same string, or the log would name a command that was never run.
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src', 'app', 'api', 'tts', 'ru-setup', 'route.ts'),
    'utf-8',
  );
  assert.ok(!/'import engines; engines\.warm\(\)'/.test(src),
    'route.ts still carries a bare import that the embeddable runtime cannot resolve');
  assert.ok((src.match(/WARM_CODE/g) || []).length >= 3, src.slice(0, 0) || 'WARM_CODE should be imported and used twice');
});

test('bytes on disk count the interpreter, not only the models', () => {
  // The first half of the setup — 11 MB runtime, 304 MB of packages — lands in
  // the interpreter folders. Measuring only the model folders made the panel
  // print「· 0.0 MB on disk」beside "installing dependencies" while pip was
  // downloading at full speed, which reads as a stall.
  const p = ruTtsPaths(path.join('C:', 'x', 'web-app'), path.join('C:', 'home'));
  const seen: string[] = [];
  setupBytes(p, { bundled: true, deps: false, vosk: false, ruaccent: false }, d => {
    seen.push(path.normalize(d));
    return 1;
  });
  assert.ok(seen.includes(path.normalize(p.venvDir)), seen.join('\n'));
  // Every runtime candidate, not one of them: since 2026-12-20 a machine can
  // hold the old per-engine runtime or the shared one, and whichever it has is
  // where the first 355 MB of this setup went.
  for (const d of p.runtimeDirs) {
    assert.ok(seen.includes(path.normalize(d)), seen.join('\n'));
  }
  assert.ok(seen.includes(path.normalize(p.hfCache)), seen.join('\n'));
});

test('a measured zero prints no size at all', () => {
  // "0.0 MB" and "nobody looked" are the same sentence to a reader, and the
  // whole point of the line is to tell "still working" from "stopped".
  const r = { bundled: true, deps: false, vosk: false, ruaccent: false };
  const job = { phase: 'running' as const, detail: 'installing dependencies', startedAt: Date.now() };
  assert.ok(!describeSetup(r, job, 0).includes('MB'), describeSetup(r, job, 0));
  assert.ok(describeSetup(r, job, 5 * 1048576).includes('5.0 MB'), describeSetup(r, job, 5 * 1048576));
});

// ── 2026-12-20: the button said "ready" and synthesis returned HTTP 500 ──────
// ふわふわ pressed the setup button on 180W, it finished, Start went green, and
// four characters of Russian came back:
//
//     ModuleNotFoundError: No module named 'num2words'
//
// `vosk_normalize` spells digits before anything else and `_spell_numbers`
// imports num2words on its first line, so the import runs whether or not the
// text contains a digit. requirements.txt listed three packages; the engine
// imports four. It was written from memory on 12-19, when the engine was
// carved out of the lab — which had no requirements.txt to copy.
//
// Nothing could have caught it: tsc does not read Python, `node --test` does
// not import it, and warm() touched only the two MODEL LOADERS — never the
// synthesis path, which is where the fourth package lives. Both machines were
// broken; 180W was simply the first to synthesise anything.

const ENGINE_DIR = path.resolve(process.cwd(), 'tools', 'ru_tts');

/** Module names the engine may import without declaring them. Standard
 *  library only — if a new stdlib module is used, this test fails once and a
 *  person adds it here. That direction is safe: an UNKNOWN import is reported
 *  as undeclared, never silently accepted. */
const STDLIB = new Set([
  'os', 're', 'struct', 'sys', 'tempfile', 'time', 'wave', 'json', 'io',
  'math', 'shutil', 'subprocess', 'threading', 'traceback', 'typing',
  'pathlib', 'logging', 'http', 'socketserver', 'urllib', 'base64',
  'collections', 'functools', 'itertools', 'datetime', 'hashlib', 'glob',
  'unicodedata', 'array', 'ctypes', 'warnings', 'contextlib', 'copy',
]);
/** The engine's own files. */
const LOCAL = new Set(['engines', 'pitchshift', 'server']);

function thirdPartyImports(file: string): string[] {
  const src = fs.readFileSync(path.join(ENGINE_DIR, file), 'utf8');
  const names = new Set<string>();
  for (const line of src.split(/\r?\n/)) {
    // Skip comment lines; a `# import foo` is not an import.
    if (/^\s*#/.test(line)) continue;
    const m = line.match(/^\s*(?:from\s+([A-Za-z_][\w.]*)\s+import\b|import\s+([A-Za-z_][\w.,\s]*))/);
    if (!m) continue;
    const raw = m[1] ?? m[2] ?? '';
    for (const part of raw.split(',')) {
      const top = part.trim().split(/[.\s]/)[0];
      if (top && !STDLIB.has(top) && !LOCAL.has(top)) names.add(top);
    }
  }
  return [...names];
}

test('every third-party module the engine imports is in requirements.txt', () => {
  // The instrument. `deps` can only be honest about packages it was told to
  // expect, so the list it reads must cover every import — including the lazy
  // ones inside functions, which is exactly where num2words hid.
  const req = fs.readFileSync(path.join(ENGINE_DIR, 'requirements.txt'), 'utf8');
  const imported = new Set<string>();
  for (const f of ['engines.py', 'server.py', 'pitchshift.py']) {
    for (const n of thirdPartyImports(f)) imported.add(n);
  }
  assert.ok(imported.size >= 3, `the scanner found almost nothing (${[...imported]}) — it has gone blind`);
  // Reuse the shipped normaliser rather than writing a second one here: the
  // module name and the PyPI name differ (`vosk_tts` vs `vosk-tts`), and a
  // private copy of that rule in the test could drift from the one `deps` uses.
  // Each declared line is dressed as a dist-info so the real matcher answers.
  const declared = req.split(/\r?\n/).map(l => `${l.replace(/#.*$/, '').trim()}-1.0.dist-info`);
  const undeclared = [...imported].filter(n => missingPackages(n, declared).length > 0);
  assert.deepEqual(
    undeclared, [],
    `imported but not in requirements.txt: ${undeclared.join(', ')} — this is the 2026-12-20 HTTP 500`,
  );
});

test('num2words is declared by name', () => {
  // The loop above would stop firing if the scanner broke; this one names the
  // package that actually cost an evening, so the regression has two witnesses.
  const req = fs.readFileSync(path.join(ENGINE_DIR, 'requirements.txt'), 'utf8');
  assert.ok(/^num2words\b/m.test(req), 'num2words must stay declared');
});

test('warm() walks one step of the synthesis path, not only the loaders', () => {
  // Until 2026-12-20 warm() called the two model loaders and said "ready".
  // num2words is needed by SYNTHESIS and not by LOADING, so "ready" was true
  // about the only thing it measured and false about what the reader took it
  // to mean.
  const src = fs.readFileSync(path.join(ENGINE_DIR, 'engines.py'), 'utf8');
  const from = src.indexOf('\ndef warm(');
  assert.ok(from > 0, 'warm() is gone from engines.py — the boundary name moved');
  const rest = src.slice(from + 1);
  const nextDef = rest.indexOf('\ndef ');
  const body = (nextDef > 0 ? rest.slice(0, nextDef) : rest)
    // ⚠ Strip the docstring first: it DISCUSSES _spell_numbers at length, and
    //   a test that matched prose would stay green with the call deleted.
    .replace(/"""[\s\S]*?"""/g, '');
  assert.match(body, /_spell_numbers\(/, 'warm() must touch the synthesis path');
});

test('missingPackages reads installed distributions, not the interpreter', () => {
  const req = 'vosk-tts\nruaccent\nnumpy\nnum2words\n';
  const installed = [
    'vosk_tts-0.9.1.dist-info', 'ruaccent-1.5.7.dist-info',
    'numpy-2.3.0.dist-info', 'pip-26.3.1.dist-info', 'numpy',
  ];
  assert.deepEqual(missingPackages(req, installed), ['num2words']);
  assert.deepEqual(missingPackages(req, [...installed, 'num2words-0.5.14.dist-info']), []);

  // pip's own normalisation: `-`, `_` and `.` all collapse to `_`.
  assert.deepEqual(missingPackages('vosk-tts\n', ['vosk_tts-0.9.dist-info']), []);
  // Comments, blanks, extras and version pins are not package names.
  assert.deepEqual(missingPackages('# note\n\nnumpy>=2.0\n', ['numpy-2.3.0.dist-info']), []);
});

test('an unreadable site-packages is "not measured", never "nothing installed"', () => {
  // ⚠ The rule this enforces is already in the soul: 0 cannot be told apart
  //   from "the instrument is not looking". A working ComfyUI-style install
  //   whose site-packages this process cannot list must NOT be sent back to
  //   the button forever.
  const P = ruTtsPaths('C:\\clone\\web-app', 'C:\\Users\\someone');
  const blind = ruTtsReadiness(P, () => true, () => [], () => 'vosk-tts\nnum2words\n');
  assert.equal(blind.deps, true, 'an empty listing must not lower deps');
  assert.equal(blind.missingPkgs, undefined, 'and must not claim to know what is missing');

  const seeing = ruTtsReadiness(
    P, () => true,
    (d: string) => (d.includes('site-packages') ? ['vosk_tts-0.9.dist-info', 'pip-26.dist-info'] : []),
    () => 'vosk-tts\nnum2words\n',
  );
  assert.equal(seeing.deps, false, 'a readable site-packages missing a package must re-arm the button');
  assert.deepEqual(seeing.missingPkgs, ['num2words']);
  assert.match(describeSetup(seeing, null), /num2words/, 'the reader must be told WHICH package');
});

// ── An sdist in the tree needs a builder in the environment ──────────────────

test('setuptools is installed before the requirements, on the same interpreter', () => {
  // ⚠ WHAT THIS GUARDS, AND WHY IT IS NOT VISIBLE FROM THIS MACHINE
  // num2words depends on docopt, docopt is published as an sdist with no
  // wheel, and building any sdist needs setuptools. Both Pythons this house
  // can reach already carry it; a fetched embeddable runtime does not, and
  // pip's build isolation cannot supply it there because isolation passes the
  // backend through PYTHONPATH and a `._pth` file makes CPython ignore
  // PYTHONPATH. Reproduced in a throwaway runtime on 2026-12-20 — identical
  // to the log ふわふわ's 180W produced — and fixed by this ordering.
  const code = fs.readFileSync(
    path.resolve(process.cwd(), 'src/app/api/tts/ru-setup/route.ts'), 'utf8',
  ).split(/\r?\n/).filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');

  const buildTools = code.indexOf("'setuptools', 'wheel'");
  const requirements = code.indexOf("'-r', 'requirements.txt'");
  assert.ok(buildTools > 0, 'the setup never installs setuptools, so an sdist cannot be built');
  assert.ok(requirements > 0, 'the setup no longer installs from requirements.txt — this test is blind');
  assert.ok(
    buildTools < requirements,
    'setuptools must be installed BEFORE the requirements, or the build it exists for has already failed',
  );

  // Both must run on the interpreter the setup picked. An earlier bug in this
  // same file ran a stage on a name resolved somewhere else entirely.
  const lines = code.split('\n');
  for (const needle of ["'setuptools', 'wheel'", "'-r', 'requirements.txt'"]) {
    const l = lines.find(x => x.includes(needle) && x.includes('run('));
    assert.ok(l, `no run() call carries ${needle}`);
    assert.match(l!, /run\(pipPython,/, `${needle} must run on pipPython, not on some other interpreter`);
  }
});

test('the build-tools stage has a name a reader can see', () => {
  // A stage that fails without a label leaves "it stopped somewhere" — the
  // shape that cost three photographs yesterday.
  assert.equal(RU_TTS_STAGES.some(s => s.key === 'buildtools'), true);
  assert.match(stageDetail('buildtools'), /setuptools/);
  assert.notEqual(stageDetail('buildtools'), 'buildtools', 'the key leaked into the UI as its own label');
});

// ── 2026-12-20: "local_data\python_runtime is empty — is it broken?" ─────────
// ふわふわ went looking for the shared runtime on both machines after a report
// of mine named that path, and found nothing on either. Nothing was broken:
// 1000W resolves to a venv and 180W to the runtime it fetched yesterday beside
// the engine, so the folder is never created on either. But no part of the
// SCREEN said which Python was in use, and the only place that path existed
// was a sentence I had written to her. These tests pin the answer onto the
// SCREEN, in the reader's language.
//
// ⚠ RETRACTED the same day, and the retraction is the lesson. This test first
// read:
//
//   assert.match(panel, /data\.paths\.interpreter\}/);
//   assert.match(panel, /settings\.rutts\.via\.\$\{data\.paths\.interpreterVia\}/);
//
// and passed, while ふわふわ — running the engine on two machines — saw nothing
// at all. Both assertions were true. RuTtsSetupPanel renders NOTHING once the
// engine is set up and idle, so the line they pinned was unreachable on exactly
// the machines that ask the question. The test checked that the markup EXISTS,
// which is not the property anyone wanted; the property is that a person can
// READ it. Pinned below on the engine row, which is unconditional for a bundled
// engine, plus a guard against moving it back behind the gate.

test('which Python runs the engine is readable on a machine that is working', () => {
  const route = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'app', 'api', 'tts', 'engines', 'route.ts'), 'utf8');
  const modal = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'SettingsModal.tsx'), 'utf8');
  const panel = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'RuTtsSetupPanel.tsx'), 'utf8');

  // Served beside `bundled`, never inside `paths` — the window POSTs `paths`
  // back whole, so a synthesised field there is baked into the stored file.
  assert.match(route, /interpreters = engineInterpreters\(effective\)/);
  assert.match(route, /json\(\{ paths, bundled, interpreters, status \}\)/);

  // Rendered by the row, which has no readiness gate of its own.
  assert.match(modal, /engineInterpreters\[eng\.key\]\.python/);
  assert.match(modal, /settings\.rutts\.via\.\$\{engineInterpreters\[eng\.key\]\.via\}/);

  // The gate that made the old home unreachable is still there (it is correct
  // — a control that is green on every install trains people to stop reading
  // that area), so the answer must NOT drift back behind it.
  assert.match(panel, /if \(ready && !running && !failed\) return null;/);
  assert.doesNotMatch(panel, /\{t\('settings\.rutts\.interpreter'\)\}/);
});

test('every place an interpreter can come from has a translation', () => {
  // The instrument. `viaCode` crosses from a resolver into a screen, and a
  // value with no string shows the reader a raw key like
  // "settings.rutts.via.path". Adding a candidate without translating it must
  // fail here rather than on someone's machine.
  const svc = fs.readFileSync(path.resolve(process.cwd(), 'src', 'lib', 'audioServices.ts'), 'utf8');
  const i18n = fs.readFileSync(path.resolve(process.cwd(), 'src', 'lib', 'i18n.tsx'), 'utf8');

  const codes = [...svc.matchAll(/viaCode: '([a-z-]+)'/g)].map(m => m[1]);
  assert.ok(codes.length >= 4, `expected every resolver exit to carry a code, found ${codes.length}`);

  for (const c of new Set(codes)) {
    const hits = i18n.split(`'settings.rutts.via.${c}':`).length - 1;
    assert.equal(hits, 2, `settings.rutts.via.${c} must exist in both ja and en (found ${hits})`);
  }

  // And the union must match the declared type, so a code cannot be translated
  // into existence without the type knowing about it either.
  const decl = svc.match(/export type PythonVia =([^;]+);/);
  assert.ok(decl, 'PythonVia is gone — this test is blind');
  for (const c of new Set(codes)) assert.ok(decl![1].includes(`'${c}'`), `${c} is not in PythonVia`);
});
