import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import {
  EAR_MODELS, earModelsDir, hfCacheFolder, earModelPresent, describeEarsSetup,
  EAR_CUDA_PACKAGES, EAR_CUDA_APPROX_MB, describeEarSpeed,
  type EarsJob, type EarModel, type EarModelState, type EarRuntimeStatus,
} from '@/lib/earsSetup';
import { resolvePythonInterpreter, bundledEarEngine } from '@/lib/audioServices';
import { EAR_STATUS_PORT } from '@/lib/nativeEar';

// GET  /api/ears/setup        → which ear models are on disk, and what a run is doing
// POST /api/ears/setup {model} → download one of them
//
// Same shape as /api/tts/ru-setup: the work is minutes long, so POST returns at
// once and the panel polls GET. State lives in globalThis for the same measured
// reason (the dev server hands GET and POST different module instances), and a
// half-finished HuggingFace download is resumable, so nothing needs persisting.

export const runtime = 'nodejs';

declare global {
  // eslint-disable-next-line no-var
  var __earsSetupJob: EarsJob | null | undefined;
}

function job(): EarsJob | null {
  return globalThis.__earsSetupJob ?? null;
}
function setJob(j: EarsJob | null) {
  globalThis.__earsSetupJob = j;
}

/**
 * Recursive size, or 0. Called only while a download runs, so an idle
 * Preferences screen does no disk walk.
 *
 * ⚠ Symlinks count as zero, and that is correct here rather than a limitation.
 * huggingface_hub 2.x leaves a symlink in each model's `blobs/` pointing into a
 * shared store at the cache root; following both would count every large file
 * twice. `e.isFile()` is already false for a symlink, so the bytes are counted
 * once, where they actually are.
 */
function duBytes(p: string): number {
  let total = 0;
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) {
        try { total += fs.statSync(full).size; } catch { /* vanished mid-walk */ }
      }
    }
  };
  try { walk(p); } catch { return 0; }
  return total;
}

/**
 * What is on disk right now.
 *
 * ⚠ `blobs`, not the folder name — an interrupted download leaves the folder
 * and the refs behind with nothing in blobs, and reporting that as present
 * would hand the recognizer a model it cannot open.
 */
function modelStates(cacheDir: string): EarModelState[] {
  return EAR_MODELS.map((m) => {
    const base = path.join(cacheDir, hfCacheFolder(m.repoId));
    let present = false;
    try {
      present = earModelPresent(fs.readdirSync(path.join(base, 'blobs')));
    } catch { present = false; }
    return { key: m.key, repoId: m.repoId, present };
  });
}

function cacheDirNow(): string {
  return earModelsDir(process.cwd(), process.env.MEMORHIZA_EAR_MODELS);
}

/**
 * Which python pip would be aimed at — the same one that LAUNCHES the engine.
 *
 * ⚠ トカゲくん, 2026-12-24: "Memorhiza is the only one that knows where the
 * right python is, so making the user find it is a burden." This is that
 * knowledge: `resolvePythonInterpreter` is the single source the service
 * launcher already uses, so installing through it cannot land in an
 * environment the ear will not read. Installing into the wrong interpreter
 * succeeds, prints nothing wrong, and leaves the ear exactly as slow.
 */
function pipTarget(): { cmd: string } | { error: string } {
  const py = resolvePythonInterpreter(bundledEarEngine(), process.env.PATH || '', fs.existsSync);
  return 'error' in py ? { error: py.error } : { cmd: py.cmd };
}

/**
 * Ask every running ear what it bound to.
 *
 * ⚠ BOTH PORTS. Two ears is the normal case since ふわふわ asked for Japanese
 * and non-Japanese separately, and `nextFreeStatusPort` hands the second one
 * 13003. Reading only the first would let a slow second ear report as fast.
 *
 * ⚠ A 503 body is still read. The engine answers 503 for the ~18 s it is
 * loading and the fields are already there (empty, which `describeEarSpeed`
 * correctly reads as "not known yet"). Treating non-200 as absence would make
 * a loading ear look like no ear at all.
 *
 * ⚠ Timeout, because the failure this must not have is a Preferences screen
 * that hangs. A dead process leaves a closed port and fetch rejects at once;
 * a WEDGED one accepts and never answers, which is the case the 1.5 s is for.
 */
