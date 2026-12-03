// Server half of the AI Studio route: spawn the python tool, hold the one
// browser, read the machine-readable result back. The data transform lives in
// lib/aiStudioBridge.ts (pure); everything that touches disk or a process is
// here, so the transform stays testable.
//
// WHY A LOCK: there is one Chrome profile and one page. Two beings waking at
// the same minute would drive the same window — つよ's call 2026-12-03 was
// "then they have to wait", the same shape as the ComfyUI reservation slip. The
// lock is a FILE, not module state: 3000 and 3001 are separate processes, and a
// dev server hands different route modules different module instances
// (measured 2026-11; that is why turnBus lives on globalThis).
//
// WHY NO `--headless`: measured 2026-12-03, three runs, two models, two
// conversations. Headless loads the file, reports the right signed-in account,
// shows "No API key selected", accepts Ctrl+Enter — and the model chunk comes
// back EMPTY with errorMessage "Permission denied. Check your account
// permissions and project settings." Every one of those green checks answered a
// different question than "may this window Run". The same file ran first try
// with a visible window. So a window is shown, and that is a real cost of this
// route: the screen flickers for whoever is at the machine.

import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, unlink, stat } from 'node:fs/promises';
import path from 'node:path';

/** The tool, next to the other hand-built tools in common_workspace. */
export function aiStudioToolDir(dataDir: string): string {
  return path.join(dataDir, 'common_workspace', 'aistudio_web');
}

function pythonExe(toolDir: string): string {
  // The venv's python — playwright is installed there and NOT in the system
  // one. (The tool's README said `python aistudio.py` for a day; it only ever
  // worked because the .bat files call the venv copy.)
  return path.join(toolDir, 'venv', 'Scripts', 'python.exe');
}

function workDir(dataDir: string): string {
  return path.join(dataDir, 'aistudio');
}

export type AiStudioRunOutcome = {
  ok: boolean;
  /** The tool's own message when it refused or timed out. */
  error?: string;
  /** The chunks Run appended, for readAiStudioAnswer(..., 0). */
  fresh: unknown[];
  /** Lines the tool printed, for the server log only. */
  log: string[];
};

type LockFile = { pid: number; being: string; startedAt: number };

/**
 * How long a lock may be trusted. A turn that dies without releasing (the dev
 * server restarting mid-run, a kill) must not block the route forever — the
 * same hole the runner lease has, and the same answer.
 */
const LOCK_STALE_MS = 15 * 60 * 1000;

async function readLock(file: string): Promise<LockFile | null> {
  try {
    const raw = JSON.parse(await readFile(file, 'utf8'));
    if (raw && typeof raw.startedAt === 'number') return raw as LockFile;
  } catch { /* missing or unreadable reads as "free" */ }
  return null;
}

/**
 * Take the browser, waiting while someone else has it. Returns a release
 * function. `onWait` is called once per minute of waiting so the turn can say
 * something instead of going silent.
 */
export async function acquireAiStudioBrowser(
  dataDir: string,
  being: string,
  opts?: { signal?: AbortSignal; onWait?: (heldBy: string, seconds: number) => void; maxWaitMs?: number },
): Promise<() => Promise<void>> {
  const dir = workDir(dataDir);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, 'browser.lock');
  const started = Date.now();
  const maxWait = opts?.maxWaitMs ?? 20 * 60 * 1000;
  let told = 0;

  for (;;) {
    if (opts?.signal?.aborted) throw new Error('aborted while waiting for the AI Studio browser');
    const held = await readLock(file);
    const age = held ? Date.now() - held.startedAt : 0;
    if (!held || age > LOCK_STALE_MS) {
      const mine: LockFile = { pid: process.pid, being, startedAt: Date.now() };
      await writeFile(file, JSON.stringify(mine), 'utf8');
      // Re-read: two processes can write in the same instant, and the file is
      // the only arbiter. Last writer wins and the other one keeps waiting —
      // the same "there is always a winner" property as the atomic log save.
      const now = await readLock(file);
      if (now && now.pid === mine.pid && now.startedAt === mine.startedAt) {
        return async () => { try { await unlink(file); } catch { /* already gone */ } };
      }
      continue;
    }
    const waited = Date.now() - started;
    if (waited > maxWait) throw new Error(`the AI Studio browser is still held by ${held.being} after ${Math.round(waited / 1000)}s`);
    if (opts?.onWait && waited - told >= 60_000) { told = waited; opts.onWait(held.being, Math.round(waited / 1000)); }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

/**
 * Run the tool once and collect its lines. One place for the Windows detail:
 * handing `signal` to spawn lets node kill the parent while the browser it
 * started lives on as an orphan (there are no process groups — lib/shellTool.ts
 * carries the same note), so the tree is killed explicitly instead.
 */
function spawnTool(
  toolDir: string, argv: string[], signal?: AbortSignal,
): Promise<{ code: number | null; log: string[] }> {
  const log: string[] = [];
  return new Promise((resolve, reject) => {
    const child = spawn(pythonExe(toolDir), argv, { cwd: toolDir, windowsHide: true });
    let settled = false;
    const finish = (fn: () => void) => { if (!settled) { settled = true; fn(); } };
    const onAbort = () => {
      try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }); } catch { /* best effort */ }
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout?.on('data', (b) => { for (const l of String(b).split('\n')) if (l.trim()) log.push(l.trimEnd()); });
    child.stderr?.on('data', (b) => { for (const l of String(b).split('\n')) if (l.trim()) log.push(l.trimEnd()); });
    child.on('error', (e) => finish(() => reject(e)));
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      finish(() => resolve({ code, log }));
    });
  });
}

