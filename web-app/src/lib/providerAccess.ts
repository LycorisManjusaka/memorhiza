// Which model families and provider routes this install can actually reach
// (2026-11-25, つよ's rule: "no API key registered -> do not show the choice").
//
// Pure rules only. The screen holds a KeyPresence (booleans, never the key
// values) and asks three questions here:
//   - is this family reachable at all?            -> familyAvailable
//   - which families go in a family <select>?     -> visibleFamilies
//   - is there a real provider choice to offer?   -> routeChoice
//
// Two things are deliberate:
//   1. `null` presence means "not known yet" (fetch in flight or failed) and
//      hides NOTHING. A picker that empties itself because a fetch was slow
//      would be worse than the clutter this removes.
//   2. The value currently saved always stays in the list, key or no key. A
//      <select> whose saved value has no <option> displays its first child and
//      lies about what the conversation holds (lib/retiredModels.ts).

export type KeyPresence = Record<string, boolean>;

/** keys.json field names -> has a non-blank value. Values never leave here. */
export function keyPresence(keys: unknown): KeyPresence {
  const out: KeyPresence = {};
  if (!keys || typeof keys !== 'object') return out;
  for (const [k, v] of Object.entries(keys as Record<string, unknown>)) {
    out[k] = typeof v === 'string' && v.trim().length > 0;
  }
  return out;
}

export type ProviderRoute = { id: string; key: string };

/**
 * The presence flag for a route that has no API key (Gemini via AI Studio).
 * Deliberately not a plausible keys.json field name: `keyPresence()` copies
 * whatever keys.json holds, so a collision here would let a stray file field
 * decide whether a seat appears.
 */
export const AI_STUDIO_PRESENCE_KEY = 'aiStudioReady';

/**
 * The same arrangement for ChatGPT via the Codex program (2026-12-24). Same
 * collision rule as above.
 *
 * ⚠ It means the program is INSTALLED, not that the account is signed in —
 * /api/runtime-flags answers it from disk alone. The reason the division falls
 * there, rather than on sign-in the way AI Studio's probe answers fully, is
 * written at codexPresenceMeaning() in lib/codexAppServer.ts.
 */
export const CODEX_PRESENCE_KEY = 'codexReady';

/**
 * Families with more than one way in. `id` is what the picker's switch uses:
 * Claude's billing mode, and the provider derived from the model id prefix for
 * Gemini (opencode/) and GLM (digitalocean/).
 */
export const FAMILY_ROUTES: Record<string, ProviderRoute[]> = {
  // The OpenCode Go monthly allowance serves ten of these families
  // (lib/opencodeGo.ts OPENCODE_GO_CATALOG), so for each of them `opencode` is
  // a second (or third) way in, on the same `opencode/<id>` model-prefix rule
  // Gemini and GLM already use. Declared order is the order the switch shows.
  // Claude is deliberately NOT given an `opencode` route yet, even though Go
  // serves claude-haiku-5-5: its two routes are an AUTH MODE held in state, not
  // a model-id prefix, so a third option here would put two switches for the
  // same question on one screen (its own billing switch, and the shared route
  // switch). The chat route accepts `opencode/claude-haiku-5-5` — only the
  // picker does not offer it.
  // Gemini's third road has no API key at all: the turn goes through a Drive
  // file and a browser window (lib/aiStudioBridge.ts). Its `key` is therefore
  // not a keys.json field but a synthesised boolean — /api/runtime-flags asks
  // the tool `--ready` (disk only, 0.11s measured) and useKeyPresence merges
  // the answer in under this name. keys.json has no field by this name and must
  // never grow one; see the note in /api/runtime-flags for why it is not served
  // from /api/keys.
  Claude: [{ id: 'api-key', key: 'claude' }, { id: 'oauth', key: 'claudeOAuthToken' }],
  Gemini: [{ id: 'google', key: 'gemini' }, { id: 'opencode', key: 'opencode' }, { id: 'aistudio', key: AI_STUDIO_PRESENCE_KEY }],
  GLM: [{ id: 'zai', key: 'glm' }, { id: 'digitalocean', key: 'digitalocean' }, { id: 'opencode', key: 'opencode' }],
  Qwen: [{ id: 'dashscope', key: 'qwen' }, { id: 'opencode', key: 'opencode' }],
  DeepSeek: [{ id: 'deepseek', key: 'deepseek' }, { id: 'opencode', key: 'opencode' }],
  Kimi: [{ id: 'moonshot', key: 'kimi' }, { id: 'opencode', key: 'opencode' }],
  Grok: [{ id: 'xai', key: 'grok' }, { id: 'opencode', key: 'opencode' }],
  Minimax: [{ id: 'minimax', key: 'minimax' }, { id: 'opencode', key: 'opencode' }],
  // ChatGPT's third road has no API key either: it goes through the Codex
  // command-line program signed in to a ChatGPT subscription, over JSON-RPC to
  // a resident `codex app-server` (lib/codexAppServer.ts). Its `key` is the
  // same kind of synthesised boolean as AI Studio's — /api/runtime-flags asks
  // `resolveCodexExe()` (disk only) and useKeyPresence merges the answer in
  // under this name. ⚠ That flag means INSTALLED, not signed in; the reason the
  // division falls there is written at codexPresenceMeaning().
  ChatGPT: [{ id: 'openai', key: 'openai' }, { id: 'opencode', key: 'opencode' }, { id: 'codex', key: CODEX_PRESENCE_KEY }],
  MiMo: [{ id: 'xiaomi', key: 'mimo' }, { id: 'opencode', key: 'opencode' }],
};