async function earRuntime(): Promise<EarRuntimeStatus[]> {
  const ports = [EAR_STATUS_PORT, EAR_STATUS_PORT + 1];
  const out: EarRuntimeStatus[] = [];
  await Promise.all(ports.map(async (p) => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 1500);
    try {
      const r = await fetch(`http://127.0.0.1:${p}/`, { signal: ac.signal, cache: 'no-store' });
      const d: any = await r.json();
      out.push({
        deviceCompute: String(d?.device_compute || ''),
        cudaHint: String(d?.cuda_hint || ''),
        python: String(d?.python || ''),
      });
    } catch { /* nothing listening there, which is the normal case for 13003 */ }
    clearTimeout(timer);
  }));
  return out;
}

export async function GET() {
  const cacheDir = cacheDirNow();
  const state = modelStates(cacheDir);
  const j = job();

  // Bytes only while running: this is the number ふわふわ asked for when the
  // percentage turned out to be unmeasurable ("if you cannot show a %, you can
  // still show how many MB have come down, can't you?"). The stream's progress
  // is inside HuggingFace's loader; the disk's progress is right here.
  //
  // ⚠ The whole cache, minus what was there when the job began. Walking only
  // this model's own folder was measured at 4 MB for a 1,447 MB model — the
  // weights are symlinks into the shared store, so the growth has to be read
  // where the bytes land.
  let bytes: number | undefined;
  if (j?.phase === 'running' && typeof j.bytesAtStart === 'number') {
    const grown = duBytes(cacheDir) - j.bytesAtStart;
    if (grown > 0) bytes = grown;
  }

  // What the running ears actually bound to. Asked every time this screen is
  // read rather than cached: the answer changes the moment someone installs
  // cuBLAS and restarts the ear, and a cached "slow" would survive the fix.
  const runtime = await earRuntime();
  const py = pipTarget();
  const speed = describeEarSpeed(runtime, 'cmd' in py ? py.cmd : undefined);

  return NextResponse.json({
    cacheDir,
    models: EAR_MODELS.map((m) => ({
      key: m.key, repoId: m.repoId, method: m.method, approxMb: m.approxMb,
      present: state.find((s) => s.key === m.key)?.present ?? false,
    })),
    job: j,
    status: describeEarsSetup(state, j, bytes),
    speed: {
      ...speed,
      approxMb: EAR_CUDA_APPROX_MB,
      // ⚠ The undo line, printed whenever the GPU is reachable. トカゲくん
      // asked for it by name on 2026-12-24 — he had just installed cuBLAS and
      // wanted to put the machine back to measure the CPU path again — and the
      // same reasoning as ふわふわ's download path applies: a command that
      // exists only in a chat message disappears when the message scrolls.
      //
      // ⚠ NOT A BUTTON, on purpose. Nobody benefits from making their own ear
      // slower, so a one-click version is a mis-click with a nine-second
      // per-utterance cost and no visible cause. A line of text is for the
      // person who came here deliberately.
      undo: 'cmd' in py && speed.code === 'fast'
        ? `"${py.cmd}" -m pip uninstall -y ${EAR_CUDA_PACKAGES.join(' ')}`
        : undefined,
      // ⚠ Reported even when the ears are fast. A machine whose GPU came from
      // the CUDA Toolkit will show `fast` with no pip packages at all, and
      // "the undo command did nothing" is exactly the confusion that costs an
      // afternoon — this desk spent one on it today.
      pythonTarget: 'cmd' in py ? py.cmd : undefined,
      pythonError: 'error' in py ? py.error : undefined,
    },
  });
}

