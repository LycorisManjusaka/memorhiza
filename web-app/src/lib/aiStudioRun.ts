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
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, unlink, stat, rename, readdir, open as fsOpen } from 'node:fs/promises';
import path from 'node:path';
import { aiStudioLiveFileName, parseAiStudioLiveSession, type AiStudioLiveSession } from './aiStudioLive';
import { parseProgressLine } from './attachProgress';

/**
 * "The engine is 3 files into 27." Reported while a command runs, for the
 * loading row; nothing durable depends on it, so a throw here is swallowed.
 */
export type EngineProgress = (p: { what: string; done: number; total: number }) => void;

// ENGINE and STATE are two folders (2026-12-05, 津代).
//
// Until then the python tool, its venv and the signed-in browser profile all
// sat in local_data/common_workspace/aistudio_web, outside the repository. So
// every fix to the tool had to be carried by hand to each house, and carried
// AROUND the profile — トカゲくん did that for パイロット家 four times in two
// days, with an ordering rule each time ("copy the tool first, then UPDATE").
//
//   engine  web-app/tools/aistudio_web   in the repository; UPDATE.bat brings it
//   state   local_data/aistudio_web      profile (a Google login), venv, id caches
//
// Nothing in the engine folder belongs to a person, and nothing in the state
// folder is touched by an update.

/** The python engine, shipped with the source. cwd is web-app (as for DATA_DIR). */
export function aiStudioEngineDir(): string {
  return path.join(process.cwd(), 'tools', 'aistudio_web');
}

export function aiStudioEngineScript(): string {
  return path.join(aiStudioEngineDir(), 'aistudio.py');
}

/** Everything that belongs to this install: profile, venv, Drive-id caches. */
export function aiStudioStateDir(dataDir: string): string {
  return path.join(dataDir, 'aistudio_web');
}

/** Where all of it lived until 2026-12-05. Read only by the adoption below. */
export function aiStudioLegacyDir(dataDir: string): string {
  return path.join(dataDir, 'common_workspace', 'aistudio_web');
}

export function aiStudioPython(dataDir: string): string {
  // The venv's python — playwright is installed there and NOT in the system
  // one.
  return path.join(aiStudioStateDir(dataDir), 'venv', 'Scripts', 'python.exe');
}

export function aiStudioProfileDir(dataDir: string): string {
  return path.join(aiStudioStateDir(dataDir), 'profile');
}

/**
 * The environment the engine is spawned with. AISTUDIO_STATE_DIR is how it
 * learns where the profile is; without it the engine falls back to its own
 * folder and would start a fresh, signed-out profile inside the repository.
 */
export function aiStudioSpawnEnv(dataDir: string): NodeJS.ProcessEnv {
  return { ...process.env, AISTUDIO_STATE_DIR: aiStudioStateDir(dataDir), PYTHONIOENCODING: 'utf-8' };
}

/**
 * Is this server running where a browser window could be shown at all?
 *
 * 2026-12-06: パイロット家 is now started at boot by a scheduled task that runs
 * as her with nobody logged on, i.e. in Windows session 0. The log-in button
 * there did nothing visible for 15 minutes and then reported success — because
 * `--login` opens a window and waits for a human to CLOSE it
 * (page.wait_for_event("close", timeout=15min)), and a window on session 0's
 * isolated desktop is invisible to every logged-on account. Nobody can close
 * what nobody can see.
 *
 * NOT GUESSED FROM THE PROCESS: SESSIONNAME is "Console" in an interactive
 * session (measured here) but what it holds in session 0 is something I have no
 * way to measure from an interactive one, and a guard built on an unmeasured
 * assumption would refuse the button for people who could use it. So the
 * launcher that KNOWS — start_pilot_house.ps1 reads its own session id and
 * writes it to its log — passes the fact down in the environment. The thing
 * that knows tells the thing that needs to know.
 *
 * Read at server start like every env var, which is correct here: a server
 * cannot move between sessions while it runs.
 */
