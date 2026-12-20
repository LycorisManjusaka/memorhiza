import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { resolvePythonInterpreter, isStorePythonStub } from '@/lib/audioServices';

const SRC = fs.readFileSync(
  path.join(process.cwd(), 'src', 'lib', 'audioServices.ts'),
  'utf-8',
).replace(/\r\n/g, '\n');

// ── The reason this file exists ───────────────────────────────────────────────
//
// Until 2026-12-19 a python service was launched as the bare word `python`,
// handed to cmd. Two measurements turned that from untidy into a real defect:
//
//  • THIS machine has no venv beside voicechanger, and its PATH python
//    (C:\Program Files\Python310) imports all five requirements — so the old
//    behaviour is correct here and must keep working.
//  • A fresh account can have ONLY %LOCALAPPDATA%\Microsoft\WindowsApps\
//    python.exe, a reparse point to AppInstallerPythonRedirector.exe. Launching
//    it opens the Store and exits: the window closes, the port never opens, and
//    nothing anywhere says why. That is the "silently dies" half of Tsuyo's
//    report from the pilot account (2026-12-16).
//
// The second case cannot be reproduced on the machine that fixes it, which is
// exactly why it is pinned here instead of in a comment.

const WINAPPS = 'C:\\Users\\u\\AppData\\Local\\Microsoft\\WindowsApps';

test('the Store placeholder is recognised wherever it sits on PATH', () => {
  assert.equal(isStorePythonStub(`${WINAPPS}\\python.exe`), true);
  assert.equal(isStorePythonStub('C:/Users/u/AppData/Local/Microsoft/WindowsApps/python.exe'), true);
  assert.equal(isStorePythonStub('C:\\Program Files\\Python310\\python.exe'), false);
  // Matching the folder, not the redirector's filename: the version inside that
  // folder name moves with every DesktopAppInstaller update.
  assert.equal(isStorePythonStub(`${WINAPPS}\\python3.exe`), true);
});

test('a venv beside the script wins over anything on PATH', () => {
  const venv = 'C:\\tools\\vc\\venv\\Scripts\\python.exe';
  const r = resolvePythonInterpreter(
    'C:\\tools\\vc\\voice_changer.py',
    ['C:\\Program Files\\Python310', WINAPPS].join(path.delimiter),
    p => p === venv || p === 'C:\\Program Files\\Python310\\python.exe',
  );
  assert.ok(!('error' in r), 'a venv next to the script must resolve');
  assert.equal((r as any).cmd, venv);
});

test('with no venv, a real PATH python is used — this machine today', () => {
  const real = 'C:\\Program Files\\Python310\\python.exe';
  const r = resolvePythonInterpreter(
    'C:\\dev\\memorhiza\\web-app\\tools\\voicechanger\\voice_changer.py',
    ['C:\\Program Files\\Python310', WINAPPS].join(path.delimiter),
    p => p === real,
  );
  assert.ok(!('error' in r), 'the existing install must keep launching');
  assert.equal((r as any).cmd, real);
});

test('the Store placeholder is never launched, even when it is the only match', () => {
  const stub = `${WINAPPS}\\python.exe`;
  const r = resolvePythonInterpreter(
    'C:\\tools\\vc\\voice_changer.py',
    [WINAPPS].join(path.delimiter),
    p => p === stub,
  );
  assert.ok('error' in r, 'launching the redirector looks like success and starts nothing');
  assert.match(
    (r as any).error,
    /Store/i,
    'name the placeholder: otherwise the reader goes looking for a missing file',
  );
});

// Until 2026-12-19 this read:
//
//   assert.match(r.error, /requirements\.txt/, 'the reader needs the next action')
//
// RETRACTED, not loosened. The claim "the reader needs the next action" is
// still true; "run pip install -r requirements.txt" was the wrong action to
// name. ふわふわ met that sentence on a fresh install and answered: 「という
// ファイルを検索してもどこにもないのよ」 — the file is inside the repo, a new
// user has no reason to know the word, and on her 180W there was no Python to
// run it with anyway. The next action now lives where a person can take it
// (the button, in their language); this string's job is to say what was
// searched and WHICH of the two causes was observed.
test('the refusal says what was searched and which cause was seen', () => {
  const r = resolvePythonInterpreter('C:\\tools\\vc\\s.py', 'C:\\nothing', () => false);
  assert.ok('error' in r);
  assert.match((r as any).error, /venv/, 'where the interpreter is expected');
  assert.equal((r as any).code, 'no-python', 'the UI needs a code to say this in the reader language');
});

