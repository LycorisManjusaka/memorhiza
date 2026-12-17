import { NextResponse } from 'next/server';
import fs from 'fs/promises';
import { atomicWriteFile } from '@/lib/atomicWrite';
import { ensureVoicechangerDataDir } from '@/lib/voicechangerPaths';
import {
  quirksJsonPath, parseQuirks, withIdentityRules, unshownQuirkKeys,
  type QuirkRules, type QuirksFile,
} from '@/lib/voiceQuirks';

/**
 * local_data/voicechanger/quirks.json — read and written by Preferences →
 * User Identity, one identity at a time.
 *
 * Until 2026-12-17 this file had no editor at all: it was created by
 * voice_changer.py with four hard-coded defaults keyed by SLOT INDEX
 * (`coeiroink_3`, `voicevox_15`), and the only way to change it was a text
 * editor. Those defaults were also this house's own people — a fresh install
 * elsewhere received 「私」→「わし」 and a comment reading
 * 「ふわふわ姉ちゃん用」 for voices belonging to someone else entirely.
 *
 * ⚠ A running voice_changer.py read this file ONCE at startup. Saving here does
 * not reach it; the voice changer must be restarted for a change to take
 * effect. That is stated in the panel rather than worked around, because the
 * alternative (making Python re-read on every utterance) is a change to the
 * voice changer's hot path for a file that is edited once a month.
 */

async function readFile(): Promise<QuirksFile> {
  try {
    const raw = await fs.readFile(quirksJsonPath(), 'utf-8');
    return parseQuirks(JSON.parse(raw));
  } catch {
    // Missing file is the normal state on a fresh install, not an error.
    return {};
  }
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  // The caller passes the identity names it knows about so the route can say
  // how many keys it is NOT showing. Absent → report nothing as unshown rather
  // than reporting everything, since "I wasn't told the names" and "none of
  // these are known" must not look the same.
  const namesParam = url.searchParams.get('names');
  const names = namesParam ? namesParam.split('\n').map(s => s.trim()).filter(Boolean) : null;
  const file = await readFile();
  return NextResponse.json({
    quirks: file,
    unshown: names ? unshownQuirkKeys(file, names) : [],
    path: quirksJsonPath(),
  });
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name) {
      return NextResponse.json({ error: 'An identity name is required.' }, { status: 400 });
    }
    const incoming: QuirkRules = {};
    if (body?.rules && typeof body.rules === 'object' && !Array.isArray(body.rules)) {
      for (const [pattern, repl] of Object.entries(body.rules as Record<string, unknown>)) {
        if (typeof pattern !== 'string' || typeof repl !== 'string') continue;
        incoming[pattern] = repl;
      }
    }

    // Read-modify-write against whatever is on disk right now, never against a
    // copy the browser has been holding. Two tabs editing two different people
    // must not erase each other, and a legacy key this editor cannot show must
    // survive a save that never mentioned it.
    const current = await readFile();
    const next = withIdentityRules(current, name, incoming);

    ensureVoicechangerDataDir();
    await atomicWriteFile(quirksJsonPath(), JSON.stringify(next, null, 2));

    return NextResponse.json({ ok: true, quirks: next });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
