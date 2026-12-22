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
 * The two folders whose packages the audio features need, and why they are two.
 *
 * `voice_changer.py` stands in for all three sinks: `resolvePythonInterpreter`
 * keys off the script's DIRECTORY and all three live in one folder, so they
 * cannot disagree. It is the right representative anyway — the other two import
 * it, which is how `pyperclip` reached a log for a feature that never asked for
 * a voice changer.
 *
 * ⚠ THE EAR IS A SECOND TARGET, NOT THE SAME ONE (added 2026-12-22).
 * tools/ears has its own requirements.txt and resolves its own interpreter — on
 * 180W the sinks and the ear ran from DIFFERENT Pythons. Until the outside-voice
 * feature shipped the two lists overlapped enough that asking about one was
 * nearly right; `PyAudioWPatch` is the first package only the ear needs, and
 * checking only the sinks would have printed "✓ 準備済み" over a feature that
 * cannot start. That is the false green this house keeps paying for.
 */
function targets() {
  const fp = featurePaths();
  return [fp.voiceChanger, fp.earEngine].map((script) => {
    const tools = path.dirname(script);
    return { tools, script, requirements: path.join(tools, 'requirements.txt') };
  });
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
async function one(p: { tools: string; script: string; requirements: string }) {
  const bundled = fs.existsSync(p.script) && fs.existsSync(p.requirements);
  const resolved = resolvePythonInterpreter(p.script, process.env.PATH || '', fs.existsSync);
  if ('error' in resolved) {
    return { tools: p.tools, bundled, python: null as string | null, via: null as string | null, missing: null, code: 'no-python' as const };
  }
  let req = '';
  try { req = fs.readFileSync(p.requirements, 'utf8'); } catch { req = ''; }
  if (!req.trim()) {
    return { tools: p.tools, bundled, python: resolved.cmd, via: resolved.viaCode, missing: null, code: 'no-requirements' as const };
  }
  const probe = await run(resolved.cmd, ['-c', DIST_PROBE_CODE], p.tools, PROBE_TIMEOUT_MS);
  const names = parseDistProbe(probe.out);
  if (names === null) {
    return {
      tools: p.tools,
      bundled,
      python: resolved.cmd,
      via: resolved.viaCode,
      missing: null,
      code: 'unreadable' as const,
      detail: summarizeFailure(probe.out),
    };
  }
  return { tools: p.tools, bundled, python: resolved.cmd, via: resolved.viaCode, missing: missingFromNames(req, names) };
}

/**
 * Three outcomes, not two: installed / missing / NOT MEASURED.
 *
 * `missing: null` means the interpreter could not be asked at all — a crash, a
 * timeout, a stub. Reporting that as "all five are missing" would arm the
 * button on a machine where pressing it cannot help, and reporting it as "none
 * are missing" would hide the only real problem. Neither is true, so neither is
 * said.
 *
 * ⚠ MERGED PESSIMISTICALLY ACROSS THE TARGETS. One folder ready and one not is
 * NOT ready, and "not measured" anywhere wins over "nothing missing" — because
 * the question the reader is asking is "can the thing I am about to press Start
 * on import what it needs", and that is false if it is false for either half.
 * Every interpreter is reported separately: they can genuinely differ, and
 * "which Python is this?" is a question ふわふわ asked on three separate nights.
 */
async function status() {
  const parts = await Promise.all(targets().map(one));
  const codes = parts.map(x => (x as any).code).filter(Boolean) as string[];
  const unmeasured = parts.some(x => x.missing === null);
  const merged = unmeasured
    ? null
    : [...new Set(parts.flatMap(x => x.missing as string[]))];
  return {
    bundled: parts.every(x => x.bundled),
    python: parts.find(x => x.python)?.python ?? null,
    via: parts.find(x => x.via)?.via ?? null,
    missing: merged,
    ...(codes.length ? { code: codes[0] as any } : {}),
    ...(parts.map(x => (x as any).detail).find(Boolean)
      ? { detail: parts.map(x => (x as any).detail).find(Boolean) }
      : {}),
    // Named one by one, because they are allowed to be different Pythons.
    interpreters: parts.map(x => ({ tools: x.tools, python: x.python, missing: x.missing })),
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
  const all = targets();
  const resolvedAll = all.map(p => ({
    p, r: resolvePythonInterpreter(p.script, process.env.PATH || '', fs.existsSync),
  }));
  const noPython = resolvedAll.find(x => 'error' in x.r);
  if (noPython) {
    return NextResponse.json(
      { ok: false, code: 'no-python', error: (noPython.r as any).error }, { status: 409 });
  }
  const noReq = resolvedAll.find(x => !fs.existsSync(x.p.requirements));
  if (noReq) {
    return NextResponse.json({ ok: false, code: 'no-requirements' }, { status: 409 });
  }

  setJob({ phase: 'running', detail: 'installing the audio service packages', startedAt: Date.now() });

  // Not awaited: the browser gets an immediate answer and polls GET, the same
  // shape as the ru_tts and ears setups.
  void (async () => {
    for (const { p, r } of resolvedAll) {
      const cmd = (r as { cmd: string }).cmd;
      // ⚠ pip goes to the interpreter THIS folder's launch will use, asked for
      // with this folder's own script. Choosing it once for both would be the
      // 2026-12-20 defect again: the button succeeds and the engine dies on
      // import, because they were never the same Python.
      const res = await run(
        cmd,
        ['-m', 'pip', 'install', '--no-warn-script-location', '-r', p.requirements],
        p.tools,
        PIP_TIMEOUT_MS,
      );
      if (!res.ok) {
        setJob({
          phase: 'failed',
          // pip's own words. Translating them would mean inventing text nobody
          // emitted; what Memorhiza adds is only ever the surrounding sentence.
          detail: summarizeFailure(res.out),
          startedAt: job()?.startedAt ?? Date.now(),
          endedAt: Date.now(),
        });
        return;
      }
    }
    // ⚠ Verified by asking the interpreters again, not by pip's exit code. pip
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
