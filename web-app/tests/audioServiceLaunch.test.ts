import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { buildLaunchWrapperBody, cmdLineFor, wrapperNameFor } from '@/lib/audioServices';

const SRC = fs.readFileSync(
  path.join(process.cwd(), 'src', 'lib', 'audioServices.ts'),
  'utf-8',
).replace(/\r\n/g, '\n');

// ── The reason this file exists ───────────────────────────────────────────────
//
// A service that died on its first import took its console window with it, so
// the reason was never shown to anyone. Doc reported (2026-12-01) that this was
// the single biggest cost of the investigation on the company PC. The launcher
// now runs the service through a .cmd that pauses on exit.
//
// The failure cannot be reproduced on the machine that fixes it (here, `python`
// is 3.10 and 3.10 HAS websockets 16.1.1, so the import does not fail at all),
// which is exactly why the invariants are pinned here instead of in a comment.

test('the wrapper keeps the window open and names the exit code', () => {
  const body = buildLaunchWrapperBody('Voice logger', 'vs', 'C:/dev/x', 'python', ['s.py']);
  const lines = body.split('\r\n');
  assert.equal(lines[lines.length - 2], 'pause > nul', 'the last statement must be the pause');
  assert.match(body, /%ERRORLEVEL%/, 'the exit code is the one fact worth printing');
  assert.match(body, /stays open/, 'say why the window is still there');
});

test('a Japanese label does not put non-ASCII in the wrapper', () => {
  // These consoles run under the machine's OEM code page (932 here) and the
  // services print Japanese. UTF-8 text here would be mojibake, and fixing that
  // with `chcp 65001` would change the code page for the service's own output.
  // Labels in this house ARE Japanese, so the label has to come down to ASCII.
  const body = buildLaunchWrapperBody('日本語のラベル', 'voice_changer', 'C:/dev/x', 'python', ['s.py']);
  assert.ok(!/[^\x00-\x7F]/.test(body), 'a non-ASCII byte reached the wrapper');
  // Falling back to the id keeps the line useful instead of blank.
  assert.match(body, /echo \[Memorhiza\] "voice_changer" exited/);
});

test('full-width punctuation cannot become cmd syntax on the way to disk', () => {
  // Node's 'ascii' encoding masks each code unit to 7 bits: U+3026 would be
  // written as a literal `&`, and U+FF06 as byte 0x06. A metachar check that
  // ran BEFORE the non-ASCII strip would pass both through and then create the
  // syntax while writing. So the order inside asciiName() is load-bearing.
  const body = buildLaunchWrapperBody('a\u3026b\uFF06c\u3008d', 'x', 'C:/x', 'python', []);
  const echo = body.split('\r\n').find(l => l.startsWith('echo [Memorhiza]'))!;
  assert.ok(!/[&<>|^]/.test(echo), `cmd metachar reachable via full-width: ${echo}`);
  assert.ok(!/[^\x00-\x7F]/.test(echo));
});

test('the wrapper cds to the service cwd with backslashes', () => {
  // In cmd, `/` introduces a switch, so a forward-slash path is read as options.
  const body = buildLaunchWrapperBody('x', 'x', 'C:/dev/memorhiza/voicechanger', 'python', []);
  assert.match(body, /^cd \/d "C:\\dev\\memorhiza\\voicechanger"$/m);
  assert.ok(!body.includes('C:/dev/'), 'a forward-slash path survived into the wrapper');
});

test('a label cannot inject cmd syntax into the echo line', () => {
  const body = buildLaunchWrapperBody('a"b&c>d|e^f%PATH%g', 'x', 'C:/x', 'python', []);
  const echo = body.split('\r\n').find(l => l.startsWith('echo [Memorhiza]'))!;
  assert.ok(!/[&<>|^]/.test(echo), `cmd metachar left in: ${echo}`);
  // `%` must go too: a label of `%PATH%` would otherwise expand at run time.
  assert.ok(!echo.includes('%PATH'), 'percent left in the label');
  assert.match(echo, /%ERRORLEVEL%/, 'the one intended expansion must survive');
});

