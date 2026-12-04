// Server-side persistence for the measured OpenCode Go drain rates.
// Pure logic and the measurement notes live in openCodeRates.ts.
//
// One file for the whole install: the Go key lives in keys.json, which is
// install-wide, so the plan whose rates these are is install-wide too.
import fs from 'fs';
import path from 'path';
import { DATA_DIR } from '@/lib/beingPaths';
import { atomicWriteFile } from '@/lib/atomicWrite';
import { parseGoRates, readOpenCodeUsageBlock, recordGoRate, type GoRatesFile } from '@/lib/openCodeRates';

export const OPENCODE_RATES_FILE = path.join(DATA_DIR, 'opencode_rates.json');

export function readGoRates(file: string = OPENCODE_RATES_FILE): GoRatesFile | null {
  try {
    return parseGoRates(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
}

// Writes are serialised so two turns finishing together cannot interleave a
// read-merge-write and drop a model.
let chain: Promise<void> = Promise.resolve();

/**
 * Record one turn's `opencode` usage block. Never throws — a meter that fails
 * must not take the turn down with it.
 */
export function recordOpenCodeUsage(
  rawUsage: unknown,
  modelId: string,
  file: string = OPENCODE_RATES_FILE,
  nowIso: string = new Date().toISOString(),
): Promise<void> {
  const obs = readOpenCodeUsageBlock(rawUsage);
  if (!obs) return chain;
  chain = chain.then(async () => {
    try {
      const merged = recordGoRate(readGoRates(file), modelId, obs, nowIso);
      await atomicWriteFile(file, JSON.stringify(merged, null, 2));
    } catch (e: any) {
      console.warn(`[opencode-rates] could not record: ${e?.message || e}`);
    }
  });
  return chain;
}