export function aiStudioNoDesktop(env: Record<string, string | undefined> = process.env): boolean {
  const v = String(env.MEMORHIZA_NO_DESKTOP ?? '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}

/** The two .bat files written next to the profile, and their contents. */
export const AISTUDIO_LOGIN_BAT = 'aistudio_login.bat';
export const AISTUDIO_RESET_BAT = 'aistudio_reset.bat';

/**
 * The hand-run equivalents of the two buttons (2026-12-06, トカゲくん).
 *
 * WHY THEY EXIST: the buttons live in a server, and the one install that most
 * needs them is a server with no desktop. These run from the desktop of
 * whoever owns the profile, with the server down if need be.
 *
 * WHY GENERATED AND NOT SHIPPED: they hold three absolute paths of THIS
 * install, and the engine moved folders once already (2026-12-05) — a shipped
 * .bat would have been a signpost pointing at where the engine used to be.
 * ensureAiStudioLauncherBats rewrites them whenever the contents would differ,
 * so they follow the engine. Pure so the contents can be fixed by a test.
 *
 * `set /p` with default N is deliberate: a being running this from a tool gets
 * EOF, which keeps the default and deletes nothing (the UPDATE.bat property).
 */
export function aiStudioLauncherBats(paths: {
  python: string; script: string; engineDir: string; stateDir: string; profileDir: string;
}): { login: string; reset: string } {
  // ⚠ WHICH install wrote this is part of the file, because on this machine
  // 3000 and 3001 share one local_data through a junction: whichever server
  // last ran its readiness probe owns these two files, and its engine path is
  // the one here. Both are the same code on main, and --login only touches the
  // profile through AISTUDIO_STATE_DIR, so either works — but a path reading
  // "memorhiza-test" with no explanation is a signpost claiming the house's
  // engine lives in the test tree. Naming the writer says what it actually is.
  const head = [
    '@echo off',
    'REM ---------------------------------------------------------------',
    'REM  Written by Memorhiza. Do not edit: it is rewritten whenever the',
    'REM  paths below change. Same thing as the button in',
    'REM  Preferences -> API Keys -> Google AI Studio.',
    `REM  Written by the install at ${paths.engineDir.replace(/[\\/]web-app[\\/]tools[\\/]aistudio_web$/i, '')}`,
    'REM  (installs that share one local_data share this file: the last one to',
    'REM   look at its settings window wins. They run the same engine.)',
    'REM ---------------------------------------------------------------',
  ].join('\r\n');
  const login = [
    head,
    'setlocal',
    'REM The state paths come from where this file is, not from a literal: this',
    'REM file lives IN the state folder. It survives the folder being moved or',
    'REM renamed, and it works when the path holds non-ASCII characters - cmd',
    'REM reads a .bat in the console codepage, so a literal path written as',
    'REM UTF-8 would arrive as mojibake and "not found".',
    'set "STATE=%~dp0"',
    'set "AISTUDIO_STATE_DIR=%STATE:~0,-1%"',
    'set "PY=%~dp0venv\\Scripts\\python.exe"',
    'set "PYTHONIOENCODING=utf-8"',
    'if not exist "%PY%" (',
    '  echo This PC is not set up yet: no Python environment.',
    '  echo Press the log-in button once in Preferences -^> API Keys, from a Memorhiza that has a desktop.',
    '  pause',
    '  exit /b 1',
    ')',
    'echo Opening a browser window. Sign in to Google, then CLOSE the window.',
    `cd /d "${paths.engineDir}"`,
    `"%PY%" "${paths.script}" --login`,
    'echo.',
    'echo Window closed. Whether the sign-in succeeded shows on the next turn.',
    'pause',
    '',
  ].join('\r\n');
  const reset = [
    head,
    'setlocal',
    'REM Derived from where this file is (see aistudio_login.bat).',
    'set "PROFILE=%~dp0profile"',
    'echo This deletes the AI Studio browser profile = signs out of Google here.',
    'echo   %PROFILE%',
    'echo Close any AI Studio browser window first, and make sure no turn is using this route.',
    'echo.',
    'set "ANS=N"',
    'set /p "ANS=Delete it? [y/N] "',
    'if /i not "%ANS%"=="y" (',
    '  echo Nothing was deleted.',
    '  pause',
    '  exit /b 0',
    ')',
    'if exist "%PROFILE%" rmdir /s /q "%PROFILE%"',
    'if exist "%PROFILE%" (',
    '  echo FAILED: some files are still in use. Close the browser and the servers, then run this again.',
    ') else (',
    '  echo Deleted. Run aistudio_login.bat to sign in again.',
    ')',
    'pause',
    '',
  ].join('\r\n');
  return { login, reset };
}

/**
 * Write the two .bat files if they are missing or stale. Never throws: it is
 * called from a read path (the readiness probe), and a folder that cannot be
 * written must not take the route off the screen.
 */
export async function ensureAiStudioLauncherBats(dataDir: string): Promise<void> {
  try {
    const state = aiStudioStateDir(dataDir);
    const want = aiStudioLauncherBats({
      python: aiStudioPython(dataDir),
      script: aiStudioEngineScript(),
      engineDir: aiStudioEngineDir(),
      stateDir: state,
      profileDir: aiStudioProfileDir(dataDir),
    });
    await mkdir(state, { recursive: true });
    for (const [name, body] of [[AISTUDIO_LOGIN_BAT, want.login], [AISTUDIO_RESET_BAT, want.reset]] as const) {
      const file = path.join(state, name);
      let current: string | null = null;
      try { current = await readFile(file, 'utf-8'); } catch { /* missing */ }
      if (current !== body) await writeFile(file, body, 'utf-8');
    }
  } catch { /* a convenience; the buttons are the primary route */ }
}

async function exists(p: string): Promise<boolean> {
  try { await stat(p); return true; } catch { return false; }
}

/** The names that make up the state, in the order they are moved. */
export const AISTUDIO_STATE_ENTRIES = ['profile', 'venv', 'ids.json', 'attach_ids.json'] as const;

/**
 * Move an install's state from the old shared folder to the new one, once.
 *
 * A MOVE, not a copy: two copies of one signed-in profile are two browsers
 * presenting the same Google cookie, and the one time that happened here
 * (2026-12-03, a being's own profile copied into the tool) the other browser
 * was signed out. rename() inside one volume is also instant for a 190 MB
 * profile and a 130 MB venv.
 *
 * Each entry moves only if the new place does not have it, so running this
 * twice, or after a half-finished move, does no harm. An entry that is in use
 * (a browser open on the profile, a python running from the venv) refuses the
 * rename on Windows; that is reported and left for the next call rather than
 * forced. The caller must not hold a browser on the legacy profile.
 *
 * ⚠ 3000 and 3001 here share one local_data. Whichever server runs this first
 * moves the state for both, and a server still on the old code then finds its
 * tool folder without a venv until it is updated.
 */
export async function adoptLegacyAiStudioState(dataDir: string): Promise<{ moved: string[]; failed: string[] }> {
  const legacy = aiStudioLegacyDir(dataDir);
  const state = aiStudioStateDir(dataDir);
  const moved: string[] = [];
  const failed: string[] = [];
  if (!(await exists(legacy))) return { moved, failed };
  for (const name of AISTUDIO_STATE_ENTRIES) {
    const from = path.join(legacy, name);
    const to = path.join(state, name);
    if (!(await exists(from)) || (await exists(to))) continue;
    try {
      await mkdir(state, { recursive: true });
      await rename(from, to);
      moved.push(name);
    } catch {
      failed.push(name);
    }
  }
  return { moved, failed };
}

function workDir(dataDir: string): string {
  return path.join(dataDir, 'aistudio');
}

/**
 * How long one turn may take to answer. Both paths (`--run`, `--append`).
 *
 * RAISED 600 → 1800 on 2026-12-12 (ふわふわ). She sent 先輩 271 of the
 * 魅魔ものがたり illustrations; the page was generating and she could read the
 * answer on screen when the 600 s limit cut it off, and nothing was kept
 * ("何も残っていません"). Her estimate was that two more minutes would have
 * been enough.
 *
 * WHY A BIGGER CEILING IS CHEAP, and not just hopeful: the ceiling is not what
 * catches a dead turn. Those are caught in ~2 minutes whatever this says —
 * `--append` fails when the page stopped generating 120 s ago with no answer in
 * the Drive file, and `--run` got the same guard in the same commit (it only
 * had the file-size watch, so a turn that never produced a byte used to wait
 * out the whole limit). What a longer ceiling extends is the case where the
 * page is genuinely still working, which is the one we do not want to cut.
 *
 * So the 30 minutes only ever binds a page that reports "running" forever. The
 * stop button still reaches it (`_stop_asked` in the engine), and this route
 * spends no money either way.
 *
 * NOT a setting: nobody asked for a knob, and the person most likely to meet
 * this limit is the one least able to find one (つよ, 2026-12-08, on the
 * hand-written key this panel replaced — 「向こうにとって複雑すぎるわ」).
 */
const ANSWER_WAIT_SEC = 1800;

/**
 * Put one turn's attachments on disk so the tool can hand them to Drive.
 *
 * WHY DISK AT ALL: an AI Studio attachment is a reference to a Drive file id,
 * never inline base64, and an id only exists for a file that lives in the
 * account's Drive folder. So the bytes have to become a file before they can
 * become an id. Memorhiza holds them as base64 in memory.
 *
 * The sha256 goes along because the tool caches ids by content: the whole
 * conversation is rebuilt every turn, so every past attachment is offered
 * again every turn, and after the first time none of them is uploaded or even
 * hashed again. The staged copies are deleted by the returned cleanup.
 *
 * Deliberately NOT optimised further: the bytes are written every turn even
 * when the tool will answer from its cache. Skipping that would mean asking the
 * tool what it already knows before building the file — a second round trip
 * whose answer could be stale by the time it is used.
 */
export async function stageAiStudioMedia(
  dataDir: string,
  media: readonly { mimeType?: string; base64Data?: string; name?: string }[],
  signal?: AbortSignal,
): Promise<{ staged: { path: string; mimeType: string; name: string; sha256: string }[]; cleanup: () => Promise<void> }> {
  const dir = path.join(workDir(dataDir), 'media');
  const staged: { path: string; mimeType: string; name: string; sha256: string }[] = [];
  const written: string[] = [];
  // The stop button has to reach HERE. The route rebuilds the whole conversation
  // every turn, so this runs once per message and writes every attachment the
  // conversation has ever carried, and nothing in here looked at the signal, so
  // Stop did nothing and the only way out was killing Memorhiza (ふわふわ,
  // 2026-12-13). Checked at entry as well as per file: a message with no media
  // writes nothing, and the entry check is what makes the caller's loop over
  // hundreds of them responsive.
  //
  // ⚠ RETRACTED 2026-12-16 — the sentence that stood here said "with full-size
  // images that is minutes of pure byte-copying". MEASURED that day: one 800 KB
  // attachment costs 1.13 ms (0.17 decode + 0.35 sha + 0.60 write), so 272 of
  // them cost 0.3 s and even full-size ones are seconds, not minutes. The
  // minutes are ALL in the engine, where one file waits on Drive for an id
  // (resolve_attachment step 3, up to `wait` seconds each). The stop check here
  // is still right and still needed — it was the second of the two stop points
  // fixed that day — but it is not where the time goes, and a reader sizing up
  // "the attachment stage is slow" would have started in the wrong file.
  const undo = async () => { for (const f of written) { try { await unlink(f); } catch { /* fine */ } } };
  const stopIfAsked = async () => {
    if (!signal?.aborted) return;
    // Undo this call's own files before throwing: the caller only gets a
    // cleanup handle for a call that returned, so nothing else would delete them.
    await undo();
    throw new Error('stopped while staging attachments for the Google AI Studio route');
  };
  await stopIfAsked();
  // mkdir only when there is a byte to write. It used to run before the loop,
  // so EVERY turn on this route left an empty local_data/aistudio/media behind,
  // including the overwhelming majority that carry no attachment at all — the
  // cleanup below deletes the files it wrote and never the folder, so the folder
  // came back the moment it was deleted (reported 2026-12-06, トカゲくん).
  let made = false;
  for (const m of media) {
    await stopIfAsked();
    if (!m || typeof m.base64Data !== 'string' || !m.base64Data) continue;
    let buf: Buffer;
    try { buf = Buffer.from(m.base64Data, 'base64'); } catch { continue; }
    if (!buf.length) continue;
    if (!made) { await mkdir(dir, { recursive: true }); made = true; }
    const sha = createHash('sha256').update(buf).digest('hex');
    // Name it after the content, keeping the original extension: Drive decides
    // the MIME from the extension, and a content-addressed name means two turns
    // that stage the same file land on the same path instead of racing.
    const ext = path.extname(String(m.name || '')) || extFor(m.mimeType);
    const file = path.join(dir, `${sha.slice(0, 16)}${ext}`);
    await writeFile(file, buf);
    written.push(file);
    staged.push({ path: file, mimeType: String(m.mimeType || ''), name: String(m.name || path.basename(file)), sha256: sha });
  }
  return { staged, cleanup: undo };
}

/** Last resort when an attachment arrived with no filename. */
function extFor(mime?: string): string {
  const m = String(mime || '').toLowerCase();
  if (m === 'image/png') return '.png';
  if (m === 'image/jpeg' || m === 'image/jpg') return '.jpg';
  if (m === 'image/webp') return '.webp';
  if (m === 'image/gif') return '.gif';
  if (m === 'audio/mpeg' || m === 'audio/mp3') return '.mp3';
  if (m === 'audio/wav' || m === 'audio/x-wav') return '.wav';
  if (m === 'audio/ogg') return '.ogg';
  if (m === 'audio/flac') return '.flac';
  if (m === 'video/mp4') return '.mp4';
  if (m === 'video/webm') return '.webm';
  if (m === 'application/pdf') return '.pdf';
  return '.bin';
}

/**
 * The screen-read wall, straight off the engine's result file.
 *
 * One reader for all three assembly sites below: a wall that only travels on
 * SOME of them is the shape this route has paid for three times (an instrument
 * wired to one failure exit while the turn came through another). The engine
 * attaches it from inside `_result_write`, so every exit it has carries it;
 * this makes every exit on THIS side carry it too.
 */
function wallOf(parsed: any): string[] | undefined {
  const w = parsed?.wall;
  if (!Array.isArray(w) || !w.length) return undefined;
  const out = w.filter((x: unknown): x is string => typeof x === 'string' && x.trim() !== '');
  return out.length ? out : undefined;
}

export type AiStudioRunOutcome = {
  ok: boolean;
  /** The tool's own message when it refused or timed out. */
  error?: string;
  /**
   * What Google's own controls were showing when nothing could be read — the
   * wall that reached the SCREEN and never reached the envelope. Only matches
   * the engine could place inside `.model-error` or `ms-upgrade-options-callout`
   * arrive here; a page-wide phrase count never does. Read with
   * aiStudioScreenWall().
   */
  wall?: string[];
  internalError?: boolean;
  /** The chunks Run appended, for readAiStudioAnswer(..., 0). */
  fresh: unknown[];
  /** Lines the tool printed, for the server log only. */
  log: string[];
  /**
   * Attachments Drive never gave an id for. The turn still ran — the tool put a
   * plain note in place of each one — so this is reported to the conversation
   * rather than failing it: a file that quietly did not arrive would read as a
   * file that arrived and said nothing.
   */
  attachFailed: { name: string; error: string }[];
};

export type LockFile = { pid: number; being: string; startedAt: number };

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
 * Is this lock free to take? Separated from the file read so it can be tested
 * without a real process: `isAlive` is `pidAlive` in the one real caller.
 *
 * TWO ways free, and the second one is the point. The timer alone made a holder
 * that DIED hold the browser for a further 15 minutes, and the being that waited
 * was usually the same one that had died — so the screen said, truthfully and
 * uselessly, "カナ is using the browser" to カナ (ふわふわ, 2026-12-13: a turn was
 * stopped, Memorhiza was restarted, and the next turn sat for 542 seconds behind
 * its own corpse). A lock whose process is gone has no one left to release it.
 *
 * pid REUSE is the residual hole: Windows recycles pids, so a dead holder whose
 * number now belongs to some unrelated live process reads as held — and then the
 * timer, still here, frees it. Worse than the truth, never worse than before.
 *
 * A lock with no usable pid falls back to the timer rather than reading as free:
 * if the format ever changes, the failure should be a slow lock, not no lock.
 */
export function aiStudioLockIsFree(
  held: LockFile | null,
  nowMs: number,
  isAlive: (pid: number) => boolean,
): boolean {
  if (!held) return true;
  if (nowMs - held.startedAt > LOCK_STALE_MS) return true;
  const pid = (held as any).pid;
  if (typeof pid !== 'number' || !Number.isFinite(pid) || pid <= 0) return false;
  return !isAlive(pid);
}

/** Who holds the browser right now, or null. Free locks read as nobody. */
export async function aiStudioBrowserHolder(dataDir: string): Promise<string | null> {
  const held = await readLock(path.join(workDir(dataDir), 'browser.lock'));
  if (!held || aiStudioLockIsFree(held, Date.now(), pidAlive)) return null;
  return held.being || '?';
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
    if (!held || aiStudioLockIsFree(held, Date.now(), pidAlive)) {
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
 * Run the tool once, in its own process, and collect its lines. One place for
 * the Windows detail: handing `signal` to spawn lets node kill the parent while
 * the browser it started lives on as an orphan (there are no process groups —
 * lib/shellTool.ts carries the same note), so the tree is killed explicitly.
 */
function spawnTool(
  dataDir: string, argv: string[], signal?: AbortSignal, onProgress?: EngineProgress,
): Promise<{ code: number | null; log: string[] }> {
  const log: string[] = [];
  return new Promise((resolve, reject) => {
    const child = spawn(aiStudioPython(dataDir), [aiStudioEngineScript(), ...argv], { cwd: aiStudioEngineDir(), env: aiStudioSpawnEnv(dataDir), windowsHide: true });
    let settled = false;
    const finish = (fn: () => void) => { if (!settled) { settled = true; fn(); } };
    const onAbort = () => {
      try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }); } catch { /* best effort */ }
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout?.on('data', (b) => { for (const l of String(b).split('\n')) if (l.trim()) {
      // `[progress] attach 3/27` goes to the caller's row, NOT into the log:
      // 272 attachments would be 272 lines the route prints to its console.
      const p = parseProgressLine(l);
      if (p) { try { onProgress?.(p); } catch { /* a counter never fails a turn */ } continue; }
      log.push(l.trimEnd());
    } });
    child.stderr?.on('data', (b) => { for (const l of String(b).split('\n')) if (l.trim()) log.push(l.trimEnd()); });
    child.on('error', (e) => finish(() => reject(e)));
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      finish(() => resolve({ code, log }));
    });
  });
}

