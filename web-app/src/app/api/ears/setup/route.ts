import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';
import {
  EAR_MODELS, earsCacheDir, hfCacheFolder, earModelPresent, describeEarsSetup,
  type EarsJob, type EarModel, type EarModelState,
} from '@/lib/earsSetup';
import { resolvePythonInterpreter, findRecognizerPath } from '@/lib/audioServices';
import { ruTtsPaths } from '@/lib/ruTtsSetup';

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

/** Recursive size, or 0. Called only while a download runs, so an idle
 *  Preferences screen does no disk walk. */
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
function modelStates(cacheDir: string | null): EarModelState[] {
  return EAR_MODELS.map((m) => {
    const base = cacheDir ? path.join(cacheDir, hfCacheFolder(m.repoId)) : '';
    let present = false;
    if (base) {
      try {
        present = earModelPresent(fs.readdirSync(path.join(base, 'blobs')));
      } catch { present = false; }
    }
    return { key: m.key, repoId: m.repoId, present };
  });
}

export async function GET() {
  const recognizer = await findRecognizerPath();
  const cacheDir = earsCacheDir(recognizer);
  const state = modelStates(cacheDir);
  const j = job();

  // Bytes only while running: this is the number ふわふわ asked for when the
  // percentage turned out to be unmeasurable ("if you cannot show a %, you can
  // still show how many MB have come down, can't you?"). The stream's progress
  // is inside HuggingFace's loader; the disk's progress is right here.
  let bytes: number | undefined;
  if (j?.phase === 'running' && cacheDir) {
    const m = EAR_MODELS.find((x) => x.key === j.model);
    if (m) {
      const n = duBytes(path.join(cacheDir, hfCacheFolder(m.repoId)));
      if (n > 0) bytes = n;
    }
  }

  return NextResponse.json({
    recognizer: recognizer || null,
    cacheDir,
    models: EAR_MODELS.map((m) => ({
      key: m.key, repoId: m.repoId, method: m.method, approxMb: m.approxMb,
      present: state.find((s) => s.key === m.key)?.present ?? false,
    })),
    job: j,
    status: describeEarsSetup(state, j, cacheDir, bytes),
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
  const fail = (detail: string, code?: number) => setJob({
    phase: 'failed', model: model.key, detail, code,
    startedAt: job()?.startedAt ?? Date.now(), endedAt: Date.now(),
  });
  const step = (detail: string) => setJob({
    phase: 'running', model: model.key, detail, startedAt: job()?.startedAt ?? Date.now(),
  });

  // Same interpreter every .py engine in this house uses. Asked via ru_tts's
  // server.py because that is the single source for the question "which python
  // runs an engine here" — ふわふわ's point on 2026-12-19 that the VoiceChanger
  // and the ears should not each install their own.
  const ru = ruTtsPaths(process.cwd(), os.homedir());
  const py = resolvePythonInterpreter(ru.serverPy, process.env.PATH || '', fs.existsSync);
  if ('error' in py) { fail(py.error, undefined); return; }

  const env = { ...process.env, PYTHONIOENCODING: 'utf-8' };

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

  const recognizer = await findRecognizerPath();
  const cacheDir = earsCacheDir(recognizer);
  if (!cacheDir) {
    // Not an internal error: without a recognizer there is no reader for the
    // bytes. The panel says this one in the reader's language.
    return NextResponse.json({ error: 'no-recognizer' }, { status: 409 });
  }

  setJob({ phase: 'running', model: model.key, detail: 'starting', startedAt: Date.now() });
  runDownload(model, cacheDir).catch((e: unknown) => setJob({
    phase: 'failed', model: model.key, detail: (e as Error)?.message || 'unknown error',
    startedAt: Date.now(), endedAt: Date.now(),
  }));
  return NextResponse.json({ started: true, model: model.key });
}
