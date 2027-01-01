import { removeStudioSlot } from './aiStudioPool';
// Set up and sign in to the AI Studio route from the settings window
// (2026-12-05, 津代: "a button at the end of API Keys; if the folder does not
// exist yet, build it from nothing, and the user signs in themselves").
//
// Before this the route was set up by running four .bat files inside a tool
// folder in local_data. That worked for the one person who had written them.
//
// What "log in" does, in order, each step skipped when already done:
//   1. bring an older install's state over (adoptLegacyAiStudioState)
//   2. create the venv                         local_data/aistudio_web/venv
//   3. install the engine's requirements       (playwright)
//   4. download the browser playwright drives  (shared cache, skipped if there)
//   5. open a plain window on AI Studio and wait until the person closes it
//
// Steps 2-4 need a system Python and the network, once. Step 5 needs a human:
// nothing here types a password, reads one, or sees the page.
//
// The job is module state on globalThis for the same reason turnBus is: a dev
// server hands different route modules different module instances, and the
// POST that starts the job and the GET that polls it are two calls.

import { spawn } from 'node:child_process';
import { mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  acquireAiStudioBrowser, adoptLegacyAiStudioState, aiStudioBrowserHolder,
  aiStudioEngineDir, aiStudioEngineScript, aiStudioNoDesktop, aiStudioProfileDir,
  aiStudioPython, aiStudioSpawnEnv, aiStudioStateDir, ensureAiStudioLauncherBats,
  stopAiStudioServer,
} from './aiStudioRun';
import { forgetAiStudioReadiness } from './aiStudioReady';

export type AiStudioSetupPhase = 'idle' | 'venv' | 'packages' | 'browser' | 'login' | 'done' | 'error';

export type AiStudioSetupJob = {
  phase: AiStudioSetupPhase;
  /** Last lines the current step printed — shown as-is, it is the only detail there is. */
  tail: string[];
  error?: string;
  startedAt?: number;
};

const G = globalThis as unknown as { __aiStudioSetupJob?: AiStudioSetupJob };

export function aiStudioSetupJob(): AiStudioSetupJob {
  return G.__aiStudioSetupJob ?? { phase: 'idle', tail: [] };
}

/** Phases during which a second press must not start a second job. */
export function aiStudioSetupRunning(phase: AiStudioSetupPhase): boolean {
  return phase === 'venv' || phase === 'packages' || phase === 'browser' || phase === 'login';
}

async function exists(p: string): Promise<boolean> {
  try { await stat(p); return true; } catch { return false; }
}

function run(
  exe: string, argv: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv }, onLine: (l: string) => void,
): Promise<number | null> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(exe, argv, { cwd: opts.cwd, env: opts.env, windowsHide: true });
    } catch { resolve(null); return; }
    const feed = (b: unknown) => { for (const l of String(b).split(/\r?\n/)) if (l.trim()) onLine(l.trimEnd()); };
    child.stdout?.on('data', feed);
    child.stderr?.on('data', feed);
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code));
  });
}

/**
 * A Python that can make a venv. `py -3` first (the Windows launcher finds an
 * install that is not on PATH), then `python`. Returns the argv prefix.
 *
 * ⚠ `python` alone can be the Microsoft Store stub, which exits non-zero and
 * prints an advert. That is why this RUNS `--version` and reads the exit code
 * rather than checking that the name resolves.
 */
async function systemPython(): Promise<string[] | null> {
  for (const cand of [['py', '-3'], ['python']]) {
    const code = await run(cand[0], [...cand.slice(1), '--version'], {}, () => {});
    if (code === 0) return cand;
  }
  return null;
}

/**
 * Start the set-up-and-log-in job. Returns immediately; poll aiStudioSetupJob().
 * A job already running is left alone (the same job is reported).
 */
