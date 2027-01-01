import path from 'node:path';
import { mkdir, readFile, readdir, rename, rm, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { createReadStream } from 'node:fs';
import { aiStudioLiveFileName, parseAiStudioLiveSession } from './aiStudioLive';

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
const audioCache = new Map<string, { stamp: string; on: boolean }>();
// A live tab belongs to a conversation, not to the Next worker serving it.
// Read only top-level settings (serializeLogHeaderFirst puts messages last).
// This also handles OFF while a turn is finishing, without a second send.
async function audioStillOn(root: string, being: string, id: string) {
  if ([being,id].some(x => !x || x === '.' || x === '..' || path.win32.basename(x) !== x || x.includes(':'))) return false;
  const file = path.join(root, 'beings', being, 'logs', id + '.json');
  try {
    // Waiters poll twice a second. Don't parse a large system prompt per poll.
    const info = await stat(file, { bigint: true });
    const stamp = [info.ino, info.mtimeNs, info.size].join(':');
    const cached = audioCache.get(file);
    if (cached?.stamp === stamp) return cached.on;
    let header = '';
    for await (const chunk of createReadStream(file, { encoding: 'utf8' })) {
      header += chunk;
      const boundary = header.indexOf('\n  "messages":');
      if (boundary !== -1) {
        header = header.slice(0, boundary).trimEnd().replace(/,$/, '') + '}';
        break;
      }
    }
    const log = JSON.parse(header.replace(/^\uFEFF/, ''));
    const on = log.active !== false && log.vrchatMode === true &&
      (!log.specificModel || String(log.specificModel).startsWith('aistudio/'));
    if (audioCache.size >= 64) audioCache.clear();
    audioCache.set(file, { stamp, on });
    return on;
  } catch (e: any) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
}

async function reservation(dir: string) {
  const base = path.join(dir, 'aistudio');
  const live = path.join(base, 'live');
  try {
    const files = (await readdir(live)).filter(f => f.endsWith('.json'));
    if (!files.length) return null;
    const server = JSON.parse(await readFile(path.join(base,'serve','server.json'), 'utf8'));
    if (!Number.isSafeInteger(server.pid) || server.pid <= 0 || !alive(server.pid)) return null;
    // Older installations could leave several tabs in one browser.
    let newest: { being: string; at: number } | undefined;
    for (const file of files) {
      let session;
      try { session = parseAiStudioLiveSession(JSON.parse(await readFile(path.join(live,file),'utf8'))); }
      catch (e: any) {
        if (e.code === 'ENOENT' || e instanceof SyntaxError) continue;
        throw e;
      }
      if (!session || session.at < server.startedAt || (newest && session.at <= newest.at)) continue;
      const being = file.slice(0,-5);
      if (await audioStillOn(poolRoot(dir), being, session.convoId)) newest = { being, at: session.at };
    }
    return newest?.being ?? null;
  } catch (e: any) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

async function busyOwner(dir: string) {
  const held = await owner(dir);
  return aiStudioLockIsFree(held, Date.now(), alive) ? null : held?.being || '?';
}

export async function aiStudioBrowserHolder(dir: string) {
  return (await busyOwner(dir)) ?? reservation(dir);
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
    const busy = await busyOwner(dir);
    const reservedBy = busy ? null : await reservation(dir);
    return { id, dir, profile, enabled, reservedBy, heldBy: busy ?? reservedBy };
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
      const same = opts?.pool && slots.find(s => !s.reservedBy && s.heldBy && s.heldBy.toLowerCase() === being.toLowerCase());
      const own = opts?.pool && choices.find(s => s.reservedBy?.toLowerCase() === being.toLowerCase());
      const free = own ? [own] : choices.filter(s => !s.heldBy);
      if (same || !free.length) return same ? being : choices.map(s => s.reservedBy ? s.reservedBy + ' (audio)' : s.heldBy).join(', ');
      const live = (dir: string) => path.join(dir, 'aistudio', 'live', aiStudioLiveFileName(being));
      let dir = free[0].dir;
      if (opts?.pool) {
        for (const s of free) if (await exists(live(s.dir))) { dir = s.dir; break; }
        // Once reassigned, OFF → ON must not revive a previous owner's tab.
        const liveDir = path.dirname(live(dir));
        const markers = await readdir(liveDir).catch((e: NodeJS.ErrnoException) => {
          if (e.code === 'ENOENT') return [];
          throw e;
        });
        for (const f of markers) {
          if (f.endsWith('.json') && f !== aiStudioLiveFileName(being)) {
            await rm(path.join(liveDir, f), { force: true });
          }
        }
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
