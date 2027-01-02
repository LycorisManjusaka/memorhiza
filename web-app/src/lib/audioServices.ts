import fs from 'fs';
import fsp from 'fs/promises';
import net from 'net';
import os from 'os';
import path from 'path';
import { spawn, execFile } from 'child_process';
import { EAR_ENGINE_REL, earMicArgs, isNativeEar, parseEarDevices } from './nativeEar';
import { needsPathShim, shimBody, shimNameFor } from './pythonShim';
import {
  type FeatureConfig,
  type FeaturePaths,
  expandFeature,
  isFeatureRow,
  normalizeFeature,
} from './audioFeatures';
import { VOICECHANGER_DIR } from './voicechangerPaths';

// Start/stop/monitor the local helper processes that make up an "audio session"
// — the voice changer or logger, the ear logger, and the speech-recognition
// clients that feed them.
//
// WHY A GENERIC SERVICE LIST RATHER THAN HARD-CODED PROFILES
// The two workflows (VRChat on the personal PC, Teams on the work PC) differ in
// which processes run, where they're installed, and which mic each recognizer
// listens to. Hard-coding either one would be wrong on the other machine. So a
// service is just: how to start it, and how to tell whether it's already up.
//
// WHY KEYED BY HOSTNAME
// local_data syncs between machines via rclone. A single flat list would carry
// the personal PC's C:\dev\recognize-main paths to the work PC, where they
// don't exist. Keying by hostname lets one synced file hold both machines'
// setups, each seeing only its own.

const DATA_DIR = path.resolve(process.cwd(), '..', 'local_data');
const SERVICES_FILE = path.join(DATA_DIR, 'audio_services.json');

/**
 * The one Python Memorhiza fetches for itself when a machine has none.
 *
 * Outside the repository on purpose: a clone can be deleted and re-made
 * without re-downloading 355 MB, and `local_data` is where everything else
 * this house fetches already lives. It is excluded from the rclone sync for
 * the same reason the model folders are.
 */
export const SHARED_RUNTIME_DIR = path.join(DATA_DIR, 'python_runtime');
export const SHARED_RUNTIME_PYTHON = path.join(SHARED_RUNTIME_DIR, 'python.exe');

export type ServiceKind = 'exe' | 'python' | 'bat';
export type ProbeType = 'tcp' | 'process';

export interface ServiceProbe {
  type: ProbeType;
  /** tcp: the port it listens on. */
  port?: number;
  /**
   * process: a substring that must appear in the process command line.
   * Required when two copies of the SAME executable run side by side — the two
   * recognizers are distinguished only by their --out_yukacone port.
   */
  match?: string;
}

export interface ServiceDef {
  id: string;
  label: string;
  kind: ServiceKind;
  path: string;
  args?: string[];
  /** Defaults to the directory containing `path`. */
  cwd?: string;
  probe: ServiceProbe;
  /** Included when starting/stopping the whole session. */
  enabled?: boolean;
  /**
   * Microphone selected BY NAME. Resolved to the current `--mic <index>` at
   * launch time.
   *
   * Storing the index is actively unsafe: plugging in any audio device
   * renumbers the list. Measured on this machine, the saved configs said
   * mic 1 = "Microphone (Steam Streaming Mic" and mic 2 = "CABLE-A Output",
   * while recognize.exe --print_mics now reports those two swapped — so the
   * stored indices had silently come to mean each other's device.
   */
  micName?: string;
  /**
   * Launch in a visible console window instead of headless.
   *
   * These tools are interactive: the recognizers draw live mic levels and the
   * voice changer prints its device banner and connection log. That output IS
   * the status display — hiding it removes the only way to tell a working
   * service from a wedged one. It also loses startup errors entirely, which is
   * how a crash-before-bind looks identical to a slow boot.
   */
  showConsole?: boolean;
}

export interface ServiceStatus extends ServiceDef {
  running: boolean;
  pid?: number;
  pathExists: boolean;
}

/**
 * Windows Explorer's "Copy as path" wraps paths in quotes; a pasted value would
 * otherwise fail every existence check. Same normalization as the TTS engines.
 */
