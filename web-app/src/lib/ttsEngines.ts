import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { spawn, execFile } from 'child_process';
// Reused rather than reimplemented: the Audio Session panel already solved
// "who owns this port?" and "which python runs a .py?" for the voicechanger
// services. Both are the same questions here, and a second answer to either
// would be a second thing to keep in step.
import { findPidByPort, resolvePythonInterpreter, type PythonVia } from './audioServices';
// Safe direction: characterMap imports only voicechangerPaths, so this closes no
// cycle. (The reverse — putting this logic in audioServices — would, since
// ttsEngines already imports from there.)
import { readCharacterMap } from './characterMap';
// Engine identity (number ↔ key ↔ label ↔ catalogue field) lives in a
// client-safe module so React components can read the same list; this file
// adds the server-only half (ports, health paths, process launching).
import { TTS_ENGINES, ttsEngineByKey } from './ttsEngineCatalog';

// Auto-start for the local TTS engines.
//
// All three are VOICEVOX-API-compatible HTTP servers listening on fixed local
// ports, so "is it running?" is answered by a cheap GET, and "start it" is just
// spawning the .exe the user pointed us at. Paths are stored SERVER-SIDE
// (local_data/tts_engines.json) rather than in the browser's globalSettings,
// because the launch happens here — putting them in localStorage would mean
// threading the path through every TTS call site in the UI.
//
// Nothing is guessed: an engine with no configured path is simply never
// launched, and TTS behaves exactly as it did before.

const DATA_DIR = path.resolve(process.cwd(), '..', 'local_data');
const ENGINES_FILE = path.join(DATA_DIR, 'tts_engines.json');

export interface EngineDef {
  key: string;
  name: string;
  base: string;
  /** A GET endpoint that answers only when the engine is fully up. */
  health: string;
}

// Health endpoints are picked per engine rather than assuming a shared one:
// each is an endpoint this codebase already calls successfully, so we know it
// exists on that engine's build.
export const ENGINES: Record<number, EngineDef> = {
  0: { key: 'voicevox',    name: 'VOICEVOX',    base: 'http://127.0.0.1:50021', health: '/version' },
  1: { key: 'coeiroink',   name: 'COEIROINK',   base: 'http://127.0.0.1:50032', health: '/v1/speakers' },
  2: { key: 'aivisspeech', name: 'AivisSpeech', base: process.env.NEXUS_AIVISSPEECH_URL || 'http://127.0.0.1:10101', health: '/speakers' },
  // Russian: vosk-tts + RUAccent, both Apache-2.0. SHIPPED IN THIS REPOSITORY
  // since 2026-12-19 (web-app/tools/ru_tts) — until then it was "a service
  // living wherever the user unpacked it", which is what this line said while
  // the field below it offered a path into a folder nobody had. The path field
  // still works, for a user who keeps their own copy. /health answers 200
  // only once BOTH models are loaded (MEASURED: 44.9s + 11.5s = 56.4s cold,
  // inside BOOT_TIMEOUT_MS below), so "running" never means "will 503".
  3: { key: 'vosk_ra',     name: 'vosk-tts + RUAccent', base: process.env.NEXUS_RU_TTS_URL || 'http://127.0.0.1:50040', health: '/health' },
};

// The numeric ids here and in ttsEngineCatalog.ts are the SAME identity read by
// two halves of the app (this file launches processes; the catalog file is what
// React components can import). Drift between them would mean the server starts
// one engine while the picker lists another's voices — so it is checked at
// module load instead of trusted.
for (const e of TTS_ENGINES) {
  const def = ENGINES[e.num];
  if (!def || def.key !== e.key) {
    throw new Error(
      `TTS engine registry drift: ttsEngineCatalog has ${e.num}="${e.key}" but ttsEngines has ${e.num}="${def?.key ?? '(missing)'}"`
    );
  }
}

/** Accept an engine reference in either form (number or name string) and return
 *  the numeric id. Returns -1 for unrecognised names, leaving the caller to
 *  decide whether that's an error. Delegates to the shared catalog so the
 *  name→number mapping exists exactly once. */
export function resolveEngineNum(engine: number | string): number {
  if (typeof engine === 'number') return engine;
  return ttsEngineByKey(engine)?.num ?? -1;
}