export function startAiStudioLogin(dataDir: string): AiStudioSetupJob {
  const cur = aiStudioSetupJob();
  if (aiStudioSetupRunning(cur.phase)) return cur;
  // No desktop = the log-in window cannot be shown OR closed, and `--login`
  // waits 15 minutes for a close event before exiting 0 — so pressing the
  // button there used to mean a quarter of an hour of "setting up" followed by
  // a report of success that had seen nothing (パイロット家, 2026-12-06). Refuse
  // in one step instead, and name the file that does work from a desktop.
  if (aiStudioNoDesktop()) {
    // Make sure the file this refusal names actually exists. The readiness
    // probe writes it too, but this is the moment someone needs it, and a
    // message pointing at a file that is not there is the worst of both.
    void ensureAiStudioLauncherBats(dataDir);
    const job: AiStudioSetupJob = {
      phase: 'error', tail: [], startedAt: Date.now(),
      error: `this Memorhiza is running in a session with no desktop, so the log-in window cannot be opened here. Log in from the desktop of the Windows account that owns the profile, by running ${path.join(aiStudioStateDir(dataDir), 'aistudio_login.bat')}`,
    };
    G.__aiStudioSetupJob = job;
    return job;
  }
  const job: AiStudioSetupJob = { phase: 'venv', tail: [], startedAt: Date.now() };
  G.__aiStudioSetupJob = job;
  const say = (l: string) => { job.tail.push(l); if (job.tail.length > 12) job.tail.splice(0, job.tail.length - 12); };
  const fail = (msg: string) => { job.phase = 'error'; job.error = msg; };

  void (async () => {
    let release: (() => Promise<void>) | null = null;
    try {
      const state = aiStudioStateDir(dataDir);
      const py = aiStudioPython(dataDir);
      const env = aiStudioSpawnEnv(dataDir);

      // The whole job holds the browser: step 1 moves a profile and step 5
      // opens one, and a turn driving the same profile in between would be
      // two windows on one login.
      try {
        release = await acquireAiStudioBrowser(dataDir, '(log-in window)', { maxWaitMs: 2000 });
      } catch {
        const who = await aiStudioBrowserHolder(dataDir);
        fail(`the AI Studio browser is in use${who ? ` by ${who}` : ''}. Wait for that turn to finish, then press again.`);
        return;
      }

      // A live audio session holds the profile; the log-in window cannot
      // open on it. Asking for the window is asking for the browser, so the
      // sessions end here (their next turn rebuilds).
      await stopAiStudioServer(dataDir);
      await adoptLegacyAiStudioState(dataDir);
      await mkdir(state, { recursive: true });

      if (!(await exists(py))) {
        const sys = await systemPython();
        if (!sys) { fail('Python was not found on this PC. Install Python 3.10 or newer (python.org, or "winget install Python.Python.3.12"), then press again.'); return; }
        say(`creating ${path.dirname(path.dirname(py))} ...`);
        const code = await run(sys[0], [...sys.slice(1), '-m', 'venv', path.dirname(path.dirname(py))], {}, say);
        if (code !== 0 || !(await exists(py))) { fail(`could not create the Python environment (exit ${code}).`); return; }
      }

      job.phase = 'packages';
      const has = await run(py, ['-c', 'import playwright'], { env }, () => {});
      if (has !== 0) {
        say('installing playwright ...');
        const code = await run(py, ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', path.join(aiStudioEngineDir(), 'requirements.txt')], { env }, say);
        if (code !== 0) { fail(`installing the requirements failed (exit ${code}). Is PyPI reachable from this PC?`); return; }
      }

      job.phase = 'browser';
      {
        const code = await run(py, ['-m', 'playwright', 'install', 'chromium'], { env }, say);
        if (code !== 0) { fail(`downloading the browser failed (exit ${code}). Is the Playwright download host reachable from this PC?`); return; }
      }

      job.phase = 'login';
      {
        const code = await run(py, [aiStudioEngineScript(), '--login'], { cwd: aiStudioEngineDir(), env }, say);
        if (code !== 0) { fail(`the log-in window ended with an error (exit ${code}).`); return; }
      }
      // "done" means the window was closed. Whether the person actually signed
      // in is not something this job saw — the next turn finds out.
      job.phase = 'done';
    } catch (e: any) {
      fail(String(e?.message || e));
    } finally {
      if (release) { try { await release(); } catch { /* already gone */ } }
      forgetAiStudioReadiness();
    }
  })();

  return job;
}

/**
 * Delete the browser profile (= sign out of Google here). Nothing else: the
 * venv is not personal, and the two id caches carry the Drive account's
 * fingerprint and drop themselves when the account changes.
 */
export async function clearAiStudioProfile(dataDir: string, remove = false): Promise<{ ok: boolean; existed: boolean; error?: string }> {
  if (aiStudioSetupRunning(aiStudioSetupJob().phase)) {
    return { ok: false, existed: true, error: 'the log-in window is still open. Close it first.' };
  }
  let release: (() => Promise<void>) | null = null;
  try {
    release = await acquireAiStudioBrowser(dataDir, '(clearing the profile)', { maxWaitMs: 2000 });
  } catch {
    const who = await aiStudioBrowserHolder(dataDir);
    return { ok: false, existed: true, error: `the AI Studio browser is in use${who ? ` by ${who}` : ''}. Wait for that turn to finish.` };
  }
  try {
    // An older install may still have its profile in the old folder; bring it
    // over first so that "clear" clears the one that would otherwise be adopted
    // right back on the next turn.
    await stopAiStudioServer(dataDir);   // it holds the profile's files open
    await adoptLegacyAiStudioState(dataDir);
    const profile = aiStudioProfileDir(dataDir);
    const existed = await exists(profile);
    if (remove) { await removeStudioSlot(dataDir); return { ok: true, existed }; }
    if (existed) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    if (await exists(profile)) return { ok: false, existed, error: 'some profile files are still in use and could not be deleted.' };
    return { ok: true, existed };
  } catch (e: any) {
    return { ok: false, existed: true, error: String(e?.message || e) };
  } finally {
    if (release) { try { await release(); } catch { /* already gone */ } }
    forgetAiStudioReadiness();
  }
}
