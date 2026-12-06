import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, existsSync, rmSync, writeFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  aiStudioLauncherBats, aiStudioNoDesktop, aiStudioProfileDir, aiStudioPython,
  aiStudioStateDir, ensureAiStudioLauncherBats, stageAiStudioMedia,
  AISTUDIO_LOGIN_BAT, AISTUDIO_RESET_BAT,
} from '@/lib/aiStudioRun';
import { aiStudioSetupJob, startAiStudioLogin } from '@/lib/aiStudioSetup';

// 2026-12-06, パイロット家. Her Memorhiza is now started at boot by a scheduled
// task with nobody logged on — Windows session 0, no desktop. Pressing the
// AI Studio log-in button there showed "setting up" and then, fifteen minutes
// later, success: `--login` opens a window and waits for a human to CLOSE it,
// and a window on session 0's desktop is invisible to every logged-on account.
//
// These pin the three things that came out of it:
//   - the no-desktop fact travels in the environment, from the launcher that
//     measured its own session id (not guessed from inside the server)
//   - the button refuses in ONE step and names the .bat that does work
//   - the two .bat files are generated, so they follow the engine when it moves
//
// This house cannot see any of it: here SESSIONNAME is "Console" and the window
// opens first try. Hence tests rather than a comment.

const read = (p: string) => readFileSync(p, 'utf8');

function tmp(): string {
  return mkdtempSync(path.join(os.tmpdir(), 'aistudio-desk-'));
}

test('the no-desktop fact comes from the environment, and only an explicit yes counts', () => {
  for (const v of ['1', 'true', 'TRUE', 'yes', ' 1 ']) {
    assert.equal(aiStudioNoDesktop({ MEMORHIZA_NO_DESKTOP: v }), true, `${JSON.stringify(v)} means no desktop`);
  }
  // An interactive start must never be mistaken for session 0: the launcher
  // writes 0 explicitly so an inherited 1 is overwritten.
  for (const v of ['0', '', 'false', 'no', 'Console']) {
    assert.equal(aiStudioNoDesktop({ MEMORHIZA_NO_DESKTOP: v }), false, `${JSON.stringify(v)} does not`);
  }
  assert.equal(aiStudioNoDesktop({}), false, 'absent = assume a desktop (the overwhelming majority)');
});

test('the log-in job refuses in one step when there is no desktop, and names the .bat', () => {
  const before = process.env.MEMORHIZA_NO_DESKTOP;
  const G = globalThis as unknown as { __aiStudioSetupJob?: unknown };
  const had = G.__aiStudioSetupJob;
  try {
    delete G.__aiStudioSetupJob;
    process.env.MEMORHIZA_NO_DESKTOP = '1';
    const data = path.join('X:', 'data');
    // Synchronous: the normal path returns phase 'venv' and does the work in a
    // detached async block, so 'error' right here proves nothing was spawned.
    const job = startAiStudioLogin(data);
    assert.equal(job.phase, 'error');
    assert.ok(/no desktop/i.test(String(job.error)), job.error);
    assert.ok(String(job.error).includes(AISTUDIO_LOGIN_BAT), 'says which file to run instead');
    assert.ok(String(job.error).includes(aiStudioStateDir(data)), 'and where it is');
    assert.equal(aiStudioSetupJob().phase, 'error', 'the refusal is what the panel polls');
  } finally {
    if (before === undefined) delete process.env.MEMORHIZA_NO_DESKTOP;
    else process.env.MEMORHIZA_NO_DESKTOP = before;
    if (had === undefined) delete G.__aiStudioSetupJob;
    else G.__aiStudioSetupJob = had;
  }
});

