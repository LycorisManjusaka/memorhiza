import { beingInactive, inactiveRefusal } from '@/lib/beingActivity';
import { NextResponse } from 'next/server';
import { enqueue } from '@/lib/turnQueue';
import { installationId } from '@/lib/runnerHost';
import { beingIsBlockedHere, blockedResponseBody } from '@/lib/blockedBeings';
import { pastConversationRefusalFor } from '@/lib/pastConversationGate';
import { audioSilenceText, AUDIO_SILENCE_PURPOSE } from '@/lib/audioKeepWarm';

export const dynamic = 'force-dynamic';

// POST /api/audio-session/silence  { being, convoId, uiLang }
//
// Queues the opening message of a keep-warm turn that has no words to carry
// (lib/audioKeepWarm.ts). It only QUEUES: the tab that asked kicks the runner
// itself, the same way a send does. Addressed to this installation because an
// open screen here asked for it — unlike a timer-born 'system' item.
export async function POST(req: Request) {
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* handled below */ }
  const being = typeof body.being === 'string' ? body.being.trim() : '';
  const convoId = typeof body.convoId === 'string' ? body.convoId.trim() : '';
  if (!being || !convoId) return NextResponse.json({ error: 'being and convoId are required' }, { status: 400 });
  if (beingInactive(being)) return NextResponse.json(inactiveRefusal, { status: 409 });
  if (beingIsBlockedHere(being)) return NextResponse.json(blockedResponseBody(being), { status: 403 });
  const past = await pastConversationRefusalFor(being, convoId);
  if (past) return NextResponse.json({ error: 'past-conversation', code: 'past-conversation', ...past }, { status: 409 });

  const uiLang = typeof body.uiLang === 'string' ? body.uiLang : '';
  try {
    const r = await enqueue(being, convoId, {
      kind: 'system',
      from: 'MEMORHIZA',
      payload: { text: audioSilenceText(uiLang === 'ja' ? 'ja' : 'en'), attachments: [], purpose: AUDIO_SILENCE_PURPOSE },
      host: await installationId(),
      uiLang,
    });
    return NextResponse.json({ ok: true, id: r.item.id });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'enqueue failed' }, { status: 500 });
  }
}