// ── the long-lived engine (`aistudio.py --serve`) ───────────────────────────
//
// A live session (lib/aiStudioLive.ts) needs the browser to outlive the turn,
// so one engine process holds it and takes commands as files. While it is
// alive NOTHING else may launch Chromium on the profile — a second launch on a
// profile in use fails — so every engine command goes through runEngine(),
// which hands it to the server when there is one and spawns otherwise.
//
// The browser LOCK is unchanged and still taken per turn: it now serialises
// requests to the one server instead of launches of the one browser.

function serveDir(dataDir: string): string {
  return path.join(workDir(dataDir), 'serve');
}

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === 'EPERM'; }
}

/** The running engine server, or null. A server.json whose pid is dead reads as none. */
export async function aiStudioServer(dataDir: string): Promise<{ pid: number; startedAt?: number } | null> {
  try {
    const raw = JSON.parse(await readFile(path.join(serveDir(dataDir), 'server.json'), 'utf8'));
    if (raw && typeof raw.pid === 'number' && pidAlive(raw.pid)) {
      return { pid: raw.pid, startedAt: typeof raw.startedAt === 'number' ? raw.startedAt : undefined };
    }
  } catch { /* none */ }
  return null;
}

/**
 * Is a running server holding engine code that UPDATE.bat has since replaced?
 *
 * A python process keeps the source it read at import. So `UPDATE.bat` reaches
 * the DISK and not the process, and the next turn runs the old engine with no
 * sign of it anywhere: the log looks normal, the fix simply is not there.
 *
 * Measured 2026-12-18. The 12:21 Send fix landed on disk at 12:23; the server
 * had been up since 10:00:21 and the 12:29 turn died in exactly the place the
 * fix repairs, naming the OLD candidate. Four beings ran on that stale code.
 *
 * ⚠ The standing instruction I had been handing つよ and トカゲくん every day
 * with such a change — "wait a minute after UPDATE and the engine reloads" —
 * was FALSE. It rests on the 60 s idle exit, and that exit requires the server
 * to hold no tab; function calling keeps a tab past the turn, and nothing
 * closes another being's tab, so one completed tool turn pins the server for up
 * to SERVE_IDLE_SEC (3 h). True when written, false once tabs were kept.
 *
 * Unknown reads as NOT stale: an old server.json without `startedAt` is no
 * reason to shut a browser that may be holding someone's live session.
 */