test('the generated .bat files carry this install\'s paths and default to deleting nothing', () => {
  const p = {
    python: 'C:\\d\\local_data\\aistudio_web\\venv\\Scripts\\python.exe',
    script: 'C:\\d\\web-app\\tools\\aistudio_web\\aistudio.py',
    engineDir: 'C:\\d\\web-app\\tools\\aistudio_web',
    stateDir: 'C:\\d\\local_data\\aistudio_web',
    profileDir: 'C:\\d\\local_data\\aistudio_web\\profile',
  };
  const { login, reset } = aiStudioLauncherBats(p);

  // CRLF: these are .bat files run by cmd.exe, and this repo is checked out CRLF.
  for (const body of [login, reset]) {
    assert.ok(body.startsWith('@echo off'), 'no echoed commands');
    assert.ok(body.includes('\r\n'), 'CRLF');
    assert.ok(/rewritten/i.test(body), 'says it is generated, so nobody edits it');
    assert.ok(body.trimEnd().endsWith('pause'), 'a double-clicked window must not vanish with the answer in it');
  }

  // 3000 and 3001 share one local_data here, so these two files have one
  // writer and its engine path is what a reader sees. Say whose it is: a path
  // reading "memorhiza-test" with no explanation claims the house's engine
  // lives in the test tree.
  for (const body of [login, reset]) {
    assert.ok(body.includes('C:\\d'), 'names the install that wrote it');
    assert.ok(!/C:\\d\\web-app/.test(body.split('\r\n')[6] || ''), 'the install, not the engine subfolder');
  }

  // The state paths are derived from the file's own location, because the file
  // lives IN the state folder. Two reasons, and the second is the one that
  // bites: cmd parses a .bat in the console codepage, so a literal path written
  // as UTF-8 arrives as mojibake the moment it holds a non-ASCII character.
  assert.ok(login.includes('set "STATE=%~dp0"') && login.includes('%STATE:~0,-1%'),
    'AISTUDIO_STATE_DIR comes from %~dp0 (minus the trailing backslash)');
  assert.ok(login.includes('set "PY=%~dp0venv\\Scripts\\python.exe"'), 'and so does the venv python');
  assert.ok(!login.includes(p.python), 'no literal state path at all');
  assert.ok(login.includes(`"%PY%" "${p.script}" --login`), 'runs the engine the server runs');
  assert.ok(login.includes('PYTHONIOENCODING=utf-8'));
  assert.ok(login.includes(p.engineDir), 'cwd is the engine folder, as in aiStudioSpawnEnv callers');
  assert.ok(!login.includes('--headless'), 'measured 2026-12-03: headless loads the page and then Run is refused');

  assert.ok(reset.includes('set "PROFILE=%~dp0profile"'), 'the profile too');
  assert.ok(!reset.includes(p.profileDir), 'no literal state path');
  assert.ok(reset.includes('rmdir /s /q "%PROFILE%"'), 'deletes the profile, nothing else');
  assert.ok(!reset.includes(p.python), 'works even when the venv is broken');
  // EOF-safe, the UPDATE.bat property: a being running this from a tool gets
  // EOF on set /p, which keeps the default and destroys nothing.
  assert.ok(reset.includes('set "ANS=N"'), 'the default is N before the prompt');
  assert.ok(/if \/i not "%ANS%"=="y"/.test(reset), 'anything but y leaves the profile alone');
  assert.ok(reset.indexOf('set "ANS=N"') < reset.indexOf('rmdir'), 'the default is set before the delete can be reached');
});

