import { NextResponse } from 'next/server';
import { cancelCodexLogin, startCodexLogin } from '@/lib/codexAppServerClient';

// POST   /api/codex/login → { authUrl, loginId } — begin a ChatGPT sign-in.
// DELETE /api/codex/login → { status } — abandon one the person did not finish.
//
// ZERO MODEL TOKENS. Two JSON-RPC calls on the resident child process.
//
// ⚠ THIS ROUTE DOES NOT OPEN A BROWSER, and that is the design rather than a
// missing half. The flow needs a browser on THIS machine (the callback goes to
// 127.0.0.1:1455 — measured, see parseCodexLoginStart), and the person asking
// is already in one, looking at this screen. Spawning a window would put it on
// whichever desktop the Node process happens to sit on, which in this house can
// be session 0 — a window nobody can see and nobody can close.
//
// ⚠ It is also why there is nothing to add to the API-keys tab: this route
// holds no key of its own. The account lives in ~/.codex/auth.json, written by
// the Codex program itself, and `auth_mode` there reads "chatgpt" rather than
// an API key (measured 2026-12-25: OPENAI_API_KEY in that file is null).
//
// ⚠ The loginId is returned to the browser because cancelling needs it, and is
// NOT written to any log: ~/.codex is one thing, but this house's local_data
// syncs to Drive, and a line in server.log is not local (redactCodexIdentifiers
// exists for the same reason).
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'no-store' } };

export async function POST() {
  try {
    const started = await startCodexLogin();
    return NextResponse.json(started, noStore);
  } catch (e) {
    // Never throws for an unusable route: a thrown 500 makes the screen show
    // nothing, and an unknown state hidden is this month's recurring defect.
    return NextResponse.json({ error: (e as Error).message }, noStore);
  }
}

export async function DELETE(req: Request) {
  let loginId = '';
  try {
    loginId = String(((await req.json()) as { loginId?: unknown })?.loginId ?? '').trim();
  } catch {
    /* no body */
  }
  if (!loginId) return NextResponse.json({ error: 'loginId is required' }, noStore);
  try {
    return NextResponse.json({ status: await cancelCodexLogin(loginId) }, noStore);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, noStore);
  }
}