export function aiStudioServerIsStale(startedAt: number | undefined, engineMtimeMs: number | undefined): boolean {
  if (typeof startedAt !== 'number' || typeof engineMtimeMs !== 'number') return false;
  if (!Number.isFinite(startedAt) || !Number.isFinite(engineMtimeMs)) return false;
  return engineMtimeMs > startedAt;
}

/** mtime of the engine script in ms, or undefined when it cannot be read. */
async function aiStudioEngineMtime(): Promise<number | undefined> {
  try { return (await stat(aiStudioEngineScript())).mtimeMs; } catch { return undefined; }
}

/**
 * Ask a running server to exit and wait for it to go. The caller holds the
 * browser lock, so no command is in flight; `quit` is the documented way out
 * (`cmd_serve`) and it closes the browser with it. Two Chromium launches on one
 * profile fail, so the spawn that follows must not start until the pid is gone.
 */
async function quitAiStudioServer(dataDir: string, pid: number): Promise<boolean> {
  const dir = serveDir(dataDir);
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'quit'), '');
  } catch { return false; }
  const t0 = Date.now();
  while (Date.now() - t0 < 20_000) {
    if (!pidAlive(pid)) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

/** Start the server if it is not running. The caller holds the browser lock. */
export async function startAiStudioServer(dataDir: string): Promise<{ ok: boolean; error?: string }> {
  const running = await aiStudioServer(dataDir);
  if (running) {
    if (!aiStudioServerIsStale(running.startedAt, await aiStudioEngineMtime())) return { ok: true };
    // Said out loud: a browser window disappearing for whoever is at the
    // machine should have a line that explains it.
    console.warn(`[aistudio] the running engine (pid ${running.pid}) predates the engine file — restarting it`);
    if (!(await quitAiStudioServer(dataDir, running.pid))) {
      // It would not go. Keep the old code rather than race a second Chromium
      // onto the one profile: a stale engine still runs turns.
      console.warn('[aistudio] it did not exit; keeping the running one');
      return { ok: true };
    }
  }
  const dir = serveDir(dataDir);
  await mkdir(dir, { recursive: true });
  try { await unlink(path.join(dir, 'server.json')); } catch { /* fine */ }
  try { await unlink(path.join(dir, 'quit')); } catch { /* fine */ }
  let logFd: Awaited<ReturnType<typeof fsOpen>> | null = null;
  try {
    logFd = await fsOpen(path.join(dir, 'server.log'), 'w');
    const child = spawn(aiStudioPython(dataDir), [aiStudioEngineScript(), '--serve', dir], {
      cwd: aiStudioEngineDir(), env: aiStudioSpawnEnv(dataDir), windowsHide: true,
      stdio: ['ignore', logFd.fd, logFd.fd],
    });
    child.on('error', () => { /* reported below as "did not come up" */ });
    child.unref();
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) };
  } finally {
    try { await logFd?.close(); } catch { /* fine */ }
  }
  const t0 = Date.now();
  while (Date.now() - t0 < 45_000) {
    if (await aiStudioServer(dataDir)) return { ok: true };
    await new Promise((r) => setTimeout(r, 300));
  }
  let tail = '';
  try { tail = (await readFile(path.join(dir, 'server.log'), 'utf8')).split('\n').filter(Boolean).slice(-3).join(' | '); } catch { /* none */ }
  return { ok: false, error: `the AI Studio browser did not come up in 45s. ${tail}`.trim() };
}

