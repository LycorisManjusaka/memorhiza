// The last road taken, remembered (2026-12-05, 津代: "make Memorhiza remember
// the last choice under 'How this conversation reaches the model' — the same
// idea as the last model picked inside a family. Choosing Google AI Studio
// every time is a chore").
//
// What existed: `familyModels` in the conversation log — family -> the model
// that family was last on IN THAT CONVERSATION. It is filled only when a family
// is left, so a new conversation, or another being's, starts empty: switching
// it to Gemini landed on the family default, which is the metered Google API,
// and the route had to be picked again by hand every time.
//
// What this adds, per browser (localStorage):
//   family -> the last model id picked there, ROUTE TAG INCLUDED
//             (`aistudio/gemini-4-argon` says both the road and the model)
//   family + route -> the last model picked on that road, so going
//             Google -> AI Studio -> Google comes back to the same model
//             instead of each road's first entry
//
// Order when a family is switched to: this conversation's own memory first
// (it is the more specific statement), then this, then the family default.
//
// Only a choice a person made in the Model tab is recorded. A model set by
// `change_model`, by a folder default, or by the switch landing somewhere on
// its own is not a choice and must not become the next default.
//
// Per browser, not on disk, for the same reason panel widths are: it is a
// convenience of the hand that is choosing, and two people at two screens
// should not keep overwriting each other's last pick.
//
// Everything except the two storage functions is pure, so it can be tested.

import { FAMILY_ROUTES } from './providerAccess';

export type RouteMemory = {
  /** family -> last model id picked (with its route tag). */
  family: Record<string, string>;
  /** `${family}|${route}` -> last model id picked on that route. */
  route: Record<string, string>;
};

export const EMPTY_ROUTE_MEMORY: RouteMemory = { family: {}, route: {} };

export const ROUTE_MEMORY_STORAGE_KEY = 'memorhiza_routeMemory';

/**
 * Which road a model id is on, within its family. Read off the id — the one
 * field that says it, so there is nothing to drift. (Claude's two roads are an
 * auth mode held elsewhere; for Claude this returns its first declared route
 * and callers that care about Claude do not ask.)
 */
export function routeOfModel(family: string, model: string | null | undefined): string {
  const m = String(model || '').toLowerCase();
  if (m.startsWith('opencode/')) return 'opencode';
  if (m.startsWith('aistudio/')) return 'aistudio';
  if (m.startsWith('codex/')) return 'codex';
  if (family === 'GLM' && m.startsWith('digitalocean/')) return 'digitalocean';
  return (FAMILY_ROUTES[family] ?? [])[0]?.id ?? '';
}

function clean(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (typeof val === 'string' && val.trim()) out[k] = val.trim();
  }
  return out;
}

/** Never trust the shape that comes out of storage. */
export function sanitizeRouteMemory(v: unknown): RouteMemory {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { family: {}, route: {} };
  const o = v as Record<string, unknown>;
  return { family: clean(o.family), route: clean(o.route) };
}

/** The memory after a person picked `model` for `family`. Returns a new object. */
export function rememberModelChoice(mem: RouteMemory, family: string, model: string | null | undefined): RouteMemory {
  const m = String(model || '').trim();
  if (!family || !m) return mem;
  const key = `${family}|${routeOfModel(family, m)}`;
  if (mem.family[family] === m && mem.route[key] === m) return mem;
  return { family: { ...mem.family, [family]: m }, route: { ...mem.route, [key]: m } };
}

/**
 * The model to land on when switching TO `family`, or null. `usable` is the
 * caller's check that the id still fits (belongs to the family, its route is
 * reachable on this install): a remembered id whose road has since closed must
 * not be handed to a <select> that has no option for it.
 */
export function recallFamilyModel(mem: RouteMemory, family: string, usable: (model: string) => boolean): string | null {
  const m = mem.family[family];
  return m && usable(m) ? m : null;
}

/** The model to land on when switching to `route` inside `family`, or null. */
export function recallRouteModel(mem: RouteMemory, family: string, route: string, usable: (model: string) => boolean): string | null {
  const m = mem.route[`${family}|${route}`];
  // The stored id must actually be on the road it is filed under; a hand-edited
  // or stale entry would otherwise switch to a different road than was picked.
  return m && routeOfModel(family, m) === route && usable(m) ? m : null;
}

export function readRouteMemory(): RouteMemory {
  try {
    if (typeof window === 'undefined') return { family: {}, route: {} };
    return sanitizeRouteMemory(JSON.parse(window.localStorage.getItem(ROUTE_MEMORY_STORAGE_KEY) || 'null'));
  } catch {
    return { family: {}, route: {} };
  }
}

/** Record one pick. Storage failures are swallowed: this is a convenience. */
export function recordModelChoice(family: string, model: string | null | undefined): void {
  try {
    if (typeof window === 'undefined') return;
    const before = readRouteMemory();
    const after = rememberModelChoice(before, family, model);
    if (after !== before) window.localStorage.setItem(ROUTE_MEMORY_STORAGE_KEY, JSON.stringify(after));
  } catch { /* private mode, quota: nothing to do */ }
}
