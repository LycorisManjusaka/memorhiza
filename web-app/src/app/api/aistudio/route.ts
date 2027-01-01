import { addStudioSlot, studioSlots } from '@/lib/aiStudioPool';
import { ensureAiStudioLauncherBats } from '@/lib/aiStudioRun';
// The AI Studio route's set-up panel (Preferences -> API Keys, last section).
//
// GET  -> what this install has, so the panel can say which condition is
//         missing instead of only "not ready":
//           engine     the python engine shipped with the source
//           venv       local_data/aistudio_web/venv (made by the log-in button)
//           profile    a browser profile folder exists (NOT "is signed in" —
//                      that needs a page load; see lib/aiStudioReady.ts)
//           drive      the AI Studio folder was found through Drive for Desktop
//           template   the `_template` conversation is in it
//           job        the set-up / log-in job, if one is or was running
// POST {action:'login'} -> start set-up + the log-in window (returns at once)
// POST {action:'clear'} -> delete the browser profile
//
// No values that identify anyone leave here: not the account, not the Drive
// path's contents, not a file id. `driveDir` is a local folder path.
import { NextResponse } from 'next/server';
import { stat } from 'node:fs/promises';
import { DATA_DIR } from '@/lib/beingPaths';
import { aiStudioEngineScript, aiStudioNoDesktop, aiStudioProfileDir, aiStudioPython, aiStudioStateDir } from '@/lib/aiStudioRun';
import { aiStudioReadiness, forgetAiStudioReadiness } from '@/lib/aiStudioReady';
import { aiStudioSetupJob, clearAiStudioProfile, startAiStudioLogin } from '@/lib/aiStudioSetup';

export const dynamic = 'force-dynamic';

async function exists(p: string): Promise<boolean> {
  try { await stat(p); return true; } catch { return false; }
}

async function status() {
  // Readiness first: its probe is also what brings an older install's state
  // over, so the three existence checks below read the folders AFTER that.
  const r = await aiStudioReadiness(DATA_DIR).catch(() => null);
  const [engine, venv, profile] = await Promise.all([
    exists(aiStudioEngineScript()), exists(aiStudioPython(DATA_DIR)), exists(aiStudioProfileDir(DATA_DIR)),
  ]);
  const slots = (await studioSlots(DATA_DIR)).map(({ dir, ...slot }) => ({ ...slot, stateDir: aiStudioStateDir(dir) }));
  return {
    engine, venv, profile: profile || slots.some(s => s.enabled), slots,
    drive: !!r?.drive,
    template: !!r?.template,
    driveDir: r?.drive ? r.driveDir : undefined,
    ready: !!r?.ok,
    probeError: r?.error,
    // This server has no desktop (started at boot by a scheduled task with
    // nobody logged on): the log-in window cannot be shown here, so the panel
    // says so up front instead of letting the button hang for 15 minutes.
    noDesktop: aiStudioNoDesktop(),
    // Where the two hand-run .bat files are. A local folder path, like driveDir.
    stateDir: aiStudioStateDir(DATA_DIR),
    job: aiStudioSetupJob(),
  };
}

export async function GET() {
  return NextResponse.json(await status(), { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const action = body?.action;
  if (action === 'add') {
    await ensureAiStudioLauncherBats(await addStudioSlot(DATA_DIR));
    return NextResponse.json(await status());
  }
  const slot = (await studioSlots(DATA_DIR)).find(s => s.id === (body?.id ?? 'main'));
  if (!slot || (action === 'remove' && slot.id === 'main')) {
    return NextResponse.json({ error: 'Invalid browser' }, { status: 400 });
  }
  if (slot.heldBy) return NextResponse.json({ error: 'Browser in use: ' + slot.heldBy }, { status: 409 });
  if (action === 'login') {
    startAiStudioLogin(slot.dir);
    return NextResponse.json(await status());
  }
  if (action === 'clear' || action === 'remove') {
    const res = await clearAiStudioProfile(slot.dir, action === 'remove');
    forgetAiStudioReadiness();
    return NextResponse.json({ ...(await status()), cleared: res.ok, clearError: res.error }, { status: res.ok ? 200 : 409 });
  }
  return NextResponse.json({ error: 'unknown action' }, { status: 400 });
}
