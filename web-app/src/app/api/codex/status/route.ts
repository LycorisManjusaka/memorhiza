import { NextResponse } from 'next/server';
import { readCodexStatus } from '@/lib/codexAppServerClient';

// GET /api/codex/status → everything the screen needs about the Codex route:
// is the program there, is the account signed in, which models does it answer
// with, and where do the two allowances stand.
//
// ZERO MODEL TOKENS. Three JSON-RPC reads on a resident child process
// (account/read, model/list, account/rateLimits/read). Measured 2026-12-24:
// 1.57s cold (it starts the server), 0.55s warm — the two account calls reach
// ChatGPT's back end.
//
// ⚠ It is a route of its own rather than three more fields on
// /api/runtime-flags, because that endpoint is polled by every picker on the
// page and must stay a disk-only read. runtime-flags carries only the cheap
// half (is the program installed); this one carries the half that costs a
// network round trip. See codexPresenceMeaning().
//
// ⚠ It NEVER throws for an unusable route: readCodexStatus returns an `error`
// string instead. A route that throws here makes the screen show nothing at
// all, and this month has three measured cases of an unknown state being
// HIDDEN rather than shown — トカゲくん walked into one of them today with the
// ear's speed row. An unknown state shown is a question; hidden, it is a gap.
//
// ⚠ The identifiers (email, account id) are NOT redacted in this response:
// they are what the Preferences panel shows to say WHICH account is signed in,
// and the browser asking is the same machine the account is on. The redacting
// pass (redactCodexIdentifiers) is for anything going to a log file, because
// this house's local_data syncs to Drive and a line in server.log is not local.
export async function GET() {
  const status = await readCodexStatus();
  return NextResponse.json(status, {
    // The sign-in state and the percentages change under us; a cached copy
    // would show a signed-out account as signed in until a reload.
    headers: { 'Cache-Control': 'no-store' },
  });
}
