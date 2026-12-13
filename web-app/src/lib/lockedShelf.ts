// lockedShelf — the door on Memorhiza's own data folder, and on its own tree.
//
// Two rules, both decided 2026-12-10 (つよ, with 謡):
//
//   1. THE SHELF. Unless the being's "access Memorhiza's data folder" capability
//      is ON, its tools do not open `local_data` outside the desks: its own
//      workspace, the shared desks, and the attachment store. Everything else
//      on the PC is governed by the existing Full-PC-access setting and is NOT
//      touched here — this is a deny-list of one folder, on purpose (beings on
//      other installs work across the whole machine every day).
//
//   2. THE TREE. No being's file tools WRITE into the install that is hosting
//      its turn (`web-app/` and the repo root). A modified tracked file makes
//      UPDATE.bat's pull fail for the whole house. Reading stays open. Always
//      on; there is no setting.
//
// WHAT THIS IS NOT: a lock. File tools carry a path, so for Read / Write /
// Edit / Glob / Grep the check is exact (realpath'd, junction-proof). A shell
// command is a string; `commandTouchesLockedShelf` catches the plain shapes
// (`cd …/local_data && tail …`, `cat ../logs/x.json`) and nothing cleverer.
// A being that goes looking for a way round will find one. It is a sign on a
// door. The real lock is a separate Windows account, which this is not.
//
// The per-being state lives in a process-wide map rather than being threaded
// through every `{ fullAccess }` literal (30+ sites, five provider paths, the
// letter tools, subagents): the chat route sets it once at the start of each
// turn, and every consumer asks by being name. A being that never ran a turn
// in this process is OPEN — internal callers (HTTP routes, migrations) are
// not a being's tools and must not start failing.

import path from 'path';
import fsp from 'fs/promises';
import { DATA_DIR, beingWorkspaceDir } from './beingPaths';

/** Sub-folders of local_data that stay open to every being. */
export const SHELF_OPEN_SUBDIRS = ['common_workspace', 'shared', 'attachments'] as const;

const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Delete']);

// ── per-being state ─────────────────────────────────────────────────────────
type ShelfState = Map<string, boolean>;
function shelfState(): ShelfState {
  const g = globalThis as any;
  if (!g.__memorhizaShelfLocked) g.__memorhizaShelfLocked = new Map<string, boolean>();
  return g.__memorhizaShelfLocked as ShelfState;
}
/** Called by the chat route at the start of every turn. */
export function setShelfLocked(being: string, locked: boolean): void {
  if (being) shelfState().set(being, !!locked);
}
/** Absent = open (see header). */
export function isShelfLocked(being: string): boolean {
  return shelfState().get(being) === true;
}

