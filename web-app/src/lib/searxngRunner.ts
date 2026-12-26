// ───────────────────────────────────────────────────────────────────────────
// Starting and keeping MEMORHIZA's search instance alive.
//
// Split from searxngInstance.ts so that file stays import-free of
// child_process: webTools.ts is reached by tests that must not be able to
// spawn anything, and the paths/settings/shims there are plain data.
//
// ⚠ ONE child serves this whole installation. It lives on `globalThis`,
// because the dev server hands each route its own module instance and a
// module-level variable would mean one instance per route.
// ───────────────────────────────────────────────────────────────────────────

import { spawn, type ChildProcess } from 'child_process';
import { existsSync } from 'fs';
import fs from 'fs/promises';
import path from 'path';
import {
  SEARXNG_FAILURE_TTL_MS,
  SEARXNG_PORT,
  SEARXNG_START_TIMEOUT_MS,
  defaultSearxngUrl,
  searxngInstalled,
  searxngPaths,
  searxngSettingsYaml,
  searxngShimFiles,
  shouldAttemptStart,
  type SearxngStatus,
} from './searxngInstance';

const G = globalThis as unknown as {
  __memorhizaSearxng?: {
    status: SearxngStatus;
    child?: ChildProcess;
    starting?: Promise<SearxngStatus>;
    exitHooked?: boolean;
  };
};

function store() {
  if (!G.__memorhizaSearxng) G.__memorhizaSearxng = { status: { state: 'idle' } };
  return G.__memorhizaSearxng;
}

export function searxngStatus(): SearxngStatus {
  return { ...store().status };
}

/**
 * Stop the instance.
 *
 * ⚠ MEASURED 2026-12-27: this exists because of how Node ends. The runner
 * reads the child's stdout/stderr (to keep the last lines for a failure
 * sentence), and a live piped child keeps the event loop alive — so a SCRIPT
 * that calls webSearch never exits on its own. The dev server never exits
 * either, so nothing in Memorhiza itself noticed; the probe hung for five
 * minutes and had to be killed from outside.
 *
 * ⚠ And `child.unref()` is NOT the fix: an unref'd child survives its parent,
 * which is how this house ends up with orphan processes nobody can place.
 * Anything that is not the server calls this before it finishes.
 */
export function stopSearxng(): void {
  const s = store();
  const c = s.child;
  s.child = undefined;
  s.status = { state: 'idle' };
  if (c?.pid) {
    // taskkill /T /F, not kill(): see the broom in startNow.
    try { spawn('taskkill', ['/PID', String(c.pid), '/T', '/F'], { windowsHide: true }); } catch { /* best effort */ }
  }
}

/** Does this installation have an instance it could start? */
export function searxngIsInstalled(cwd: string = process.cwd()): boolean {
  return searxngInstalled(searxngPaths(cwd), existsSync);
}

async function answersJson(url: string, timeoutMs: number): Promise<boolean> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    // `q` is required; the instance answers 400 without one. A real query is
    // used rather than a ping path because /healthz says nothing about whether
    // the json format is actually enabled — which is the failure that bit us
    // first (403 until `formats:` lists json).
    const res = await fetch(`${url}/search?q=memorhiza+startup+probe&format=json`, {
      signal: ctrl.signal,
    });
    if (!res.ok) return false;
    const body = (await res.json()) as unknown;
    return !!body && typeof body === 'object' && Array.isArray((body as { results?: unknown }).results);
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}

function fail(reason: string): SearxngStatus {
  const s = store();
  s.status = { state: 'failed', error: reason, retryAfter: Date.now() + SEARXNG_FAILURE_TTL_MS };
  s.child = undefined;
  return { ...s.status };
}

