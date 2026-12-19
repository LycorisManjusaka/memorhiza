import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describeEngineStatus } from '@/lib/ttsEngines';
import { TTS_ENGINES } from '@/lib/ttsEngineCatalog';

const ENGINE_DIR = path.resolve(process.cwd(), 'tools', 'ru_tts');

// ── The engine is SHIPPED ─────────────────────────────────────────────────────
// This is the whole point of the 2026-12-19 move and the one thing no unit test
// of behaviour can cover: before it, Memorhiza handed out a text box asking for
// a path to this engine while shipping no engine to put in it. The seat (id 3,
// port 50040) existed in the catalogue; the thing it points at lived outside the
// repository at C:\dev\ru_tts_lab and was therefore never in a clone.
//
// A clone cannot be measured from the machine that already has the lab, so the
// check is "are the files here", which a clone answers identically.
test('the Russian TTS engine ships inside the repository', () => {
  for (const f of ['server.py', 'engines.py', 'pitchshift.py', 'requirements.txt']) {
    assert.ok(fs.existsSync(path.join(ENGINE_DIR, f)), `missing ${f} in tools/ru_tts`);
  }
});

test('the engine seat in the catalogue is the one that was shipped', () => {
  const seat = TTS_ENGINES.find(e => e.key === 'vosk_ra');
  assert.ok(seat, 'the vosk_ra seat disappeared from the catalogue');
  assert.equal(seat!.num, 3);
});

// The two dependencies that are not transitive. numpy is named explicitly
// because pitchshift.py imports it at MODULE level: without it `import engines`
// raises before server.py's log() is reachable, which is the silent-death shape
// this folder is meant to end.
test('requirements names both halves of the stack, and numpy', () => {
  const req = fs.readFileSync(path.join(ENGINE_DIR, 'requirements.txt'), 'utf8').toLowerCase();
  for (const pkg of ['vosk-tts', 'ruaccent', 'numpy']) {
    assert.match(req, new RegExp(`^${pkg}\\b`, 'm'), `requirements.txt does not name ${pkg}`);
  }
});

