import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import os from 'os';
import {
  ruTtsPaths, ruTtsReadiness, describeSetup, stageDetail, setupBytes,
  RU_TTS_RUNTIME, enableSiteInPth, summarizeFailure, WARM_CODE, existingRuntime,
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
  const p = ruTtsPaths(process.cwd(), os.homedir());
  return {
    paths: p,
    state: ruTtsReadiness(
      p,
      fs.existsSync,
      (d: string) => fs.readdirSync(d),
      (f: string) => fs.readFileSync(f, 'utf8'),
    ),
  };
}

/** Recursive size of a folder, or 0 if it is not there yet. Called only while
 *  a setup is running, so a machine idling in Preferences does no disk walk. */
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

export async function GET() {
  const { paths, state } = readiness();
  const j = job();
  const bytes = j?.phase === 'running' ? setupBytes(paths, state, duBytes) : undefined;
  return NextResponse.json({
    state,
    job: j,
    // Shown in the panel so "how do I undo this?" has an answer on screen
    // rather than in a report somebody has to still have open.
    //
    // The last two are sent only when the file is actually there. A path to
    // something that does not exist is a signpost pointing at nothing — and
    // the runtime one answers a question ふわふわ asked out loud ("I could not
    // find where the ComfyUI-style Python is"), which it can only answer on a
    // machine that fetched one.
    paths: {
      models: paths.models,
      engineDir: paths.engineDir,
      runtime: existingRuntime(paths, fs.existsSync)?.dir,
      log: j?.phase === 'failed' && fs.existsSync(paths.setupLog) ? paths.setupLog : undefined,
      // WHICH Python actually runs this engine, and where it was found.
      //
      // ⚠ 2026-12-20. The line above (`runtime`) only appears on a machine that
      // FETCHED an embeddable Python, so on the two machines in this house it
      // says nothing: 1000W resolves to a venv, 180W to the runtime it fetched
      // yesterday beside the engine. ふわふわ went looking for
      // `local_data/python_runtime` on both, found nothing, and asked whether
      // it was broken. It was not — the resolver simply stops earlier — but
      // nowhere on the screen said so, and the only place that path existed was
      // a sentence I had written to her in a report.
      //
      // Both fields come from the resolver itself rather than being a second
      // description of it, so this cannot drift away from what actually
      // launches. `interpreterVia` is a code, not a sentence: the panel says it
      // in the reader's language, and ふわふわ's 180W met an English-only
      // explanation as its first and only one on 2026-12-19.
      ...(() => {
        const r = resolvePythonInterpreter(paths.serverPy, process.env.PATH || '', fs.existsSync);
        return 'cmd' in r ? { interpreter: r.cmd, interpreterVia: r.viaCode } : {};
      })(),
    },
    message: describeSetup(state, j, bytes),
  });
}

/** Run one command to completion, capturing the tail of its output so a
 *  failure can say WHAT failed instead of just its exit code. */
