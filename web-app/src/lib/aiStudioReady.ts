import { studioSlots } from './aiStudioPool';
// Can this install reach the AI Studio route at all? (2026-12-03)
//
// WHY THIS FILE EXISTS: for one day this route was reachable only by hand —
// a row copied into a being's change_model allow-list — and the reason written
// into aiStudioBridge.ts was that the server "cannot check while drawing a
// <select>" whether the Drive folder, the signed-in profile and the being's
// conversation file exist.
//
// つよ, 2026-12-03: "Undocumented Function doesn't mean that. It means not in
// the manual. There's no API key field for it, so when the conditions are met
// it shows up in the picker." She was right, and my reason was false: I had
// already measured the tool's Drive autodetect at 0.030s that same afternoon,
// and `--ready` (disk only, no browser, no model call) answers in 0.11s. A
// cheap check I had already built was sitting next to a comment claiming the
// check was impossible.
//
// What `--ready` can and cannot see is the honest part. It reads the local disk:
// the Drive folder, the profile folder, the template. It does NOT open a page,
// so it cannot tell a live login from a stale one — that needs seconds and a
// visible window. So a dead login shows up as a failed turn carrying the tool's
// own message, not as a seat that quietly vanished. Of the two that is the
// honest direction: a missing seat is unexplainable from the screen.
//
// Since 2026-12-05 "not set up at all" is a third answer (`notSetUp`): no venv
// yet, so there is nothing to ask. Preferences -> API Keys builds it.

import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { aiStudioEngineDir, aiStudioEngineScript, aiStudioPython, aiStudioSpawnEnv, aiStudioBrowserHolder, adoptLegacyAiStudioState, ensureAiStudioLauncherBats } from './aiStudioRun';

export type AiStudioReadiness = {
  /** Every condition this check can see is met. */
  ok: boolean;
  /** The Drive folder in use (autodetected unless overridden). */
  driveDir?: string;
  drive?: boolean;
  profile?: boolean;
  template?: boolean;
  /** Extension-less files in the folder = the conversations that exist. */
  conversations?: string[];
  /** Why the probe itself could not answer (tool missing, timeout). */
  error?: string;
  /** The venv does not exist yet: the log-in button has never been pressed here. */
  notSetUp?: boolean;
};

/**
 * How long one answer is trusted. The picker asks on every settings-window
 * open; the probe is 0.11s but it is still a process spawn, and nothing it
 * looks at changes minute to minute.
 *
 * The cache is module state, and a dev server hands different route modules
 * different module instances (measured 2026-11; that is why turnBus lives on
 * globalThis). Here that is harmless: a duplicated cache costs one extra spawn,
 * it cannot make the answer wrong.
 */
const TTL_MS = 30_000;
const PROBE_TIMEOUT_MS = 10_000;

let cached: { at: number; value: AiStudioReadiness } | null = null;
let inflight: Promise<AiStudioReadiness> | null = null;

async function probe(dataDir: string): Promise<AiStudioReadiness> {
  // An install set up before 2026-12-05 keeps its profile and venv in the old
  // shared folder. Bring them over here, the first time anyone asks — but only
  // while no turn holds the browser, because a profile with a window open on
  // it cannot be moved (and must not be).
  try {
    if (!(await aiStudioBrowserHolder(dataDir))) await adoptLegacyAiStudioState(dataDir);
  } catch { /* adoption is a convenience; the probe below reports what is there */ }
  // No venv = nothing to ask. Say "not set up" without spawning: spawn() of a
  // missing exe reports through an 'error' event whose text is an ENOENT path,
  // which reads like a crash rather than like "press the log-in button".
  try { await stat(aiStudioPython(dataDir)); } catch { return { ok: false, notSetUp: true }; }
  // Set up = the two hand-run .bat files belong next to the profile, and they
  // carry this install's absolute paths, so they are refreshed here rather than
  // written once: the engine folder moved on 2026-12-05 and a one-shot copy
  // would now point at where it used to be. Writes only when the bytes differ.
  await ensureAiStudioLauncherBats(dataDir);
  return new Promise<AiStudioReadiness>((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(aiStudioPython(dataDir), [aiStudioEngineScript(), '--ready'],
        { cwd: aiStudioEngineDir(), env: aiStudioSpawnEnv(dataDir), windowsHide: true });
    } catch (e: any) {
      resolve({ ok: false, error: String(e?.message || e) });
      return;
    }
    let stdout = '';
    let done = false;
    const finish = (v: AiStudioReadiness) => { if (!done) { done = true; resolve(v); } };
    const timer = setTimeout(() => {
      try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }); } catch { /* best effort */ }
      finish({ ok: false, error: `the AI Studio readiness check did not answer within ${PROBE_TIMEOUT_MS / 1000}s` });
    }, PROBE_TIMEOUT_MS);
    child.stdout?.on('data', (b) => { stdout += String(b); });
    child.on('error', (e) => { clearTimeout(timer); finish({ ok: false, error: String(e?.message || e) }); });
    child.on('close', () => {
      clearTimeout(timer);
      finish(parseReadiness(stdout));
    });
  });
}

/**
 * The tool's stdout for `--ready` is one line of JSON and nothing else, so
 * this does not depend on the wording of any log line (the reason --run uses
 * an --out file instead). Anything unparseable is "could not answer", never
 * "not ready": the difference matters, because "not ready" takes a seat off
 * the screen with no way to explain itself.
 */
export function parseReadiness(stdout: string): AiStudioReadiness {
  const line = String(stdout || '').split('\n').map((l) => l.trim()).filter(Boolean).pop();
  if (!line) return { ok: false, error: 'the AI Studio readiness check printed nothing' };
  let raw: any;
  try { raw = JSON.parse(line); } catch {
    return { ok: false, error: 'the AI Studio readiness check did not print JSON' };
  }
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'unexpected readiness output' };
  return {
    ok: !!raw.ok,
    driveDir: typeof raw.driveDir === 'string' ? raw.driveDir : undefined,
    drive: !!raw.drive,
    profile: !!raw.profile,
    template: !!raw.template,
    conversations: Array.isArray(raw.conversations) ? raw.conversations.filter((c: unknown) => typeof c === 'string') : [],
    error: typeof raw.error === 'string' ? raw.error : undefined,
  };
}

export async function aiStudioReadiness(dataDir: string): Promise<AiStudioReadiness> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  if (inflight) return inflight;
  inflight = probe(dataDir)
    .then(async v => {
      if (v.profile || !v.drive || !v.template) return v;
      return (await studioSlots(dataDir)).some(s => s.enabled) ? { ...v, profile: true, ok: true } : v;
    })
    .then((v) => { cached = { at: Date.now(), value: v }; return v; })
    .finally(() => { inflight = null; });
  return inflight;
}

/** Forget the cached answer (after a setup step that could change it). */
export function forgetAiStudioReadiness(): void {
  cached = null;
}

/**
 * Does a conversation file for this being already exist? Name match is exact:
 * the tool resolves a unique case-insensitive PREFIX too, and letting the
 * picker rely on that would mean "謡" silently driving a file called
 * "謡_old_do_not_use".
 */
export function aiStudioHasEnvelope(r: AiStudioReadiness | null, being: string): boolean {
  if (!r || !r.conversations) return false;
  return r.conversations.includes(being);
}
