import path from 'node:path';
import { mkdir, readFile, readdir, rename, rm, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { aiStudioLiveFileName } from './aiStudioLive';

export type LockFile = { pid: number; being: string; startedAt: number; token?: string };
const extra = /^\d{13}-[0-9a-f-]{36}$/;
const pool = (root: string) => path.join(root, 'aistudio_web', 'browsers');
const lock = (dir: string) => path.join(dir, 'aistudio', 'browser.lock');
export function poolRoot(dir: string) {
  const root = path.dirname(path.dirname(path.dirname(dir)));
  return extra.test(path.basename(dir)) && pool(root) === path.dirname(dir) ? root : dir;
}
function alive(pid: number) {
  try { process.kill(pid, 0); return true; } catch (e: any) { return e.code !== 'ESRCH'; }
}
export function aiStudioLockIsFree(held: LockFile | null, now: number, isAlive: (pid: number) => boolean) {
  if (!held) return true;
  if (Number.isSafeInteger(held.pid) && held.pid > 0) return !isAlive(held.pid);
  return now - held.startedAt > 900_000; // legacy records with no usable owner only
}
async function owner(dir: string): Promise<LockFile | null> {
  try { return JSON.parse(await readFile(lock(dir), 'utf8')); }
  catch (e: any) { if (e.code === 'ENOENT') return null; throw e; }
}
export async function aiStudioBrowserHolder(dir: string) {
  const held = await owner(dir);
  return aiStudioLockIsFree(held, Date.now(), alive) ? null : held?.being || '?';
}

// Both Next processes share the disk. Publish a populated directory atomically:
// a contender cannot replace a nonempty directory, even on POSIX. Reap only
// the exact dead owner's ticket, never a successor's.
async function serialized<T>(root: string, work: () => Promise<T>) {
  const base = path.join(root, 'aistudio');
  const guard = path.join(base, 'pool.guard');
  const ticket = process.pid + '-' + randomUUID();
  const tmp = path.join(base, ticket);
  await mkdir(tmp, { recursive: true });
  await writeFile(path.join(tmp, ticket), '');
  const start = Date.now();
  try {
    for (;;) {
      try { await rename(tmp, guard); break; }
      catch (e: any) {
        if (Date.now() - start > 10000 || !['EPERM','EACCES','EEXIST','ENOTEMPTY','EBUSY'].includes(e.code)) throw e;
        try {
          const [old] = await readdir(guard);
          if (!old || (/^\d+-/.test(old) && !alive(Number(old.split('-')[0])))) {
            if (old) await unlink(path.join(guard, old));
            await rmdir(guard);
          }
        } catch { /* active or already released */ }
        await sleep(30);
      }
    }
  } catch (e) { await rm(tmp, { recursive: true, force: true }); throw e; }
  try { return await work(); }
  finally {
    await unlink(path.join(guard, ticket));
    await rmdir(guard).catch(() => {});
  }
}

async function exists(file: string) {
  try { await stat(file); return true; } catch { return false; }
}
export async function studioSlots(root: string) {
  const entries = await readdir(pool(root), { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return [];
    throw e;
  });
  const ids = entries.filter(e => e.isDirectory() && extra.test(e.name)).map(e => e.name).sort();
  return Promise.all(['main', ...ids].map(async id => {
    const dir = id === 'main' ? root : path.join(pool(root), id);
    const profileDir = path.join(dir, 'aistudio_web', 'profile');
    const profile = await exists(profileDir);
    const enabled = profile && (id === 'main' || await exists(path.join(profileDir, '.login-seen')));
    return { id, dir, profile, enabled, heldBy: await aiStudioBrowserHolder(dir) };
  }));
}
export async function addStudioSlot(root: string) {
  const dir = path.join(pool(root), Date.now() + '-' + randomUUID());
  await mkdir(path.join(dir, 'aistudio_web'), { recursive: true });
  return dir;
}
// Caller holds the maintenance lease. Remove from discovery before cleanup.
export async function removeStudioSlot(dir: string) {
  const root = poolRoot(dir);
  if (root === dir) throw new Error('Cannot remove the original browser');
  const retired = dir + '.removing';
  await serialized(root, () => rename(dir, retired));
  await rm(retired, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}

export async function acquireAiStudioBrowser(dataDir: string, being: string, opts?: {
  pool?: boolean; signal?: AbortSignal; maxWaitMs?: number;
  onWait?: (heldBy: string, seconds: number) => void;
}) {
  const root = poolRoot(dataDir);
  const start = Date.now();
  let told = -60000;
  for (;;) {
    opts?.signal?.throwIfAborted();
    const result = await serialized(root, async () => {
      opts?.signal?.throwIfAborted();
      const slots = await studioSlots(root);
      const choices = slots.filter(s => opts?.pool ? s.enabled : s.dir === dataDir);
      if (!choices.length) throw new Error('No AI Studio browser available. Check Preferences → API Keys.');
      // All conversations of a being write the same Drive envelope.
      const same = opts?.pool && slots.find(s => s.heldBy && s.heldBy.toLowerCase() === being.toLowerCase());
      const free = choices.filter(s => !s.heldBy);
      if (same || !free.length) return same ? being : choices.map(s => s.heldBy).join(', ');
      const live = (dir: string) => path.join(dir, 'aistudio', 'live', aiStudioLiveFileName(being));
      let dir = free[0].dir;
      if (opts?.pool) {
        for (const s of free) if (await exists(live(s.dir))) { dir = s.dir; break; }
        for (const s of slots) if (s.dir !== dir) await unlink(live(s.dir)).catch(e => { if (e.code !== 'ENOENT') throw e; });
      }
      const token = randomUUID();
      const file = lock(dir);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file + '.' + token, JSON.stringify({ pid: process.pid, being, startedAt: Date.now(), token }));
      await rename(file + '.' + token, file);
      return Object.assign(async () => serialized(root, async () => {
        if ((await owner(dir))?.token === token) await unlink(file);
      }), { dataDir: dir });
    });
    if (typeof result !== 'string') return result;
    const elapsed = Date.now() - start;
    if (elapsed >= (opts?.maxWaitMs ?? Infinity)) throw new Error('AI Studio browser in use: ' + result);
    if (elapsed - told >= 60000) { told = elapsed; opts?.onWait?.(result, Math.round(elapsed / 1000)); }
    await sleep(500, undefined, { signal: opts?.signal });
  }
}
