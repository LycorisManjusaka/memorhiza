import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bundledEnginePaths, effectiveEnginePaths } from '@/lib/ttsEngines';
import { defaultVrchatPath } from '@/lib/machineDefaults';
import { ruTtsPaths, ruTtsReadiness, ruTtsReady, describeSetup } from '@/lib/ruTtsSetup';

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
const PATHS = ruTtsPaths('C:\\clone\\web-app');

const readinessWith = (present: string[]) =>
  ruTtsReadiness(
    PATHS,
    (p: string) => present.some(n => p.includes(n)),
    (d: string) => (d.includes('hf') ? (present.includes('ruaccent') ? ['models--ruaccent--accentuator'] : [])
      : (present.includes('vosk') ? ['vosk-model-tts-ru-0.9-multi'] : [])),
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

// ── The engine points HuggingFace at the shared folder ───────────────────────
test('engines.py redirects the HuggingFace cache into the models folder', () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), 'tools', 'ru_tts', 'engines.py'), 'utf8');
  const code = src.split(/\r?\n/).filter(l => !/^\s*#/.test(l)).join('\n');
  assert.match(code, /setdefault\(\s*["']HF_HOME["']/, 'HF_HOME is no longer redirected');
  // setdefault, not assignment: an operator who set it keeps theirs.
  assert.doesNotMatch(code, /environ\[\s*["']HF_HOME["']\s*\]\s*=/, 'HF_HOME is being overwritten');
});