export function normalizePath(p: string): string {
  let s = String(p || '').trim();
  while (s.length > 1 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

// ── Python interpreter resolution ────────────────────────────────────────────

/**
 * Is this the Microsoft Store stub rather than a real Python?
 *
 * Windows ships `%LOCALAPPDATA%\Microsoft\WindowsApps\python.exe`, which is a
 * reparse point to AppInstallerPythonRedirector.exe: running it opens the Store
 * and exits. It sits on PATH for every account, so `python` resolves to
 * SOMETHING even on a machine with no Python at all — and the launch then
 * "succeeds" while nothing starts.
 *
 * MEASURED 2026-12-19 on this machine: the file is a symlink to
 * `...WindowsApps\Microsoft.DesktopAppInstaller_1.28.239.0_x64__8wekyb3d8bbwe\
 * AppInstallerPythonRedirector.exe`. Matching on the WindowsApps folder rather
 * than the redirector's filename, because the version in that folder name moves
 * with every DesktopAppInstaller update and the target is only readable when
 * the reparse point can be followed.
 */
export function isStorePythonStub(p: string): boolean {
  return /[\\/]Microsoft[\\/]WindowsApps[\\/]/i.test(p || '');
}

/**
 * Where a resolved interpreter came from, as a closed set rather than prose.
 *
 * `via` beside it stays an English sentence for logs and reports. This code is
 * what a SCREEN uses: the panel has to say this in the reader's language, and
 * translating `via` would mean parsing our own prose in a second place and
 * letting the two drift. Added 2026-12-20 when the panel started printing which
 * Python runs the engine — tests/ruTtsSetup.test.ts asserts every value here
 * has both a ja and an en string, so adding a candidate without a translation
 * fails loudly instead of showing a reader a raw key.
 */
export type PythonVia = 'venv' | 'bundled-engine' | 'bundled-shared' | 'bundled-sibling' | 'path';

/**
 * The runtimes Memorhiza fetched for OTHER engines under the same tools folder.
 *
 * ふわふわ's 180W, 2026-12-21, with both sentences on screen two lines apart:
 * ru_tts says "the Python running this engine: tools\ru_tts\runtime\python.exe"
 * and the ears say "no Python installed for this account". Both were true of
 * the thing each one asked about. Neither was true of the machine.
 *
 * The per-engine runtime predates the shared one and only ever belonged to the
 * engine it sat beside, so an account whose only interpreter arrived that way
 * has exactly one engine that can see it. Scanned rather than hardcoded: the
 * next engine must not have to be named here to be found.
 */
export function siblingEngineRuntimes(
  engineDir: string,
  listDirs: (dir: string) => string[],
): string[] {
  const toolsDir = path.dirname(normalizePath(engineDir));
  const self = path.basename(normalizePath(engineDir)).toLowerCase();
  let names: string[] = [];
  try { names = listDirs(toolsDir) || []; } catch { return []; }
  return names
    .filter((n) => n && n.toLowerCase() !== self)
    .sort()
    .map((n) => path.join(toolsDir, n, 'runtime', 'python.exe'));
}

function realListDirs(dir: string): string[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return [];
  }
}

/**
 * Which interpreter should run this .py service?
 *
 * Before 2026-12-19 this was the literal string `python`, handed to cmd, which
 * meant Memorhiza never knew which interpreter (if any) would answer. Two
 * measurements made that a real defect rather than a tidiness problem:
 *
 *  • This machine has NO venv next to voicechanger, and its PATH python
 *    (C:\Program Files\Python310) imports all five requirements. So the old
 *    behaviour is correct HERE and must not change — hence PATH is still a
 *    candidate, just resolved to an absolute path instead of delegated.
 *
 *  • A fresh account can have ONLY the Store stub on PATH. There the old code
 *    launched the redirector, which exits immediately: the window closes, the
 *    port never opens, and the panel reports no reason at all. That is the
 *    "silently dies" half of Tsuyo's report from the pilot account (2026-12-16).
 *
 * Order: venv beside the script (what `requirements.txt` creates) → a real
 * python on PATH → the `py` launcher. The py launcher is LAST deliberately:
 * Doc measured in November that swapping `python` for `py` changed nothing on
 * this machine while fixing his company PC, so it is a fallback for machines
 * that have it, not a better default.
 *
 * Returns an error string rather than throwing, so the caller can put the
 * reason in the panel where a person reads it. The error also carries a
 * `code`, because this is one of the two failures Memorhiza AUTHORS rather
 * than quotes: pip's and vosk's output can only be shown verbatim, but
 * "no Python on this machine" is our own sentence and can therefore be said
 * in the reader's language. ふわふわ's 180W, 2026-12-19: a new user met this
 * exact string, in English, as their first and only explanation.
 */
export function resolvePythonInterpreter(
  scriptPath: string,
  pathEnv: string,
  exists: (p: string) => boolean,
  sharedRuntimePython: string = SHARED_RUNTIME_PYTHON,
  listDirs: (dir: string) => string[] = realListDirs,
): { cmd: string; via: string; viaCode: PythonVia } | { error: string; code: 'no-python'; stub: boolean } {
  const dir = path.dirname(normalizePath(scriptPath));

  // ⚠ Every candidate is recorded here as it is tried, and the failure
  // sentence is BUILT from this list. The old sentence was written by hand and
  // said "looked for venv\Scripts\python.exe next to it, then python.exe and
  // py.exe on PATH" — accurate the day it was typed, and still being shown on
  // 2026-12-21 after two more candidate kinds had been added below it. A reader
  // debugging by that sentence would never think to look in a runtime folder,
  // because the sentence said we had not.
  const tried: string[] = [];
  const probe = (p: string) => { tried.push(p); return exists(p); };

  for (const rel of [['venv', 'Scripts', 'python.exe'], ['.venv', 'Scripts', 'python.exe']]) {
    const p = path.join(dir, ...rel);
    if (probe(p)) return { cmd: p, via: 'venv beside the script', viaCode: 'venv' };
  }

  // A Python that Memorhiza fetched for itself, ComfyUI-style: an embeddable
  // runtime unzipped beside the script, owning its own site-packages and
  // touching nothing else on the machine. ふわふわ asked for this shape by
  // name on 2026-12-19 after her 180W — which has no Python for that account
  // at all — could not get past the first stage of the setup button, and
  // after winget turned out to be absent there too. Measured the same evening:
  // python-3.12.8-embed-amd64.zip is 11.09 MB, takes get-pip, installs
  // vosk-tts + ruaccent, and imports both (355 MB unpacked, no torch).
  //
  // Ranked below a venv because a venv is something a person made deliberately
  // and above PATH because this one's version is known rather than inherited.
  //
  // TWO places, because the first one Memorhiza ever fetched landed beside the
  // engine and is on a real machine now with 304 MB inside it. New ones go to
  // the shared folder, which is the shape ふわふわ asked for on 2026-12-20:
  // one Python for ru_tts, the voice changer and the ears, rather than one per
  // engine. Per-engine first, so a machine that already paid for one keeps it.
  //
  // And then the runtimes that belong to the OTHER engines in the tools folder,
  // because a per-engine runtime is Memorhiza's own property on that machine,
  // not that engine's private possession. See siblingEngineRuntimes.
  {
    const legacy = path.join(dir, 'runtime', 'python.exe');
    if (probe(legacy)) {
      return { cmd: legacy, via: 'runtime bundled by Memorhiza (beside the engine)', viaCode: 'bundled-engine' };
    }
    const shared = normalizePath(sharedRuntimePython);
    if (shared && probe(shared)) {
      return { cmd: shared, via: 'runtime bundled by Memorhiza (shared)', viaCode: 'bundled-shared' };
    }
    for (const p of siblingEngineRuntimes(dir, listDirs)) {
      if (probe(p)) {
        const owner = path.basename(path.dirname(path.dirname(p)));
        return {
          cmd: p,
          via: `runtime bundled by Memorhiza (beside ${owner})`,
          viaCode: 'bundled-sibling',
        };
      }
    }
  }

  const entries = String(pathEnv || '').split(path.delimiter).filter(Boolean);
  for (const name of ['python.exe', 'py.exe']) {
    for (const entry of entries) {
      const p = path.join(normalizePath(entry), name);
      if (isStorePythonStub(p)) continue;
      if (exists(p)) return { cmd: p, via: `${name} on PATH`, viaCode: 'path' };
    }
  }

  // ⚠ `exists` is part of this test. Until 2026-12-19 it was absent, and the
  // sentence below was therefore emitted whenever ANY WindowsApps folder sat
  // on PATH — which on Windows 11 is always, because that is also where winget
  // lives. ふわふわ's 180W had no python.exe there at all (`where python` ->
  // "could not find files"), and Memorhiza told her PATH "has only the
  // Microsoft Store placeholder". A cause nobody observed, stated as fact, in
  // the one line she had to work from.
  const sawStub = entries.some(e => {
    const p = path.join(normalizePath(e), 'python.exe');
    return isStorePythonStub(p) && exists(p);
  });
  return {
    code: 'no-python',
    stub: sawStub,
    error:
      `no Python found for "${scriptPath}" — tried: ${tried.join('; ')}; ` +
      `then python.exe and py.exe across ${entries.length} PATH entries` +
      (sawStub
        ? '. The only one on PATH is the Microsoft Store placeholder, which opens the Store and exits'
        : '. There is no Python installed for this account'),
  };
}

// ── Config ───────────────────────────────────────────────────────────────────

type ServicesFile = Record<
  string,
  {
    services: ServiceDef[];
    monitorIndex?: number;
    outputDeviceId?: string;
    /**
     * The chosen feature — kind, language, microphone, beep. NOT the processes
     * it expands into: those are derived on every start by audioFeatures.ts, so
     * the two cannot drift. See that file's header.
     */
    feature?: FeatureConfig | null;
  }
>;

export function hostKey(): string {
  return (os.hostname() || 'unknown').toLowerCase();
}

async function readFileConfig(): Promise<ServicesFile> {
  try {
    return JSON.parse(await fsp.readFile(SERVICES_FILE, 'utf-8')) || {};
  } catch {
    return {};
  }
}

/**
 * The voice tools moved from <root>/voicechanger to
 * <root>/web-app/tools/voicechanger on 2026-12-10. Saved service paths are
 * absolute, so every install's audio_services.json still names the old place.
 * Folded at the point of use, never written back (same SAVED vs EFFECTIVE
 * rule as agentCapabilities): a path under the old folder that no longer
 * exists, whose twin under the new folder does, is read as the twin.
 */
export function relocateVoicechangerPath(p: string, exists: (q: string) => boolean): string {
  const m = /^(.*)[\\/]voicechanger[\\/]([^\\/]+)$/.exec(p || '');
  if (!m || /[\\/]tools$/i.test(m[1])) return p;
  if (exists(p)) return p;
  const sep = p.includes('\\') && !p.includes('/') ? '\\' : '/';
  const moved = [m[1], 'web-app', 'tools', 'voicechanger', m[2]].join(sep);
  return exists(moved) ? moved : p;
}

export async function loadServices(): Promise<ServiceDef[]> {
  const all = await readFileConfig();
  const services = all[hostKey()]?.services || [];
  return services.map(s => (s && typeof s.path === 'string'
    ? { ...s, path: relocateVoicechangerPath(s.path, fs.existsSync) }
    : s));
}

export async function saveServices(services: ServiceDef[]): Promise<void> {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const all = await readFileConfig();
  const clean = (Array.isArray(services) ? services : []).map((s, i) => ({
    id: String(s.id || `svc${i}`),
    label: String(s.label || `Service ${i + 1}`),
    kind: (['exe', 'python', 'bat'].includes(s.kind) ? s.kind : 'exe') as ServiceKind,
    path: normalizePath(s.path || ''),
    args: Array.isArray(s.args) ? s.args.map(String) : [],
    cwd: normalizePath(s.cwd || ''),
    probe: {
      type: (s.probe?.type === 'process' ? 'process' : 'tcp') as ProbeType,
      ...(s.probe?.port ? { port: Number(s.probe.port) } : {}),
      ...(s.probe?.match ? { match: String(s.probe.match) } : {}),
    },
    enabled: s.enabled !== false,
    ...(s.micName ? { micName: String(s.micName) } : {}),
    // Visible by default: these are interactive console tools, and their output
    // is the only real indication that they're working.
    showConsole: s.showConsole !== false,
  }));
  // Preserve the monitor choice across a service-list save.
  all[hostKey()] = { ...(all[hostKey()] || {}), services: clean };
  await fsp.writeFile(SERVICES_FILE, JSON.stringify(all, null, 2), 'utf-8');
}

/** Monitor the console windows are stacked on. Per-machine, like the services. */
export async function loadMonitorIndex(): Promise<number> {
  const all = await readFileConfig();
  const v = all[hostKey()]?.monitorIndex;
  return typeof v === 'number' && v >= 0 ? v : 0;
}

export async function saveMonitorIndex(index: number): Promise<void> {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const all = await readFileConfig();
  const cur = all[hostKey()] || { services: [] };
  all[hostKey()] = { ...cur, monitorIndex: Math.max(0, Number(index) || 0) };
  await fsp.writeFile(SERVICES_FILE, JSON.stringify(all, null, 2), 'utf-8');
}

// ── Probes ───────────────────────────────────────────────────────────────────

/**
 * Can we open a TCP connection to this local port?
 *
 * Deliberately NOT an HTTP request: voice_changer.py and voice_service.py are
 * `websockets.serve` servers and won't answer a plain GET usefully, so an HTTP
 * probe would report them down while they're running — and Nexus would launch a
 * duplicate that then fails to bind the port. A socket connect is
 * protocol-agnostic and correct for HTTP, WebSocket and anything else.
 */
export function isPortOpen(port: number, timeoutMs = 800): Promise<boolean> {
  return new Promise(resolve => {
    const sock = new net.Socket();
    let done = false;
    const finish = (v: boolean) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve(v);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
    sock.connect(port, '127.0.0.1');
  });
}

function psQuote(s: string): string {
  return `'${String(s).replace(/'/g, "''")}'`;
}

function runPowerShell(script: string, timeoutMs = 10000): Promise<string> {
  return new Promise(resolve => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: timeoutMs, windowsHide: true },
      (err, stdout) => resolve(err ? '' : String(stdout || '').trim())
    );
  });
}

