import { NextResponse } from 'next/server';
import { existsSync } from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import {
  describeSearxngState,
  defaultSearxngUrl,
  searxngEnginesParam,
} from '@/lib/searxngInstance';
import { ensureSearxngRunning, searxngIsInstalled, searxngStatus } from '@/lib/searxngRunner';
import { searxngAvailableEngines, searxngSearch } from '@/lib/webTools';

// GET  /api/searxng            → is the house's own search instance there, and what is it doing
// POST /api/searxng {action}   → 'start' (bring it up now) | 'install' (fetch it onto this machine)
//
// ⚠ WHY THIS ROUTE EXISTS AT ALL (2026-12-27, トカゲくん)
//   Two installations on this machine reported opposite things about the same
//   version — every search working in one, "bot-check" for every query in the
//   other — and there was NO WAY TO SEE WHY from either. The state lived in a
//   variable in the server process and was never written anywhere: not a log,
//   not a screen. He had to measure it from outside, and his own suggestion was
//   this route: "基本設定→その他のところに検索エンジンの情報を出したらいい
//   のかもしれない". A state nobody can read is a state nobody can fix.
//
//   Same shape as /api/ears/setup: POST returns at once, the panel polls GET,
//   and the job lives on globalThis because the dev server hands GET and POST
//   different module instances.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface InstallJob {
  running: boolean;
  startedAt: number;
  endedAt?: number;
  ok?: boolean;
  /** Last lines of the installer's own output, so a failure can say what it said. */
  tail: string[];
}

/**
 * One real query, kept so the panel can say something "running" cannot.
 *
 * ⚠ WHY (2026-12-27, トカゲくん, with a screenshot of this very panel):
 *   "こうなってるから、サーバーは動いてるように見えるよ" — while every search
 *   in both houses was failing. The row was not lying: the instance WAS
 *   running. It was answering 200, in 0.74 s, with zero results for every
 *   query, because the only two open-web engines a default install enables had
 *   both stopped answering. A reading that cannot come out badly is not an
 *   instrument, and this panel had only that one. Same shape as the ears'
 *   level meter: alive and moving, in a room where nobody is speaking.
 */
interface ProbeResult {
  at: number;
  ms: number;
  query: string;
  results: number;
  /** Engines the results actually came from. Empty with results > 0 is itself a finding. */
  answeredBy: string[];
  /** Engines that answered with an error or a bot-check, e.g. "duckduckgo (timeout)". */
  unresponsive: string[];
  /** Engine names this instance does not know, dropped from the request. */
  unknown: string[];
  error?: string;
}

declare global {
  // eslint-disable-next-line no-var
  var __searxngInstallJob: InstallJob | null | undefined;
  // eslint-disable-next-line no-var
  var __searxngLastProbe: ProbeResult | null | undefined;
}

function job(): InstallJob | null {
  return globalThis.__searxngInstallJob ?? null;
}

function body() {
  const installed = searxngIsInstalled();
  const st = searxngStatus();
  const d = describeSearxngState(st, installed);
  return {
    installed,
    kind: d.kind,
    error: d.error,
    pid: d.pid,
    url: defaultSearxngUrl(),
    job: job(),
    probe: globalThis.__searxngLastProbe ?? null,
  };
}

/**
 * Run one query the way a being's search runs it, and record what came back.
 *
 * ⚠ The query is a fixed, dull one and is shown on screen: a probe whose query
 * nobody can see is a reading nobody can reproduce.
 */
const PROBE_QUERY = 'what is the capital of france';

async function runProbe(): Promise<ProbeResult> {
  const t0 = Date.now();
  const base: ProbeResult = {
    at: t0,
    ms: 0,
    query: PROBE_QUERY,
    results: 0,
    answeredBy: [],
    unresponsive: [],
    unknown: [],
  };
  let url = '';
  try {
    url = await ensureSearxngRunning();
  } catch (e) {
    return { ...base, ms: Date.now() - t0, error: String((e as Error)?.message ?? e) };
  }
  if (!url) {
    const d = describeSearxngState(searxngStatus(), searxngIsInstalled());
    return {
      ...base,
      ms: Date.now() - t0,
      error: d.error ?? `the instance gave no url (state: ${d.kind})`,
    };
  }
  try {
    const available = await searxngAvailableEngines(url);
    const asked = searxngEnginesParam(available);
    // What was dropped, and therefore what this reading does NOT cover.
    const askedSet = new Set(asked.map((n) => n.toLowerCase()));
    const unknown = available
      ? searxngEnginesParam(null).filter((n) => !askedSet.has(n.toLowerCase()))
      : [];
    const a = await searxngSearch(url, PROBE_QUERY, { maxResults: 12, engines: asked });
    return {
      ...base,
      ms: Date.now() - t0,
      results: a.results.length,
      answeredBy: a.answeredBy,
      unresponsive: a.unresponsive,
      unknown,
    };
  } catch (e) {
    return { ...base, ms: Date.now() - t0, error: String((e as Error)?.message ?? e) };
  }
}

export async function GET() {
  return NextResponse.json(body());
}

export async function POST(req: Request) {
  let action = '';
  try {
    action = String(((await req.json()) as { action?: unknown })?.action ?? '');
  } catch {
    action = '';
  }

  if (action === 'start') {
    // The same call a search makes, so this button cannot drift from the real
    // path: whatever happens here is what a being would have got.
    const url = await ensureSearxngRunning();
    return NextResponse.json({ ...body(), started: !!url });
  }

  if (action === 'probe') {
    globalThis.__searxngLastProbe = await runProbe();
    return NextResponse.json(body());
  }

  if (action === 'install') {
    const existing = job();
    if (existing?.running) return NextResponse.json(body());

    const script = path.join(process.cwd(), 'scripts', 'install-searxng.ps1');
    if (!existsSync(script)) {
      return NextResponse.json(
        { ...body(), error: `installer script is missing: ${script}` },
        { status: 500 },
      );
    }

    const j: InstallJob = { running: true, startedAt: Date.now(), tail: [] };
    globalThis.__searxngInstallJob = j;

    // ⚠ `powershell -ExecutionPolicy Bypass -File`, the same way INSTALL.bat
    // calls it: Windows refuses to run .ps1 files by default, and that refusal
    // is what a fresh machine hits first.
    const child = spawn(
      'powershell',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script],
      { cwd: process.cwd(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const keep = (b: Buffer) => {
      for (const line of b.toString('utf-8').split(/\r?\n/)) {
        const s = line.trim();
        if (s) j.tail.push(s);
      }
      while (j.tail.length > 14) j.tail.shift();
    };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    child.on('error', (e) => {
      j.tail.push(String(e?.message ?? e));
      j.running = false;
      j.ok = false;
      j.endedAt = Date.now();
    });
    child.on('exit', (code) => {
      j.running = false;
      // ⚠ NOT `code === 0`. The installer is never fatal and exits 0 even when
      // it only warns, so the answer to "did it land" is the same question the
      // runner asks: are the tree and the venv there.
      j.ok = searxngIsInstalled();
      j.endedAt = Date.now();
      j.tail.push(`(installer exited with code ${code})`);
    });

    return NextResponse.json(body());
  }

  return NextResponse.json({ error: 'unknown action' }, { status: 400 });
}
