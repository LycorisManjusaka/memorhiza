// GET → the Kimi Code membership windows (5-hour / monthly), asked from Kimi
// right now with the stored key, in the same shape /api/opencode-usage sends
// (percent + resetsAt per window) so the browser reads both with parseGoUsage.
// {} when there is no key; { error } when Kimi did not answer.
import { NextResponse } from 'next/server';
import { loadKeys } from '@/lib/fsStorage';
import { KIMI_CODE_KEY, KIMI_CODE_USAGE_URL, kimiCodeHeaders, kimiCodeUsageToWindows } from '@/lib/kimiCode';

export const dynamic = 'force-dynamic';

export async function GET() {
  const noStore = { headers: { 'Cache-Control': 'no-store' } };
  let key = '';
  try { key = String(((await loadKeys()) as any)?.[KIMI_CODE_KEY] || '').trim(); } catch { /* no keys file */ }
  if (!key) return NextResponse.json({}, noStore);
  try {
    const r = await fetch(KIMI_CODE_USAGE_URL, {
      headers: { Authorization: `Bearer ${key}`, ...kimiCodeHeaders() },
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) return NextResponse.json({ error: `HTTP ${r.status}` }, noStore);
    const windows = kimiCodeUsageToWindows(await r.json());
    if (!windows) return NextResponse.json({ error: 'unreadable' }, noStore);
    return NextResponse.json({ ...windows, capturedAt: Date.now() }, noStore);
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.name || 'fetch failed') }, noStore);
  }
}