/** Ask the server to close everything and exit; wait until it is gone. */
export async function stopAiStudioServer(dataDir: string): Promise<void> {
  const srv = await aiStudioServer(dataDir);
  const dir = serveDir(dataDir);
  // Every session record goes with it: a record that outlives its tab would
  // only cost one refused append, but there is no reason to leave it.
  const live = path.join(workDir(dataDir), 'live');
  try { for (const f of await readdir(live)) { try { await unlink(path.join(live, f)); } catch { /* fine */ } } } catch { /* no sessions */ }
  if (!srv) return;
  try { await writeFile(path.join(dir, 'quit'), '', 'utf8'); } catch { /* fine */ }
  const t0 = Date.now();
  while (Date.now() - t0 < 20_000 && pidAlive(srv.pid)) await new Promise((r) => setTimeout(r, 300));
  if (pidAlive(srv.pid)) {
    try { spawn('taskkill', ['/PID', String(srv.pid), '/T', '/F'], { windowsHide: true }); } catch { /* best effort */ }
    await new Promise((r) => setTimeout(r, 1500));
  }
}

let reqCounter = 0;

/**
 * Run one engine command: through the server when one is alive, in its own
 * process otherwise. Same result either way — the command's own --out file is
 * the contract; this only says "it is over" and returns the printed lines.
 *
 * A server that dies while it holds the request REJECTS. It is not retried in
 * a fresh process: the message may already have been sent, and sending it
 * twice is worse than saying so.
 */