export type EnginePaths = Partial<Record<string, string>>;

/**
 * Windows Explorer's "Copy as path" (Shift+Right-click) wraps the path in
 * double quotes, and pasting that straight in produces a stored value like
 *   "C:\Program Files\AivisSpeech\AivisSpeech-Engine\run.exe"
 * — quotes included. `fs.existsSync` then fails and auto-start silently reports
 * "executable not found" for a path that is, to the eye, obviously correct.
 * Strip them on the way in, and defensively again before use.
 */
export function normalizeExePath(p: string): string {
  let s = String(p || '').trim();
  while (s.length > 1 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

export async function loadEnginePaths(): Promise<EnginePaths> {
  try {
    return JSON.parse(await fsp.readFile(ENGINES_FILE, 'utf-8')) || {};
  } catch {
    return {};
  }
}

/**
 * Engines that ship INSIDE this repository, keyed the same way as the stored
 * paths. Pure so it can be tested: the caller supplies the web-app directory
 * and the existence check.
 *
 * Only the Russian engine is here. VOICEVOX / COEIROINK / AivisSpeech are
 * separate applications a person installs; this one is 1.4 MB of Python that
 * was moved into web-app/tools/ru_tts on 2026-12-19 precisely so that nobody
 * has to find it. The existence check is not ceremony — a user who deletes the
 * folder must get "not configured", not a path that fails at launch.
 */
export function bundledEnginePaths(
  webAppDir: string,
  exists: (p: string) => boolean = fs.existsSync
): EnginePaths {
  const out: EnginePaths = {};
  const ruTts = path.join(webAppDir, 'tools', 'ru_tts', 'server.py');
  if (exists(ruTts)) out.vosk_ra = ruTts;
  return out;
}

/**
 * What a path field MEANS when the user left it empty.
 *
 * Saved and effective are kept apart on purpose, the same way agentCapabilities
 * separates them. If the bundled default were merged into what the Settings
 * window shows as the field VALUE, pressing Save would bake today's absolute
 * path into tts_engines.json — and the install would then break the first time
 * the repository moved. The window shows it as a PLACEHOLDER instead, so an
 * empty field keeps meaning "use whatever ships with this copy".
 */
export function effectiveEnginePaths(
  saved: EnginePaths,
  bundled: EnginePaths,
  exists?: (p: string) => boolean,
): EnginePaths {
  const out: EnginePaths = { ...bundled };
  for (const [k, v] of Object.entries(saved || {})) {
    const p = String(v || '').trim();
    if (!p) continue;
    // ⚠ A saved path that points at nothing loses to the bundled engine.
    //   Added 2026-12-19: ru_tts moved INTO the repository that day, and every
    //   machine that had ever configured the old laboratory copy kept a
    //   setting aimed at a folder that no longer exists — ふわふわ's panel
    //   still read ...\workspace\ru_tts_lab\server.py while a working engine
    //   sat in web-app\tools\ru_tts. The old value won, silently, forever.
    //   A path the user set deliberately still wins whenever it is real; this
    //   only breaks the tie when the file is gone, where there is nothing to
    //   respect and a working engine to fall back to.
    if (exists && !exists(p)) continue;
    out[k] = p;
  }
  return out;
}

/** The paths the SERVER should launch from: stored values, with bundled
 *  engines filling the blanks. Everything that spawns a process uses this;
 *  loadEnginePaths stays the raw file for the save round-trip. */
export async function loadLaunchablePaths(): Promise<EnginePaths> {
  return effectiveEnginePaths(
    await loadEnginePaths(),
    bundledEnginePaths(process.cwd()),
    fs.existsSync,
  );
}

export async function saveEnginePaths(paths: EnginePaths): Promise<void> {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  // Keep only the known engine keys, trimmed. Stops arbitrary junk from a
  // malformed request landing in the file.
  const clean: EnginePaths = {};
  for (const def of Object.values(ENGINES)) {
    const v = normalizeExePath(paths?.[def.key] || '');
    if (v) clean[def.key] = v;
  }
  await fsp.writeFile(ENGINES_FILE, JSON.stringify(clean, null, 2), 'utf-8');
}

/** Cheap liveness probe. Short timeout: this runs before every synthesis. */
/**
 * Turn a health body into the one sentence a person should read, or null.
 *
 * Only the Russian TTS engine answers with these fields today. It has to,
 * because it is the only engine here that DOWNLOADS almost a gigabyte on first
 * run: a 503 from it means "56 seconds of normal first start" or "the download
 * died", and from outside those are the same observation — the socket answers,
 * `ok` is false, and nothing says which. ふわふわ asked for exactly this on
 * 2026-12-17: 「万が一ダイレクトのダウンロードが失敗したとしたら、それが見える
 * ようにしたいのよ。」
 *
 * Returns null for the other three engines rather than inventing a sentence:
 * they answer a bare `{}` or a VOICEVOX payload, and a confident message built
 * from a body that never carried the field would be a signpost with nothing
 * behind it.
 */
export function describeEngineStatus(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const detail = typeof b.detail === 'string' ? b.detail.trim() : '';
  if (detail) return detail;
  // `detail` is the engine's own sentence and is preferred. `error` is the
  // fallback for a build of the engine that predates it — an old engine
  // against a new Memorhiza still says something true.
  const err = typeof b.error === 'string' ? b.error.trim() : '';
  return err || null;
}

/** Ask an engine why it is not ready. Returns null when it cannot say — a
 *  closed port, a body that is not JSON, or an engine with no such field. */
async function engineStatusDetail(engine: number): Promise<string | null> {
  const def = ENGINES[engine];
  if (!def) return null;
  try {
    const res = await fetch(`${def.base}${def.health}`, { signal: AbortSignal.timeout(1500) });
    return describeEngineStatus(await res.json());
  } catch {
    return null;
  }
}

export async function isEngineUp(engine: number | string): Promise<boolean> {
  const num = resolveEngineNum(engine);
  const def = ENGINES[num];
  if (!def) return false;
  try {
    const res = await fetch(`${def.base}${def.health}`, {
      signal: AbortSignal.timeout(1500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ── Launch state ─────────────────────────────────────────────────────────────
// Kept on globalThis so Next.js hot-reload in dev doesn't reset it and orphan a
// launch that's already in progress.
interface LaunchState {
  inFlight: Map<number, Promise<EnsureResult>>;
  healthyUntil: Map<number, number>;
  failedUntil: Map<number, string>;
}
const g = globalThis as any;
if (!g.__nexusTtsEngineState) {
  g.__nexusTtsEngineState = {
    inFlight: new Map(),
    healthyUntil: new Map(),
    failedUntil: new Map(),
  } as LaunchState;
}
const state: LaunchState = g.__nexusTtsEngineState;

// Streaming TTS fires one synthesis request per sentence, back to back. Without
// a short positive cache every one of them would pay a health round-trip, and
// without the in-flight map a cold engine would be spawned once PER REQUEST —
// a dozen copies of VOICEVOX racing to bind the same port.
const HEALTH_CACHE_MS = 5000;
// After a failed launch, fail fast for a moment instead of re-spawning on every
// queued segment.
const FAILURE_COOLDOWN_MS = 15000;
// VOICEVOX/AivisSpeech load models on boot; first start is genuinely slow.
const BOOT_TIMEOUT_MS = 90000;
const POLL_INTERVAL_MS = 500;

export interface EnsureResult {
  ok: boolean;
  wasRunning: boolean;
  launched: boolean;
  error?: string;
}

/**
 * Turn a configured path into the (command, args) pair to spawn.
 *
 * The three original engines are .exe files, which spawn directly. A
 * Python-based engine cannot, and the obvious workarounds do not work here —
 * MEASURED on this machine (Node v24.15.0, probes in the ru_tts lab at
 * C:\dev\ru_tts_lab — a folder on its way out; the measurement stands, the
 * place it was taken in does not):
 *
 *   <engine>.exe                                      spawns, runs
 *   <venv>\Scripts\python.exe  <script.py>            spawns, runs, exit 0
 *   launcher.bat  (spawned directly)                  throws EINVAL
 *   cmd.exe /c launcher.bat   WITH detached:true      returns a pid, runs
 *                                                     NOTHING, emits no error
 *
 * That last row is why .bat is refused with its reason rather than attempted:
 * a detached child gets no console, so cmd.exe exits having done nothing and
 * the failure is indistinguishable from an engine that started and never
 * answered. (Same shape as the PowerShell detached-spawn trap already recorded
 * for the computer-control actors.)
 *
 * The interpreter is looked for BESIDE the script because a Python TTS engine
 * only works inside the virtualenv that holds its dependencies; a `python` on
 * PATH would start and then fail on import, inside a process whose stdio is
 * discarded. Better to refuse here, where the message reaches the user.
 */
function resolveLaunch(exePath: string): { cmd: string; args: string[] } | { error: string } {
  const ext = path.extname(exePath).toLowerCase();
  if (ext === '.py') {
    // Delegated to resolvePythonInterpreter so that ONE place decides which
    // python runs a .py in this house. Until 2026-12-19 there were two: this
    // function looked only for a venv beside the script and refused otherwise,
    // while audioServices handed the literal string `python` to cmd. Both were
    // wrong in opposite directions -- and the Russian TTS engine now shipped in
    // web-app/tools/ru_tts is a .py with no venv beside it on a fresh clone, so
    // the refusing half would have made it unlaunchable out of the box.
    const py = resolvePythonInterpreter(exePath, process.env.PATH || '', fs.existsSync);
    if ('error' in py) return { error: py.error };
    return { cmd: py.cmd, args: [exePath] };
  }
  if (ext === '.bat' || ext === '.cmd') {
    return {
      error: `a .bat/.cmd launcher cannot be started in the background (measured: Node throws EINVAL, and "cmd /c" detached silently does nothing) — point this at the .exe or the .py instead`,
    };
  }
  return { cmd: exePath, args: [] };
}

/**
 * Which Python will run each `.py` engine, for a SCREEN to print.
 *
 * Same resolver as `resolveLaunch`, so this cannot drift from what actually
 * launches — the point is to show the answer, not to compute it a second time.
 *
 * ⚠ WHY THIS IS HERE AND NOT IN THE SETUP PANEL. On 2026-12-20 the same line
 * was added to RuTtsSetupPanel, whose comment said "printed on EVERY machine"
 * — inside a component that returns null the moment the engine is set up and
 * idle, which is every working machine. ふわふわ, with the engine running on
 * two of them: "あれ、どこも出てませんけど？". The gate is one screen above
 * the claim, in the same file, and reading either one alone shows nothing
 * wrong. So the answer moved to the engine row, beside the green "this engine
 * is bundled" line, which is already unconditional for a bundled engine and is
 * already the sentence about WHERE the thing lives.
 *
 * Engines with no `.py` (VOICEVOX, COEIROINK, AivisSpeech) are absent rather
 * than null: there is no interpreter question to answer for an .exe.
 */
export function engineInterpreters(
  effective: Partial<Record<string, string>>,
  exists: (p: string) => boolean = fs.existsSync,
  pathEnv: string = process.env.PATH || '',
): Record<string, { python: string; via: PythonVia }> {
  const out: Record<string, { python: string; via: PythonVia }> = {};
  for (const [key, raw] of Object.entries(effective || {})) {
    const p = normalizeExePath(String(raw || ''));
    if (!p || path.extname(p).toLowerCase() !== '.py') continue;
    const r = resolvePythonInterpreter(p, pathEnv, exists);
    // A failure is NOT reported here. The setup panel already carries that
    // sentence, with the way out in it; a second copy beside the green line
    // would say the same thing twice and in fewer words.
    if ('error' in r) continue;
    out[key] = { python: r.cmd, via: r.viaCode };
  }
  return out;
}

async function launchAndWait(engine: number, rawPath: string): Promise<EnsureResult> {
  const def = ENGINES[engine];
  // Defensive: a config written before normalizeExePath existed may still carry
  // Explorer's "Copy as path" quotes.
  const exePath = normalizeExePath(rawPath);

  if (!fs.existsSync(exePath)) {
    return { ok: false, wasRunning: false, launched: false, error: `${def.name}: executable not found at "${exePath}"` };
  }
  try {
    if (!fs.statSync(exePath).isFile()) {
      return { ok: false, wasRunning: false, launched: false, error: `${def.name}: "${exePath}" is not a file` };
    }
  } catch (e: any) {
    return { ok: false, wasRunning: false, launched: false, error: `${def.name}: cannot read "${exePath}" (${e.message})` };
  }

  const launch = resolveLaunch(exePath);
  if ('error' in launch) {
    return { ok: false, wasRunning: false, launched: false, error: `${def.name}: ${launch.error}` };
  }

  try {
    // cwd MUST be the engine's own directory — these apps resolve their model
    // and dictionary files relative to it, and launching from Nexus's cwd makes
    // them start and then fail to synthesize.
    // detached + unref so the engine outlives this request and isn't killed
    // when the Next.js dev server reloads.
    const child = spawn(launch.cmd, launch.args, {
      cwd: path.dirname(exePath),
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    console.log(`[tts-engine] launching ${def.name}: ${launch.cmd} ${launch.args.join(' ')}`);
  } catch (e: any) {
    return { ok: false, wasRunning: false, launched: false, error: `${def.name}: failed to launch (${e.message})` };
  }

  const deadline = Date.now() + BOOT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, POLL_INTERVAL_MS));
    if (await isEngineUp(engine)) {
      const secs = ((BOOT_TIMEOUT_MS - (deadline - Date.now())) / 1000).toFixed(1);
      console.log(`[tts-engine] ${def.name} ready after ${secs}s`);
      return { ok: true, wasRunning: false, launched: true };
    }
  }
  // Ask the engine itself before giving up. "did not answer within 90s" is true
  // and useless on its own: it is identical for a dead download, a wrong
  // interpreter and a model still loading. If the engine can name which, that
  // sentence goes where the person already looks.
  const why = await engineStatusDetail(engine);
  return {
    ok: false,
    wasRunning: false,
    launched: true,
    error:
      `${def.name}: started but did not answer on ${def.base} within ${BOOT_TIMEOUT_MS / 1000}s` +
      (why ? ` — the engine says: ${why}` : ''),
  };
}

/**
 * Make sure an engine is reachable, starting it if a path is configured.
 *
 * Never throws. A missing path, a bad path, or a boot timeout all resolve to
 * `ok: false` with a message — the caller then proceeds and lets the normal
 * synthesis error surface, so behaviour with no configuration is unchanged.
 */
export async function ensureEngineRunning(engine: number | string): Promise<EnsureResult> {
  const num = resolveEngineNum(engine);
  const def = ENGINES[num];
  if (!def) return { ok: false, wasRunning: false, launched: false, error: `unknown engine ${engine}` };

  // Recently verified — skip the probe entirely (streaming hot path).
  const until = state.healthyUntil.get(num) || 0;
  if (Date.now() < until) return { ok: true, wasRunning: true, launched: false };

  if (await isEngineUp(num)) {
    state.healthyUntil.set(num, Date.now() + HEALTH_CACHE_MS);
    state.failedUntil.delete(num);
    return { ok: true, wasRunning: true, launched: false };
  }

  // A launch for this engine is already underway — join it rather than
  // starting a second copy.
  const pending = state.inFlight.get(num);
  if (pending) return pending;

  const cooling = state.failedUntil.get(num);
  if (cooling && Date.now() < Number(cooling.split('|')[0])) {
    return { ok: false, wasRunning: false, launched: false, error: cooling.split('|').slice(1).join('|') };
  }

  const paths = await loadLaunchablePaths();
  const exePath = paths[def.key];
  if (!exePath) {
    // Not configured: stay out of the way completely.
    return { ok: false, wasRunning: false, launched: false, error: `${def.name} is not running and no executable path is configured` };
  }

  const p = (async () => {
    const res = await launchAndWait(num, exePath);
    if (res.ok) {
      state.healthyUntil.set(num, Date.now() + HEALTH_CACHE_MS);
      state.failedUntil.delete(num);
    } else {
      state.failedUntil.set(num, `${Date.now() + FAILURE_COOLDOWN_MS}|${res.error || 'launch failed'}`);
      console.error(`[tts-engine] ${res.error}`);
    }
    return res;
  })();

  state.inFlight.set(num, p);
  try {
    return await p;
  } finally {
    state.inFlight.delete(num);
  }
}

// ── Explicit lifecycle control (Start / Stop / Restart) ──────────────────────
//
// WHY STOP WORKS BY PORT, NOT BY REMEMBERED PID:
// engines are spawned `detached` + `unref()` so they survive a dev-server reload
// — and the child handle is thrown away, so Nexus keeps no record of what it
// started. Asking Windows "who is listening on :10101?" instead means Stop works
// for an engine Nexus never started, or started before it was last restarted.
// That is the whole point: previously the engine could not be stopped at all,
// even by closing Nexus.

export interface EngineActionResult { ok: boolean; message: string; }

/** Host + port from an engine's base URL. */
export function engineEndpoint(engine: number): { host: string; port: number } | null {
  const def = ENGINES[engine];
  if (!def) return null;
  try {
    const u = new URL(def.base);
    const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
    return { host: u.hostname.toLowerCase(), port };
  } catch {
    return null;
  }
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '0.0.0.0']);

/**
 * Only engines on THIS machine may be killed. AivisSpeech's base can be pointed
 * elsewhere via NEXUS_AIVISSPEECH_URL — without this guard, "stop the engine on
 * port 10101" would find and kill a LOCAL process while the real engine runs on
 * another host.
 */
export function isLocalEngine(engine: number): boolean {
  const ep = engineEndpoint(engine);
  return !!ep && LOOPBACK_HOSTS.has(ep.host);
}

function killTree(pid: number): Promise<void> {
  // /T kills the child processes too: the VOICEVOX-family apps are a GUI shell
  // plus a separate engine worker, and killing only the port owner can orphan it.
  return new Promise(resolve => {
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], () => resolve());
  });
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/**
 * Launch an engine and return IMMEDIATELY.
 *
 * Deliberately does NOT wait for boot the way `ensureEngineRunning` does: an
 * engine takes up to 90s to load its models, and blocking the HTTP response for
 * that long freezes the settings panel — including the Stop button. Readiness is
 * reported by the caller's status poll instead.
 */
export async function startEngine(engine: number): Promise<EngineActionResult> {
  const def = ENGINES[engine];
  if (!def) return { ok: false, message: `Unknown engine ${engine}` };
  if (await isEngineUp(engine)) return { ok: true, message: 'already running' };

  const paths = await loadLaunchablePaths();
  const exePath = normalizeExePath(paths[def.key] || '');
  if (!exePath) return { ok: false, message: `No executable path is configured for ${def.name}.` };
  if (!fs.existsSync(exePath)) return { ok: false, message: `${def.name}: executable not found at "${exePath}"` };

  // An explicit Start is a deliberate user action — clear the auto-start failure
  // cooldown so it always actually tries rather than replaying a stale error.
  state.failedUntil.delete(engine);

  const launch = resolveLaunch(exePath);
  if ('error' in launch) return { ok: false, message: `${def.name}: ${launch.error}` };

  try {
    const child = spawn(launch.cmd, launch.args, { cwd: path.dirname(exePath), detached: true, stdio: 'ignore' });
    child.unref();
  } catch (e: any) {
    return { ok: false, message: `${def.name}: failed to launch (${e.message})` };
  }
  console.log(`[tts-engine] start requested: ${def.name}`);
  return { ok: true, message: 'starting… (loading voice models can take up to a minute)' };
}

export async function stopEngine(engine: number): Promise<EngineActionResult> {
  const def = ENGINES[engine];
  if (!def) return { ok: false, message: `Unknown engine ${engine}` };
  if (!isLocalEngine(engine)) {
    return { ok: false, message: `${def.name} is configured at ${def.base}. Memorhiza only stops engines running on this machine.` };
  }

  // Drop the positive health cache FIRST. Otherwise synthesis could still treat
  // a just-killed engine as healthy for up to HEALTH_CACHE_MS.
  state.healthyUntil.delete(engine);
  state.failedUntil.delete(engine);

  if (!(await isEngineUp(engine))) return { ok: true, message: 'already stopped' };

  const ep = engineEndpoint(engine)!;
  const pid = await findPidByPort(ep.port);
  if (!pid) {
    return { ok: false, message: `${def.name} is answering on :${ep.port} but the owning process could not be identified.` };
  }

  await killTree(pid);
  for (let i = 0; i < 20; i++) {
    await sleep(300);
    if (!(await isEngineUp(engine))) {
      state.healthyUntil.delete(engine);
      console.log(`[tts-engine] stopped ${def.name} (pid ${pid})`);
      return { ok: true, message: 'stopped' };
    }
  }
  return { ok: false, message: `${def.name}: PID ${pid} did not exit.` };
}

/**
 * Stop, wait for the port to actually be released, then start.
 *
 * This is the button for "I installed new voices and need the engine to reload".
 * Clicking Stop then Start by hand tends to fail: the new instance races the old
 * one for the port before Windows has released it, and dies on bind.
 */
export async function restartEngine(engine: number): Promise<EngineActionResult> {
  const def = ENGINES[engine];
  if (!def) return { ok: false, message: `Unknown engine ${engine}` };

  if (await isEngineUp(engine)) {
    const stopped = await stopEngine(engine);
    if (!stopped.ok) return { ok: false, message: `restart aborted — ${stopped.message}` };
  }

  // Wait for the listening socket to be released, not merely for the health
  // endpoint to stop answering.
  const ep = engineEndpoint(engine);
  if (ep && isLocalEngine(engine)) {
    for (let i = 0; i < 20; i++) {
      if (!(await findPidByPort(ep.port))) break;
      await sleep(300);
    }
  }

  const started = await startEngine(engine);
  return started.ok
    ? { ok: true, message: 'restarting… (loading voice models can take up to a minute)' }
    : started;
}

// ── Engines the registered identities actually need ──────────────────────────
//
// voice_changer.py EXPECTS its engine to already be listening; it does not launch
// one. Starting the Audio Session used to launch only the helper processes, so a
// being whose voice lives on an engine that happened to be down could not say
// anything new — cached .wav files still replayed, which makes the failure look
// like nothing is wrong. That is exactly what happened to ふわふわ (VOICEVOX down)
// while ユキ (COEIROINK up) spoke normally.
//
// The set of engines to start is READ FROM character_map.json rather than being
// "all three": an engine no identity references is not needed, and launching it
// would spend a minute of model loading and a few GB of RAM on nothing.

/**
 * Distinct engine ids referenced by any identity in character_map.json.
 *
 * Identities with no voice, and identities naming an engine this build does not
 * know, contribute nothing — an unknown name is skipped rather than guessed at.
 */
export function enginesUsedByIdentities(): number[] {
  const seen = new Set<number>();
  try {
    for (const rule of readCharacterMap().rules) {
      if (!rule.engine) continue;
      const num = resolveEngineNum(rule.engine);
      if (num >= 0 && ENGINES[num]) seen.add(num);
    }
  } catch (e: any) {
    // A missing or malformed character map must not stop the Audio Session from
    // starting: this feature is an assist, not a precondition.
    console.warn('[tts-engine] could not read identities:', e?.message || e);
  }
  return [...seen].sort((a, b) => a - b);
}

/**
 * Start every engine a registered identity needs that isn't already up.
 *
 * Returns one row per engine considered, in the shape the Audio Session panel
 * already renders. Never throws — a failure here is reported, not propagated,
 * because the helper services are still worth starting without it.
 *
 * On `ok`: false means WE TRIED AND FAILED (exe missing, launch error). An engine
 * with no configured executable path reports ok:true with an explicit message
 * saying it was skipped and why — that is a machine that never had this engine
 * installed (the work PC, Teams mode), not a broken session, and painting the
 * whole panel red for it would misdescribe what happened.
 */
export async function startEnginesForIdentities(): Promise<
  { id: string; label: string; ok: boolean; message: string }[]
> {
  const rows: { id: string; label: string; ok: boolean; message: string }[] = [];
  const paths = await loadLaunchablePaths();

  for (const num of enginesUsedByIdentities()) {
    const def = ENGINES[num];
    const id = `_tts_${def.key}`;
    const label = `${def.name} (TTS engine)`;

    if (await isEngineUp(num)) {
      rows.push({ id, label, ok: true, message: 'already running' });
      continue;
    }
    if (!normalizeExePath(paths[def.key] || '')) {
      rows.push({
        id, label, ok: true,
        message: `needed by a registered identity, but no executable path is configured — skipped (set it in Preferences → TTS engines)`,
      });
      continue;
    }
    const r = await startEngine(num);
    rows.push({ id, label, ok: r.ok, message: r.message });
  }

  return rows;
}
