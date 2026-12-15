// The disk half of lib/saveRefusalLog.ts (pure rules there, fs here — the
// same split wakeAdminNotes/wakeAdminNotesStore uses).
//
// ⚠ WHAT THIS DOES NOT WRITE. Only REFUSALS get a verdict line. A refusal that
// recovered (the other writer only re-saved, or its change was merged around
// this turn) is decided inside runTurnForQueue and never reaches a place that
// may touch the disk, so it leaves no second line. So a refusal line with no
// verdict under it means "not recorded", NOT "it recovered" — the one reading
// this file would otherwise be counting survivors and calling it a rate, which
// is a mistake this house has already made once (2026-11-10).

import fs from 'fs/promises';
import path from 'path';
import { DATA_DIR } from '@/lib/beingPaths';
import { formatRebaseVerdict, type RebaseVerdict } from '@/lib/saveRefusalLog';

export async function appendRebaseVerdict(v: RebaseVerdict): Promise<void> {
  try {
    await fs.appendFile(path.join(DATA_DIR, 'save_refusals.log'), formatRebaseVerdict(v) + '\n', 'utf-8');
  } catch {
    // Best-effort, by the same rule as the refusal line itself: a diagnostic
    // must never turn a clean refusal into an error.
  }
}