/** Single-route families -> their keys.json field. Local needs no key. */
const FAMILY_KEY: Record<string, string> = {
  Cohere: 'cohere', ByteDance: 'bytedance', Meta: 'meta',
};

export type AccessOpts = {
  /**
   * Restrict a multi-route family to some of its routes, for a seat that can
   * only use those (the sense bridges reach Claude through OAuth and Gemini
   * through Google only).
   */
  only?: Record<string, string[]>;
};

function norm(family: string): string {
  const f = (family || '').toLowerCase();
  const all = [...Object.keys(FAMILY_ROUTES), ...Object.keys(FAMILY_KEY), 'Local'];
  return all.find((x) => x.toLowerCase() === f) ?? family;
}

/**
 * Does this family's switch offer `opencode` at all?
 *
 * The shared <GoRoute> switch (FamilyModelPicker) draws the routes declared
 * above, and the only thing it can DO with one is rewrite the model id
 * (`opencode/<id>`, `digitalocean/<id>`, or the family default). It has no way
 * to set an auth MODE. So a family whose routes are auth modes rather than
 * model prefixes — Claude: api-key / oauth — has to stay out of it, or the
 * switch lists two routes and does nothing when one is picked.
 *
 * Seen on screen 2026-11-27 14:29: Claude's OAuth could not be selected (the
 * dropdown snapped back to api-key) and the Model tab carried two switches
 * asking the same question. FAMILY_ROUTES already said Claude has no
 * `opencode` route; the switch simply never asked.
 */
export function familyOffersRouteSwitch(family: string): boolean {
  const routes = FAMILY_ROUTES[norm(family)] ?? [];
  if (!routes.length) return false;
  return !routes.some((r) => AUTH_MODE_ROUTES.has(r.id));
}

/**
 * Routes that are an auth MODE rather than a model-id prefix. The shared
 * switch can only rewrite the id, so a family holding one of these stays out
 * of it (Claude; see familyOffersRouteSwitch above).
 */
const AUTH_MODE_ROUTES = new Set(['api-key', 'oauth']);

/**
 * For seats that run INSIDE or immediately after another turn: the anchor
 * (fires as a turn ends) and subagents (inside one). The AI Studio route holds
 * one browser window behind a file lock, so such a seat would sit waiting for
 * a lock the parent turn still holds. A seat already saved on that route keeps
 * it (routeChoice never drops `current`) — this only stops it being chosen.
 */
export const NO_AISTUDIO_ROUTES: AccessOpts['only'] = { Gemini: ['google', 'opencode'] };

/** Routes of `family` that have a key, in declared order. */
export function availableRoutes(family: string, presence: KeyPresence | null, opts?: AccessOpts): string[] {
  const fam = norm(family);
  let routes = FAMILY_ROUTES[fam] ?? [];
  const only = opts?.only?.[fam];
  if (only) routes = routes.filter((r) => only.includes(r.id));
  if (!presence) return routes.map((r) => r.id);
  return routes.filter((r) => presence[r.key]).map((r) => r.id);
}

export function familyAvailable(family: string, presence: KeyPresence | null, opts?: AccessOpts): boolean {
  if (!presence) return true;
  const fam = norm(family);
  if (fam === 'Local') return true;
  if (FAMILY_ROUTES[fam]) return availableRoutes(fam, presence, opts).length > 0;
  const key = FAMILY_KEY[fam];
  // A family this table does not know is not hidden: unknown is not "no key".
  if (!key) return true;
  return !!presence[key];
}

/**
 * The families to offer in a family <select>: those with a key, plus `current`
 * in its original position even when its key is gone.
 */
export function visibleFamilies(
  all: readonly string[], presence: KeyPresence | null, current?: string | null, opts?: AccessOpts,
): string[] {
  const cur = (current || '').toLowerCase();
  return all.filter((f) => f.toLowerCase() === cur || familyAvailable(f, presence, opts));
}