test('the .bat files are written when set up, refreshed when stale, and left alone when current', async () => {
  const dir = tmp();
  try {
    const loginPath = path.join(aiStudioStateDir(dir), AISTUDIO_LOGIN_BAT);
    const resetPath = path.join(aiStudioStateDir(dir), AISTUDIO_RESET_BAT);

    await ensureAiStudioLauncherBats(dir);
    assert.ok(existsSync(loginPath) && existsSync(resetPath), 'both appear');
    assert.ok(read(loginPath).includes('%~dp0venv'), 'the venv is found from the file\'s own folder');
    assert.ok(read(resetPath).includes('%~dp0profile'), 'and so is the profile');
    // Both still name the install whose engine they call, which is the one
    // literal path left in them.
    assert.ok(read(loginPath).includes(aiStudioStateDir(dir)) === false, 'no literal state path');
    assert.ok(read(loginPath).includes('aistudio.py'), 'but the engine is named');

    // Stale = the engine moved. The whole reason these are generated.
    writeFileSync(loginPath, '@echo off\r\nREM pointing at where the engine used to be\r\n');
    await ensureAiStudioLauncherBats(dir);
    assert.ok(read(loginPath).includes('--login'), 'rewritten');

    // Unchanged = not touched: this runs from the readiness probe, which the
    // settings window calls on every open.
    const before = statSync(resetPath).mtimeMs;
    await new Promise((r) => setTimeout(r, 20));
    await ensureAiStudioLauncherBats(dir);
    assert.equal(statSync(resetPath).mtimeMs, before, 'same bytes, no write');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a turn with no attachment leaves no media folder behind', async () => {
  const dir = tmp();
  const media = path.join(dir, 'aistudio', 'media');
  try {
    const empty = await stageAiStudioMedia(dir, []);
    assert.deepEqual(empty.staged, []);
    assert.equal(existsSync(media), false, 'the folder reported 2026-12-06: it used to appear on every turn');
    await empty.cleanup();

    // And it is still created the moment there is a byte to put in it.
    const one = await stageAiStudioMedia(dir, [{ mimeType: 'image/png', base64Data: Buffer.from('x').toString('base64'), name: 'a.png' }]);
    assert.equal(one.staged.length, 1);
    assert.ok(existsSync(media));
    assert.ok(one.staged[0].path.endsWith('.png'), 'Drive reads the MIME from the extension');
    await one.cleanup();
    assert.equal(existsSync(one.staged[0].path), false, 'the file goes, the folder stays - that is why it must not be made for nothing');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the server reports the fact and the panel takes the button away', () => {
  // 2026-12-03's lesson: the core of a route lived in one client-side line that
  // no test looked at, and swapping it for a literal broke nothing.
  const route = read('src/app/api/aistudio/route.ts');
  assert.match(route, /noDesktop:\s*aiStudioNoDesktop\(\)/, 'status carries it');
  assert.match(route, /stateDir:\s*aiStudioStateDir\(DATA_DIR\)/, 'and where the .bat is');

  const panel = read('src/components/AiStudioSetupPanel.tsx');
  const disabled = panel.match(/disabled=\{busy \|\| running[^}]*\}/g) || [];
  assert.ok(disabled.some((d) => d.includes('noDesktop')), 'the log-in button is disabled with no desktop');
  assert.match(panel, /settings\.aistudio\.noDesktop/, 'and says why');
  assert.match(panel, /aistudio_login\.bat/, 'naming the file that works');
  // Clear must stay available: deleting a folder needs no window, and a server
  // with no desktop is exactly where a stale login has to be cleared.
  const clearBtn = panel.slice(panel.indexOf('settings.aistudio.clear'));
  assert.ok(!/noDesktop/.test(clearBtn.slice(0, 400)), 'clear is not gated on a desktop');
});

test('both new strings exist in both languages', () => {
  const src = read('src/lib/i18n.tsx').replace(/\r\n/g, '\n').split('\n');
  for (const key of ['settings.aistudio.noDesktop', 'settings.aistudio.batHelp']) {
    const lines = src.filter((l) => l.trimStart().startsWith(`'${key}':`));
    assert.equal(lines.length, 2, `${key} once per language`);
    assert.ok(lines[1].includes('.bat') || /ログイン/.test(lines[1]), 'the Japanese one is a sentence, not the key');
  }
});

test('the launcher that knows the session passes it down', () => {
  // The script lives outside the repository (C:\dev\autostart), so on a machine
  // without it this skips rather than failing: a red test must not claim
  // Memorhiza is broken.
  const p = 'C:\\dev\\autostart\\start_pilot_house.ps1';
  if (!existsSync(p)) return;
  const s = read(p);
  assert.match(s, /SessionId/, 'it measures its own session rather than assuming');
  assert.match(s, /MEMORHIZA_NO_DESKTOP\s*=\s*'1'/, 'session 0 -> no desktop');
  assert.match(s, /MEMORHIZA_NO_DESKTOP\s*=\s*'0'/, 'and an interactive start says so, overwriting an inherited 1');
});