/**
 * @param onProgress Called with pip's own most recent non-empty line, if given.
 *
 * ⚠ ADDED 2026-12-24 FOR THE 630 MB CUDA INSTALL. ふわふわ's rule from
 * 2026-12-20 — "a wait with no reading is indistinguishable from a hang" — is
 * met for the model download by counting bytes on disk, which pip's install
 * cannot use: the wheels land in site-packages, not in the model cache. But pip
 * prints its own progress ("76.4/76.4 MB 92.0 MB/s"), and that was being
 * collected into `tail` and thrown away unless the command FAILED. The reading
 * existed and nothing carried it to the screen.
 */
function run(
  cmd: string, args: string[], env: NodeJS.ProcessEnv,
  onProgress?: (line: string) => void,
): Promise<{ ok: boolean; tail: string }> {
  return new Promise((resolve) => {
    let tail = '';
    const keep = (chunk: Buffer | string) => {
      tail = (tail + String(chunk)).slice(-20000); // 20 KB: pip puts the REASON
      if (onProgress) {                           // above the conclusion
        // ⚠ \r AS WELL AS \n, AND THE REASON IS NOT WHAT I FIRST WROTE.
        // The comment here said pip "draws its progress bar by returning the
        // carriage", which I had not measured. Measured afterwards, from
        // tonight's real 630 MB install captured through a pipe: 8 CRs and 10
        // LFs, all of them line endings — through a pipe pip decides it has no
        // terminal and prints ONE line per wheel when that wheel finishes,
        // with no moving bar at all. So this split is harmless rather than
        // load-bearing, and what reaches the screen is "Downloading
        // nvidia_cublas_cu12-12.9.2.10 … 553 MB" and then the next wheel.
        //
        // ⚠ Which means this does NOT fully meet ふわふわ's 2026-12-20 rule.
        // Her complaint was a wait with no reading, and the answer for the
        // models was bytes-on-disk. The equivalent here would be watching
        // site-packages/nvidia grow; it is not built, because the folder's
        // location belongs to whichever interpreter resolvePythonInterpreter
        // picked and this route would have to ask the interpreter for it. The
        // honest half is shipped — per-wheel lines plus a sentence that says
        // minutes — and the gap is written down in pending-tasks.md rather
        // than papered over.
        const lines = tail.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
        if (lines.length) onProgress(lines[lines.length - 1]);
      }
    };
    let child;
    try {
      child = spawn(cmd, args, { env, windowsHide: true });
    } catch (e: unknown) {
      resolve({ ok: false, tail: (e as Error)?.message || 'spawn failed' });
      return;
    }
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    child.on('error', (e) => resolve({ ok: false, tail: tail + '\n' + (e?.message || 'error') }));
    child.on('close', (code) => resolve({ ok: code === 0, tail }));
  });
}

/**
 * The downloader, as a one-liner handed to python.
 *
 * `snapshot_download` rather than faster-whisper's own loader because
 * faster-whisper is not installed next to Memorhiza — it lives inside the
 * recognizer's PyInstaller bundle. huggingface_hub is, as a dependency
 * RUAccent already pulled in (2.8.0 measured 2026-12-20), and it writes the
 * identical cache layout: `models--org--name/{blobs,refs,snapshots}`.
 */
const DOWNLOAD_PY = [
  'import sys',
  'from huggingface_hub import snapshot_download',
  'p = snapshot_download(repo_id=sys.argv[1], cache_dir=sys.argv[2])',
  'print("DOWNLOADED", p)',
].join('; ');

