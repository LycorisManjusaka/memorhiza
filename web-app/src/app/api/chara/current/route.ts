import { NextResponse } from 'next/server';
import { resolveUserIdentity } from '@/lib/userIdentity';

export const dynamic = 'force-dynamic';

/**
 * Who is speaking right now, according to the SHARED MIRROR
 * (local_data/user_identity.json) — one file for the whole install.
 *
 * ⚠ RETRACTED 2026-12-16. This used to say: "Polled by InputArea, so a pick
 * made in one window shows up in the others without any cross-window
 * messaging: they all read the same file." Both halves stopped being true on
 * 2026-11-20, when the input area moved its own answer to localStorage:
 *   • nothing polls this any more — InputArea calls it ONCE, at bootstrap, and
 *     only when localStorage is empty (cross-tab sync is the 'storage' event);
 *   • a pick in one window deliberately does NOT change what other browsers
 *     display, which was the whole point of that change (Аналитик, Pilot's
 *     house: one person's pick silently overwrote everyone else's screen).
 * So this endpoint answers "who did the last browser to choose, choose" — the
 * starting point for a browser that has never chosen, and the voice changer's
 * answer. For "who is typing in THIS tab", see lib/browserIdentity.ts.
 *
 * `style` is the style actually in effect (session override if there is one,
 * otherwise the identity's own default); `styleIsOverride` says which of the two
 * it is, so the UI can show a session pick as distinct from the default without
 * having to fetch the identity map to compare.
 */
export async function GET() {
  try {
    const r = resolveUserIdentity();
    return NextResponse.json({
      name: r.name,
      humanLabel: r.humanLabel,
      style: r.style,
      styleIsOverride: r.styleIsOverride,
      hasVoice: !!(r.rule?.engine && r.rule?.character),
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
