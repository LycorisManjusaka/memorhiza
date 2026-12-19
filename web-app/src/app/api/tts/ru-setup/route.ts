import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import {
  ruTtsPaths, ruTtsReadiness, describeSetup, stageDetail,
  type RuTtsJob,
} from '@/lib/ruTtsSetup';
import { resolvePythonInterpreter } from '@/lib/audioServices';

// GET  /api/tts/ru-setup → what is installed, and what a running setup is doing
// POST /api/tts/ru-setup → start the setup (venv → pip → model download)
//
// The work is minutes long, so POST returns immediately and the panel polls
// GET. State lives in module scope rather than a file: a setup that was
// interrupted by a server restart left nothing half-written that matters (the
// venv and the model cache are both resumable), and a stale "running" read
// from disk would be worse than starting over.

export const runtime = 'nodejs';

declare global {
  // eslint-disable-next-line no-var
  var __ruTtsSetupJob: RuTtsJob | null | undefined;
}

// globalThis, not a module-level let: the dev server hands different route
// files different module instances, so a plain variable would make POST and
// GET talk about two different jobs. (Same trap already recorded for the turn
// bus.)
function job(): RuTtsJob | null {
  return globalThis.__ruTtsSetupJob ?? null;
}
function setJob(j: RuTtsJob | null) {
  globalThis.__ruTtsSetupJob = j;
}

function readiness() {
  const p = ruTtsPaths(process.cwd());
  return {
    paths: p,
    state: ruTtsReadiness(
      p,
      fs.existsSync,
      (d: string) => fs.readdirSync(d),
    ),
  };
}

export async function GET() {
  const { paths, state } = readiness();
  const j = job();
  return NextResponse.json({
    state,
    job: j,
    // Shown in the panel so "how do I undo this?" has an answer on screen
    // rather than in a report somebody has to still have open.
    paths: { models: paths.models, engineDir: paths.engineDir },
    message: describeSetup(state, j),
  });
}

/** Run one command to completion, capturing the tail of its output so a
 *  failure can say WHAT failed instead of just its exit code. */
function run(cmd: string, args: string[], cwd: string): Promise<{ ok: boolean; tail: string }> {
  return new Promise(resolve => {
    let tail = '';
    const keep = (buf: Buffer) => {
      tail = (tail + buf.toString('utf-8')).slice(-2000);
    };
    let child;
    try {
      child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e: any) {
      resolve({ ok: false, tail: e?.message || 'failed to start' });
      return;
    }
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    child.on('error', e => resolve({ ok: false, tail: e?.message || 'failed to start' }));
    child.on('close', code => resolve({ ok: code === 0, tail: tail.trim() }));
  });
}

/** Last line that looks like a reason, for the one-line failure message. */
function lastMeaningfulLine(tail: string): string {
  const lines = tail.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1].slice(0, 300) : 'no output';
}

async function runSetup(): Promise<void> {
  const { paths, state } = readiness();
  const fail = (detail: string, code?: RuTtsJob['code']) => setJob({
    phase: 'failed', detail, code, startedAt: job()?.startedAt ?? Date.now(), endedAt: Date.now(),
  });
  const stage = (detail: string) => setJob({
    phase: 'running', detail, startedAt: job()?.startedAt ?? Date.now(),
  });

  if (!state.bundled) { fail('the engine files are missing from this copy of Memorhiza'); return; }

  // 1. A virtualenv beside the script. resolveLaunch() prefers it over PATH
  //    automatically, so nothing else has to be told this happened.
  if (!state.deps) {
    const py = resolvePythonInterpreter(paths.serverPy, process.env.PATH || '', fs.existsSync);
    if ('error' in py) { fail(py.error, py.code); return; }

    if (!fs.existsSync(path.join(paths.engineDir, 'venv'))) {
      stage(stageDetail('venv'));
      const r = await run(py.cmd, ['-m', 'venv', 'venv'], paths.engineDir);
      if (!r.ok) { fail(`creating the Python environment: ${lastMeaningfulLine(r.tail)}`); return; }
    }

    stage(stageDetail('pip'));
    const venvPy = fs.existsSync(paths.venvPython) ? paths.venvPython : py.cmd;
    const r = await run(venvPy, ['-m', 'pip', 'install', '-r', 'requirements.txt'], paths.engineDir);
    if (!r.ok) { fail(`installing dependencies: ${lastMeaningfulLine(r.tail)}`); return; }
  }

  // 2. The downloads. Done by importing the engine and asking it to load both
  //    models — the same code path the service uses, so "setup succeeded" and
  //    "the service will start" cannot disagree.
  //
  //    ⚠ ONE name crosses this language boundary, and it is checked by a test
  //    (ruTtsEngine.test.ts) rather than by a compiler, because no compiler
  //    reads both sides. The first version of this line called
  //    `engines.vosk_obj()` — a name written from memory that has never
  //    existed — and every press of the button died with AttributeError
  //    AFTER installing 304 MB of dependencies. ふわふわ found it on two
  //    machines before anything here could.
  stage(stageDetail('models'));
  const venvPy = fs.existsSync(paths.venvPython) ? paths.venvPython : null;
  if (!venvPy) { fail('the Python environment was created but its python.exe is not where it should be'); return; }
  const warm = await run(
    venvPy,
    ['-c', 'import engines; engines.warm()'],
    paths.engineDir,
  );
  if (!warm.ok) { fail(`downloading the models: ${lastMeaningfulLine(warm.tail)}`); return; }

  const after = readiness().state;
  if (!after.vosk || !after.ruaccent) {
    // The loader exited 0 but the files are not there. Reported as failure
    // rather than success: a green tick over a missing model would send the
    // user to a 90-second Start timeout with no explanation.
    const missing = [!after.vosk && 'voice model', !after.ruaccent && 'stress model']
      .filter(Boolean).join(', ');
    fail(`the download reported success but ${missing} is still missing`);
    return;
  }
  setJob({ phase: 'done', detail: 'ready', startedAt: job()?.startedAt ?? Date.now(), endedAt: Date.now() });
}

export async function POST() {
  const current = job();
  if (current?.phase === 'running') {
    return NextResponse.json({ ok: false, message: describeSetup(readiness().state, current) });
  }
  setJob({ phase: 'running', detail: 'starting', startedAt: Date.now() });
  // Not awaited: this is minutes of work and the request must not hold a
  // connection open for it. The job is observable through GET.
  void runSetup().catch(e => setJob({
    phase: 'failed', detail: e?.message || 'unknown error', startedAt: Date.now(), endedAt: Date.now(),
  }));
  return NextResponse.json({ ok: true });
}