/**
 * PID of a process whose command line contains `match`, or 0.
 *
 * Matching on the command line — not the image name — is required because the
 * two speech recognizers are the same recognize.exe and differ only in their
 * `--out_yukacone` port.
 *
 * TWO GUARDS AGAINST FALSE POSITIVES, both learned the hard way:
 *
 * 1. `$_.ProcessId -ne $PID` — the PowerShell process running this very query
 *    has the search string in ITS OWN command line, so an unguarded query
 *    always "finds" itself. That made a stopped recognizer look like it was
 *    running, which would make "Run Audio Session" silently skip starting it.
 *
 * 2. `imageName` narrows to the right executable, so a text editor with the
 *    port number in its title, or a shell scrolled past the command, can't
 *    masquerade as the service.
 */
export async function findPidByCommandLine(match: string, imageName?: string): Promise<number> {
  if (!match) return 0;
  const filter = imageName ? ` -Filter ${psQuote(`Name='${imageName.replace(/'/g, "''")}'`)}` : '';
  const out = await runPowerShell(
    `Get-CimInstance Win32_Process${filter} | ` +
    `Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like ${psQuote('*' + match + '*')} } | ` +
    `Select-Object -First 1 -ExpandProperty ProcessId`
  );
  const pid = parseInt(out, 10);
  return Number.isFinite(pid) ? pid : 0;
}

/**
 * Image name a service's process will appear under in the process table.
 *
 * `python.exe` is right for both interpreters resolvePythonInterpreter normally
 * picks: a venv's Scripts\python.exe and a PATH install are both named
 * python.exe. ⚠ NOT MEASURED: what the `py` launcher (last candidate, absent
 * from this machine's services) shows up as — if it stays as py.exe rather than
 * re-execing python.exe, the probe would miss it and report a running service
 * as stopped. Unchanged from before this note; a machine that actually uses the
 * launcher is the only place it can be measured.
 */
function imageNameFor(def: ServiceDef): string | undefined {
  if (def.kind === 'python') return 'python.exe';
  if (def.kind === 'bat') return undefined;   // cmd.exe wrapper may already be gone
  const base = path.basename(normalizePath(def.path) || '');
  return base || undefined;
}

/** PID listening on a local TCP port, or 0. */
export async function findPidByPort(port: number): Promise<number> {
  const out = await runPowerShell(
    `(Get-NetTCPConnection -State Listen -LocalPort ${Number(port)} -ErrorAction SilentlyContinue | ` +
    `Select-Object -First 1).OwningProcess`
  );
  const pid = parseInt(out, 10);
  return Number.isFinite(pid) ? pid : 0;
}

export async function probeService(def: ServiceDef): Promise<{ running: boolean; pid?: number }> {
  if (def.probe?.type === 'process') {
    const pid = await findPidByCommandLine(def.probe.match || def.path, imageNameFor(def));
    return { running: pid > 0, pid: pid || undefined };
  }
  const port = Number(def.probe?.port || 0);
  if (!port) return { running: false };
  const running = await isPortOpen(port);
  // The PID lookup costs a PowerShell spawn, so only pay it when something is
  // actually there (and it's what Stop needs).
  return running ? { running, pid: (await findPidByPort(port)) || undefined } : { running: false };
}

export async function getServiceStatuses(): Promise<ServiceStatus[]> {
  const defs = await loadServices();
  return Promise.all(
    defs.map(async d => {
      // Probe exactly once per service: a process probe costs a PowerShell
      // spawn, and calling it twice per row would double the panel's latency.
      const p = await probeService(d);
      return {
        ...d,
        running: p.running,
        pid: p.pid,
        pathExists: !!d.path && fs.existsSync(normalizePath(d.path)),
      };
    })
  );
}

// ── Microphones ──────────────────────────────────────────────────────────────

export interface MicDevice { index: number; name: string; }

/**
 * Ask recognize.exe for the current microphone list (`--print_mics`).
 *
 * Output is one `N : Name` per line. Device names can contain Japanese, and the
 * bundled exe writes them in the console's ANSI codepage rather than UTF-8, so
 * mojibake is detected and re-decoded as Shift-JIS — the same fallback the
 * shell tool uses.
 */
