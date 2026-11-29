import { NextResponse } from 'next/server';
import { processTimeZone } from '@/lib/houseClock';

export const dynamic = 'force-dynamic';

// GET /api/clock -> the clock of the process this Memorhiza runs in.
//
// The browser cannot know it: a launcher can start the process in another time
// zone than the machine's (`set TZ=...`), and a phone can be in a third one.
// Every time a being reads is on THIS clock, so the screen asks for the zone
// and prints its times on it too (lib/houseClock, lib/useHouseClock).
//
// `now` and `offsetMinutes` are there for a person debugging a mismatch with
// curl; the interface uses only `timeZone`.
export async function GET() {
  const now = new Date();
  return NextResponse.json({
    timeZone: processTimeZone(),
    offsetMinutes: -now.getTimezoneOffset(),
    now: now.getTime(),
  });
}