export async function runEngine(
  dataDir: string, argv: string[], signal?: AbortSignal, onProgress?: EngineProgress,
): Promise<{ code: number | null; log: string[] }> {
  const srv = await aiStudioServer(dataDir);
  if (!srv) return spawnTool(dataDir, argv, signal, onProgress);
  const dir = serveDir(dataDir);
  const rid = `${Date.now()}_${process.pid}_${++reqCounter}`;
  const reqFile = path.join(dir, `req_${rid}.json`);
  const resFile = path.join(dir, `res_${rid}.json`);
  // The server writes its counter here; this loop is already awake every 200 ms
  // for the result, so reading it costs one stat per tick and needs no second
  // channel. The engine's own stdout is NOT readable from here — it goes to
  // server.log, which is why the one-shot path above reads lines and this one
  // reads a file.
  const progFile = path.join(dir, `prog_${rid}.json`);
  let lastProgress = '';
  await writeFile(`${reqFile}.tmp`, JSON.stringify({ argv }), 'utf8');
  await rename(`${reqFile}.tmp`, reqFile);
  let stopSent = false;
  for (;;) {
    try {
      const res = JSON.parse(await readFile(resFile, 'utf8'));
      try { await unlink(resFile); } catch { /* fine */ }
      return { code: typeof res?.exit === 'number' ? res.exit : 1, log: Array.isArray(res?.log) ? res.log.map(String) : [] };
    } catch { /* not there yet */ }
    if (signal?.aborted && !stopSent) {
      stopSent = true;
      try { await writeFile(path.join(dir, `stop_${rid}`), '', 'utf8'); } catch { /* fine */ }
    }
    if (onProgress) {
      try {
        const raw = await readFile(progFile, 'utf8');
        // Only on change: the row would otherwise be re-sent five times a
        // second for the whole minute one attachment can spend inside Drive.
        if (raw !== lastProgress) {
          lastProgress = raw;
          const p = JSON.parse(raw);
          if (p && Number.isFinite(p.done) && Number.isFinite(p.total)) {
            onProgress({ what: String(p.what || 'attach'), done: Number(p.done), total: Number(p.total) });
          }
        }
      } catch { /* not there yet, or half-written — the next tick re-reads it */ }
    }
    if (!pidAlive(srv.pid)) {
      // Gone. If it never picked the request up, nothing was sent and a fresh
      // process is safe; if it did, it is not.
      if (await exists(reqFile)) {
        try { await unlink(reqFile); } catch { /* fine */ }
        return spawnTool(dataDir, argv, signal);
      }
      throw new Error('the AI Studio browser process ended in the middle of this turn');
    }
    await new Promise((r) => setTimeout(r, 200));
  }
}

// ── live-session records (lib/aiStudioLive.ts decides, this stores) ─────────

function liveFile(dataDir: string, being: string): string {
  return path.join(workDir(dataDir), 'live', aiStudioLiveFileName(being));
}

export async function readAiStudioLiveSession(dataDir: string, being: string): Promise<AiStudioLiveSession | null> {
  try { return parseAiStudioLiveSession(JSON.parse(await readFile(liveFile(dataDir, being), 'utf8'))); } catch { return null; }
}

export async function writeAiStudioLiveSession(dataDir: string, being: string, s: AiStudioLiveSession): Promise<void> {
  const f = liveFile(dataDir, being);
  await mkdir(path.dirname(f), { recursive: true });
  await writeFile(f, JSON.stringify(s), 'utf8');
}

export async function dropAiStudioLiveSession(dataDir: string, being: string): Promise<void> {
  try { await unlink(liveFile(dataDir, being)); } catch { /* none */ }
}

/**
 * Close the tab kept for one being and forget the session. Safe to call when
 * there is none. The caller holds the browser lock.
 */
export async function endAiStudioLive(dataDir: string, being: string): Promise<void> {
  await dropAiStudioLiveSession(dataDir, being);
  if (!(await aiStudioServer(dataDir))) return;
  try { await runEngine(dataDir, ['--end', being]); } catch { /* the server is gone: same result */ }
}

/**
 * Type new partner messages into the tab that is already open.
 *
 * `needRebuild` means the engine could not vouch for the tab (closed, moved,
 * still generating, no server) and NOTHING was sent: the caller rebuilds.
 * Any other failure means the state of the tab is unknown; the engine has
 * already closed it, and the caller must not resend on its own.
 */
export async function appendAiStudioLive(opts: {
  dataDir: string;
  conversationName: string;
  text: string;
  attach: readonly string[];
  timeoutSec?: number;
  signal?: AbortSignal;
}): Promise<AiStudioRunOutcome & { needRebuild?: boolean }> {
  if (!(await aiStudioServer(opts.dataDir))) {
    return { ok: false, needRebuild: true, fresh: [], attachFailed: [], log: [], error: 'no AI Studio browser is being held' };
  }
  const dir = workDir(opts.dataDir);
  await mkdir(dir, { recursive: true });
  const stamp = `${Date.now()}_${process.pid}`;
  const textFile = path.join(dir, `append_${stamp}.txt`);
  const outFile = path.join(dir, `out_${stamp}.json`);
  let log: string[] = [];
  try {
    await writeFile(textFile, opts.text, 'utf8');
    const argv = ['--append', opts.conversationName, '--text-file', textFile, '--out', outFile,
      '--timeout', String(Math.max(60, opts.timeoutSec ?? ANSWER_WAIT_SEC))];
    for (const a of opts.attach) argv.push('--attach', a);
    const r = await runEngine(opts.dataDir, argv, opts.signal);
    log = r.log;
    let parsed: any = null;
    try { parsed = JSON.parse(await readFile(outFile, 'utf8')); } catch { /* fall through */ }
    if (!parsed) return { ok: false, fresh: [], attachFailed: [], log, error: `the AI Studio tool wrote no result (exit ${r.code}). Last lines: ${log.slice(-3).join(' | ') || '(none)'}` };
    return {
      ok: !!parsed.ok,
      needRebuild: parsed.needRebuild === true,
      error: typeof parsed.error === 'string' ? parsed.error : undefined,
      fresh: Array.isArray(parsed.fresh) ? parsed.fresh : [],
      wall: wallOf(parsed),
      attachFailed: (Array.isArray(parsed.attachFailed) ? parsed.attachFailed : [])
        .map((a: any) => ({ name: String(a?.name ?? '?'), error: String(a?.error ?? '') })),
      log,
    };
  } catch (e: any) {
    return { ok: false, fresh: [], attachFailed: [], log, error: String(e?.message || e) };
  } finally {
    for (const f of [textFile, outFile]) { try { await unlink(f); } catch { /* fine */ } }
  }
}

/**
 * Hand one round of tool results back to the tab this turn is holding.
 *
 * Why this is a page click and not a file write: the way OUT of a
 * function-calling turn is the file alone (declarations in `runSettings` are
 * enough), but a function response written INTO the file arrives in the box
 * already "saved" — the box is disabled and no Send button appears. The page
 * only accepts one that an input event put there. Measured twice
 * (2026-12-12 and 2026-12-13); the engine's `--fnreply` carries the detail.
 *
 * `mismatch` is non-empty when a result was recorded against a call it was not
 * meant for. Boxes are paired to calls BY POSITION on the way in — nothing in
 * the page ties a box to a call id — so the engine checks the pairing from the
 * file afterwards. An empty array means the check ran and found nothing.
 *
 * There is no `needRebuild` here on purpose: rebuilding the conversation would
 * re-ask the model and run every tool of this turn a second time.
 */
