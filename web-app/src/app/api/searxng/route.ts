import { NextResponse } from 'next/server';
import { existsSync } from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { describeSearxngState, defaultSearxngUrl } from '@/lib/searxngInstance';
import { ensureSearxngRunning, searxngIsInstalled, searxngStatus } from '@/lib/searxngRunner';

// GET  /api/searxng            → is the house's own search instance there, and what is it doing
// POST /api/searxng {action}   → 'start' (bring it up now) | 'install' (fetch it onto this machine)
//
// ⚠ WHY THIS ROUTE EXISTS AT ALL (2026-12-27, トカゲくん)
//   Two installations on this machine reported opposite things about the same
//   version — one searched perfectly, one answered "bot-check" to every query —
//   and there was NO WAY TO SEE WHY from either of them. The reason lived in a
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

declare global {
  // eslint-disable-next-line no-var
  var __searxngInstallJob: InstallJob | null | undefined;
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
  };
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