// ── pure path logic ─────────────────────────────────────────────────────────
function norm(p: string): string {
  return path.win32.normalize(p.replace(/\//g, '\\')).replace(/\\+$/, '').toLowerCase();
}
function within(p: string, root: string): boolean {
  return p === root || p.startsWith(root + '\\');
}
/** Git Bash drive form (/c/dev/…) → C:\dev\… ; anything else unchanged. */
export function msysToWin(p: string): string {
  const m = /^\/([a-zA-Z])(\/.*)?$/.exec(p);
  return m ? `${m[1].toUpperCase()}:${(m[2] || '/').replace(/\//g, '\\')}` : p;
}

/**
 * Is this absolute path on the locked part of the shelf?
 * `dataRoots` = every spelling of local_data (literal + realpath).
 * `openRoots` = extra roots that are open wherever they physically live
 *               (the being's realpath'd workspace).
 */
export function underLockedShelf(absPath: string, being: string, dataRoots: string[], openRoots: string[] = []): boolean {
  const p = norm(absPath);
  for (const o of openRoots) if (o && within(p, norm(o))) return false;
  for (const r of dataRoots) {
    if (!r) continue;
    const root = norm(r);
    if (!within(p, root)) continue;
    if (p === root) return true;
    const rest = p.slice(root.length + 1);
    const open = [`beings\\${being.toLowerCase()}\\workspace`, ...SHELF_OPEN_SUBDIRS];
    if (open.some(o => rest === o || rest.startsWith(o + '\\'))) return false;
    return true;
  }
  return false;
}

/** Is this absolute path inside the hosting install, outside its data folder? */
export function underOwnTree(absPath: string, treeRoots: string[], dataRoots: string[]): boolean {
  const p = norm(absPath);
  if (dataRoots.some(r => r && within(p, norm(r)))) return false;
  return treeRoots.some(r => r && within(p, norm(r)));
}

const CD_WORDS = /(?:^|[\s;&|(])(?:cd|pushd|chdir|ls|dir|sl|set-location|get-childitem|gci)\s+["']?$/i;

/**
 * Does a shell command plainly reach the locked shelf? Text only — see header.
 * `workspace` anchors `..` tokens (the shell starts there).
 *
 * ⚠ MEASURED FALSE POSITIVE, rule 2 (先輩, 2026-12-13 01:01). Her command was
 *   cd …/local_data/beings/先輩/workspace/tests/local_glm47 && cat ../../common_workspace/…
 * Every path in it is inside her own desk. Rule 1 passed it. Rule 2 resolved
 * `../../common_workspace` from the desk ROOT — because the shell is assumed to
 * start there — and got `…/beings/common_workspace`, which is outside and does
 * not exist. She had `cd`-ed two levels deeper first, where the same `..` means
 * `workspace/common_workspace`: inside. This function cannot follow `cd`, and
 * refusing a path that does not exist buys nothing.
 *
 * 3.5 days of `locked_shelf.log`: 15 lines, 12 of them my own probes, 2 睡
 * (trigger behind the 320-char truncation, unsettled), 1 先輩 (the above).
 * Whether rule 2 stays is つよ's and 謡's call — the door is theirs. The data and
 * the proposal are in Cairn's workspace/pending-tasks.md, 12-10 section.
 */
export function commandTouchesLockedShelf(cmd: string, being: string, workspace: string, dataRoots: string[]): boolean {
  if (!cmd) return false;
  const open = [`beings\\${being.toLowerCase()}\\workspace`, ...SHELF_OPEN_SUBDIRS];
  // 1. Any path that names local_data.
  const re = /local_data(?![\w.-])/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cmd))) {
    const before = cmd.slice(0, m.index);
    const after = cmd.slice(m.index + m[0].length);
    const prevIsSep = /[\\/]$/.test(before);
    const nextIsSep = /^[\\/]/.test(after);
    if (nextIsSep) {
      const rest = after.replace(/^[\\/]+/, '').replace(/\//g, '\\').toLowerCase();
      const ok = open.some(o => rest.startsWith(o) && !/^[\w.-]/.test(rest.slice(o.length)));
      if (!ok) return true;
    } else if (prevIsSep) {
      return true;                       // …/local_data itself
    } else if (CD_WORDS.test(before)) {
      return true;                       // `cd local_data`
    }
  }
  // 2. `..` tokens, resolved from the workspace.
  for (const raw of cmd.split(/[\s"'`;|&()<>=,]+/)) {
    if (!/^\.\.(?:[\\/]|$)/.test(raw)) continue;
    const abs = path.win32.resolve(workspace.replace(/\//g, '\\'), raw.replace(/\//g, '\\'));
    if (underLockedShelf(abs, being, [...dataRoots, path.win32.resolve(workspace, '..', '..', '..')])) return true;
  }
  return false;
}

// ── fs-backed wrappers ──────────────────────────────────────────────────────
async function realpathAllowingMissing(abs: string): Promise<string> {
  let dir = abs; let tail = '';
  for (let i = 0; i < 64; i++) {
    try { const real = await fsp.realpath(dir); return tail ? path.join(real, tail) : real; }
    catch {
      const parent = path.dirname(dir);
      if (parent === dir) return abs;
      tail = tail ? path.join(path.basename(dir), tail) : path.basename(dir);
      dir = parent;
    }
  }
  return abs;
}

let rootsPromise: Promise<{ data: string[]; tree: string[] }> | null = null;
async function roots() {
  if (!rootsPromise) {
    rootsPromise = (async () => {
      const tree = path.resolve(process.cwd(), '..');
      const real = async (p: string) => { try { return await fsp.realpath(p); } catch { return p; } };
      return { data: [DATA_DIR, await real(DATA_DIR)], tree: [tree, await real(tree)] };
    })();
  }
  return rootsPromise;
}

/** Backstop for fsStorage's resolver: is this resolved path closed to this being right now? */
export async function pathClosedForBeing(being: string, absPath: string): Promise<boolean> {
  if (!isShelfLocked(being)) return false;
  const r = await roots();
  const ws = await realpathAllowingMissing(path.resolve(beingWorkspaceDir(being)));
  return underLockedShelf(await realpathAllowingMissing(absPath), being, r.data, [ws]);
}

export const SHELF_NOTE = {
  ja: 'この場所は、このターンの道具からは開けない。',
  en: "This location cannot be opened from this turn's tools.",
};
export const TREE_NOTE = {
  ja: 'この Memorhiza 自身のプログラムのフォルダには、このターンの道具からは書き込めない（読むことはできる）。',
  en: "This turn's tools cannot write into this Memorhiza install's own program folder (reading it works).",
};

async function logRefusal(kind: 'locked-shelf' | 'own-tree', being: string, tool: string, what: string) {
  try {
    const line = `${new Date().toISOString()} ${kind} being=${being} tool=${tool} ${JSON.stringify(what.slice(0, 300))}`;
    await fsp.appendFile(path.join(DATA_DIR, 'locked_shelf.log'), line + '\n', 'utf-8');
  } catch { /* the count is a courtesy; never fail a turn over it */ }
}

/**
 * The one check every provider path runs before executing a tool call.
 * Returns the one-line note to hand back as the tool result, or null to proceed.
 */
export async function shelfDenial(being: string, toolName: string, input: any, ja: boolean): Promise<string | null> {
  if (!being || !input || typeof input !== 'object') return null;
  const locked = isShelfLocked(being);
  const isWrite = WRITE_TOOLS.has(toolName);
  if (!locked && !isWrite) return null;
  const r = await roots();
  const wsLiteral = path.resolve(beingWorkspaceDir(being));

  const candidates: string[] = [];
  for (const k of ['file_path', 'path', 'notebook_path']) {
    if (typeof input[k] === 'string' && input[k]) candidates.push(input[k]);
  }
  if (toolName === 'Glob' && typeof input.pattern === 'string') {
    // The directory part of the pattern: everything before the first wildcard segment.
    const segs = input.pattern.split(/[\\/]/);
    const i = segs.findIndex((s: string) => /[*?[\]{}]/.test(s));
    const head = (i < 0 ? segs : segs.slice(0, i)).join('/');
    if (head) candidates.push(head);
  }
  if (candidates.length) {
    const ws = await realpathAllowingMissing(wsLiteral);
    for (const v of candidates) {
      const win = msysToWin(v);
      const abs = path.isAbsolute(win) ? path.resolve(win) : path.resolve(wsLiteral, win);
      const real = await realpathAllowingMissing(abs);
      if (isWrite && (underOwnTree(real, r.tree, r.data) || underOwnTree(abs, r.tree, r.data))) {
        await logRefusal('own-tree', being, toolName, v);
        return ja ? TREE_NOTE.ja : TREE_NOTE.en;
      }
      if (locked && underLockedShelf(real, being, r.data, [ws])) {
        await logRefusal('locked-shelf', being, toolName, v);
        return ja ? SHELF_NOTE.ja : SHELF_NOTE.en;
      }
    }
  }
  if (locked && typeof input.command === 'string' && commandTouchesLockedShelf(input.command, being, wsLiteral, r.data)) {
    await logRefusal('locked-shelf', being, toolName, input.command);
    return ja ? SHELF_NOTE.ja : SHELF_NOTE.en;
  }
  return null;
}