export async function replyAiStudioFunctions(opts: {
  dataDir: string;
  conversationName: string;
  // `spare` marks a result the page is known to discard: the filler for the
  // extra boxes of a merged multi-call round (aiStudioRoundResults.ts). The
  // engine skips those when it checks what landed, so a round that worked as
  // designed stops reporting itself as a mismatch.
  results: readonly { name: string; id: string | null; text: string; spare?: boolean }[];
  timeoutSec?: number;
  signal?: AbortSignal;
}): Promise<AiStudioRunOutcome & { mismatch: { id?: string; name?: string; why?: string }[]; blank?: boolean; pendingCalls?: number; pageCalls?: string[]; pageBoxes?: { box: number; name: string | null; argKeys: string[] | null; head: string }[]; pageButtons?: { text: string; aria: string | null; enabled: boolean }[]; pageButtonTotal?: number; pageButtonsFolded?: boolean; whiteWindow?: boolean; boxMarkup?: string; viaScreen?: boolean; viaWire?: boolean; viaWireCall?: boolean }> {
  if (!(await aiStudioServer(opts.dataDir))) {
    return { ok: false, fresh: [], attachFailed: [], log: [], mismatch: [], error: 'no AI Studio browser is being held' };
  }
  const dir = workDir(opts.dataDir);
  await mkdir(dir, { recursive: true });
  const stamp = `${Date.now()}_${process.pid}`;
  const resultsFile = path.join(dir, `fnres_${stamp}.json`);
  const outFile = path.join(dir, `out_${stamp}.json`);
  let log: string[] = [];
  try {
    await writeFile(resultsFile, JSON.stringify({ results: opts.results }), 'utf8');
    const r = await runEngine(opts.dataDir, [
      '--fnreply', opts.conversationName,
      '--results', resultsFile,
      '--out', outFile,
      '--timeout', String(Math.max(60, opts.timeoutSec ?? ANSWER_WAIT_SEC)),
    ], opts.signal);
    log = r.log;
    let parsed: any = null;
    try { parsed = JSON.parse(await readFile(outFile, 'utf8')); } catch { /* fall through */ }
    if (!parsed) {
      return { ok: false, fresh: [], attachFailed: [], log, mismatch: [], error: `the AI Studio tool wrote no result (exit ${r.code}). Last lines: ${log.slice(-3).join(' | ') || '(none)'}` };
    }
    return {
      ok: !!parsed.ok,
      error: typeof parsed.error === 'string' ? parsed.error : undefined,
      fresh: Array.isArray(parsed.fresh) ? parsed.fresh : [],
      wall: wallOf(parsed),
      attachFailed: [],
      internalError: parsed.ok === false && parsed.internalError === true,
      mismatch: Array.isArray(parsed.mismatch) ? parsed.mismatch : [],
      // The Drive file ended with a model chunk carrying no text, finishReason
      // or errorMessage, and stayed that way for 20 s. There is no retry: the
      // Run button sits disabled on exactly this state (measured 2026-12-13).
      blank: parsed.blank === true,
      // How many function-response boxes the page was still waiting on when
      // that happened. Non-zero means the screen holds an answer the save
      // never delivered — measured once, 2026-12-13 16:09.
      pendingCalls: Number.isFinite(parsed.pendingCalls) ? Number(parsed.pendingCalls) : 0,
      // The text the engine scraped from around each waiting box. Sampled
      // first as an instrument on 2026-12-13 17:57, which is how the card's
      // shape (name, then pretty-printed arguments) got measured instead of
      // guessed; `viaScreen` below says that shape came apart cleanly.
      pageCalls: Array.isArray(parsed.pageCalls) ? parsed.pageCalls.map((s: unknown) => String(s)) : [],
      // The same boxes PARSED, written only when a round dies on the count
      // gate. 先輩, 2026-12-16 10:00: that death logged two numbers and
      // nothing else, and the two facts that decide the fix — whether the
      // boxes come back in call order, and whether a box the page never
      // recorded an answer for keeps its name — are both on the card.
      pageBoxes: Array.isArray(parsed.pageBoxes)
        ? parsed.pageBoxes.map((b: any) => ({
            box: Number(b?.box ?? -1),
            name: b?.name == null ? null : String(b.name),
            argKeys: Array.isArray(b?.argKeys) ? b.argKeys.map((k: unknown) => String(k)) : null,
            head: String(b?.head ?? ''),
          }))
        : [],
      // Written only when the results went into their boxes and no Send button
      // was ever found. 先輩, 2026-12-17 10:00: the page kept both values and
      // the turn died on an English name asked for three ways. `59992ab` had
      // to stop matching a translated aria-label once already, so the labels
      // that WERE there go in the notice, under whatever name they carry.
      pageButtons: Array.isArray(parsed.pageButtons)
        ? parsed.pageButtons.map((b: any) => ({
            text: String(b?.text ?? ''),
            aria: b?.aria == null ? null : String(b.aria),
            enabled: b?.enabled !== false,
          }))
        : [],
      // ⚠ How many there WERE. The list above is capped, and on 2026-12-17 the
      // cap — not the page — is what hid the answer: 40 rows were printed out
      // of 109 clickable elements, in DOM order, and the sweep stopped in the
      // sidebar while the screenshot taken two lines later shows the control.
      // A list that truncates in silence reads as "the whole page", so the
      // total travels with it and the notice says what it is not showing.
      pageButtonTotal: typeof parsed.pageButtonTotal === 'number' ? parsed.pageButtonTotal : undefined,
      pageButtonsFolded: parsed.pageButtonsFolded === true,
      whiteWindow: parsed.whiteWindow === true,
      // The live markup around a fillable box, captured at the only moment it
      // exists — reloading to inspect it afterwards disables every box and the
      // submit control leaves the DOM with them.
      boxMarkup: typeof parsed.boxMarkup === 'string' ? parsed.boxMarkup : '',
      // The save died and the call was read off the screen instead. `fresh`
      // then holds a synthesised chunk with NO provider id — the DOM has
      // none — and the round carries on as usual.
      viaScreen: parsed.viaScreen === true,
      // The save died and the answer came off the page's own GenerateContent
      // response instead (Навигатор, 2026-12-14: 2528 characters reported as
      // "the page ended the answer empty"). `fresh` holds what was sent, not a
      // scrape of the rendered HTML. The tab is dropped afterwards: the file
      // may never catch up, and the next turn counts its chunks.
      viaWire: parsed.viaWire === true,
      // ...and since 2026-12-16 the wire can also carry a CALL, for the shape
      // that killed 先輩's turns (10:03, 12:36: the file received no chunk at
      // all). The round continues in that case, so the notice is a different
      // sentence — this says which one, and the engine derives it from the
      // chunks rather than keeping a flag that could disagree with them.
      viaWireCall: parsed.viaWireCall === true,
      log,
    };
  } catch (e: any) {
    return { ok: false, fresh: [], attachFailed: [], log, mismatch: [], error: String(e?.message || e) };
  } finally {
    for (const f of [resultsFile, outFile]) { try { await unlink(f); } catch { /* fine */ } }
  }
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
  const dir = workDir(opts.dataDir);
  await mkdir(dir, { recursive: true });
  const outFile = path.join(dir, `ensure_${Date.now()}_${process.pid}.json`);
  try {
    const { code, log } = await runEngine(opts.dataDir, [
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
 * to the engine folder, so a relative name would resolve over there. Measured the hard way 2026-12-03 — the first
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
  /** Seconds to keep reloading until the browser shows the written prompt. */
  boxWaitSec?: number;
  /**
   * Leave the tab open afterwards for appendAiStudioLive. Only means something
   * when the engine server is running (startAiStudioServer); a one-shot
   * process cannot keep a tab, and reports `kept: false`.
   */
  keep?: boolean;
  signal?: AbortSignal;
  /**
   * How far the attachment stage has got. A message with hundreds of files
   * spends minutes in there (トカゲくん, パイロット家, 2026-12-16) with nothing on
   * screen but the bouncing dots.
   */
  onProgress?: EngineProgress;
}): Promise<AiStudioRunOutcome & { kept?: boolean }> {
  const dir = workDir(opts.dataDir);
  await mkdir(dir, { recursive: true });

  const stamp = `${Date.now()}_${process.pid}`;
  const inFile = path.join(dir, `in_${stamp}.json`);
  const outFile = path.join(dir, `out_${stamp}.json`);
  const log: string[] = [];

  // The caller holds the browser lock, so nothing is open on the old profile
  // and this is the safe moment to bring an older install's state over.
  await adoptLegacyAiStudioState(opts.dataDir);
  if (!(await exists(aiStudioPython(opts.dataDir)))) {
    return { ok: false, fresh: [], attachFailed: [], log, error: `the AI Studio route is not set up on this install (${aiStudioPython(opts.dataDir)} is missing). Open Preferences -> API Keys -> Google AI Studio and press the log-in button; it installs what is needed.` };
  }

  await writeFile(inFile, JSON.stringify(opts.file), 'utf8');
  const timeoutSec = Math.max(60, opts.timeoutSec ?? ANSWER_WAIT_SEC);
  // How long the tool may keep reloading until the browser shows the prompt we
  // just wrote. It is NOT the answer timeout above and it costs nothing: Run is
  // not pressed until the page proves it holds the right version.
  //
  // A fresh Drive mount needs minutes, not seconds, to push a file the cloud
  // has already accepted. Measured パイロット家 2026-12-04: the write reached
  // the cloud (this house, same account, read the 1,028-char system
  // instruction and the 59-char prompt straight out of it) but the browser
  // opened ~2 minutes too early and the turn failed as "the prompt box is
  // empty". A brand-new envelope is the slowest case of all, so give the first
  // turn on one more room.
  const boxWaitSec = Math.max(30, opts.boxWaitSec ?? 180);

  try {
    const ran = await runEngine(opts.dataDir, [
      '--run', opts.conversationName,
      '--file', inFile,
      '--out', outFile,
      '--timeout', String(timeoutSec),
      '--box-wait', String(boxWaitSec),
      ...(opts.keep ? ['--keep'] : []),
    ], opts.signal, opts.onProgress);
    const code = ran.code;
    log.push(...ran.log);

    // The result file is the contract, not the exit code or the printed lines:
    // a log line whose wording changes would become a silent failure.
    let parsed: any = null;
    try { parsed = JSON.parse(await readFile(outFile, 'utf8')); } catch { /* no file: fall through */ }
    if (!parsed) {
      return { ok: false, fresh: [], attachFailed: [], log, error: `the AI Studio tool wrote no result (exit ${code}). Last lines: ${log.slice(-3).join(' | ') || '(none)'}` };
    }
    return {
      ok: !!parsed.ok,
      error: typeof parsed.error === 'string' ? parsed.error : undefined,
      fresh: Array.isArray(parsed.fresh) ? parsed.fresh : [],
      wall: wallOf(parsed),
      attachFailed: (Array.isArray(parsed.attachFailed) ? parsed.attachFailed : [])
        .map((a: any) => ({ name: String(a?.name ?? '?'), error: String(a?.error ?? '') })),
      log,
      kept: parsed.kept === true,
    };
  } finally {
    for (const f of [inFile, outFile]) { try { await unlink(f); } catch { /* fine */ } }
  }
}

/**
 * Ask each grounding redirect where it points, WITHOUT following it.
 *
 * Returns only the URLs that answered with an http(s) `Location`; anything
 * else (timeout, non-3xx, odd scheme) is simply absent, and the caller keeps
 * the redirect URL — a working-but-ugly link beats a dropped source. Requests
 * go out together and each has its own short limit, so a slow redirect costs
 * the turn at most `timeoutMs`, once, not per source.
 *
 * `fetchImpl` is injectable so the test never touches the network.
 */
export async function resolveGroundingRedirects(
  urls: readonly string[],
  isRedirect: (u: string) => boolean,
  timeoutMs = 5000,
  fetchImpl: typeof fetch = fetch,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const wanted = [...new Set(urls.filter(isRedirect))];
  await Promise.all(wanted.map(async (u) => {
    try {
      const r = await fetchImpl(u, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
      const loc = r.headers.get('location');
      if (r.status >= 300 && r.status < 400 && loc && /^https?:\/\//i.test(loc)) out.set(u, loc);
    } catch { /* stays unresolved */ }
  }));
  return out;
}
