import { NextResponse } from 'next/server';
import fs from 'fs';
import { speakersJsonPath } from '@/lib/voicechangerPaths';
import { ENGINES } from '@/lib/ttsEngines';
import { fetchCoeiroinkSpeakers, type CoeiroinkSpeaker } from '@/lib/coeiroinkSpeakers';
import { loadVoicevoxSpeakers } from '@/lib/voicevoxSpeakers';

// Probing an engine that isn't installed normally fails in milliseconds
// (ECONNREFUSED on a closed loopback port). But "refused" is not the only way a
// port can be absent — a filtered port, or an engine mid-start that accepted the
// socket and hasn't answered yet, leaves the fetch hanging with no default
// timeout in Node. This route is loaded on mount by the identity/voice editors,
// so a hang there is a panel that never finishes loading. An engine that can't
// answer in 5 s is, for the purpose of listing voices, not running.
const PROBE_TIMEOUT_MS = 5000;

export async function GET() {
  try {
    // ⚠ Live first, cache second — see voicevoxSpeakers.ts. Until 2026-12-22
    // this read the file ALONE, which made the only engine in this list that
    // Memorhiza never asked directly also the only one whose voices could be
    // missing while it was running.
    const vv = await loadVoicevoxSpeakers({
      fetchLive: async () => {
        const res = await fetch(`${ENGINES[0].base}/speakers`, {
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        });
        return res.ok ? await res.json() : null;
      },
      readCache: () => fs.readFileSync(speakersJsonPath(), 'utf8'),
      writeCache: (text) => fs.writeFileSync(speakersJsonPath(), text, 'utf8'),
    });
    const voicevox = vv.speakers;
    if (vv.source === 'engine' && !vv.refreshed) {
      // The list is correct; only the write-back failed. Said out loud because
      // the consequence is deferred and otherwise invisible: synthesis resolves
      // a saved voice NAME through that file, so a picker that works today and
      // a voice that cannot be spoken tomorrow have the same cause.
      console.error(`Voicevox speakers fetched but the cache could not be written: ${speakersJsonPath()}`);
    }
    
    // Annotated, not inferred: the light-endpoint helper returns a TYPED list,
    // and `[]` plus a conditional typed assignment leaves tsc unable to infer
    // (TS7034/TS7005). The other engines here still answer `any` from .json().
    let coeiroink: CoeiroinkSpeaker[] = [];
    try {
      // The heavy endpoint ships 15.8 MB of base64 artwork that nothing in src/
      // reads, and this response goes to the BROWSER over plain HTTP. At 5 s it
      // could also time out while the engine was busy synthesising, which the
      // picker reads as "engine not running".
      coeiroink = (await fetchCoeiroinkSpeakers({
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      })).speakers;
    } catch(e) {
      console.error('Failed to fetch Coeiroink speakers', e);
    }

    let aivisspeech = [];
    try {
      const base = process.env.NEXUS_AIVISSPEECH_URL || 'http://127.0.0.1:10101';
      const aRes = await fetch(`${base}/speakers`, {
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      if (aRes.ok) {
        aivisspeech = await aRes.json();
      }
    } catch(e) {
      console.error('Failed to fetch AivisSpeech speakers', e);
    }

    // vosk-tts + RUAccent (Russian). Same treatment: an engine that isn't
    // installed, or is still loading its models, contributes an empty list
    // rather than failing the whole response — the picker then shows "not
    // running" and a Start button, exactly as for the two above.
    //
    // Its /speakers deliberately answers 503 until BOTH models are loaded, and
    // this is why: the voice picker treats "the list appeared" as "the engine
    // is ready" and stops waiting.
    let vosk_ra = [];
    try {
      const rRes = await fetch(`${ENGINES[3].base}/speakers`, {
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      if (rRes.ok) {
        vosk_ra = await rRes.json();
      }
    } catch(e) {
      console.error('Failed to fetch vosk-tts + RUAccent speakers', e);
    }

    return NextResponse.json({ voicevox, coeiroink, aivisspeech, vosk_ra });
  } catch(e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