// ⚠ THE DEFECT THIS FILE EXISTS FOR, second round.
//
// `sawStub` had no existence test. On Windows 11 the WindowsApps folder is on
// every account's PATH — it is where winget lives — so the sentence "PATH has
// only the Microsoft Store placeholder" was emitted on machines with no
// python.exe there at all. ふわふわ's 180W on 2026-12-19: `where python`
// answered 「情報: 与えられたパターンのファイルが見つかりませんでした。」 and
// Memorhiza told her about a placeholder nobody had observed.
test('the placeholder is only named when one is actually there', () => {
  const pathEnv = [WINAPPS, 'C:\\empty'].join(path.delimiter);

  // (a) WindowsApps on PATH, but no python.exe in it — the 180W case.
  const absent = resolvePythonInterpreter('C:\\tools\\vc\\s.py', pathEnv, () => false);
  assert.ok('error' in absent);
  assert.equal((absent as any).stub, false, 'claimed a placeholder that was never looked for');
  assert.doesNotMatch((absent as any).error, /Store/i, 'a cause nobody observed, stated as fact');
  assert.match((absent as any).error, /no Python installed/i, 'the true cause goes unsaid');

  // (b) The placeholder really is the only python.exe on PATH.
  const stub = `${WINAPPS}\\python.exe`;
  const present = resolvePythonInterpreter('C:\\tools\\vc\\s.py', pathEnv, p => p === stub);
  assert.ok('error' in present);
  assert.equal((present as any).stub, true);
  assert.match((present as any).error, /Store/i, 'this is the one case where naming it is earned');
});

test('the py launcher is a fallback, not the default', () => {
  const dir = 'C:\\pyland';
  const bothExist = (p: string) =>
    p === `${dir}\\python.exe` || p === `${dir}\\py.exe`;
  const r = resolvePythonInterpreter('C:\\tools\\vc\\s.py', dir, bothExist);
  assert.equal((r as any).cmd, `${dir}\\python.exe`, 'python.exe is tried first');

  // Doc measured in November that swapping python for py changed nothing here
  // while fixing his company PC — so py must still be reachable.
  const onlyPy = (p: string) => p === `${dir}\\py.exe`;
  const r2 = resolvePythonInterpreter('C:\\tools\\vc\\s.py', dir, onlyPy);
  assert.equal((r2 as any).cmd, `${dir}\\py.exe`, 'a machine with only the launcher must still start');
});

test('startService resolves an interpreter instead of delegating the name to cmd', () => {
  const code = SRC.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  const pythonBranch = /def\.kind === 'python'\)\s*\{([\s\S]*?)\}\s*else if/.exec(code);
  assert.ok(pythonBranch, 'the python launch branch must still exist');
  assert.doesNotMatch(
    pythonBranch[1],
    /command\s*=\s*['"]python['"]/,
    'a bare "python" lets cmd pick, so Memorhiza cannot say which interpreter answered',
  );
  assert.match(pythonBranch[1], /resolvePythonInterpreter/, 'resolve it here');
  assert.match(pythonBranch[1], /return[\s\S]*ok:\s*false/, 'an unresolvable interpreter must refuse');
});

// ── A runtime fetched for one engine belongs to the machine ──────────────────

const TOOLS = 'C:\\dev\\memorhiza\\web-app\\tools';
const EARS = `${TOOLS}\\ears\\ear_engine.py`;
const RUTTS_RUNTIME = `${TOOLS}\\ru_tts\\runtime\\python.exe`;
const NO_SHARED = 'C:\\nowhere\\python_runtime\\python.exe';

test('an engine with no Python of its own uses a sibling engine runtime', () => {
  // ふわふわ's 180W, 2026-12-21. The ru_tts row printed "the Python running
  // this engine: tools\ru_tts\runtime\python.exe" and the ears row, two lines
  // below it on the same screen, said "there is no Python installed for this
  // account". Both sentences were true of the thing each one asked about. The
  // machine had a Python the whole time.
  const r = resolvePythonInterpreter(
    EARS,
    WINAPPS,
    p => p === RUTTS_RUNTIME,
    NO_SHARED,
    () => ['ru_tts', 'ears', 'voicechanger'],
  );
  assert.ok(!('error' in r), 'a runtime on the machine must not be invisible to its neighbour');
  assert.equal((r as { cmd: string }).cmd, RUTTS_RUNTIME);
  assert.equal((r as { viaCode: string }).viaCode, 'bundled-sibling');
});

test('a sibling runtime never outranks the engine own one', () => {
  const own = `${TOOLS}\\ears\\runtime\\python.exe`;
  const r = resolvePythonInterpreter(
    EARS, WINAPPS,
    p => p === own || p === RUTTS_RUNTIME,
    NO_SHARED,
    () => ['ru_tts', 'ears'],
  );
  assert.equal((r as { cmd: string }).cmd, own);
});

test('the failure sentence lists what was actually tried', () => {
  // The sentence used to be typed by hand. It said "looked for
  // venv\Scripts\python.exe next to it, then python.exe and py.exe on PATH" —
  // true when written, and still being shown after two more candidate kinds had
  // been added below it. A reader debugging from it would never look inside a
  // runtime folder, because the sentence said we had not.
  const r = resolvePythonInterpreter(
    EARS, 'C:\\nothing', () => false, NO_SHARED, () => ['ru_tts', 'ears'],
  );
  assert.ok('error' in r);
  const msg = (r as { error: string }).error;
  for (const expected of [
    `${TOOLS}\\ears\\venv\\Scripts\\python.exe`,
    `${TOOLS}\\ears\\runtime\\python.exe`,
    NO_SHARED,
    RUTTS_RUNTIME,
  ]) {
    assert.ok(msg.includes(expected), `the sentence must name ${expected}`);
  }
});