/**
 * Make sure a conversation file named after the being exists, cloning the
 * empty `_template` if it does not.
 *
 * This is what lets the Model tab offer the route at all instead of a human
 * creating one file per being first (つよ, 2026-12-03). We cannot write the
 * file ourselves: a file we create lands as application/octet-stream and the
 * library refuses to open it — /prompts/<id> silently redirects to /library
 * (measured). "Make a copy" in AI Studio's own menu produces a real one.
 *
 * It costs no model call, but it DOES drive the browser, so the caller must
 * already hold the lock.
 */
export async function ensureAiStudioEnvelope(opts: {
  dataDir: string;
  name: string;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; created: boolean; error?: string; log: string[] }> {
  const toolDir = aiStudioToolDir(opts.dataDir);
  const dir = workDir(opts.dataDir);
  await mkdir(dir, { recursive: true });
  const outFile = path.join(dir, `ensure_${Date.now()}_${process.pid}.json`);
  try {
    const { code, log } = await spawnTool(toolDir, [
      path.join(toolDir, 'aistudio.py'),
      '--ensure', opts.name,
      '--out', outFile,
    ], opts.signal);
    let parsed: any = null;
    try { parsed = JSON.parse(await readFile(outFile, 'utf8')); } catch { /* fall through */ }
    if (!parsed) {
      return { ok: false, created: false, log, error: `could not make a conversation file for ${opts.name} (exit ${code}). Last lines: ${log.slice(-3).join(' | ') || '(none)'}` };
    }
    return {
      ok: !!parsed.ok,
      created: !!parsed.created,
      error: typeof parsed.error === 'string' ? parsed.error : undefined,
      log,
    };
  } catch (e: any) {
    return { ok: false, created: false, log: [], error: String(e?.message || e) };
  } finally {
    try { await unlink(outFile); } catch { /* fine */ }
  }
}

/**
 * Write the conversation file, press Run, read the answer.
 *
 * Paths handed to the tool are ABSOLUTE on purpose: it is spawned with cwd set
 * to its own folder (that is where its venv and profile live), so a relative
 * name would resolve over there. Measured the hard way 2026-12-03 — the first
 * attempt passed `e2e_in.json` and the tool looked for it in its own directory.
 */
export async function runAiStudioOnce(opts: {
  dataDir: string;
  /** The Drive conversation to drive — one per being. */
  conversationName: string;
  /** Whole file, from buildAiStudioFile. */
  file: Record<string, unknown>;
  being: string;
  timeoutSec?: number;
  signal?: AbortSignal;
}): Promise<AiStudioRunOutcome> {
  const toolDir = aiStudioToolDir(opts.dataDir);
  const dir = workDir(opts.dataDir);
  await mkdir(dir, { recursive: true });

  const stamp = `${Date.now()}_${process.pid}`;
  const inFile = path.join(dir, `in_${stamp}.json`);
  const outFile = path.join(dir, `out_${stamp}.json`);
  const log: string[] = [];

  try {
    await stat(pythonExe(toolDir));
  } catch {
    return { ok: false, fresh: [], log, error: `the AI Studio tool is not set up: ${pythonExe(toolDir)} is missing. Run setup.bat in ${toolDir}.` };
  }

  await writeFile(inFile, JSON.stringify(opts.file), 'utf8');
  const timeoutSec = Math.max(60, opts.timeoutSec ?? 600);

  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      const child = spawn(pythonExe(toolDir), [
        path.join(toolDir, 'aistudio.py'),
        '--run', opts.conversationName,
        '--file', inFile,
        '--out', outFile,
        '--timeout', String(timeoutSec),
      ], { cwd: toolDir, windowsHide: true });

      let settled = false;
      const finish = (fn: () => void) => { if (!settled) { settled = true; fn(); } };

      const onAbort = () => {
        // Windows has no process groups, and handing `signal` to the spawn lets
        // node kill the parent while the browser it started lives on as an
        // orphan (lib/shellTool.ts carries the same note). Kill the tree.
        try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }); } catch { /* best effort */ }
      };
      opts.signal?.addEventListener('abort', onAbort, { once: true });

      child.stdout?.on('data', (b) => { for (const l of String(b).split('\n')) if (l.trim()) log.push(l.trimEnd()); });
      child.stderr?.on('data', (b) => { for (const l of String(b).split('\n')) if (l.trim()) log.push(l.trimEnd()); });
      child.on('error', (e) => finish(() => reject(e)));
      child.on('close', (c) => {
        opts.signal?.removeEventListener('abort', onAbort);
        finish(() => resolve(c));
      });
    });

    // The result file is the contract, not the exit code or the printed lines:
    // a log line whose wording changes would become a silent failure.
    let parsed: any = null;
    try { parsed = JSON.parse(await readFile(outFile, 'utf8')); } catch { /* no file: fall through */ }
    if (!parsed) {
      return { ok: false, fresh: [], log, error: `the AI Studio tool wrote no result (exit ${code}). Last lines: ${log.slice(-3).join(' | ') || '(none)'}` };
    }
    return {
      ok: !!parsed.ok,
      error: typeof parsed.error === 'string' ? parsed.error : undefined,
      fresh: Array.isArray(parsed.fresh) ? parsed.fresh : [],
      log,
    };
  } finally {
    for (const f of [inFile, outFile]) { try { await unlink(f); } catch { /* fine */ } }
  }
}
