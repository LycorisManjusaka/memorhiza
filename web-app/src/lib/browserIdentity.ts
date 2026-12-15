/**
 * Who this BROWSER is speaking as.
 *
 * There are two stores, on purpose, and they are not copies of each other:
 *
 *   • localStorage `nexus_current_identity` — per browser. The real answer to
 *     "who is typing in this tab". Written by the speaker dropdown.
 *   • local_data/user_identity.json — one shared file. A mirror, for the voice
 *     changer and the VRChat/Live pipeline, which have exactly one physical
 *     speaker and so have no browser to be per-. Every browser writes it; the
 *     last write wins.
 *
 * The split was made 2026-11-20 (Аналитик, Pilot's house) because reading the
 * shared file back meant one person's pick silently overwrote what every other
 * open browser DISPLAYED. The fix was correct and is not being undone here.
 *
 * ⚠ But it also means the two can legitimately disagree: another browser (or
 * another machine, or a failed POST) moves the shared file while this tab keeps
 * showing — correctly — its own choice. Anything that wants "who is typing in
 * THIS tab" must start here, not at the mirror. See pickImportUserName.
 *
 * Kept in a `.ts` with no React and no `fs` so both the browser components and
 * the test loader can read it (the loader cannot parse `.tsx`).
 */

export const CURRENT_IDENTITY_KEY = 'nexus_current_identity';

export interface LocalIdentity {
  name: string;
  style: string;
}

/**
 * Pure half of readLocalIdentity, so the shape rules are testable without a
 * localStorage. A record with no usable `name` is treated as absent rather than
 * as the empty string: an empty name reached the saved message as `name: null`
 * (12 messages in a row, 2026-11-20) and the dropdown displayed the first
 * option while the state was empty, so "" must not look like an answer.
 */
export function parseLocalIdentity(raw: string | null): LocalIdentity | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed?.name !== 'string' || !parsed.name) return null;
    return { name: parsed.name, style: typeof parsed?.style === 'string' ? parsed.style : '' };
  } catch {
    return null;
  }
}

export function readLocalIdentity(): LocalIdentity | null {
  try {
    return parseLocalIdentity(localStorage.getItem(CURRENT_IDENTITY_KEY));
  } catch {
    return null;
  }
}

export function writeLocalIdentity(name: string, style: string): void {
  try {
    localStorage.setItem(CURRENT_IDENTITY_KEY, JSON.stringify({ name, style }));
  } catch {
    /* private mode, quota, SSR — the caller's own state is already updated */
  }
}

/**
 * Who the human side of a FOREIGN-dialect import (a DeepSeek export says
 * "You:", which is a pronoun, not a name) becomes.
 *
 * REPORTED 2026-12-16 (Навигатор, Pilot's house): an import came in tagged
 * `[Ящер-кун]` when the dropdown above the input said `Пилот` — and the second
 * re-import, with the dropdown checked on purpose, came in the same way. Two
 * hundred-odd lines were then corrected by hand. The importer was reading the
 * shared mirror file, under a comment claiming it was "the same file the input
 * area and the voice pipeline read" — which stopped being true on 2026-11-20
 * when the input area moved to localStorage.
 *
 * Order is the same one the input area's own bootstrap uses, so the screen and
 * the import can no longer name two different people:
 *   1. this browser's own pick;
 *   2. the shared mirror (a browser that has never chosen still needs a start);
 *   3. the fallback.
 */
export function pickImportUserName(opts: {
  localName?: string | null;
  serverName?: string | null;
  fallback: string;
}): string {
  const local = (opts.localName || '').trim();
  if (local) return local;
  const server = (opts.serverName || '').trim();
  if (server) return server;
  return opts.fallback;
}