/**
 * Model-id PREFIXES that name a route. A bare id means one of the family's
 * other routes (its direct API, or Claude's two billing modes).
 *
 * ⚠ `codex` was missing here from 2026-12-24 (Stage 2, when FAMILY_ROUTES got
 * the route) until 2026-12-25, and the consequence ran in BOTH directions:
 * with the prefix unknown, `modelRowReachable` fell through to the "no prefix"
 * branch, where ChatGPT's DIRECT routes are computed as "every route that is
 * not reached by a prefix" — which silently included `codex`. So the answer for
 * every ChatGPT row became "openai OR codex": a bare `gpt-6.2-sol` row showed
 * up in a house that holds no OpenAI key but has Codex installed (and 401s when
 * used), and a `codex/` row would have shown up in a house with the key and no
 * Codex. That is precisely what the comment on modelRowReachable says this
 * table exists to prevent. The third table in one day that a new road had to be
 * registered in (capability's bareRouteId, buildModelLabel's road names, this).
 */
const PREFIX_ROUTE: Record<string, string> = {
  opencode: 'opencode', digitalocean: 'digitalocean', aistudio: 'aistudio', codex: 'codex',
};

/**
 * Can this install reach ONE row of the all-models list — a family plus a
 * specific id, where the id's prefix may name a route of its own?
 *
 * `familyAvailable` is too coarse for a row: a house holding only the OpenCode
 * key reaches `opencode/gemini-4-argon` and NOT bare `gemini-4-neon`, yet both
 * rows say "Gemini" and the family is reachable either way. The same rules as
 * availableRoutes, applied one row at a time.
 *
 * `null` presence hides nothing, and an unknown family or an unknown prefix is
 * not "no key" — the two defaults this whole module is built on.
 */
export function modelRowReachable(
  family: string, modelId: string, presence: KeyPresence | null,
): boolean {
  if (!presence) return true;
  const fam = norm(family);
  if (fam === 'Local') return true;
  const routes = FAMILY_ROUTES[fam];
  const prefix = /^([a-z]+)\//.exec(String(modelId || '').trim())?.[1] || '';
  const prefixRoute = PREFIX_ROUTE[prefix];
  if (prefixRoute) {
    const r = (routes ?? []).find((x) => x.id === prefixRoute);
    return r ? !!presence[r.key] : true;
  }
  if (routes) {
    // Every route that is NOT reached by a prefix: Claude's api-key and oauth,
    // Gemini's google, GLM's zai, and so on. Any one of them is enough.
    const direct = routes.filter((r) => !Object.values(PREFIX_ROUTE).includes(r.id));
    return direct.some((r) => !!presence[r.key]);
  }
  const key = FAMILY_KEY[fam];
  if (!key) return true;
  return !!presence[key];
}

/**
 * The all-models browse window, narrowed to what this install can reach
 * (つよ, 2026-12-15: "ＡＰＩキーが決まってないものをリストに出さないルールに
 * してくんない？ピッカーと同じロジックね").
 *
 * The window is plain text a person copies rows out of, so the filter works on
 * text: data rows that cannot be reached are dropped, and a section whose rows
 * are ALL gone goes with them — header and explanation included, because an
 * explanation of models that are not listed is clutter with a footnote.
 *
 * A section that never had data rows (the Local section when LM Studio is
 * unreachable) is kept: its comment is the answer to "why is nothing here".
 */
export function filterModelFill(text: string, presence: KeyPresence | null): string {
  if (!presence) return text;
  const lines = String(text ?? '').split('\n');
  const isHeader = (l: string) => /^#\s*──/.test(l);
  const out: string[] = [];
  let section: string[] = [];
  let kept = 0;
  let rows = 0;
  const flush = () => {
    if (!section.length) return;
    // Rows existed and none survived -> the section has nothing to explain.
    if (!(rows > 0 && kept === 0)) out.push(...section);
    section = [];
    kept = 0;
    rows = 0;
  };
  for (const line of lines) {
    if (isHeader(line)) { flush(); section.push(line); continue; }
    const m = /^([A-Za-z][\w.-]*)\s*\|\s*([^|\s]+)/.exec(line);
    if (m && !line.trimStart().startsWith('#')) {
      rows++;
      if (!modelRowReachable(m[1], m[2], presence)) continue;
      kept++;
    }
    section.push(line);
  }
  flush();
  return out.join('\n');
}

export type RouteChoice =
  /** Offer a switch between `routes`. */
  | { mode: 'choose'; routes: string[] }
  /** Exactly one route is possible and it is the one in use: say so, no switch. */
  | { mode: 'fixed'; route: string };

/**
 * Whether to draw a provider switch. A switch appears only when it can switch
 * to something: two or more reachable routes, or the route in use is itself
 * unreachable (then the way out to the reachable one has to stay on screen).
 */
export function routeChoice(
  family: string, presence: KeyPresence | null, current: string, opts?: AccessOpts,
): RouteChoice {
  const declared = (FAMILY_ROUTES[norm(family)] ?? []).map((r) => r.id);
  const avail = availableRoutes(family, presence, opts);
  const routes = declared.filter((id) => avail.includes(id) || id === current);
  if (routes.length <= 1) return { mode: 'fixed', route: routes[0] ?? current };
  return { mode: 'choose', routes };
}