test('the fallback command line is byte-identical to the pre-wrapper form', () => {
  // If the wrapper cannot be written the launcher falls back to the inline form.
  // Both paths must hand the service the SAME arguments — a difference that
  // showed up only when the disk was full is one nobody would think to look for.
  const command = 'C:/Program Files/Python310/python.exe';
  const argv = ['C:/dev/x/s.py', '--port', '13000', '--lang', 'ru'];
  const old = [
    `"${command.replace(/\//g, '\\')}"`,
    ...argv.map(a =>
      /[\s"]/.test(a) ? `"${a.replace(/\//g, '\\').replace(/"/g, '')}"` : a.replace(/\//g, '\\'),
    ),
  ].join(' ');
  assert.equal(cmdLineFor(command, argv), old);
});

test('the wrapper file name comes from the id only, never the path', () => {
  // probeService() matches a substring of a process COMMAND LINE. The wrapper's
  // command line is just its own path, so it must not carry the service's path:
  // for kind:'bat', which has no image-name filter, the probe would otherwise
  // match the wrapper and report a dead service as running while it sat at the
  // pause.
  assert.equal(wrapperNameFor('voice_service'), 'voice_service.cmd');
  assert.ok(!wrapperNameFor('voice_service').includes('.py'));
});

test('an id cannot write the wrapper outside its own directory', () => {
  for (const evil of ['../../evil', '..\\..\\evil', '/etc/x', 'C:\\x']) {
    const name = wrapperNameFor(evil);
    assert.ok(!name.includes('/') && !name.includes('\\'), `separator survived: ${name}`);
    assert.ok(!name.startsWith('.'), `leading dot survived: ${name}`);
    assert.equal(path.basename(name), name);
  }
  assert.equal(wrapperNameFor(''), 'service.cmd');
});

test('the wrapper is written as ascii and read back unchanged', () => {
  const dir = fs.mkdtempSync(path.join(process.cwd(), 'tmp-launch-'));
  try {
    const body = buildLaunchWrapperBody('Voice logger', 'vs', 'C:/dev/x', 'python', ['s.py', '--lang', 'ru']);
    const file = path.join(dir, wrapperNameFor('voice_service'));
    fs.writeFileSync(file, body, 'ascii');
    assert.equal(fs.readFileSync(file, 'utf-8'), body);
    // CRLF: a .cmd with bare LF endings is read by cmd, but the trailing `nul`
    // of `pause > nul` has been seen to pick up a stray CR. Pin the endings.
    assert.ok(fs.readFileSync(file, 'utf-8').includes('\r\n'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the headless launch never goes through the wrapper', () => {
  // The wrapper ends in `pause`, which reads the keyboard. Started with no
  // console attached it would wait for a key that can never arrive — the
  // service would look like it started and never run.
  const headless = SRC.slice(SRC.indexOf('(headless)'));
  const branchEnd = headless.indexOf('} catch');
  assert.ok(branchEnd > 0, 'could not isolate the headless branch');
  const branch = headless.slice(0, branchEnd);
  assert.ok(branch.length > 50, 'the headless branch slice is suspiciously small');
  assert.ok(
    !/writeLaunchWrapper/.test(branch),
    'the headless branch must not build a wrapper: its pause would hang forever',
  );
});

test('the visible-console launch goes through the wrapper', () => {
  // The mirror of the test above, and the one that carries the fix: if this
  // branch stops building a wrapper, failures go back to being invisible — and
  // they are invisible on the machine that would run the tests, so nothing else
  // here would notice.
  const i = SRC.indexOf('if (def.showConsole !== false) {');
  assert.ok(i > 0, 'could not find the visible-console branch');
  const branch = SRC.slice(i, SRC.indexOf('(headless)', i));
  assert.ok(branch.length > 500, `branch slice is suspiciously small: ${branch.length}`);
  assert.match(branch, /await writeLaunchWrapper\(def, cwd, command, argv\)/);
  // And it must still be able to launch when the wrapper could not be written.
  assert.match(branch, /wrapper \? [^\n]*: cmdLineFor\(command, argv\)/);
});

test('Stop closes the matching Windows wrapper, not a different service console', {
  skip: process.platform !== 'win32', timeout: 30000,
}, async () => {
  const { spawn, execFileSync } = await import('node:child_process');
  const { tmpdir } = await import('node:os');
  const { wrapperCommand, serviceStopScript } = await import('@/lib/audioServices');
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'audio wrapper '));
  const file = path.join(dir, 'test.cmd');
  const marker = path.join(dir, 'child.pid');
  const stub = path.join(dir, 'stub.js');
  fs.writeFileSync(stub, "require('fs').writeFileSync('child.pid', String(process.pid)); setTimeout(() => {}, 20000)");
  fs.writeFileSync(file, buildLaunchWrapperBody('test', 'test', dir, process.execPath, [stub]));
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
  try {
    for (const match of [false, true]) {
      fs.rmSync(marker, { force: true });
      const child = spawn(wrapperCommand(file), { shell: true, windowsHide: true, cwd: dir });
      try {
        for (let i = 0; i < 60 && !fs.existsSync(marker); i++) await sleep(50);
        const pid = Number(fs.readFileSync(marker, 'utf8'));
        assert.ok(pid > 0);
        execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
          serviceStopScript(pid, match ? file : file + '.other')], { windowsHide: true });
        await sleep(500);
        assert.equal(child.exitCode !== null, match);
      } finally {
        child.stdin.end('x\r\n');
        if (child.exitCode === null) await sleep(250);
        if (child.exitCode === null && child.pid) {
          execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
        }
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