async function runDownload(model: EarModel, cacheDir: string): Promise<void> {
  // ⚠ Carries `bytesAtStart` forward. Every one of these used to build a whole
  // new job object, which dropped the baseline on the first step and left the
  // MB counter permanently absent — the same "whole object plus one field"
  // shape that has eaten keys out of being settings and audio_services.json.
  const keep = () => {
    const j = job();
    return { startedAt: j?.startedAt ?? Date.now(), bytesAtStart: j?.bytesAtStart };
  };
  const fail = (detail: string, code?: number) => setJob({
    phase: 'failed', model: model.key, detail, code, ...keep(), endedAt: Date.now(),
  });
  const step = (detail: string) => setJob({
    phase: 'running', model: model.key, detail, ...keep(),
  });

  // The engine's own interpreter, resolved by the single source for "which
  // python runs a .py engine here" — ふわふわ's point on 2026-12-19 that the
  // VoiceChanger and the ears should not each install their own.
  //
  // ⚠ Anchored on ear_engine.py rather than ru_tts's server.py, so that when
  // the ears venv exists the downloader runs in the very environment that will
  // later open these files. Both venvs carry huggingface_hub 2.8.0 (measured),
  // so this is not about capability — it is about the download and the read
  // being unable to disagree about the cache layout.
  const py = resolvePythonInterpreter(bundledEarEngine(), process.env.PATH || '', fs.existsSync);
  if ('error' in py) { fail(py.error, undefined); return; }

  const env = { ...process.env, PYTHONIOENCODING: 'utf-8' };

  // ⚠ The engine's own requirements BEFORE the 1,447 MB, not after. A machine
  // that cannot install faster-whisper cannot run the ear it just spent twenty
  // minutes downloading for, and the cheap failure has to come first. On a
  // machine that already has them this costs pip a few seconds and changes
  // nothing — the same shape as ru_tts's stage, which 180W proved on 12/20.
  const req = path.join(path.dirname(bundledEarEngine()), 'requirements.txt');
  if (fs.existsSync(req)) {
    step('installing what the ear needs (about 183 MB)');
    const deps = await run(py.cmd, ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', req], env);
    if (!deps.ok) { fail('installing the ear requirements: ' + deps.tail.slice(-400)); return; }
  }

  step('checking the downloader');
  const have = await run(py.cmd, ['-c', 'import huggingface_hub'], env);
  if (!have.ok) {
    step('installing the downloader');
    const pip = await run(py.cmd, ['-m', 'pip', 'install', '--disable-pip-version-check', 'huggingface_hub'], env);
    if (!pip.ok) { fail('installing huggingface_hub: ' + pip.tail.slice(-400)); return; }
  }

  step(`fetching ${model.repoId} (about ${model.approxMb} MB)`);
  try { fs.mkdirSync(cacheDir, { recursive: true }); } catch { /* exists */ }
  const got = await run(py.cmd, ['-c', DOWNLOAD_PY, model.repoId, cacheDir], env);
  if (!got.ok) {
    try {
      fs.writeFileSync(path.join(cacheDir, 'ears-setup-error.log'), got.tail, 'utf8');
    } catch { /* the folder may be unwritable; the sentence below still carries */ }
    fail(`downloading ${model.repoId}: ` + got.tail.slice(-400));
    return;
  }

  setJob({
    phase: 'done', model: model.key, detail: 'ready',
    startedAt: job()?.startedAt ?? Date.now(), endedAt: Date.now(),
  });
}

/**
 * Install the CUDA libraries the GPU path needs.
 *
 * ⚠ THE EAR MUST BE RESTARTED AFTERWARDS AND THIS STILL CANNOT DO IT — but
 * something else now does. `add_nvidia_dll_dirs()` runs at engine import, so a
 * process that started before the packages existed keeps running on the CPU
 * with the DLLs sitting on disk beside it.
 *
 * ⚠ THE SECOND HALF OF THIS COMMENT WAS WRONG AND IS KEPT AS THE RETRACTION.
 * It said: "Restarting the ear from here was considered and rejected: an audio
 * session is somebody's live microphone, and stopping it to apply a speed-up
 * would cut a conversation to fix a latency. The panel says the sentence
 * instead." トカゲくん asked for the restart on 2026-12-24 and his reading was
 * better: the ear being interrupted is one taking nine seconds per utterance,
 * which is not a conversation anybody is having.
 *
 * It is still not done HERE, and that part was right. This endpoint knows
 * nothing about which audio feature is configured or how to stop it; the
 * session panel owns both. `EarSpeedRow` watches this job reach `done` and
 * calls the session's stop-then-start, exactly once per install.
 */
async function runCudaInstall(): Promise<void> {
  const keep = () => ({ startedAt: job()?.startedAt ?? Date.now() });
  const fail = (detail: string) => setJob({
    phase: 'failed', model: 'cublas', detail, ...keep(), endedAt: Date.now(),
  });

  const py = pipTarget();
  if ('error' in py) { fail(py.error); return; }

  setJob({
    phase: 'running', model: 'cublas',
    detail: `installing GPU support (about ${EAR_CUDA_APPROX_MB} MB)`,
    ...keep(),
  });

  // ⚠ Both packages named explicitly, though pip would resolve the second from
  // the first. Measured 2026-12-24: `pip install nvidia-cublas-cu12` brings
  // nvidia-cuda-nvrtc-cu12 along silently, so the uninstall line this house
  // prints has to name it — and a list that the install and the undo share
  // cannot drift into naming different things.
  const got = await run(py.cmd, [
    '-m', 'pip', 'install', '--disable-pip-version-check', ...EAR_CUDA_PACKAGES,
  ], { ...process.env, PYTHONIOENCODING: 'utf-8' }, (line) => {
    // pip's own words, verbatim, as the job's detail — the same rule the model
    // download follows. Translating output nobody produced would invent a
    // sentence, and this is the only progress a pip install can report.
    const j = job();
    if (j?.phase === 'running' && j.model === 'cublas') {
      setJob({ ...j, detail: line.slice(-160) });
    }
  });

  // pip's own words. The reason is above the conclusion in its output, which is
  // why `run` keeps 20 KB of tail rather than the last line.
  if (!got.ok) { fail('installing GPU support: ' + got.tail.slice(-400)); return; }

  setJob({
    phase: 'done', model: 'cublas', detail: 'restart-ear',
    startedAt: job()?.startedAt ?? Date.now(), endedAt: Date.now(),
  });
}

export async function POST(req: Request) {
  const current = job();
  if (current?.phase === 'running') {
    return NextResponse.json({ error: 'a download is already running', job: current }, { status: 409 });
  }

  let key: string | undefined;
  try { key = (await req.json())?.model; } catch { /* no body */ }

  // ⚠ Same endpoint, same job, so the 409 above covers both. Two pips in one
  // interpreter at the same time is a broken environment, and a separate route
  // would have needed its own lock to say so.
  if (key === 'cublas') {
    setJob({ phase: 'running', model: 'cublas', detail: 'starting', startedAt: Date.now() });
    runCudaInstall().catch((e: unknown) => setJob({
      phase: 'failed', model: 'cublas', detail: (e as Error)?.message || 'unknown error',
      startedAt: Date.now(), endedAt: Date.now(),
    }));
    return NextResponse.json({ started: true, model: 'cublas' });
  }

  const model = EAR_MODELS.find((m) => m.key === key);
  if (!model) {
    return NextResponse.json({
      error: 'unknown model',
      known: [...EAR_MODELS.map((m) => m.key), 'cublas'],
    }, { status: 400 });
  }

  const cacheDir = cacheDirNow();

  // The baseline for the MB counter, read once, before anything is fetched.
  // Nothing exists yet on a fresh clone, so this is 0 there; on a machine that
  // already holds the other model it is whatever that model weighs, and the
  // counter still reports only what this download brings down.
  let bytesAtStart = 0;
  try { bytesAtStart = duBytes(cacheDir); } catch { bytesAtStart = 0; }

  setJob({ phase: 'running', model: model.key, detail: 'starting', startedAt: Date.now(), bytesAtStart });
  runDownload(model, cacheDir).catch((e: unknown) => setJob({
    phase: 'failed', model: model.key, detail: (e as Error)?.message || 'unknown error',
    startedAt: Date.now(), bytesAtStart, endedAt: Date.now(),
  }));
  return NextResponse.json({ started: true, model: model.key });
}
