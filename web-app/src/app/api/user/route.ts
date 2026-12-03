import { NextResponse } from 'next/server';
import { loadUserSettings, saveUserSettings } from '@/lib/fsStorage';
import { pickMirroredGlobalSettings, keptUserSettings } from '@/lib/serverGlobalSettings';
import { serverSpeech, speechModeFromSettings } from '@/lib/serverSpeech';

export async function GET() {
  try {
    const settings = await loadUserSettings();
    return NextResponse.json(settings);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

/**
 * REPLACE user_settings.json — except for the keys no browser can author.
 *
 * `language` is set by hand and by hand only: it is deliberately not mirrored
 * (lib/serverGlobalSettings.ts), so it is never in any body sent here, and a
 * plain replace would delete it while looking like a normal save. It decides
 * which built-in Binding every being in the house receives, so losing it is not
 * a lost preference — it silently puts the whole house back on the English
 * Binding, which is exactly what happened for 34 days after the 2026-10-30
 * runner migration. No client code POSTs here at all today; this guard is for
 * the day one does.
 */
export async function POST(req: Request) {
  try {
    const data = await req.json();
    const current = (await loadUserSettings()) || {};
    await saveUserSettings({ ...data, ...keptUserSettings(current, data) });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

/**
 * MERGE a few keys into user_settings.json, leaving the rest alone.
 *
 * Separate verb from POST on purpose. POST replaces the file; the browser
 * mirror (lib/serverGlobalSettings.ts) sends two keys and must not be able to
 * drop `userName` — which is the only key this file has carried since
 * 2026-05-29, and which conversationSearch reads for identities.
 *
 * Narrow by construction: the body is filtered through
 * `pickMirroredGlobalSettings`, so a caller cannot write `language` (a
 * being-facing key — see that file for why) or invent new ones by sending them.
 */
export async function PATCH(req: Request) {
  try {
    const patch = pickMirroredGlobalSettings(await req.json());
    const current = (await loadUserSettings()) || {};
    const next = { ...current, ...patch };
    await saveUserSettings(next);
    // The voice queue keeps its own copy of the mode; tell it now, so tabs
    // watching the stream switch at once instead of at their next reload.
    if (patch.ttsPlayback) serverSpeech().setMode(speechModeFromSettings(next));
    return NextResponse.json({ success: true, applied: patch });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
