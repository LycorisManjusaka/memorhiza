import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { resolvePythonInterpreter, featurePaths } from '@/lib/audioServices';
import { DIST_PROBE_CODE, parseDistProbe, missingFromNames } from '@/lib/pyDeps';
import { summarizeFailure } from '@/lib/ruTtsSetup';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The voice changer's Python dependencies — status (GET) and install (POST).
 *
 * ⚠ WHY (ふわふわ's 180W, 2026-12-21 → 22)
 * Three consecutive nights, three errors, one cause walking forward one import
 * at a time:
 *
 *   ModuleNotFoundError: No module named 'nexus_identity'   ← sibling import
 *   ModuleNotFoundError: No module named 'pyperclip'        ← dependency
 *
 * The first was the embeddable runtime refusing to put the script's own folder
 * on sys.path (fixed in pythonShim.ts). Clearing it exposed the real wall, which
 * had been behind it the whole time: that interpreter has the 48 packages ru_tts
 * installed into it and not one of voice_changer.py's five. There is no further
 * shim for that — the packages have to arrive.
 *
 * ⚠ AND THE PIP TARGET IS NOT CHOSEN HERE.
 * It is `resolvePythonInterpreter(voice_changer.py, …)` — the SAME call the
 * launcher makes, with the same script path. Picking a sensible-looking Python
 * independently is how a button installs into one interpreter while the engine
 * starts another: the button reports success, the engine still dies on import,
 * and nothing in either log is wrong. That is the shape of 2026-12-20's ears
 * defect (the button fetched one model, the engine read another) and it is
 * pinned by a test that reads both sides.
 *
 * WHAT IS DELIBERATELY NOT HERE
 * No venv creation. ru_tts builds one when it is standing on a system Python,
 * because it is installing 304 MB of its own. These five packages are 33 MB and
 * belong to a script that lives in the repository and is launched by path; a
 * private venv beside it would be a fourth interpreter on a machine that is
 * already confused about which Python it has.
 */

const PROBE_TIMEOUT_MS = 20000;
const PIP_TIMEOUT_MS = 10 * 60 * 1000;

interface Job {
  phase: 'idle' | 'running' | 'done' | 'failed';
  detail: string;
  startedAt: number;
  endedAt?: number;
}

// Module-level, and read through globalThis for the same reason every other
// long job in this app does: the dev server hands each route its own module
// instance, so a job started by POST is invisible to GET otherwise.
const KEY = '__memorhiza_vc_py_setup__';
function job(): Job | null {
  return (globalThis as any)[KEY] ?? null;
}
function setJob(j: Job | null) {
  (globalThis as any)[KEY] = j;
}

/**
 * The script this asks about is `featurePaths().voiceChanger` — the same object
 * the launcher starts, not a path rebuilt here from the same pieces.
 *
 * voice_changer.py stands in for all three sinks: `resolvePythonInterpreter`
 * keys off the script's DIRECTORY, and all three live in one folder, so they
 * cannot disagree. voice_changer.py is the right representative anyway — the
 * other two import it, which is how `pyperclip` reached a log for a feature
 * that never asked for a voice changer.
 */
function paths() {
  const script = featurePaths().voiceChanger;
  const tools = path.dirname(script);
  return { tools, script, requirements: path.join(tools, 'requirements.txt') };
}

function run(
  cmd: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    // 20 KB of tail, not 2 KB: pip's retry storms push the CAUSE of a network
    // failure far above its verdict, and the verdict alone names no reason.
    let out = '';
    const keep = (chunk: string) => {
      out = (out + chunk).slice(-20000);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e: any) {
      resolve({ ok: false, out: e?.message || 'could not start the interpreter' });
      return;
    }
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* already gone */ }
      keep('\n[timed out]');
    }, timeoutMs);
    child.stdout?.on('data', (d) => keep(String(d)));
    child.stderr?.on('data', (d) => keep(String(d)));
    child.on('error', (e: any) => {
      clearTimeout(timer);
      resolve({ ok: false, out: `${out}\n${e?.message || 'spawn failed'}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, out });
    });
  });
}

/**
 * Three outcomes, not two: installed / missing / NOT MEASURED.
 *
 * `missing: null` means the interpreter could not be asked at all — a crash, a
 * timeout, a stub. Reporting that as "all five are missing" would arm the
 * button on a machine where pressing it cannot help, and reporting it as "none
 * are missing" would hide the only real problem. Neither is true, so neither is
 * said.
 */
async function status() {
  const p = paths();
  const bundled = fs.existsSync(p.script) && fs.existsSync(p.requirements);
  const resolved = resolvePythonInterpreter(p.script, process.env.PATH || '', fs.existsSync);
  if ('error' in resolved) {
    return { bundled, python: null as string | null, via: null as string | null, missing: null, code: 'no-python' as const };
  }
  let req = '';
  try { req = fs.readFileSync(p.requirements, 'utf8'); } catch { req = ''; }
  if (!req.trim()) {
    return { bundled, python: resolved.cmd, via: resolved.viaCode, missing: null, code: 'no-requirements' as const };
  }
  const probe = await run(resolved.cmd, ['-c', DIST_PROBE_CODE], p.tools, PROBE_TIMEOUT_MS);
  const names = parseDistProbe(probe.out);
  if (names === null) {
    return {
      bundled,
      python: resolved.cmd,
      via: resolved.viaCode,
      missing: null,
      code: 'unreadable' as const,
      detail: summarizeFailure(probe.out),
    };
  }
  return {
    bundled,
    python: resolved.cmd,
    via: resolved.viaCode,
    missing: missingFromNames(req, names),
  };
}

export async function GET() {
  const s = await status();
  return NextResponse.json({ ...s, job: job() });
}

export async function POST() {
  const existing = job();
  if (existing && existing.phase === 'running') {
    return NextResponse.json({ ok: true, job: existing });
  }
  const p = paths();
  const resolved = resolvePythonInterpreter(p.script, process.env.PATH || '', fs.existsSync);
  if ('error' in resolved) {
    return NextResponse.json({ ok: false, code: 'no-python', error: resolved.error }, { status: 409 });
  }
  if (!fs.existsSync(p.requirements)) {
    return NextResponse.json({ ok: false, code: 'no-requirements' }, { status: 409 });
  }

  setJob({ phase: 'running', detail: 'installing the audio service packages (5 packages, about 33 MB)', startedAt: Date.now() });

  // Not awaited: the browser gets an immediate answer and polls GET, the same
  // shape as the ru_tts and ears setups.
  void (async () => {
    const r = await run(
      resolved.cmd,
      ['-m', 'pip', 'install', '--no-warn-script-location', '-r', p.requirements],
      p.tools,
      PIP_TIMEOUT_MS,
    );
    if (!r.ok) {
      setJob({
        phase: 'failed',
        // pip's own words. Translating them would mean inventing text nobody
        // emitted; what Memorhiza adds is only ever the surrounding sentence.
        detail: summarizeFailure(r.out),
        startedAt: job()?.startedAt ?? Date.now(),
        endedAt: Date.now(),
      });
      return;
    }
    // ⚠ Verified by asking the interpreter again, not by pip's exit code. pip
    //   exits 0 for "already satisfied" against a DIFFERENT interpreter's
    //   packages if the target were ever wrong, and 0 is also what it returns
    //   after installing into a per-user location the launch cannot see. The
    //   only question that matters is whether the thing that will be launched
    //   can import them now.
    const after = await status();
    const ok = Array.isArray(after.missing) && after.missing.length === 0;
    setJob({
      phase: ok ? 'done' : 'failed',
      detail: ok
        ? 'ready'
        : after.missing === null
          ? 'pip finished, but this interpreter could not be asked what it has'
          : `pip finished, but these are still missing: ${after.missing.join(', ')}`,
      startedAt: job()?.startedAt ?? Date.now(),
      endedAt: Date.now(),
    });
  })();

  return NextResponse.json({ ok: true, job: job() });
}