async function startNow(cwd: string, port: number): Promise<SearxngStatus> {
  const s = store();
  const p = searxngPaths(cwd);

  if (!searxngInstalled(p, existsSync)) {
    return fail(
      `the search instance is not installed on this machine (expected ${p.marker} and ${p.python}). ` +
      `Run INSTALL.bat again, or web-app/scripts/install-searxng.ps1.`,
    );
  }

  // Our settings file, written from one source so the installer and a repair
  // cannot disagree. Rewritten every start: it holds no state, and this is how
  // a port change or a missing file heals itself.
  try {
    await fs.writeFile(p.settings, searxngSettingsYaml(port), 'utf-8');
  } catch (e) {
    return fail(`could not write ${p.settings}: ${String((e as Error)?.message ?? e)}`);
  }

  // ⚠ The three shims, into the VENV, every start. Written here rather than by
  // the installer for two reasons: searxngInstance.ts then holds their only
  // copy (no second copy in a PowerShell string that can drift from it), and a
  // machine whose venv was rebuilt, or whose Python was replaced with an older
  // one, repairs itself on the next search instead of failing with an
  // ImportError nobody can place.
  for (const [name, body] of Object.entries(searxngShimFiles())) {
    try {
      await fs.writeFile(path.join(p.sitePackages, name), body, 'utf-8');
    } catch (e) {
      return fail(
        `could not write ${name} into ${p.sitePackages}: ` +
        `${String((e as Error)?.message ?? e)}. SearXNG cannot start on Python 3.10 without it.`,
      );
    }
  }

  // Already up? Somebody may have started it by hand, or a previous dev-server
  // module left a live child behind. Ask before spawning a second one.
  if (await answersJson(defaultSearxngUrl(port), 4000)) {
    s.status = { state: 'ready' };
    return { ...s.status };
  }

  let child: ChildProcess;
  try {
    child = spawn(p.python, ['-m', 'searx.webapp'], {
      cwd: p.root,
      env: { ...process.env, SEARXNG_SETTINGS_PATH: p.settings, PYTHONUNBUFFERED: '1' },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    return fail(`could not start the search instance: ${String((e as Error)?.message ?? e)}`);
  }

  s.child = child;
  s.status = { state: 'starting', pid: child.pid };

  // Keep the last lines of its output, so a failure can say WHAT it said rather
  // than only that it did not come up. Not written to disk: it is the
  // instance's own log and says nothing about who searched for what.
  const tail: string[] = [];
  const keep = (b: Buffer) => {
    const text = b.toString('utf-8');
    for (const line of text.split(/\r?\n/)) if (line.trim()) tail.push(line.trim());
    while (tail.length > 12) tail.shift();
  };
  child.stdout?.on('data', keep);
  child.stderr?.on('data', keep);

  let exited = false;
  child.on('exit', (code) => {
    exited = true;
    if (store().child === child) store().child = undefined;
    if (store().status.state !== 'ready') {
      fail(`the search instance exited (code ${code}). Last output: ${tail.join(' | ') || '(none)'}`);
    }
  });

  // ⚠ taskkill /T /F, not child.kill(): on Windows killing the parent leaves
  // whatever it started holding the port, and then the next start finds 8888
  // busy and cannot say why.
  if (!s.exitHooked) {
    s.exitHooked = true;
    const broom = () => {
      const c = store().child;
      if (c?.pid) {
        try { spawn('taskkill', ['/PID', String(c.pid), '/T', '/F'], { windowsHide: true }); } catch { /* best effort */ }
      }
    };
    process.on('exit', broom);
    process.on('SIGINT', broom);
    process.on('SIGTERM', broom);
  }

  const deadline = Date.now() + SEARXNG_START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (exited) return { ...store().status };
    if (await answersJson(defaultSearxngUrl(port), 5000)) {
      s.status = { state: 'ready', pid: child.pid };
      return { ...s.status };
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  return fail(
    `the search instance did not answer within ${Math.round(SEARXNG_START_TIMEOUT_MS / 1000)}s. ` +
    `Last output: ${tail.join(' | ') || '(none)'}`,
  );
}

/**
 * Make sure the instance is up, starting it if it is not, and return its url —
 * or '' when there is no usable instance on this machine.
 *
 * ⚠ The first search of a session WAITS (measured at 2.5s and at 18s on the
 * same machine — see SEARXNG_START_TIMEOUT_MS). ふわふわ asked for
 * exactly this on 2026-12-27: "起動は、していなければ初検索のと同時に必ず起動
 * させることよ". Waiting is the honest shape — returning '' immediately would
 * send that first search to the DuckDuckGo wall and report a bot-check for a
 * search the house could have answered.
 *
 * Concurrent callers share one start: the promise is kept on `globalThis`, so
 * five searches arriving together spawn one child, not five.
 */
export async function ensureSearxngRunning(
  cwd: string = process.cwd(),
  port: number = SEARXNG_PORT,
): Promise<string> {
  const s = store();

  if (s.status.state === 'ready' && s.child && !s.child.killed) return defaultSearxngUrl(port);
  if (s.starting) {
    const r = await s.starting;
    return r.state === 'ready' ? defaultSearxngUrl(port) : '';
  }
  if (!shouldAttemptStart(s.status, Date.now())) return '';

  s.starting = startNow(cwd, port).finally(() => { s.starting = undefined; });
  const r = await s.starting;
  return r.state === 'ready' ? defaultSearxngUrl(port) : '';
}
