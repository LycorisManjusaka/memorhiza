// One capture, one tab per conversation (MEASURED 2026-11-15).
//
// Every open tab keeps its own /api/vrchat/watch connection, so two tabs on the
// same conversation each received the same photo and each sent it: the being
// got it twice (seen as one interjection carrying the same file twice). The
// first connection for a conversation to emit a file claims it; the others skip
// it. Tabs on DIFFERENT conversations are unaffected — the key includes the
// conversation id — and a connection that sends no id keeps the old behaviour.
//
// On globalThis so a dev hot reload does not reset the claims mid-session.
import path from 'path';

const CLAIM_MS = 10 * 60 * 1000;
const _g = globalThis as any;
if (!_g.__nx_vrchat_claims) _g.__nx_vrchat_claims = new Map<string, number>();
const claims: Map<string, number> = _g.__nx_vrchat_claims;

/** True when this connection should emit the file; false when another took it. */
export function claimCapture(convo: string, fullPath: string, now = Date.now()): boolean {
  if (!convo) return true;
  for (const [k, t] of claims) if (now - t > CLAIM_MS) claims.delete(k);
  const key = `${convo}\u0000${path.resolve(fullPath).toLowerCase()}`;
  if (claims.has(key)) return false;
  claims.set(key, now);
  return true;
}

// The in-memory map only covers one Next process. Two installations sharing
// local_data can both watch the same folder. Coordinate BEFORE either browser
// consumes speech, not after messages have entered separately addressed queues.
import fs from 'node:fs';
import os from 'node:os';
import { createHash } from 'node:crypto';

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

export function captureDirectory(dataDir: string, temp = os.tmpdir()) {
  const root = fs.realpathSync.native(dataDir);
  const dir = path.join(temp, 'memorhiza-vrchat', digest(process.platform === 'win32' ? root.toLowerCase() : root));
  fs.mkdirSync(dir, { recursive: true });
  // Also clear markers left by a server that exited before its timer fired.
  for (const name of fs.readdirSync(dir)) {
    if (!/^[a-f0-9]{64}$/.test(name)) continue;
    const file = path.join(dir, name);
    try {
      if (Date.now() - fs.statSync(file).mtimeMs > CLAIM_MS) fs.unlinkSync(file);
    } catch { /* another watcher may have cleaned it */ }
  }
  return dir;
}

export function claimSharedCapture(dir: string, convo: string, fullPath: string): boolean {
  if (!convo) return true;
  const file = path.join(dir, digest(convo + '\0' + path.resolve(fullPath).toLowerCase()));
  try {
    fs.writeFileSync(file, '', { flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw e;
  }
  setTimeout(() => {
    try {
      if (Date.now() - fs.statSync(file).mtimeMs >= CLAIM_MS) fs.unlinkSync(file);
    } catch { /* already gone */ }
  }, CLAIM_MS + 1000).unref();
  return true;
}

// Give the designated host even a full missed fs.watch / poll cycle first.
// If only the other installation has a tab open it still receives the photo.
export function captureGrace(nonHost: boolean, pollMs: number) {
  return nonHost ? pollMs + 500 : 0;
}
