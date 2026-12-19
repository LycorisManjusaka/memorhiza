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

test('the refusal names the fix, not just the problem', () => {
  const r = resolvePythonInterpreter('C:\\tools\\vc\\s.py', 'C:\\nothing', () => false);
  assert.ok('error' in r);
  assert.match((r as any).error, /requirements\.txt/, 'the reader needs the next action');
  assert.match((r as any).error, /venv/, 'and where the interpreter is expected');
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
