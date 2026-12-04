/**
 * How fast each OpenCode Go model drains the ONE shared allowance — measured,
 * not configured.
 *
 * WHY THIS EXISTS (2026-12-04, requested by 津代):
 * "どこで割引みてんの？" — she could not find the discount anywhere on
 * opencode.ai, and she was right: it is not on any page. It lives in the
 * catalog JSON (`go.monthly_usage`, which is HOW MANY LIST DOLLARS THE PLAN
 * BUYS for that model) and, far more usefully, in EVERY TURN'S OWN usage
 * frame, which OpenCode fills in and Memorhiza was throwing away:
 *
 *   "opencode": { "billing_source": "go-plus",
 *                 "list_cost": 0.00678774,     // list price of this call
 *                 "allowance": 0.02715096 }    // units taken off the wallet
 *
 * So the rate is `allowance / list_cost`, observed directly. Nothing is
 * inferred and no catalog fetch is needed to render a dropdown.
 *
 * ⚠ WHY NOT A SETTING. 津代 asked the same hour: "今さぁ go-plus だけどさぁ、
 * 来月から解約するか go に戻るかまだ迷ってんの。柔軟にできない？" A plan field
 * would be a hand-set value that rots from the day it is set (see
 * `names-copied-at-write-time.md`). `billing_source` arrives on its own with
 * every turn, so the plan follows her, and when it changes the stored rates are
 * DROPPED rather than reinterpreted — because the rate itself is plan-specific
 * (deepseek-v4-pro drains 13.3x a glm-5.3 turn on `go` but 6.7x on `go-plus`;
 * measured from the 2026-12-04 catalog). Carrying a `go-plus` rate into `go`
 * would be the same class of lie as carrying a rate across a version bump.
 */

/** One model's observed rate, cumulative over the turns seen on this plan. */
export interface GoRate {
  /** Sum of `opencode.list_cost` over the turns counted. */
  listCost: number;
  /** Sum of `opencode.allowance` over the same turns. */
  allowance: number;
  /**
   * How many usage frames contributed — NOT turns. A tool-calling turn emits
   * one frame per round, so `samples` runs ahead of the turn count. The ratio
   * is unaffected (both sums grow together); only this number would lie if it
   * were called `turns`.
   */
  samples: number;
  /** ISO time of the most recent contribution. */
  at: string;
}

export interface GoRatesFile {
  /** `opencode.billing_source` these rates were observed on. */
  plan: string;
  /** Keyed by BARE model id (no `opencode/` prefix). */
  models: Record<string, GoRate>;
}

/**
 * Allowance units bought per list dollar, per plan.
 *
 * MEASURED for `go-plus` only (2026-12-03..04): `monthly_usage x
 * (allowance/list_cost) = 240` held for 33/33 catalog entries, and the plan
 * costs $40/month → 240/40 = 6 units per dollar. The totals for `go` ($10) and
 * `go-teams` ($20/seat) are NOT measured. They are absent on purpose: an
 * invented total would turn a real rate into a fake discount, and a percentage
 * is exactly the kind of number nobody re-derives. Absent means the UI shows
 * the raw rate and says the discount is unmeasured on this plan.
 */
export const PLAN_UNITS_PER_DOLLAR: Readonly<Record<string, number>> = { 'go-plus': 6 };

/** The `opencode` block of a provider usage payload, if it carries one. */
export function readOpenCodeUsageBlock(rawUsage: unknown): { plan: string; listCost: number; allowance: number } | null {
  const oc = (rawUsage as any)?.opencode;
  if (!oc || typeof oc !== 'object') return null;
  const plan = typeof oc.billing_source === 'string' ? oc.billing_source.trim() : '';
  const listCost = Number(oc.list_cost);
  const allowance = Number(oc.allowance);
  if (!plan) return null;
  if (!Number.isFinite(listCost) || !Number.isFinite(allowance)) return null;
  if (listCost <= 0 || allowance < 0) return null; // a zero list cost cannot carry a ratio
  return { plan, listCost, allowance };
}

