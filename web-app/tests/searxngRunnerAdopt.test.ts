// The one defect this file exists for, 2026-12-27.
//
// Three installations live on this machine (3000, 3001, pilot's 3003) and they
// all rendezvous on the same loopback port. Readiness used to be proved by
// holding a child handle, so an installation that ADOPTED an instance it had
// not spawned searched once and then answered '' for the rest of the server's
// life — every later search fell through to the keyless fallback and reported
// "the search engine answered with a bot-check page … the search did not run",
// about an instance that was answering in 2.4 ms one hop away.
//
// MEASURED in pilot's house: the start attempt ran once at 01:12:00 (the
// settings file and the three shims carry that single mtime and were never
// rewritten) and seven searches at 01:21:42–47 all failed in the same second,
// without a start being attempted at all. Nothing was written to disk, so the
// state could not be read from either side.
//
// ⚠ NOT measured: why the searches in the other house succeeded. No server
// there owned a child either (a probe had spawned the process), so ownership
// cannot be the explanation, and the keyless fallback's own good and bad
// minutes fit the pair just as well. This file pins the defect, not a story
// about the healthy side.
//
// So: no child handle, no fake instance in a unit test. A real HTTP server on
// loopback, the real ensureSearxngRunning, and the second call is the test.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureSearxngRunning, searxngStatus, stopSearxng } from '../src/lib/searxngRunner';

/** A tree that passes searxngInstalled(): the marker and a venv interpreter. */
async function fakeInstall(): Promise<string> {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'memorhiza-searxng-'));
  const root = path.join(cwd, 'tools', 'searxng');
  await fs.mkdir(path.join(root, 'searx'), { recursive: true });
  await fs.mkdir(path.join(root, '.venv', 'Scripts'), { recursive: true });
  await fs.mkdir(path.join(root, '.venv', 'Lib', 'site-packages'), { recursive: true });
  await fs.writeFile(path.join(root, 'searx', 'webapp.py'), '# marker\n', 'utf-8');
  // Not a program. Nothing in these tests may reach the spawn path with it —
  // and the one test that does is the test that spawning is survivable.
  await fs.writeFile(path.join(root, '.venv', 'Scripts', 'python.exe'), 'not a program\n', 'utf-8');
  return cwd;
}

/** A stand-in instance: answers /healthz, and json for /search. */
function fakeInstance(): Promise<{ port: number; close: () => Promise<void> }> {
  const srv = http.createServer((req, res) => {
    const u = req.url ?? '';
    if (u.startsWith('/healthz')) {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('OK');
      return;
    }
    if (u.startsWith('/search')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ results: [], unresponsive_engines: [] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as { port: number }).port;
      resolve({
        port,
        close: () => new Promise<void>((r) => srv.close(() => r())),
      });
    });
  });
}

test('an instance this installation did not spawn keeps answering, search after search', async () => {
  stopSearxng();
  const cwd = await fakeInstall();
  const inst = await fakeInstance();
  try {
    const url = `http://127.0.0.1:${inst.port}`;

    const first = await ensureSearxngRunning(cwd, inst.port);
    assert.equal(first, url, 'the instance already on the port is adopted, not duplicated');
    const st = searxngStatus();
    assert.equal(st.state, 'ready');
    assert.equal(st.owned, false, 'another installation owns the process; we are sharing it');
    assert.ok((st.readyAt ?? 0) > 0, "'ready' records WHEN it answered, so it can be falsified");

    // ⚠ THE DEFECT. Each of these used to be '' — and each '' became a sentence
    // claiming the search had not run.
    for (let i = 2; i <= 5; i++) {
      assert.equal(await ensureSearxngRunning(cwd, inst.port), url, `call ${i} must still have it`);
    }
  } finally {
    await inst.close();
    stopSearxng();
    await fs.rm(cwd, { recursive: true, force: true });
  }
});

test('when the instance goes away, the house stops believing it is ready', async () => {
  stopSearxng();
  const cwd = await fakeInstall();
  const inst = await fakeInstance();
  const port = inst.port;
  try {
    assert.equal(await ensureSearxngRunning(cwd, port), `http://127.0.0.1:${port}`);
    assert.equal(searxngStatus().state, 'ready');

    // Whoever owned it shut down — the case this machine really produces, since
    // any of the three installations can be stopped at any time.
    await inst.close();

    // This call reaches the spawn path with a python.exe that is not a program.
    // MEASURED: that one THROWS synchronously (EFTYPE/UNKNOWN), so it is the
    // try/catch around spawn() that catches it here, not the 'error' listener —
    // the next test is the one that reaches the listener.
    const after = await ensureSearxngRunning(cwd, port);
    assert.equal(after, '', 'no url is handed out for an instance that is not there');
    assert.notEqual(searxngStatus().state, 'ready', 'the stale belief must be dropped');
  } finally {
    stopSearxng();
    await fs.rm(cwd, { recursive: true, force: true });
  }
});

test('an interpreter that vanished between the check and the spawn fails loudly, not for 90 seconds', async () => {
  stopSearxng();
  // MEASURED 2026-12-27: existsSync() answers true for a DIRECTORY, so this
  // tree passes searxngInstalled() and then spawn() emits an async 'error'
  // (ENOENT) instead of throwing — the same shape as an interpreter deleted a
  // few milliseconds after the check (a venv being rebuilt, an installer
  // running at the same time, antivirus).
  //
  // ⚠ Two things are pinned here, and both are about the server rather than
  // this search: an 'error' event with no listener is an uncaught exception,
  // and with no listener there is no 'exit' either — so the poll would run the
  // full 90 s and then report a timeout for something that never started.
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'memorhiza-searxng-dir-'));
  const root = path.join(cwd, 'tools', 'searxng');
  await fs.mkdir(path.join(root, 'searx'), { recursive: true });
  await fs.mkdir(path.join(root, '.venv', 'Scripts', 'python.exe'), { recursive: true });
  await fs.mkdir(path.join(root, '.venv', 'Lib', 'site-packages'), { recursive: true });
  await fs.writeFile(path.join(root, 'searx', 'webapp.py'), '# marker\n', 'utf-8');
  try {
    const began = Date.now();
    // Port 1 is never a SearXNG instance, so nothing is adopted and the spawn
    // is really reached.
    const url = await ensureSearxngRunning(cwd, 1);
    const took = Date.now() - began;
    assert.equal(url, '');
    assert.ok(took < 30_000, `must not sit in the poll for 90 s (took ${took} ms)`);
    const st = searxngStatus();
    assert.equal(st.state, 'failed');
    assert.match(st.error ?? '', /ENOENT/, "the spawn's own words, so a person can place it");
  } finally {
    stopSearxng();
    await fs.rm(cwd, { recursive: true, force: true });
  }
});