export function listMics(exePath: string, timeoutMs = 20000): Promise<MicDevice[]> {
  return new Promise(resolve => {
    const exe = normalizePath(exePath);
    if (!exe || !fs.existsSync(exe)) return resolve([]);
    execFile(
      exe,
      ['--print_mics'],
      { cwd: path.dirname(exe), timeout: timeoutMs, windowsHide: true, encoding: 'buffer', maxBuffer: 4 * 1024 * 1024 },
      (_err, stdout) => {
        const buf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(String(stdout || ''));
        let text = buf.toString('utf-8');
        if (text.includes('�')) {
          try { text = new TextDecoder('shift_jis').decode(buf); } catch { /* keep utf-8 */ }
        }
        const mics: MicDevice[] = [];
        for (const line of text.split(/\r?\n/)) {
          const m = /^\s*(\d+)\s*:\s*(.+?)\s*$/.exec(line);
          if (m) mics.push({ index: Number(m[1]), name: m[2] });
        }
        resolve(mics);
      }
    );
  });
}

/**
 * Substitute the CURRENT index for a service's saved microphone name.
 *
 * Matching is prefix-based because recognize.exe truncates names in its own
 * listing ("CABLE-A Output (VB-Audio Virtua" — no closing paren), so an exact
 * comparison against a full Windows device name would never match.
 *
 * Returns the args unchanged plus a warning when the device is gone, rather
 * than silently launching against whatever now happens to sit at that index.
 */
/** True when a path looks like the speech recognizer (the only thing taking --mic). */
export function looksLikeRecognizer(p: string): boolean {
  return /recognize(-gui)?\.exe$/i.test(normalizePath(p || ''));
}

/**
 * The native ear engine shipped inside this clone.
 *
 * Absolute, derived from cwd like DATA_DIR above, so it is a fact about where
 * Memorhiza is installed rather than a value anybody has to supply.
 */
export function bundledEarEngine(): string {
  return path.resolve(process.cwd(), EAR_ENGINE_REL);
}

/**
 * Ask the native ear for the machine's input devices (`--list-devices`).
 *
 * The second source for the same list. Until now there was exactly one —
 * recognize.exe — and on a machine without it the microphone dropdown could
 * only say "No recognizer found", which is a sentence about Memorhiza's own
 * missing dependency dressed up as a fact about the machine's hardware.
 *
 * ⚠ `-X utf8` rather than `-I`. Device names contain Japanese — this machine
 * reports "プライマリ サウンド キャプチャ ドライバー" — and Python on Windows
 * encodes stdout in the console codepage unless told otherwise. UTF-8 mode is
 * what tells it. The environment route to the same place (PYTHONIOENCODING) is
 * the one that failed earlier tonight under `-I`, because isolated mode
 * discards every PYTHON* variable, including the one set to fix this.
 */
export function listEarDevices(
  enginePath: string,
  timeoutMs = 30000,
  loopback = false,
): Promise<MicDevice[]> {
  return new Promise(resolve => {
    const engine = normalizePath(enginePath);
    if (!engine || !fs.existsSync(engine)) return resolve([]);
    const py = resolvePythonInterpreter(engine, process.env.PATH || '', fs.existsSync);
    if ('error' in py) return resolve([]);
    execFile(
      py.cmd,
      // ⚠ The flag goes to the engine, not just to the capture. Asking for
      // microphones while the panel is offering OUTPUT endpoints would fill the
      // dropdown with names the engine then refuses, and the refusal only shows
      // up later, inside a console window.
      ['-X', 'utf8', engine, '--list-devices', ...(loopback ? ['--loopback'] : [])],
      { cwd: path.dirname(engine), timeout: timeoutMs, windowsHide: true, encoding: 'utf-8', maxBuffer: 4 * 1024 * 1024 },
      (_err, stdout) => resolve(parseEarDevices(String(stdout || ''))),
    );
  });
}

/**
 * Find a recognizer executable among the configured services.
 *
 * The microphone list is a property of the MACHINE, not of one service row, so
 * enumerating it must not depend on which row the user happened to click.
 */
export async function findRecognizerPath(): Promise<string> {
  for (const s of await loadServices()) {
    const p = normalizePath(s.path || '');
    if (looksLikeRecognizer(p) && fs.existsSync(p)) return p;
  }
  return '';
}

export async function resolveArgs(def: ServiceDef): Promise<{ args: string[]; warning?: string }> {
  const args = [...(def.args || [])];
  if (!def.micName) return { args };

  // The native ear takes the NAME, so there is nothing to look up: it matches
  // the substring itself at launch and refuses to start when no device carries
  // it. Resolving an index here and passing it on would select nothing at all,
  // and it would do so quietly.
  if (isNativeEar(def.path)) return { args: earMicArgs(args, def.micName) };

  // Only the recognizer accepts --mic. Inventing the flag for anything else
  // would hand an unknown argument to a tool that doesn't understand it — the
  // voice changer, for instance, manages its own devices via
  // device_settings.json and would choke on it.
  const hasMicFlag = args.includes('--mic');
  if (!hasMicFlag && !looksLikeRecognizer(def.path)) {
    return { args, warning: 'this service does not take --mic; the selected microphone was ignored' };
  }

  const mics = await listMics(def.path);
  if (!mics.length) return { args, warning: 'could not read the microphone list; using saved arguments as-is' };

  const want = def.micName.trim().toLowerCase();
  const hit =
    mics.find(m => m.name.toLowerCase() === want) ||
    mics.find(m => m.name.toLowerCase().startsWith(want)) ||
    mics.find(m => want.startsWith(m.name.toLowerCase()));

  if (!hit) {
    return { args, warning: `microphone "${def.micName}" is not connected — NOT started` };
  }

  const i = args.indexOf('--mic');
  if (i >= 0 && i + 1 < args.length) args[i + 1] = String(hit.index);
  else args.push('--mic', String(hit.index));

  return { args };
}

// ── Console window titles & placement ────────────────────────────────────────

/**
 * Title given to a service's console window.
 *
 * Deliberately ASCII-only and prefixed with a fixed marker. Two reasons:
 * the title is set through `cmd`, where a non-ASCII label ("Recognition — my
 * mic → 13000") can be mangled by the console codepage; and the arranger finds
 * windows BY TITLE, so it has to be something we can still match afterwards.
 * The id is included because labels are user-editable and need not be unique.
 */