// Checked by BEHAVIOUR, not by spelling: the import line could be renamed, but
// a second copy of "which python?" is what this forbids. Reading the source is
// the only way to see a decision that lives in a dependency edge.
test('one place decides which python runs a .py engine', () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), 'src', 'lib', 'ttsEngines.ts'), 'utf8');
  const code = src.split('\n').filter(l => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n');
  // assert.ok rather than assert.match on purpose: a failing assert.match
  // prints the whole 26 KB haystack, and the one line of that which matters is
  // the message. Measured while writing this file -- the breaking check dumped
  // the entire module into the report, which is the no-silent-truncation rule
  // failing in the other direction: everything printed, nothing readable.
  assert.ok(
    /resolvePythonInterpreter\s*\(/.test(code),
    'ttsEngines no longer delegates the interpreter choice to resolvePythonInterpreter',
  );
  // The old private candidate list must not come back alongside it.
  assert.ok(
    !/candidates\s*=\s*\[\s*\n?\s*path\.join\(dir, 'venv'/.test(code),
    'ttsEngines grew its own venv search again — that is the second answer this test exists to stop',
  );
});

// ── The third state ───────────────────────────────────────────────────────────
// A 503 alone cannot tell a 56-second first run from a dead download. These
// pin the sentence a person reads, because that sentence is the feature.
test('a loading engine and a failed engine do not read the same', () => {
  const loading = describeEngineStatus({
    ok: false, phase: 'loading', elapsed: 31.2,
    detail: 'preparing (31s): loading the vosk voice model (first run downloads 893 MB)',
  });
  const failed = describeEngineStatus({
    ok: false, phase: 'failed', elapsed: 4.1,
    detail: "failed: vosk: ConnectionError('download failed')",
    error: "vosk: ConnectionError('download failed')",
  });
  assert.ok(loading && failed);
  assert.notEqual(loading, failed);
  assert.match(loading!, /preparing/);
  assert.match(failed!, /^failed:/);
});

test('an older engine with only `error` still says something true', () => {
  assert.equal(
    describeEngineStatus({ ok: false, error: 'vosk: still loading' }),
    'vosk: still loading',
  );
});

// The other three engines answer a bare body. Inventing a sentence for them
// would be a signpost with nothing behind it.
test('engines that cannot say why get no sentence invented for them', () => {
  for (const body of [{}, { ok: false }, null, undefined, 'not json', 42, { detail: '   ' }]) {
    assert.equal(describeEngineStatus(body), null, `invented a reason for ${JSON.stringify(body)}`);
  }
});

// ── The move kept the measurements ────────────────────────────────────────────
// The port dropped 327 lines of four other engines. These three findings are
// the ones whose loss would be silent — the text would still synthesize, just
// wrongly or not at all, in a language this house cannot hear.
test('the measured Russian findings survived the port', () => {
  const eng = fs.readFileSync(path.join(ENGINE_DIR, 'engines.py'), 'utf8');
  // « » crash vosk's phoneme map, and they are Russian's own quotation marks.
  assert.match(eng, /"«":\s*""/, 'the quotation-mark folding is gone — pasted Russian will crash synthesis');
  // Folding them to '"' moved the crash instead of fixing it.
  assert.match(eng, /'"':\s*""/, 'the straight-quote fold is gone');
  // Measured ceiling: 2120 chars OK, 4240 raises. The limit sits well under it.
  assert.match(eng, /"vosk_ra":\s*1200/, 'the measured chunk ceiling for vosk_ra is gone');
});

test('the four dropped engines are really gone, not half-gone', () => {
  const eng = fs.readFileSync(path.join(ENGINE_DIR, 'engines.py'), 'utf8');
  for (const dead of ['piper_synth', 'silero_synth', 'win_synth', 'win_list_voices']) {
    assert.doesNotMatch(eng, new RegExp(`def ${dead}\\b`), `${dead} came along for the ride`);
  }
  // _SYNTH is the dispatch table; a dangling name there is a KeyError at
  // synthesis time rather than at import.
  const table = eng.slice(eng.indexOf('_SYNTH = {'), eng.indexOf('def safe_name'));
  assert.doesNotMatch(table, /piper|silero|win_/, '_SYNTH still dispatches to a removed adapter');
});

// Written as a path check because the bytes must not land in a git tree: the
// model alone is 893.5 MB (measured).
test('the big files are kept out of the working tree', () => {
  const eng = fs.readFileSync(path.join(ENGINE_DIR, 'engines.py'), 'utf8');
  assert.match(eng, /RU_TTS_MODELS/, 'the model directory is no longer overridable');
  assert.match(eng, /local_data/, 'the model directory no longer defaults outside the repo');
  const ignore = fs.readFileSync(path.resolve(process.cwd(), '..', '.gitignore'), 'utf8');
  assert.match(ignore, /web-app\/tools\/ru_tts\/server\.log/, 'the engine log is not ignored');
});

// ⚠ The one instrument for a boundary no compiler reads.
//
// 2026-12-19: the setup route invoked `engines.vosk_obj()` — a name written
// from memory that has never existed in engines.py (the loader is
// `_vosk_synth_obj`). tsc does not read Python; `node --test` does not import
// it; the engine's own test suite above checks only the Python side. So the
// mistake was invisible on both sides and shipped. It then died with
// AttributeError AFTER installing 304 MB of dependencies, on both ふわふわ's
// machines, which is how it was found.
//
// This walks every `engines.<name>` appearing in the route and demands a
// matching `def <name>` in the file — so the next invented name fails here
// instead of on somebody's machine, minutes into a download.
//
// ⚠ It reads more than one file on purpose. When the call string moved into
// `WARM_CODE` in src/lib/ruTtsSetup.ts (so that both the run and the failure
// log name the same command), this test went blind for exactly as long as it
// took to run — and it said so, by its own `names.length > 0` guard. A list of
// files is still a list that can go stale; the guard is what makes that loud.
test('every engines.<name> the setup calls is defined in engines.py', () => {
  const sources = [
    path.join(process.cwd(), 'src', 'app', 'api', 'tts', 'ru-setup', 'route.ts'),
    path.join(process.cwd(), 'src', 'lib', 'ruTtsSetup.ts'),
  ];
  const route = sources.map(f => fs.readFileSync(f, 'utf8')).join('\n');
  const eng = fs.readFileSync(path.join(ENGINE_DIR, 'engines.py'), 'utf8');

  // Comments explain this bug by name, so they must not count as call sites —
  // the instrument hitting its own docstring is this week's recurring defect.
  const code = route
    .split(/\r?\n/)
    .filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n');

  const names = [...code.matchAll(/engines\.([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)].map(m => m[1]);
  assert.ok(names.length > 0, 'the route no longer calls into engines.py — this check is now blind');

  for (const n of names) {
    assert.match(
      eng,
      new RegExp(`^def ${n}\\s*\\(`, 'm'),
      `route.ts calls engines.${n}() but engines.py defines no such function`,
    );
  }
});