function run(cmd: string, args: string[], cwd: string): Promise<{ ok: boolean; tail: string }> {
  return new Promise(resolve => {
    let tail = '';
    // 20 KB, not 2 KB. pip's retry storms push the cause of a network failure
    // far above the verdict, and the whole point of keeping output is to still
    // have the cause when the verdict turns out to say nothing.
    const keep = (buf: Buffer) => {
      tail = (tail + buf.toString('utf-8')).slice(-20000);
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

/**
 * Keep the whole output of a failed command where someone on another machine
 * can read it, and hand back the short form for the screen.
 *
 * The screen gets three lines at most. This gets everything. ふわふわ's two
 * machines have now failed in three different places, each time reported by a
 * photograph of a one-line error — and each time the full text existed, in
 * this process, for a few milliseconds.
 */
function recordFailure(logPath: string, cmd: string, args: string[], tail: string): string {
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.writeFileSync(logPath, [
      `# Memorhiza — Russian TTS setup failed`,
      `# ${new Date().toISOString()}`,
      `# command: ${cmd} ${args.join(' ')}`,
      '',
      tail,
      '',
    ].join('\n'), 'utf-8');
  } catch { /* the log is an aid, never the reason a setup fails */ }
  return summarizeFailure(tail);
}

/**
 * Unpack an embeddable Python beside the engine and give it pip.
 * Returns null on success, or the sentence that explains the failure.
 *
 * Everything lands inside `dir`. Deleting that folder undoes all of it, which
 * is the property that makes this acceptable to run on someone else's machine
 * without asking: nothing is registered, nothing is on PATH, no installer runs.
 */
async function fetchRuntime(dir: string, logPath: string): Promise<string | null> {
  const tmp = `${dir}.part`;
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });

    const zipPath = path.join(tmp, 'python.zip');
    const res = await fetch(RU_TTS_RUNTIME.url);
    if (!res.ok) return `python.org answered ${res.status} for the runtime download`;
    const buf = Buffer.from(await res.arrayBuffer());
    // Guards against a captive portal or redirect handing back an HTML page
    // with a 200 — the same shape that made web_search report "(no results)"
    // for a search that never ran.
    if (buf.length < RU_TTS_RUNTIME.approxBytes / 2) {
      return `the runtime download returned ${buf.length} bytes, far short of the expected ~11 MB`;
    }
    fs.writeFileSync(zipPath, buf);

    const unzip = await run('powershell.exe', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
      `Expand-Archive -LiteralPath '${zipPath}' -DestinationPath '${tmp}' -Force`,
    ], tmp);
    if (!unzip.ok) return `unpacking the runtime: ${recordFailure(logPath, 'Expand-Archive', [zipPath], unzip.tail)}`;
    fs.rmSync(zipPath, { force: true });

    const pth = path.join(tmp, RU_TTS_RUNTIME.pthFile);
    if (!fs.existsSync(pth)) return `the runtime unpacked without ${RU_TTS_RUNTIME.pthFile}`;
    const patched = enableSiteInPth(fs.readFileSync(pth, 'utf-8'));
    if (patched !== null) fs.writeFileSync(pth, patched);

    const getPipPath = path.join(tmp, 'get-pip.py');
    const gp = await fetch(RU_TTS_RUNTIME.getPip);
    if (!gp.ok) return `pypa.io answered ${gp.status} for get-pip.py`;
    fs.writeFileSync(getPipPath, Buffer.from(await gp.arrayBuffer()));

    const py = path.join(tmp, 'python.exe');
    // ⚠ get-pip.py does NOT install from a wheel it carries. It puts a pip on
    //   sys.path and then runs `pip install --upgrade pip`, which goes to
    //   PyPI. So this step needs the network, and when it fails pip's verdict
    //   is "No matching distribution found for pip" — a sentence that names
    //   neither PyPI nor the network. That verdict is what ふわふわ's 180W
    //   photographed on 2026-12-19; the cause is in the retry lines above it,
    //   which is why the whole tail now goes to the log.
    const boot = await run(py, [getPipPath, '--no-warn-script-location'], tmp);
    if (!boot.ok) return `installing pip into the runtime: ${recordFailure(logPath, py, [getPipPath], boot.tail)}`;
    fs.rmSync(getPipPath, { force: true });

    // Rename last: a half-built runtime never carries the name the resolver
    // looks for, so an interrupted setup leaves nothing that looks finished.
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(tmp, dir);
    return null;
  } catch (e: any) {
    return e?.message || 'unknown error while fetching the runtime';
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function runSetup(): Promise<void> {
  const { paths, state } = readiness();
  const fail = (detail: string, code?: RuTtsJob['code']) => setJob({
    phase: 'failed', detail, code, startedAt: job()?.startedAt ?? Date.now(), endedAt: Date.now(),
  });
  const stage = (detail: string) => setJob({
    phase: 'running', detail, startedAt: job()?.startedAt ?? Date.now(),
  });

  // A log from a previous attempt is a false signpost the moment this one
  // starts: someone reading it would be reading about a failure that may no
  // longer be happening. Removed at the start, not at the end, so a run that
  // dies without reaching its own failure path still leaves nothing stale.
  try { fs.rmSync(paths.setupLog, { force: true }); } catch { /* best effort */ }

  if (!state.bundled) { fail('the engine files are missing from this copy of Memorhiza'); return; }

  // 1. An interpreter. Three sources, in the order resolvePythonInterpreter
  //    itself ranks them, and the third is fetched here if the first two are
  //    absent — the ComfyUI shape ふわふわ named on 2026-12-19: "Python is not
  //    this machine's, it brings its own, and that is convenient, isn't it?"
  //    Her 180W has no Python for that account and no winget either, so a
  //    button that needs a working Python before it can install Python is not
  //    a button at all.
  let interpreter: string;
  {
    const found = resolvePythonInterpreter(paths.serverPy, process.env.PATH || '', fs.existsSync);
    if ('cmd' in found) {
      interpreter = found.cmd;
    } else {
      stage(stageDetail('runtime'));
      const got = await fetchRuntime(paths.runtimeFetchDir, paths.setupLog);
      // ⚠ The failure text keeps the ORIGINAL no-python sentence as its first
      //   half. The reader's problem is still "this machine has no Python";
      //   the fetch was the way out and it did not work, which is a second
      //   fact, not a replacement for the first.
      if (got) { fail(`${found.error}. Fetching one failed: ${got}`, found.code); return; }
      interpreter = path.join(paths.runtimeFetchDir, 'python.exe');
    }
  }
  const isRuntime = paths.runtimePythons.includes(interpreter);

  // 2. Dependencies. A venv when we are standing on a system Python (so the
  //    machine's own site-packages stay untouched); straight into the
  //    embeddable runtime when that is what we fetched, because it is already
  //    its own isolated tree and a venv built from it would just be a second
  //    copy of one.
  if (!state.deps || isRuntime) {
    let pipPython = interpreter;
    if (!isRuntime) {
      if (!fs.existsSync(path.join(paths.engineDir, 'venv'))) {
        stage(stageDetail('venv'));
        const r = await run(interpreter, ['-m', 'venv', 'venv'], paths.engineDir);
        if (!r.ok) { fail(`creating the Python environment: ${recordFailure(paths.setupLog, interpreter, ['-m', 'venv'], r.tail)}`); return; }
      }
      pipPython = fs.existsSync(paths.venvPython) ? paths.venvPython : interpreter;
    }

    // ⚠ Before the requirements, not inside fetchRuntime. A runtime fetched
    //   BEFORE this line existed is already on disk on at least one machine,
    //   and the resolver finds it, so fetchRuntime never runs again there —
    //   a fix that lived in the fetch would reach only new installs and
    //   would look, from here, like it had shipped. pip makes no network
    //   call when both are already present, so this costs nothing on a
    //   machine that is already complete.
    stage(stageDetail('buildtools'));
    const b = await run(pipPython, ['-m', 'pip', 'install', '--no-warn-script-location', 'setuptools', 'wheel'], paths.engineDir);
    if (!b.ok) { fail(`preparing the package builder: ${recordFailure(paths.setupLog, pipPython, ['-m', 'pip', 'install', 'setuptools', 'wheel'], b.tail)}`); return; }

    stage(stageDetail('pip'));
    const r = await run(pipPython, ['-m', 'pip', 'install', '--no-warn-script-location', '-r', 'requirements.txt'], paths.engineDir);
    if (!r.ok) { fail(`installing dependencies: ${recordFailure(paths.setupLog, pipPython, ['-m', 'pip', 'install', '-r', 'requirements.txt'], r.tail)}`); return; }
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
  const loader = [paths.venvPython, ...paths.runtimePythons].find(p => fs.existsSync(p));
  if (!loader) { fail('the Python environment was created but its python.exe is not where it should be'); return; }
  const warm = await run(loader, ['-c', WARM_CODE], paths.engineDir);
  if (!warm.ok) { fail(`downloading the models: ${recordFailure(paths.setupLog, loader, ['-c', WARM_CODE], warm.tail)}`); return; }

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