export function consoleTitleFor(def: ServiceDef): string {
  const ascii = (def.label || '').replace(/[^\x20-\x7E]/g, '').replace(/["&|<>^()]/g, ' ').replace(/\s+/g, ' ').trim();
  return `Nexus ${def.id}${ascii ? ` - ${ascii}` : ''}`.slice(0, 120);
}

export interface MonitorInfo {
  index: number;
  device: string;
  primary: boolean;
  x: number; y: number; width: number; height: number;
  workX: number; workY: number; workWidth: number; workHeight: number;
}

/** Enumerate monitors with their virtual-desktop coordinates. */
export async function listMonitors(): Promise<MonitorInfo[]> {
  const out = await runPowerShell(
    `Add-Type -AssemblyName System.Windows.Forms; ` +
    `$i = 0; [System.Windows.Forms.Screen]::AllScreens | ForEach-Object { ` +
    `  [PSCustomObject]@{ index=$i; device=$_.DeviceName; primary=$_.Primary; ` +
    `    x=$_.Bounds.X; y=$_.Bounds.Y; width=$_.Bounds.Width; height=$_.Bounds.Height; ` +
    `    workX=$_.WorkingArea.X; workY=$_.WorkingArea.Y; workWidth=$_.WorkingArea.Width; workHeight=$_.WorkingArea.Height }; ` +
    `  $i++ } | ConvertTo-Json -Compress`,
    15000
  );
  if (!out) return [];
  try {
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

export interface ArrangeResult { title: string; ok: boolean; }

/**
 * Stack the running services' console windows down the chosen monitor.
 *
 * Uses SetWindowPos through P/Invoke because Windows has no cmdlet for moving
 * another process's window. Windows are matched by the title set at launch;
 * anything not currently on screen is simply skipped, so arranging a partially
 * started session is safe.
 *
 * Positioning uses the WORKING area, not the full bounds, so windows don't end
 * up underneath the taskbar.
 */
export async function arrangeWindows(monitorIndex: number, titles: string[]): Promise<ArrangeResult[]> {
  if (!titles.length) return [];
  const monitors = await listMonitors();
  const mon = monitors[monitorIndex] || monitors.find(m => m.primary) || monitors[0];
  if (!mon) return titles.map(t => ({ title: t, ok: false }));

  const n = titles.length;
  const slotH = Math.floor(mon.workHeight / n);
  const rects = titles.map((t, i) => ({
    title: t,
    x: mon.workX,
    y: mon.workY + i * slotH,
    // Last slot absorbs the rounding remainder so the stack ends flush.
    h: i === n - 1 ? mon.workHeight - slotH * (n - 1) : slotH,
    w: mon.workWidth,
  }));

  const psList = rects
    .map(r => `@{title=${psQuote(r.title)};x=${r.x};y=${r.y};w=${r.w};h=${r.h}}`)
    .join(',');

  const script = `
$sig = @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public class NxWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
}
'@
Add-Type -TypeDefinition $sig -ErrorAction SilentlyContinue
$wins = New-Object System.Collections.ArrayList
$cb = [NxWin+EnumProc]{
  param($h, $l)
  if ([NxWin]::IsWindowVisible($h)) {
    $sb = New-Object System.Text.StringBuilder 512
    [void][NxWin]::GetWindowText($h, $sb, 512)
    $t = $sb.ToString()
    if ($t) { [void]$wins.Add([PSCustomObject]@{ h = $h; t = $t }) }
  }
  return $true
}
[void][NxWin]::EnumWindows($cb, [IntPtr]::Zero)
$targets = @(${psList})
$res = foreach ($tg in $targets) {
  $m = $wins | Where-Object { $_.t -like ('*' + $tg.title + '*') } | Select-Object -First 1
  if ($m) {
    [void][NxWin]::ShowWindow($m.h, 9)
    $ok = [NxWin]::SetWindowPos($m.h, [IntPtr]::Zero, $tg.x, $tg.y, $tg.w, $tg.h, 0x0014)
    [PSCustomObject]@{ title = $tg.title; ok = [bool]$ok }
  } else {
    [PSCustomObject]@{ title = $tg.title; ok = $false }
  }
}
$res | ConvertTo-Json -Compress
`.trim();

  const out = await runPowerShell(script, 25000);
  try {
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return titles.map(t => ({ title: t, ok: false }));
  }
}

// ── Windows default output device ────────────────────────────────────────────
//
// IMPORTANT CAVEAT: Windows exposes no PUBLIC API for changing the default
// audio endpoint. Every tool that does it (nircmd, SoundVolumeView,
// AudioDeviceCmdlets) drives the same undocumented COM interface, IPolicyConfig,
// and that is what is used below. None of those tools are installed here, so
// calling it directly avoids adding an external dependency. It has been stable
// across Windows 10 and 11, but it is not a supported API and could break in a
// future release — that risk is the price of the feature existing at all.

export interface OutputDevice { id: string; name: string; isDefault?: boolean; }

/**
 * Active audio RENDER endpoints, read from the MMDevices registry.
 *
 * DeviceState 1 = active; unplugged and disabled endpoints are filtered out so
 * the list matches what Windows itself shows. The display name joins the device
 * description with the endpoint name ("Speakers" + "Steam Streaming Speakers"),
 * which is how they appear in the sound control panel.
 */
export async function listOutputDevices(): Promise<OutputDevice[]> {
  const script = `
$base = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\MMDevices\\Audio\\Render'
$out = Get-ChildItem $base -ErrorAction SilentlyContinue | ForEach-Object {
  $st = (Get-ItemProperty -Path $_.PSPath -ErrorAction SilentlyContinue).DeviceState
  if ($st -eq 1) {
    $p = Get-ItemProperty -Path (Join-Path $_.PSPath 'Properties') -ErrorAction SilentlyContinue
    $desc = $p.'{a45c254e-df1c-4efd-8020-67d146a850e0},2'
    $endp = $p.'{b3f8fa53-0004-438e-9003-51a46e139bfc},6'
    $name = if ($endp -and $desc) { "$desc ($endp)" } elseif ($desc) { $desc } else { $_.PSChildName }
    [PSCustomObject]@{ id = '{0.0.0.00000000}.' + $_.PSChildName; name = $name }
  }
}
$out | Sort-Object name | ConvertTo-Json -Compress
`.trim();
  const raw = await runPowerShell(script, 20000);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

/** Make a render endpoint the default for console, multimedia and communications. */
export async function setDefaultOutputDevice(deviceId: string): Promise<{ ok: boolean; error?: string }> {
  if (!deviceId) return { ok: false, error: 'no device selected' };
  const script = `
$sig = @'
using System;
using System.Runtime.InteropServices;
[Guid("f8679f50-850a-41cf-9c72-430f290290c8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IPolicyConfig {
  [PreserveSig] int GetMixFormat(string d, IntPtr f);
  [PreserveSig] int GetDeviceFormat(string d, bool b, IntPtr f);
  [PreserveSig] int ResetDeviceFormat(string d);
  [PreserveSig] int SetDeviceFormat(string d, IntPtr a, IntPtr b);
  [PreserveSig] int GetProcessingPeriod(string d, bool b, IntPtr a, IntPtr c);
  [PreserveSig] int SetProcessingPeriod(string d, IntPtr p);
  [PreserveSig] int GetShareMode(string d, IntPtr m);
  [PreserveSig] int SetShareMode(string d, IntPtr m);
  [PreserveSig] int GetPropertyValue(string d, bool b, IntPtr k, IntPtr v);
  [PreserveSig] int SetPropertyValue(string d, bool b, IntPtr k, IntPtr v);
  [PreserveSig] int SetDefaultEndpoint(string d, int role);
  [PreserveSig] int SetEndpointVisibility(string d, bool v);
}
[ComImport, Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9")]
public class CPolicyConfigClient { }
// The QueryInterface cast has to happen INSIDE C#. PowerShell 5.1 cannot
// convert a System.__ComObject to a custom interface (casting it throws, even
// though the QI itself succeeds), so the whole call is wrapped in a static
// method and PowerShell only ever touches a string and an int.
public static class NxAudio {
  public static int SetDefault(string id) {
    IPolicyConfig cfg = (IPolicyConfig)new CPolicyConfigClient();
    int last = 0;
    // Roles: 0 eConsole, 1 eMultimedia, 2 eCommunications — all three, which is
    // what the sound control panel does for "Set as default device".
    for (int r = 0; r < 3; r++) { int h = cfg.SetDefaultEndpoint(id, r); if (h != 0) last = h; }
    return last;
  }
}
'@
Add-Type -TypeDefinition $sig -ErrorAction SilentlyContinue
$hr = [NxAudio]::SetDefault(${psQuote(deviceId)})
if ($hr -ne 0) { "ERR:0x{0:X8}" -f $hr } else { "OK" }
`.trim();

  const out = await runPowerShell(script, 20000);
  if (out.startsWith('OK')) return { ok: true };
  return { ok: false, error: out ? `IPolicyConfig returned ${out}` : 'no response from PowerShell' };
}

export async function loadOutputDeviceId(): Promise<string> {
  const all = await readFileConfig();
  return all[hostKey()]?.outputDeviceId || '';
}

export async function saveOutputDeviceId(id: string): Promise<void> {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const all = await readFileConfig();
  const cur = all[hostKey()] || { services: [] };
  all[hostKey()] = { ...cur, outputDeviceId: String(id || '') };
  await fsp.writeFile(SERVICES_FILE, JSON.stringify(all, null, 2), 'utf-8');
}

// ── Start / stop ─────────────────────────────────────────────────────────────

export interface ActionResult {
  id: string;
  label: string;
  ok: boolean;
  message: string;
}

// Gap between launches in a session start. Long enough to keep servers ahead of
// the recognizers that feed them, short enough that the request still returns
// promptly.
const LAUNCH_STAGGER_MS = 1200;

/** `/` → `\`. In cmd, `/` introduces a switch, so `/D C:/dev/foo` makes `start`
 *  read `/dev` and `/foo` as options and fail. Every path has to be converted,
 *  no matter how it was typed or stored. */
const toWinPath = (p: string) => p.replace(/\//g, '\\');

/**
 * True when an argument is a Windows filesystem path — a drive letter followed
 * by a separator, or a UNC share.
 *
 * ⚠ The existence of this test is the fix for a measured launch failure. Until
 * 2026-12-20 cmdQuoteArg converted `/` to `\` in EVERY argument, and that was
 * invisible for seven months because every service's arguments were paths,
 * ports or flags. The native ear is the first with an argument that contains a
 * slash and is NOT a path: a HuggingFace repo id. The wrapper handed the engine
 *
 *     --model kotoba-tech\kotoba-whisper-v2.0-faster
 *
 * and faster-whisper answered, verbatim: "Invalid model size
 * 'kotoba-tech\kotoba-whisper-v2.0-faster', expected one of: tiny.en, tiny …".
 * The engine opened its status port, failed on the model and exited; from the
 * panel that is indistinguishable from a slow boot.
 *
 * Non-paths are passed through untouched rather than converted, because cmd
 * does not reinterpret the arguments of an external program — only `start`'s
 * own switches, which is why `toWinPath` still applies to the paths above.
 */
function looksLikeWindowsPath(a: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(a) || /^[\\/]{2}[^\\/]/.test(a);
}

/** Quote one argument the way cmd needs it. Single source on purpose: the
 *  wrapper below and the inline fallback must produce the SAME arguments, or a
 *  service would receive different ones depending on whether the wrapper could
 *  be written — a difference nobody would think to look for. */
function cmdQuoteArg(a: string): string {
  const v = looksLikeWindowsPath(a) ? toWinPath(a) : a;
  return /[\s"]/.test(v) ? `"${v.replace(/"/g, '')}"` : v;
}

export function cmdLineFor(command: string, argv: string[]): string {
  return [`"${toWinPath(command)}"`, ...argv.map(cmdQuoteArg)].join(' ');
}

/** Where the per-service launch wrappers live. One file per service, rewritten
 *  on every start and kept afterwards, so the exact command line that ran can
 *  be read back later. */
const LAUNCH_DIR = path.join(DATA_DIR, 'audio_launch');

/** File name for a service's wrapper. Derived from the id ONLY — never from the
 *  service's path, so that the wrapper's command line cannot contain anything a
 *  process probe matches. The allow-list also keeps an id like `../../x` from
 *  writing outside LAUNCH_DIR. */
export function wrapperNameFor(id: string): string {
  const safe = String(id || '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 60);
  return `${safe.replace(/^\.+/, '') || 'service'}.cmd`;
}

/**
 * Write a .cmd that runs the service and then KEEPS THE WINDOW OPEN.
 *
 * Without this, a service that dies at once takes its console window with it.
 * The failure is then invisible: the panel says "launching…", the window blinks
 * and is gone, and the reason — a missing module, a wrong interpreter, a path
 * that doesn't exist — is never shown to anyone. That is what happened on the
 * company PC: Doc reported (2026-12-01) that the single biggest cost of the
 * investigation was that Lizard-kun's window closed before the error could be
 * read.
 *
 * Why a FILE and not `start … cmd /c "<command> … || pause"`:
 *
 *  • QUOTING. cmd re-parses whatever Node hands `start`; a second `cmd /c` adds
 *    a third parser. Writing the bytes into a file removes two of them.
 *  • THE PROCESS PROBE. probeService() matches a substring of a process's
 *    COMMAND LINE. An inline wrapper would put the service's own path onto
 *    cmd.exe's command line, so for kind:'bat' — which carries no image-name
 *    filter — the probe could match the WRAPPER and report a dead service as
 *    running, for as long as the wrapper sat at its `pause`. This file's
 *    command line contains only its own path, which no probe matches.
 *
 * ASCII only, deliberately. These consoles run under the machine's OEM code
 * page (932 here) and the services print Japanese; writing this text as UTF-8
 * would show mojibake, and `chcp 65001` would change the code page for the
 * service's own output too.
 *
 * Returns '' if the file could not be written — the caller then falls back to
 * the old inline form, because a service that starts with an unreadable failure
 * is still better than one that cannot start.
 */
/** A name fit for an `echo` line in an ASCII .cmd.
 *
 *  Non-ASCII goes FIRST, before the cmd metacharacters, and that order is the
 *  whole point. Node's 'ascii' encoding masks each code unit to 7 bits, so a
 *  character that passed a metachar check as `＆` (U+FF06) would be written as
 *  byte 0x06 — and U+3026 would be written as a literal `&`. Dropping the
 *  metachars first would let such a character through and then turn it into
 *  syntax on the way to disk. */
function asciiName(label: string, id: string): string {
  const clean = (s: string) =>
    String(s || '')
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/[%"&<>|^]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  return clean(label) || clean(id) || 'service';
}

export function buildLaunchWrapperBody(
  label: string,
  id: string,
  cwd: string,
  command: string,
  argv: string[],
): string {
  const safeLabel = asciiName(label, id);
  return [
    '@echo off',
    `cd /d "${toWinPath(cwd)}"`,
    cmdLineFor(command, argv),
    'echo.',
    `echo [Memorhiza] "${safeLabel}" exited with code %ERRORLEVEL%.`,
    'echo This window stays open so the error above can be read. Press a key to close it.',
    'pause > nul',
    '',
  ].join('\r\n');
}

function listFilesSafe(dir: string): string[] {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/** Write the sys.path shim for one script; '' when it could not be written. */
async function writeShim(scriptPath: string, label: string): Promise<string> {
  try {
    await fsp.mkdir(LAUNCH_DIR, { recursive: true });
    const file = path.join(LAUNCH_DIR, shimNameFor(scriptPath));
    await fsp.writeFile(file, shimBody(scriptPath, label), 'utf-8');
    return file;
  } catch (e: any) {
    console.log(`[audio-session] shim not written: ${e?.message || e}`);
    return '';
  }
}

async function writeLaunchWrapper(
  def: ServiceDef,
  cwd: string,
  command: string,
  argv: string[],
): Promise<string> {
  const body = buildLaunchWrapperBody(def.label, def.id, cwd, command, argv);
  // Only the label is forced to ASCII; paths are left exactly as configured.
  // So anything non-ASCII still in the body came from cwd, command or an arg —
  // and writing those through Node's 'ascii' encoding would mask them to other
  // characters, producing a wrapper that points somewhere else entirely. Fall
  // back to the inline form, which is what has been running for those paths all
  // along.
  if (/[^\x00-\x7F]/.test(body)) {
    console.log(
      `[audio-session] wrapper skipped for "${def.label}": the command line is not ASCII ` +
      `(a path or argument has non-ASCII characters) — launching inline instead`,
    );
    return '';
  }
  try {
    await fsp.mkdir(LAUNCH_DIR, { recursive: true });
    const file = path.join(LAUNCH_DIR, wrapperNameFor(def.id));
    await fsp.writeFile(file, body, 'ascii');
    return file;
  } catch (e: any) {
    console.log(`[audio-session] wrapper not written for "${def.label}": ${e.message}`);
    return '';
  }
}

export async function startService(def: ServiceDef): Promise<ActionResult> {
  const base = { id: def.id, label: def.label };
  const exePath = normalizePath(def.path);

  const already = await probeService(def);
  if (already.running) return { ...base, ok: true, message: 'already running' };

  if (!exePath) return { ...base, ok: false, message: 'no path configured' };
  if (!fs.existsSync(exePath)) return { ...base, ok: false, message: `not found: ${exePath}` };

  // cwd matters: these tools resolve models, dictionaries and relative log
  // paths against their own directory (voice_changer.bat does `cd` implicitly by
  // running from that folder).
  const cwd = normalizePath(def.cwd || '') || path.dirname(exePath);

  // Resolve the saved microphone NAME to whatever index it holds right now.
  const { args: resolvedArgs, warning } = await resolveArgs(def);
  if (warning && /NOT started/.test(warning)) {
    // Refuse rather than launch against the wrong device. Starting recognition
    // on some other input is worse than not starting: it looks like it worked.
    return { ...base, ok: false, message: warning };
  }

  let command: string;
  let argv: string[];
  if (def.kind === 'python') {
    // Refuse rather than launch an interpreter that will die on import or on
    // the Store redirector: the console window closes with it, so a launch that
    // "worked" is indistinguishable from one that never ran. See
    // resolvePythonInterpreter for what each outcome was measured to mean.
    const py = resolvePythonInterpreter(exePath, process.env.PATH || '', fs.existsSync);
    if ('error' in py) return { ...base, ok: false, message: py.error };
    console.log(`[audio-session] "${def.label}" interpreter: ${py.cmd} (${py.via})`);
    command = py.cmd;
    argv = [exePath, ...resolvedArgs];
    // An embeddable interpreter does not put the script's own folder on
    // sys.path, so `import nexus_identity` from voice_service.py dies there.
    // See pythonShim.ts — this is a no-op for a venv or a PATH interpreter.
    if (needsPathShim(py.cmd, listFilesSafe)) {
      const shim = await writeShim(exePath, def.label);
      if (shim) {
        console.log(`[audio-session]   via sys.path shim: ${shim}`);
        argv = [shim, ...resolvedArgs];
      } else {
        // Said out loud rather than launched anyway: the import error that
        // follows names a module, not an interpreter, and reads as a missing
        // file on a machine where the file is present.
        console.log(
          `[audio-session]   WARNING: ${py.cmd} omits the script directory from ` +
          `sys.path and the shim could not be written — sibling imports will fail`,
        );
      }
    }
  } else if (def.kind === 'bat') {
    command = 'cmd.exe';
    argv = ['/c', exePath, ...resolvedArgs];
  } else {
    command = exePath;
    argv = [...resolvedArgs];
  }

  try {
    if (def.showConsole !== false) {
      // A visible console window. Node's `detached: true` sets DETACHED_PROCESS,
      // which gives the child NO console at all — that's why level meters and
      // startup banners disappeared. `start` is the way to get CREATE_NEW_CONSOLE
      // from a command line.
      //
      // Built as ONE string with shell:true rather than an argv array, because
      // cmd re-parses whatever Node hands it and the two quoting rules don't
      // compose. One thing this must get right beyond the path conversion:
      //
      //  • The `""` title placeholder. Without it `start` takes the first
      //    quoted token — our executable path — as the window title and
      //    launches nothing at all.
      const title = consoleTitleFor(def);
      // Through a wrapper when one can be written, so that a service which dies
      // immediately leaves its reason on screen instead of taking the window
      // with it. The fallback is byte-identical to what ran before.
      const wrapper = await writeLaunchWrapper(def, cwd, command, argv);
      const parts = [
        'start',
        `"${title}"`,
        '/D',
        `"${toWinPath(cwd)}"`,
        wrapper ? wrapperCommand(wrapper) : cmdLineFor(command, argv),
      ];
      const line = parts.join(' ');
      console.log(`[audio-session] start "${def.label}": ${line}`);
      if (wrapper) console.log(`[audio-session]   via wrapper: ${cmdLineFor(command, argv)}`);
      const child = spawn(line, { cwd, detached: true, stdio: 'ignore', shell: true, windowsHide: false });
      child.unref();
    } else {
      // No wrapper here: it ends in `pause`, which reads the keyboard. With no
      // console attached that would wait for a key that can never arrive.
      console.log(`[audio-session] start "${def.label}" (headless): ${command} ${argv.join(' ')}`);
      const child = spawn(command, argv, { cwd, detached: true, stdio: 'ignore', windowsHide: false });
      child.unref();
    }
  } catch (e: any) {
    return { ...base, ok: false, message: `launch failed: ${e.message}` };
  }

  // Return as soon as it's launched. Waiting here for the port to open blocked
  // the HTTP response — and therefore the whole panel, including Stop — for up
  // to 45 seconds PER SERVICE; a four-service session took over three minutes
  // during which nothing could be cancelled. Readiness is reported by the
  // panel's status poll instead.
  //
  // This used to claim that "the service's own console window shows progress
  // and any startup error directly". That was only ever true of a service that
  // lived long enough to be read: a process that died on its first import took
  // the window with it, and the claim then pointed at a window that no longer
  // existed. The wrapper above is what makes the sentence true; the claim came
  // first by about two months.
  return { ...base, ok: true, message: 'launching…' };
}

// Explicit /c: START otherwise opens a .cmd with /k, leaving a shell behind.
// CALL keeps paths containing spaces quoted without another /c quote layer.
export function wrapperCommand(file: string): string {
  return `cmd.exe /d /c call "${toWinPath(file)}"`;
}

// Stop only the dedicated wrapper that is an ancestor of this live service.
// An unrelated console (or an old failed launch waiting at pause) must survive.
// A venv launcher or bundled executable can sit between the listener and cmd.
export function serviceStopScript(pid: number, file: string): string {
  const suffix = wrapperCommand(file).slice('cmd.exe'.length);
  return `
$target = ${pid}
$p = Get-CimInstance Win32_Process -Filter "ProcessId=$target"
for ($i = 0; $p -and $i -lt 5; $i++) {
  $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)"
  if (!$parent -or $parent.CreationDate -gt $p.CreationDate) { break }
  if ($parent.Name -eq 'cmd.exe' -and $parent.CommandLine -and
      $parent.CommandLine.EndsWith(${psQuote(suffix)}, [StringComparison]::OrdinalIgnoreCase)) {
    $target = $parent.ProcessId
    break
  }
  $p = $parent
}
taskkill /PID $target /T /F`;
}

export async function stopService(def: ServiceDef): Promise<ActionResult> {
  const base = { id: def.id, label: def.label };
  const { running, pid } = await probeService(def);
  if (!running) return { ...base, ok: true, message: 'already stopped' };
  if (!pid) return { ...base, ok: false, message: 'running but PID could not be determined' };

  // /T also kills children — recognize.exe is a PyInstaller bundle that spawns
  // its own worker, and killing only the parent would orphan it.
  await runPowerShell(serviceStopScript(pid, path.join(LAUNCH_DIR, wrapperNameFor(def.id))));

  for (let i = 0; i < 10; i++) {
    await new Promise(r => setTimeout(r, 300));
    if (!(await probeService(def)).running) {
      console.log(`[audio-session] stopped "${def.label}" (pid ${pid})`);
      return { ...base, ok: true, message: 'stopped' };
    }
  }
  return { ...base, ok: false, message: `PID ${pid} did not exit` };
}

/**
 * Start every enabled service, in list order — servers must be listening before
 * the recognizers that push text at them come up. Sequential, not parallel, for
 * the same reason.
 */
export async function startSession(): Promise<ActionResult[]> {
  const defs = (await loadServices()).filter(d => d.enabled !== false);
  const out: ActionResult[] = [];

  // Switch the Windows default output FIRST, before anything opens an audio
  // device. Applications pick their endpoint when they start, so flipping the
  // default afterwards would leave the services already bound to the old one.
  const wantDevice = await loadOutputDeviceId();
  if (wantDevice) {
    const devices = await listOutputDevices();
    const dev = devices.find(d => d.id === wantDevice);
    if (!dev) {
      out.push({ id: '_output', label: 'Default output device', ok: false, message: 'saved device is not currently available' });
    } else {
      const r = await setDefaultOutputDevice(wantDevice);
      out.push({
        id: '_output', label: 'Default output device', ok: r.ok,
        message: r.ok ? `switched to ${dev.name}` : (r.error || 'failed'),
      });
    }
  }

  for (let i = 0; i < defs.length; i++) {
    out.push(await startService(defs[i]));
    // A short stagger preserves launch ORDER (a recognizer should not start
    // pushing text at a socket that isn't bound yet) without reintroducing the
    // old behaviour of blocking until each one is fully ready.
    if (i < defs.length - 1) await new Promise(r => setTimeout(r, LAUNCH_STAGGER_MS));
  }
  return out;
}

/** Stop in reverse order, so producers go down before their consumers. */
export async function stopSession(): Promise<ActionResult[]> {
  const defs = (await loadServices()).filter(d => d.enabled !== false).reverse();
  const out: ActionResult[] = [];
  for (const d of defs) out.push(await stopService(d));
  return out;
}

// ── Features ─────────────────────────────────────────────────────────────────

/**
 * Absolute paths for the feature composition, resolved on THIS machine.
 *
 * Kept out of audioFeatures.ts so that file stays pure and its decisions stay
 * testable without a filesystem. The ear engine ships inside the repository and
 * the three sinks inside tools/voicechanger, so none of these is a question for
 * the person installing — ふわふわ, 2026-12-19: "パスなんてユーザーがインストール
 * する必要ないじゃないですか？"
 */
export function featurePaths(): FeaturePaths {
  return {
    earEngine: bundledEarEngine(),
    voiceService: path.join(VOICECHANGER_DIR, 'voice_service.py'),
    voiceServiceConfirm: path.join(VOICECHANGER_DIR, 'voice_service_confirm.py'),
    voiceChanger: path.join(VOICECHANGER_DIR, 'voice_changer.py'),
    earService: path.join(VOICECHANGER_DIR, 'ear_service.py'),
  };
}

export async function loadFeature(): Promise<FeatureConfig | null> {
  const all = await readFileConfig();
  return normalizeFeature(all[hostKey()]?.feature);
}

/**
 * Persist the choice. Read-modify-write of the whole host entry, because the
 * same object holds the custom services, the monitor and the output device —
 * and this file is also rclone-synced between machines.
 */
export async function saveFeature(cfg: FeatureConfig | null): Promise<void> {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const all = await readFileConfig();
  const cur = all[hostKey()] || { services: [] };
  all[hostKey()] = { ...cur, feature: cfg ? normalizeFeature(cfg) : null };
  await fsp.writeFile(SERVICES_FILE, JSON.stringify(all, null, 2), 'utf-8');
}

/** The processes the saved feature expands into, or [] when none is chosen. */
export async function featureServices(cfg?: FeatureConfig | null): Promise<ServiceDef[]> {
  const feature = cfg === undefined ? await loadFeature() : cfg;
  if (!feature) return [];
  return expandFeature(feature, featurePaths());
}

export interface FeatureStatus {
  feature: FeatureConfig | null;
  rows: ServiceStatus[];
  /** True when every row of the chosen feature is up. */
  running: boolean;
}

export async function getFeatureStatus(): Promise<FeatureStatus> {
  const feature = await loadFeature();
  const defs = await featureServices(feature);
  const rows = await Promise.all(defs.map(async (d) => {
    const { running, pid } = await probeService(d);
    return { ...d, running, pid, pathExists: !!d.path && fs.existsSync(normalizePath(d.path)) };
  }));
  return { feature, rows, running: rows.length > 0 && rows.every(r => r.running) };
}

/**
 * Switch a feature on.
 *
 * ⚠ STOPS THE PREVIOUS FEATURE FIRST, AND SAYS SO.
 * Every feature's sink binds 13000, so two cannot run at once. Before this
 * layer existed nothing said that: the second one launched, failed to bind, and
 * left a console window that looked started — exactly the failure ふわふわ and
 * I have hit all week in other layers ("表示されているエラーは、対処されている
 * ように見える").
 *
 * She approved stopping it automatically. The reported results include a row
 * for each process stopped, so nothing happens that the log does not name — the
 * objection to auto-stopping was never the stopping, it was the silence.
 *
 * ⚠ Only `feature-` rows are touched. A hand-registered custom service — the
 * work PC's teams_bridge.py — is never stopped by switching features, because
 * it is not part of any feature and nobody said it conflicts.
 */
export async function startFeature(cfg: FeatureConfig): Promise<ActionResult[]> {
  const out: ActionResult[] = [];
  const next = normalizeFeature(cfg);
  if (!next) return [{ id: '_feature', label: 'Feature', ok: false, message: 'no feature given' }];

  const previous = await loadFeature();
  const sameChoice = previous && JSON.stringify(previous) === JSON.stringify(next);
  if (previous && !sameChoice) {
    // Reverse order, same rule as stopSession: producers down before consumers.
    const stale = (await featureServices(previous)).filter(isFeatureRow).reverse();
    for (const d of stale) {
      const { running } = await probeService(d);
      if (!running) continue;
      const r = await stopService(d);
      out.push({ ...r, message: `stopped (previous feature): ${r.message || ''}`.trim() });
    }
  }

  await saveFeature(next);

  // ⚠ The TTS engines are NOT started here. For features that read out they
  // have to come up first, but startEnginesForIdentities lives in ttsEngines.ts
  // and importing it from this file would close an import cycle — so the route
  // does it, before calling this, exactly as it already does for startAll.
  const defs = await featureServices(next);
  for (let i = 0; i < defs.length; i++) {
    out.push(await startService(defs[i]));
    if (i < defs.length - 1) await new Promise(r => setTimeout(r, LAUNCH_STAGGER_MS));
  }
  return out;
}

export async function stopFeature(): Promise<ActionResult[]> {
  const defs = (await featureServices()).filter(isFeatureRow).reverse();
  const out: ActionResult[] = [];
  for (const d of defs) out.push(await stopService(d));
  return out;
}
