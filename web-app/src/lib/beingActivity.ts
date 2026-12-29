// A per-directory marker follows renames. It is deliberately NOT a setting:
// a stale whole-settings save must never wake someone up.
import { statSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { BEINGS_DIR, sanitizeBeingName } from './beingPaths';

function marker(name: string, root: string) {
  return path.join(root, sanitizeBeingName(name), '.inactive');
}

export function beingInactive(name: unknown, root = BEINGS_DIR): boolean {
  if (typeof name !== 'string' || !sanitizeBeingName(name)) return false;
  try {
    statSync(marker(name, root));
    return true;
  } catch (e) {
    // Only a missing marker grants a start. Don't treat an unreadable disk as active.
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}

export async function setBeingInactive(name: string, inactive: boolean, root = BEINGS_DIR) {
  if (!sanitizeBeingName(name)) throw new Error('Missing being name');
  const file = marker(name, root);
  if (inactive) await fs.writeFile(file, '', { flag: 'a' });
  else await fs.rm(file, { force: true });
}

export const inactiveRefusal = { code: 'inactive-being', error: 'This being is inactive.' };
