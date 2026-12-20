import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import {
  EAR_MODELS, earModelsDir, hfCacheFolder, earModelPresent, describeEarsSetup,
  type EarsJob, type EarModel, type EarModelState,
} from '@/lib/earsSetup';
import { resolvePythonInterpreter, bundledEarEngine } from '@/lib/audioServices';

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

  return NextResponse.json({
    cacheDir,
    models: EAR_MODELS.map((m) => ({
      key: m.key, repoId: m.repoId, method: m.method, approxMb: m.approxMb,
      present: state.find((s) => s.key === m.key)?.present ?? false,
    })),
    job: j,
    status: describeEarsSetup(state, j, bytes),
  });
}

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<{ ok: boolean; tail: string }> {
  return new Promise((resolve) => {
    let tail = '';
    const keep = (chunk: Buffer | string) => {
      tail = (tail + String(chunk)).slice(-20000); // 20 KB: pip puts the REASON
    };                                            // above the conclusion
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

export async function POST(req: Request) {
  const current = job();
  if (current?.phase === 'running') {
    return NextResponse.json({ error: 'a download is already running', job: current }, { status: 409 });
  }

  let key: string | undefined;
  try { key = (await req.json())?.model; } catch { /* no body */ }
  const model = EAR_MODELS.find((m) => m.key === key);
  if (!model) {
    return NextResponse.json({ error: 'unknown model', known: EAR_MODELS.map((m) => m.key) }, { status: 400 });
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
