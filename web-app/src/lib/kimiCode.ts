// Kimi Code — Moonshot's flat-rate membership (Plus/Pro/Max/Ultra), reached
// with its own key on its own host. Single source for: the routing prefix, the
// endpoint, the header, the ids, and reading the usage answer.
//
// Routing follows the OpenCode Go precedent: the provider lives in the model id
// as a prefix (`kimicode/k3.1-pro`), so there is one field and no second
// setting to drift out of sync with it.
//
// MEASURED 2026-12-03 with this house's key (workspace/kimi_code_probe, Plus):
//   - `User-Agent: Memorhiza/<version>` (honest) is accepted: 200 on
//     api.kimi.com /coding/v1/messages and /coding/v1/chat/completions. Outside
//     reports of a client whitelist (403) did not reproduce for us.
//   - tool_use -> tool_result -> answer works on the Anthropic surface for
//     `k3.1-pro` and `kimi-for-coding`.
//   - no overlay on top of what direct Moonshot already carries (prompt token
//     counts equal).
//   - GET /coding/v1/usages -> usages.limit_5h / limit_month_total, each
//     { used_ratio (0..1), reset_time (ISO) }. There is no weekly window.
//   - the allowance is consumed by tokens, not requests. One uncached
//     53,100-token input moved 5h by 4.26 points and the month by 0.53.
// NOT measured: how cache reads are weighted, behaviour at the limit, media,
// the highspeed id, other plan tiers.

import type { GoUsageSnapshot } from './opencodeGo';

export const KIMI_CODE_PREFIX = 'kimicode/';
/** keys.json field (the name the key was first stored under). */
export const KIMI_CODE_KEY = 'kimi-code';
export const KIMI_CODE_BASE = 'https://api.kimi.com/coding/v1';
export const KIMI_CODE_MESSAGES_URL = `${KIMI_CODE_BASE}/messages`;
export const KIMI_CODE_USAGE_URL = `${KIMI_CODE_BASE}/usages`;

export interface KimiCodeModel {
  /** The id Kimi Code answers to — sent on the wire, and the prefix's suffix. */
  id: string;
  /**
   * The id Memorhiza's own tables (price, vision, thinking) know this model by,
   * or the wire id itself when no table has it.
   */
  canonical: string;
  label: string;
}

/** Only ids that carried a tool round trip here are offered. */
export const KIMI_CODE_CATALOG: readonly KimiCodeModel[] = [
  { id: 'k3.1-pro',        canonical: 'kimi-k3.1-pro',   label: 'Kimi K3.1 Pro' },
  { id: 'kimi-for-coding', canonical: 'kimi-for-coding', label: 'Kimi K2.8 Preview (kimi-for-coding)' },
] as const;

export function isKimiCodeModel(id: string | undefined | null): boolean {
  return (id || '').toLowerCase().startsWith(KIMI_CODE_PREFIX);
}

/** The wire id: the model id without the routing prefix, lowercased. */
export function kimiCodeWireId(id: string | undefined | null): string {
  const s = String(id || '').trim();
  return (isKimiCodeModel(s) ? s.slice(KIMI_CODE_PREFIX.length) : s).toLowerCase();
}

export function kimiCodeModel(id: string | undefined | null): KimiCodeModel | undefined {
  const wire = kimiCodeWireId(id);
  return KIMI_CODE_CATALOG.find((m) => m.id === wire);
}

/**
 * For a `kimicode/` id: the id the capability and price tables use. Any other
 * id comes back unchanged — so this is safe to apply everywhere a routing tag
 * has to come off.
 */
export function kimiCodeCanonicalId<T extends string | undefined | null>(id: T): T | string {
  if (typeof id !== 'string' || !isKimiCodeModel(id)) return id;
  const wire = kimiCodeWireId(id);
  return KIMI_CODE_CATALOG.find((m) => m.id === wire)?.canonical ?? wire;
}

/**
 * The one header every Kimi Code request carries. Kimi's membership guide
 * names forging another client's User-Agent as a violation; this states what
 * the caller is.
 */
export function kimiCodeHeaders(appVersion = '0.1.0'): Record<string, string> {
  return { 'User-Agent': `Memorhiza/${appVersion}` };
}

/** Rows for the change_model reference window (`family | id | on|off | label`). */
export function kimiCodeHandoffRows(): string[] {
  return KIMI_CODE_CATALOG.map(
    (m) => `${'Kimi'.padEnd(8)} | ${(KIMI_CODE_PREFIX + m.id).padEnd(28)} | on  | ${m.label} (Kimi Code)`,
  );
}

function ratioWindow(raw: any): { percent: number; resetsAt: string | null } | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw.used_ratio;
  if (typeof r !== 'number' || !Number.isFinite(r)) return undefined;
  // One decimal: the answer carries four (0.0426), and a small plan moves by
  // fractions of a point per turn — rounding to a whole number would hide the
  // very thing this gauge is here to show.
  return {
    percent: Math.round(r * 1000) / 10,
    resetsAt: typeof raw.reset_time === 'string' ? raw.reset_time : null,
  };
}

/**
 * Kimi's /usages answer -> the shape lib/opencodeGo.parseGoUsage reads
 * ({ rolling, monthly } with percent + resetsAt), so one gauge draws both
 * subscriptions. A window the answer did not carry stays absent; there is no
 * weekly window and none is invented. null when nothing was readable.
 */
export function kimiCodeUsageToWindows(raw: unknown): { rolling?: any; monthly?: any } | null {
  const u: any = (raw as any)?.usages;
  if (!u || typeof u !== 'object') return null;
  const rolling = ratioWindow(u.limit_5h);
  const monthly = ratioWindow(u.limit_month_total);
  if (!rolling && !monthly) return null;
  return { ...(rolling ? { rolling } : {}), ...(monthly ? { monthly } : {}) };
}

export type KimiCodeUsageSnapshot = GoUsageSnapshot;