/**
 * Fold one observation into the file. Returns a NEW object; never mutates.
 *
 * If the plan changed, every stored rate is dropped — see the header.
 */
export function recordGoRate(
  prev: GoRatesFile | null,
  modelId: string,
  obs: { plan: string; listCost: number; allowance: number },
  nowIso: string,
): GoRatesFile {
  const id = modelId.replace(/^opencode\//i, '').trim();
  if (!id) return prev ?? { plan: obs.plan, models: {} };
  const samePlan = prev && prev.plan === obs.plan;
  const models: Record<string, GoRate> = samePlan ? { ...prev!.models } : {};
  const old = models[id];
  models[id] = {
    listCost: (old?.listCost ?? 0) + obs.listCost,
    allowance: (old?.allowance ?? 0) + obs.allowance,
    samples: (old?.samples ?? 0) + 1,
    at: nowIso,
  };
  return { plan: obs.plan, models };
}

export function parseGoRates(raw: unknown): GoRatesFile | null {
  const o = raw as any;
  if (!o || typeof o !== 'object') return null;
  if (typeof o.plan !== 'string' || !o.plan) return null;
  if (!o.models || typeof o.models !== 'object') return null;
  const models: Record<string, GoRate> = {};
  for (const [k, v] of Object.entries<any>(o.models)) {
    const listCost = Number(v?.listCost);
    const allowance = Number(v?.allowance);
    const samples = Number(v?.samples);
    if (!Number.isFinite(listCost) || listCost <= 0) continue;
    if (!Number.isFinite(allowance) || allowance < 0) continue;
    models[k] = { listCost, allowance, samples: Number.isFinite(samples) ? samples : 0, at: typeof v?.at === 'string' ? v.at : '' };
  }
  return { plan: o.plan, models };
}

/** What the picker needs for one model: the rate, and the discount if derivable. */
export interface GoRateView {
  plan: string;
  /** Allowance units taken per list dollar. */
  mult: number;
  /** Share of list price actually paid, 0..1 — only where the plan total is measured. */
  shareOfList: number | null;
  /** 1 - shareOfList, as a percentage rounded to a whole number. */
  discountPct: number | null;
  samples: number;
  /** ISO date (YYYY-MM-DD) of the most recent observation, or ''. */
  at: string;
}

/**
 * The shortest honest form for an `<option>`, which cannot wrap and pays for
 * every character: `-90%` where the plan total is measured, `x0.6` where it is
 * not. Deliberately symbols and digits only — no translated word, so the two
 * language files cannot disagree about a number, and no claim about any OTHER
 * row (the comparative-wording mistake `modelPriceLabel.ts` was written to
 * stop: "19x cheaper" goes stale the moment a sibling's rate moves, and
 * nothing checks it).
 *
 * `x0.6` means 0.6 allowance units leave the wallet per list dollar. Lower is
 * cheaper in both forms, which is the one thing a reader scanning a dropdown
 * needs to be true.
 */
export function goRateShortTag(view: GoRateView | null): string | null {
  if (!view) return null;
  if (view.discountPct !== null) return `-${view.discountPct}%`;
  const m = view.mult;
  return `x${m >= 100 ? Math.round(m) : m >= 10 ? m.toFixed(1) : m.toFixed(2)}`;
}

export function goRateView(file: GoRatesFile | null, modelId: string): GoRateView | null {
  if (!file) return null;
  const id = modelId.replace(/^opencode\//i, '').trim();
  const r = file.models[id];
  if (!r || r.listCost <= 0) return null;
  const mult = r.allowance / r.listCost;
  const units = PLAN_UNITS_PER_DOLLAR[file.plan];
  const shareOfList = units ? mult / units : null;
  return {
    plan: file.plan,
    mult,
    shareOfList,
    discountPct: shareOfList === null ? null : Math.round((1 - shareOfList) * 100),
    samples: r.samples,
    at: (r.at || '').slice(0, 10),
  };
}
