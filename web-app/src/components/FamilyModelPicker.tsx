'use client';

// The per-family model selects, as ONE component (2026-11-12).
//
// Moved verbatim out of ChatArea's Model tab so a second place that has to
// choose "a family and one of its models" — the anchor's vessel, in the
// Behaviour tab — renders the SAME option lists instead of a copy. A copy of
// these lists is how the price strings came to live in five places once.
//
// It renders the model select for `family` and, for Claude, the billing
// switch. It does NOT render the family select: the Model tab's family change
// carries per-conversation memory (familyModels) that no other caller has.
//
// `compact` hides the long per-family help paragraphs (class `model-help`).
// They describe the being's own vessel and are noise under a helper's picker.

import React from 'react';
import EditableCombo from './EditableCombo';
import ModelPriceSelect from './ModelPriceSelect';
import { tagPriceOptions } from '@/lib/modelPriceLabel';
import { retiredModelLabel } from '@/lib/retiredModels';
import { CLAUDE_ADVICE_KEY } from '@/lib/claudeVesselAdvice';
import { isOpenCodeModel, OPENCODE_PREFIX, bareModelId, openCodeGoModel, openCodeGoModelsFor } from '@/lib/opencodeGo';
import { AISTUDIO_CATALOG, AISTUDIO_PREFIX, aiStudioServes, bareAiStudioModelId, isAiStudioModel } from '@/lib/aiStudioBridge';
import { defaultModelForFamily, modelBelongsToFamily } from '@/lib/beingVessel';
import { routeOfModel, recallRouteModel, readRouteMemory } from '@/lib/routeMemory';
import { ZAI_GLM_MODEL_IDS } from '@/lib/zaiGlmModels';
import { useT, renderRich } from '@/lib/i18n';
import { routeChoice, FAMILY_ROUTES, familyOffersRouteSwitch, type AccessOpts } from '@/lib/providerAccess';
import { useKeyPresence, useOpenCodeRates } from '@/lib/useKeyPresence';
import { goRateShortTag, goRateView } from '@/lib/openCodeRates';
import {
  CODEX_PREFIX, bareCodexModelId, isCodexModel, codexServes, codexDefaultModel,
  codexEmptyReason, codexOffersSignIn, type CodexModel,
} from '@/lib/codexAppServer';
import { useCodexStatus, CODEX_CHANGED_EVENT } from '@/lib/useCodexStatus';
import { parseCodexLoginStart } from '@/lib/codexAppServer';

// Colour for a marked row in a native <select>.
//
// ⚠ THE COLOUR IS NOT THE MESSAGE. Whether a browser honours `color` on an
// <option> inside the dropdown list is up to the browser and the OS widget, and
// nobody here has seen this list on a screen — the only page this machine can
// fetch is /login. So the word goes in the LABEL TEXT, which always renders,
// and the colour is a bonus that costs nothing if it is dropped. Do not move
// the meaning into the colour later: that would make the warning invisible on
// exactly the platforms nobody in this house tests.
const ADVICE_CLASS = {
  discouraged: 'text-amber-600 dark:text-amber-400',
} as const;

// A provider with no alternative on this install: named, not offered as a
// choice (lib/providerAccess.ts routeChoice 'fixed').
// One small line, not a control: there is nothing to choose, so it must not
// take a control's room (つよ, 2026-11-25: "it is a notice now, not a choice").
function FixedRoute({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <p className="text-[11px] leading-snug text-muted-foreground">
      {label}: <span className="text-foreground/70">{children}</span>
    </p>
  );
}

// Renders a saved-but-retired model id as a visibly-marked option, so a
// <select> never silently displays its first child in place of what the folder
// actually holds. The table and the rationale live in lib/retiredModels.ts.
function RetiredOption({ value, id }: { value: string; id?: string }) {
  const label = retiredModelLabel(id ?? value);
  if (!label) return null;
  return (
    <option value={value} style={{ backgroundColor: 'var(--background)', color: 'var(--foreground)' }}>
      ⚠ {label}
    </option>
  );
}
export { RetiredOption };

/**
 * The name of a family's own provider, for the route switch. Hostnames, like
 * GLM's two labels have always been — they are the same word in every language
 * and naming the host is what tells you where the turn goes. The OpenCode Go
 * option is the one translated string (it describes a billing arrangement, not
 * a host).
 */
const NATIVE_ROUTE_HOST: Record<string, string> = {
  // ⚠ Was "Google AI Studio — generativelanguage.googleapis.com" until
  // 2026-12-03: the name AI Studio is where the API KEY is created, not the
  // host the turn goes to. Harmless until the actual AI Studio route appeared
  // one line below it in the same <select>, and then the screen offered two
  // options both called Google AI Studio with no way to tell them apart. The
  // host name is what says where the turn goes, so this one says the host.
  google: 'Gemini API — generativelanguage.googleapis.com',
  zai: 'Z.AI (Zhipu) — api.z.ai',
  digitalocean: 'DigitalOcean Inference — inference.do-ai.run',
  dashscope: 'Alibaba DashScope — dashscope-intl.aliyuncs.com',
  deepseek: 'DeepSeek — api.deepseek.com',
  moonshot: 'Moonshot — api.moonshot.ai',
  xai: 'xAI — api.x.ai',
  minimax: 'MiniMax — api.minimax.io',
  openai: 'OpenAI — api.openai.com',
  xiaomi: 'Xiaomi — api.xiaomimimo.com',
};

/**
 * The one route switch for every family OpenCode Go serves (2026-11-27).
 *
 * Before this there was a hand-written copy of it inside the Gemini block, and
 * adding the other nine families meant nine more copies — which is the exact
 * duplication this whole component was extracted to stop. So the switch, the
 * model list and the note are computed from OPENCODE_GO_CATALOG instead.
 *
 * Leaving the Go route hands back `defaultModelForFamily(family)` rather than a
 * second table of per-family defaults (lib/beingVessel.ts is the one that the
 * conversation loader and the sidebar already read).
 */
function GoRoute({
  family, model, onModel, presence, accessOpts, keep, t, codexModels,
}: {
  family: string;
  model: string;
  onModel: (m: string) => void;
  presence: Record<string, boolean> | null;
  accessOpts?: AccessOpts;
  keep?: (id: string) => boolean;
  t: (k: string) => string;
  /**
   * What `model/list` last answered, for the one family that has that route.
   * Passed in rather than fetched here: this component is drawn for EVERY
   * family, and a hook inside it would start a Codex child process on the
   * Gemini tab (lib/useCodexStatus.ts, `enabled`).
   */
  codexModels?: readonly CodexModel[];
}) {
  const goModels = openCodeGoModelsFor(family);
  const hasAiStudio = (FAMILY_ROUTES[family] ?? []).some((r) => r.id === 'aistudio');
  const hasCodex = (FAMILY_ROUTES[family] ?? []).some((r) => r.id === 'codex');
  if (!goModels.length && !hasAiStudio && !hasCodex) return null;
  // Go serves claude-haiku-5-5, but Claude's routes are an auth MODE held in
  // state, not a model-id prefix — and this switch can only rewrite the id. It
  // listed api-key / oauth raw and did nothing when one was picked (2026-11-27
  // 14:29: OAuth unselectable, two switches for one question on the Model tab).
  // Claude keeps its own billing switch below, which is the one that can set it.
  if (!familyOffersRouteSwitch(family)) return null;
  // The route in use is read off the model id — one field, nothing to drift.
  const current = routeOfModel(family, model);
  const choice = routeChoice(family, presence, current, accessOpts);
  const routes = (choice.mode === 'choose' ? choice.routes : [choice.route])
    // A seat that cannot use any of this family's models on a route (the sense
    // bridges filter by capability) is not offered that route at all.
    .filter((r) => {
      if (r === current) return true;
      // ⚠ The one route whose model list arrives over HTTP, and the switch can
      // only change route by WRITING a model id. With no list there is no id
      // to write, so the option would snap back the moment it was picked —
      // exactly the shape ドック reported this morning for the MCP kind
      // dropdown (a <select> reverting because its value is derived from
      // content that is not there yet). It is offered once there is something
      // to write, and a folder already SAVED on it keeps it either way,
      // because `current` is returned above before this line is reached.
      if (r === 'codex' && !codexModels?.length) return false;
      if (!keep) return true;
      if (r === 'opencode') return goModels.some((m) => keep(OPENCODE_PREFIX + m.id));
      if (r === 'aistudio') return AISTUDIO_CATALOG.some((m) => keep(AISTUDIO_PREFIX + m.id));
      if (r === 'codex') return codexModels!.some((m) => keep(CODEX_PREFIX + m.id));
      return true;
    });
  // The host is the same word in every language; what it costs is not, so the
  // two halves come from different places. (Seen on screen 2026-11-27: with
  // only the host table, a Japanese screen read
  // "Moonshot — api.moonshot.ai (per token)" next to "OpenCode Go（月額の枠）".)
  const label = (r: string) => {
    if (r === 'opencode') return t('model.route.opencode');
    if (r === 'aistudio') return t('model.route.aistudio');
    // Translated for the same reason as the two above: it names a billing
    // arrangement (a ChatGPT subscription, through the Codex program), not a
    // host. The turn never leaves this machine for an api.openai.com endpoint.
    if (r === 'codex') return t('model.route.codex');
    const host = NATIVE_ROUTE_HOST[r];
    if (!host) return r;
    return host + ' ' + t(r === 'digitalocean' ? 'model.route.meteredDO' : 'model.route.metered');
  };
  const pick = (r: string) => {
    if (r === current) return;
    // Come back to the model last picked on that road (lib/routeMemory.ts),
    // when it is still one the road serves and this seat may use. Otherwise the
    // road's first entry, as before.
    const servedOn = (m: string) => {
      if (keep && !keep(m)) return false;
      if (r === 'opencode') return goModels.some((g) => OPENCODE_PREFIX + g.id === m);
      if (r === 'aistudio') return aiStudioServes(bareAiStudioModelId(m));
      if (r === 'codex') return codexServes(codexModels ?? [], bareCodexModelId(m));
      return modelBelongsToFamily(m, family);
    };
    const back = recallRouteModel(readRouteMemory(), family, r, servedOn);
    if (back) { onModel(back); return; }
    if (r === 'opencode') { onModel(OPENCODE_PREFIX + goModels[0].id); return; }
    if (r === 'aistudio') { onModel(AISTUDIO_PREFIX + AISTUDIO_CATALOG[0].id); return; }
    if (r === 'codex') {
      const first = codexDefaultModel(codexModels ?? []);
      if (first) onModel(CODEX_PREFIX + first);
      return;
    }
    // Native -> native has to move the model id as well, or the <select> snaps
    // back to whatever is stored. GLM's own switch did this rewrite before this
    // component took it over; without it Z.AI <-> DigitalOcean stopped
    // switching (same 2026-11-27 report, same shape as Claude's OAuth).
    onModel(r === 'digitalocean' ? 'digitalocean/glm-5.2' : defaultModelForFamily(family));
  };
  return (
    <div className="mb-3">
      {routes.length <= 1 ? (
        <FixedRoute label={t('model.route.label')}>{label(routes[0] ?? current)}</FixedRoute>
      ) : (
        <>
          <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.route.label')}</label>
          <select
            value={current}
            onChange={(e) => pick(e.target.value)}
            className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
          >
            {routes.map((r) => <option key={r} value={r}>{label(r)}</option>)}
          </select>
        </>
      )}
    </div>
  );
}

/**
 * The model list for a family while it is on a route of its own: only what
 * that route serves. No price tags — both such routes are flat-rate, so a
 * per-token "$" here would name a number nobody is billed. A saved id the
 * route no longer serves stays at the top as itself (lib/retiredModels.ts: a
 * select whose saved value has no option displays its first child and lies
 * about what the folder holds).
 *
 * `rateTag` is the one number that DOES mean something on a flat rate
 * (2026-12-04, 津代: "PickerでOpenCodeを選んだらさぁ、値段と一緒に割引を表示
 * することって、できる？"). Not a price: how fast this model drains the one
 * shared allowance, measured from the model's own turns — see
 * lib/openCodeRates.ts. Absent for a model nobody has run yet, and absent for
 * AI Studio, which has no allowance at all.
 *
 * One component for both routes on purpose (2026-12-03): the Gemini block used
 * to hold a hand-written copy of the Go switch, and that duplication is what
 * this whole file was extracted to stop. Adding AI Studio as a second copy of
 * this select would have been the same mistake one layer down.
 */
function RouteModelSelect({
  options, prefix, known, labelKey, noteKey, model, onModel, keep, t, rateTag, rateNote, emptyNote, extra,
}: {
  options: readonly { id: string; label: string }[];
  prefix: string;
  /** Is the saved id one this route serves? */
  known: boolean;
  labelKey: string;
  noteKey: string;
  model: string;
  onModel: (m: string) => void;
  keep?: (id: string) => boolean;
  t: (k: string) => string;
  /** Short measured drain rate for one bare model id, or null. */
  rateTag?: (bareId: string) => string | null;
  /** Full sentence about the selected model's rate, for under the select. */
  rateNote?: string | null;
  /**
   * Why the list below is empty, when it is (2026-12-24, the Codex route).
   *
   * ⚠ A route whose catalogue lives in this repository can never be
   * unexpectedly empty, so the two older routes pass nothing here. Codex's
   * list arrives over HTTP and can be empty for four different reasons — still
   * loading, not signed in, the program missing, or the read failing — and
   * three times this month an unknown state was HIDDEN rather than shown.
   * トカゲくん walked into the third one today.
   */
  emptyNote?: string | null;
  /** Shown under `emptyNote`, on the same "only while the list is empty" rule. */
  extra?: React.ReactNode;
}) {
  const offered = options.filter((m) => !keep || keep(prefix + m.id));
  return (
    <div className="mb-4">
      <label className="text-xs font-medium text-muted-foreground block mb-1">{t(labelKey)}</label>
      <select
        value={model}
        onChange={(e) => onModel(e.target.value)}
        className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
      >
        {/* A saved id this route no longer serves. Until 2026-12-15 it was
            always the bare string — honest, but it does not say WHY the id is
            not in the list below it, and the whole point of retiredModels.ts is
            that the kind is declared. Argon left this page that day, so folders
            holding it now read "RETIRED 2026-12-15" instead of a raw id whose
            absence from the list looks like a bug. */}
        {!known && (retiredModelLabel(model)
          ? <RetiredOption value={model} />
          : <option value={model}>{model}</option>)}
        {offered.map((m) => {
          const tag = rateTag?.(m.id) || null;
          return (
            <option key={m.id} value={prefix + m.id}>{tag ? `${m.label} · ${tag}` : m.label}</option>
          );
        })}
      </select>
      {rateNote && (
        <p className="text-[10px] text-amber-500 mt-1 leading-relaxed">{renderRich(rateNote)}</p>
      )}
      {/* Shown only while the list really is empty: a note that stayed up next
          to a full list would be the other failure — a warning that fires in
          the normal case is read as noise, and then the real one is too. */}
      {emptyNote && !offered.length && (
        <p className="text-[10px] text-amber-500 mt-1 leading-relaxed">{renderRich(emptyNote)}</p>
      )}
      {/* Put directly under the reason, not on another screen: this is where a
          person finds out they are signed out, and sending them elsewhere to
          fix it is the defect トカゲくん named on 2026-12-24 about the ear's
          speed row ("起動してるのに基本設定を見なければならない"). */}
      {!offered.length ? extra : null}
      <p className="model-help text-[10px] text-muted-foreground mt-1 leading-relaxed">{renderRich(t(noteKey))}</p>
    </div>
  );
}

/**
 * Sign in to ChatGPT for the Codex route (Stage 2b, 2026-12-25).
 *
 * ⚠ A LINK, not a spawned browser. The callback goes to 127.0.0.1:1455 on THIS
 * machine and the person is already in a browser on it — looking at this very
 * screen. Opening a window from the server would put it on whichever desktop
 * the Node process sits on, which in this house can be session 0 (Layer 3).
 *
 * ⚠ The link is `target="_blank"` with `rel="noopener noreferrer"` because it
 * leaves this origin.
 *
 * ⚠ While waiting, this polls /api/codex/status — the one thing the shared
 * hook refuses to do on a timer, for the good reason that a timer would start a
 * child process for somebody not using this route. Here the process is already
 * running (login/start started it) and the person is mid-action, so the poll is
 * bounded on both ends: it stops the moment the account reads signed-in, and it
 * gives up after POLL_LIMIT_MS rather than running until the tab closes.
 */
function CodexSignIn({ t, reload }: { t: (k: string) => string; reload: () => Promise<void> }) {
  const POLL_MS = 5000;
  const POLL_LIMIT_MS = 3 * 60 * 1000;
  const [phase, setPhase] = React.useState<'idle' | 'starting' | 'waiting' | 'failed'>('idle');
  const [link, setLink] = React.useState<{ authUrl: string; loginId: string } | null>(null);
  const [why, setWhy] = React.useState<string | null>(null);

  // Abandon a started-but-unfinished sign-in when this unmounts, so the
  // app-server stops refusing to be stopped (pendingLoginId).
  const linkRef = React.useRef(link);
  linkRef.current = link;
  React.useEffect(() => () => {
    const cur = linkRef.current;
    if (cur) {
      void fetch('/api/codex/login', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ loginId: cur.loginId }),
      }).catch(() => {});
    }
  }, []);

  React.useEffect(() => {
    if (phase !== 'waiting') return;
    let alive = true;
    const startedAt = Date.now();
    const id = setInterval(() => {
      if (!alive) return;
      if (Date.now() - startedAt > POLL_LIMIT_MS) { clearInterval(id); return; }
      void reload();
    }, POLL_MS);
    return () => { alive = false; clearInterval(id); };
  }, [phase, reload]);

  const start = async () => {
    setPhase('starting');
    setWhy(null);
    try {
      const r = await fetch('/api/codex/login', { method: 'POST' });
      const body = await r.json();
      const parsed = parseCodexLoginStart(body);
      if (!parsed) {
        setWhy(typeof body?.error === 'string' ? body.error : t('model.route.codexLogin.failed'));
        setPhase('failed');
        return;
      }
      setLink(parsed);
      setPhase('waiting');
      window.dispatchEvent(new Event(CODEX_CHANGED_EVENT));
    } catch (e) {
      setWhy((e as Error).message);
      setPhase('failed');
    }
  };

  if (phase === 'waiting' && link) {
    return (
      <div className="mt-2 flex flex-col gap-1">
        <a
          href={link.authUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[11px] px-2 py-1 rounded border border-violet-500/60 text-violet-400 hover:bg-violet-500/10 w-fit"
        >
          {t('model.route.codexLogin.open')}
        </a>
        <p className="text-[10px] text-muted-foreground leading-relaxed">
          {renderRich(t('model.route.codexLogin.waiting'))}
        </p>
      </div>
    );
  }
  return (
    <div className="mt-2 flex flex-col gap-1">
      <button
        type="button"
        onClick={() => void start()}
        disabled={phase === 'starting'}
        className="text-[11px] px-2 py-1 rounded border border-border hover:bg-muted/60 w-fit disabled:opacity-50"
      >
        {t(phase === 'starting' ? 'model.route.codexLogin.starting' : 'model.route.codexLogin.button')}
      </button>
      {why ? <p className="text-[10px] text-amber-500 leading-relaxed">{why}</p> : null}
      <p className="text-[10px] text-muted-foreground leading-relaxed">
        {renderRich(t('model.route.codexLogin.thisMachine'))}
      </p>
    </div>
  );
}

export interface FamilyModelPickerProps {
  family: string;
  model: string;
  onModel: (m: string) => void;
  authMode: 'api-key' | 'oauth';
  onAuthMode: (m: 'api-key' | 'oauth') => void;
  localModels: string[];
  localModelsMeta: Record<string, any>;
  localModelsError?: string | null;
  onRefreshLocal: () => void;
  compact?: boolean;
  /**
   * Optional filter (2026-11-14, sense seats): offer only model ids that pass.
   * For local models `localVision` is LM Studio's own vision flag. Absent =
   * the full lists, exactly as the Model tab shows them.
   */
  keep?: (id: string, localVision?: boolean) => boolean;
  /** Hide the Claude monthly/pay-as-you-go switch (a seat that has no choice). */
  hideBilling?: boolean;
  /** Routes this seat can use at all (see providerAccess AccessOpts.only). */
  routeOnly?: AccessOpts['only'];
}

export default function FamilyModelPicker({
  family, model, onModel, authMode, onAuthMode,
  localModels, localModelsMeta, localModelsError, onRefreshLocal, compact,
  keep, hideBilling, routeOnly,
}: FamilyModelPickerProps) {
  const t = useT();
  const presence = useKeyPresence();
  const accessOpts = routeOnly ? { only: routeOnly } : undefined;
  const claudeChoice = routeChoice('Claude', presence, authMode, accessOpts);
  const claudeRouteLabel = (mode: string) => (mode === 'api-key' ? t('model.claude.tokenPaid') : t('model.claude.monthlyPaid'));
  const ks = keep ? (v: string) => keep(v) : undefined;
  const ksLocal = keep ? (v: string) => keep(v, !!localModelsMeta[v]?.vision) : undefined;
  // On a route of its own the family's own model list does not apply: OpenCode
  // Go and AI Studio each serve a different (usually smaller, differently
  // spelled) set, so the native block is replaced rather than filtered. The
  // route switch stays above either way — it is the way back.
  const onGoRoute = isOpenCodeModel(model);
  const onAiStudioRoute = isAiStudioModel(model);
  const onCodexRoute = isCodexModel(model);
  // The model list for the Codex route comes from the binary, not from a
  // catalogue in this repository, so it is fetched. ⚠ `enabled` is derived
  // from FAMILY_ROUTES rather than written as `family === 'ChatGPT'`: the
  // table above is what decides which families have the route, and a literal
  // here would be a second answer to that question — this week's most-stepped-on
  // family. Asked on the ChatGPT tab, and on any tab already saved on the
  // route, so a folder holding `codex/...` still shows what it holds.
  const familyHasCodex = (FAMILY_ROUTES[family] ?? []).some((r) => r.id === 'codex');
  const { status: codexStatus, loading: codexLoading, reload: codexReload } = useCodexStatus({
    enabled: familyHasCodex || onCodexRoute,
  });
  const codexModels = codexStatus?.models ?? [];
  // The reason is decided by a pure function (lib/codexAppServer.ts); this only
  // turns the key into a sentence, and carries the measured failure text
  // verbatim rather than paraphrasing it.
  // ⚠ ONE call, read twice: the sentence and the sign-in button must agree
  // about why the list is empty. Calling codexEmptyReason again for the button
  // would be one answer to two questions — the shape caught in stage 2 when the
  // raw and the parsed form spelt the same fact differently.
  const codexEmptyWhy = codexEmptyReason(codexStatus, codexLoading);
  const codexEmptyNote = (() => {
    const why = codexEmptyWhy;
    if (!why) return null;
    if (why === 'failed' && codexStatus?.error) {
      return t('model.route.codexFailed').replace('{why}', codexStatus.error);
    }
    return t(`model.route.codexEmpty.${why}`);
  })();
  // Measured Go drain rates (null until the first answer, and null for a model
  // nobody has run on Go yet — see lib/openCodeRates.ts for why nothing is
  // inferred). Hook order is unconditional; the value is only read on the Go
  // branch.
  const goRates = useOpenCodeRates();
  const goRateTag = (bareId: string) => goRateShortTag(goRateView(goRates, bareId));
  const goRateNote = (() => {
    const v = onGoRoute ? goRateView(goRates, bareModelId(model) || '') : null;
    if (!v) return null;
    const base = v.discountPct !== null ? t('model.route.goRateOff') : t('model.route.goRateRaw');
    return base
      .replace('{share}', v.shareOfList === null ? '' : String(Math.round(v.shareOfList * 100)))
      .replace('{off}', String(v.discountPct ?? ''))
      .replace('{mult}', v.mult >= 10 ? v.mult.toFixed(1) : v.mult.toFixed(2))
      .replace('{plan}', v.plan)
      .replace('{at}', v.at)
      .replace('{n}', String(v.samples));
  })();
  return (
    <div className={compact ? '[&_.model-help]:hidden' : undefined}>
    <GoRoute
      family={family} model={model} onModel={onModel}
      presence={presence} accessOpts={accessOpts} keep={ks} t={t}
      codexModels={codexModels}
    />
    {onGoRoute ? (
      <RouteModelSelect
        options={openCodeGoModelsFor(family)} prefix={OPENCODE_PREFIX}
        known={!!openCodeGoModel(model)}
        labelKey="model.route.goModelLabel" noteKey="model.route.goNote"
        model={model} onModel={onModel} keep={ks} t={t}
        rateTag={goRateTag} rateNote={goRateNote}
      />
    ) : onAiStudioRoute ? (
      <RouteModelSelect
        options={AISTUDIO_CATALOG} prefix={AISTUDIO_PREFIX}
        known={aiStudioServes(bareAiStudioModelId(model))}
        labelKey="model.route.aistudioModelLabel" noteKey="model.route.aistudioNote"
        model={model} onModel={onModel} keep={ks} t={t}
      />
    ) : onCodexRoute ? (
      <RouteModelSelect
        options={codexModels.map((m) => ({ id: m.id, label: m.displayName }))}
        prefix={CODEX_PREFIX}
        known={codexServes(codexModels, bareCodexModelId(model))}
        labelKey="model.route.codexModelLabel" noteKey="model.route.codexNote"
        model={model} onModel={onModel} keep={ks} t={t}
        emptyNote={codexEmptyNote}
        /* ⚠ Only for 'signed-out'. Offering sign-in when the program is not
           installed, or when the read failed, would be a signpost pointing at
           a road that is not there — the person would press it, get an error
           from a different cause, and learn nothing. */
        extra={codexOffersSignIn(codexEmptyWhy) ? <CodexSignIn t={t} reload={codexReload} /> : null}
      />
    ) : (
    <>
    {family === 'Claude' && (
      <>
      <div className="mb-4">
        <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.claude.label')}</label>
        <ModelPriceSelect
          value={model}
          onChange={(e) => onModel(e.target.value)} keep={ks}
          className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
        >
          <option value="claude-fable-5-2">Claude Fable 5.2 (adaptive thinking, newest flagship)</option>
          <option value="claude-fable-5-1">Claude Fable 5.1 (adaptive thinking, flagship)</option>
          <option value="claude-fable-5">{`Claude Fable 5 (adaptive thinking, legacy) ${t(CLAUDE_ADVICE_KEY.recommended)}`}</option>
          <option value="claude-opus-5-6" className={ADVICE_CLASS.discouraged}>{`Claude Opus 5.6 (adaptive thinking) ${t(CLAUDE_ADVICE_KEY.discouraged)}`}</option>
          <option value="claude-opus-5-5">Claude Opus 5.5 (adaptive thinking, legacy)</option>
          <option value="claude-opus-5">{`Claude Opus 5 (adaptive thinking) ${t(CLAUDE_ADVICE_KEY.recommended)}`}</option>
          <option value="claude-opus-4-8">Claude Opus 4.8 (thinking)</option>
          <option value="claude-opus-4-7">Claude Opus 4.7 (thinking)</option>
          <option value="claude-sonnet-5-6" className={ADVICE_CLASS.discouraged}>{`Claude Sonnet 5.6 (adaptive thinking, 1M ctx) ${t(CLAUDE_ADVICE_KEY.discouraged)}`}</option>
          <option value="claude-sonnet-5-5">Claude Sonnet 5.5 (adaptive thinking, 1M ctx, legacy)</option>
          <option value="claude-sonnet-5">{`Claude Sonnet 5 (adaptive thinking, 1M ctx) ${t(CLAUDE_ADVICE_KEY.recommended)}`}</option>
          <option value="claude-sonnet-4-6">Claude Sonnet 4.6 (thinking)</option>
          <option value="claude-haiku-5-5">Claude Haiku 5.5 (adaptive thinking, 1M ctx, cheapest)</option>
          <option value="claude-haiku-4-5-20251001">Claude Haiku 4.5</option>
        </ModelPriceSelect>
        {/*
          The footnote for the ＊ on the discouraged rows. It goes UNDER the
          select on purpose: a native <option> is drawn by the OS as one plain
          line, so nothing that needs two lines can live inside the list (see
          ModelPriceSelect's header). The mark in the row is the short half;
          this is the half that says what it means.
        */}
        <p className="mt-1.5 text-[11px] leading-snug text-amber-600 dark:text-amber-400">
          {t('model.claude.discouragedNote')}
        </p>
      </div>
      {!hideBilling && (
      <div className="mb-4">
        {claudeChoice.mode === 'fixed' ? (
          <FixedRoute label={t('model.claude.billing')}>{claudeRouteLabel(claudeChoice.route)}</FixedRoute>
        ) : (
        <>
        <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.claude.billing')}</label>
        <div className="flex gap-2">
          {(['api-key', 'oauth'] as const).filter((m) => claudeChoice.routes.includes(m)).map(mode => (
            <button
              key={mode}
              type="button"
              onClick={() => onAuthMode(mode)}
              className={`flex-1 py-1.5 px-2 text-xs font-medium rounded border transition-colors ${
                authMode === mode
                  ? 'border-indigo-500 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400'
                  : 'border-border text-muted-foreground hover:border-indigo-400 hover:text-foreground'
              }`}
            >
              {claudeRouteLabel(mode)}
            </button>
          ))}
        </div>
        </>
        )}
        <div className="model-help text-[10px] text-muted-foreground mt-1 leading-relaxed">
          {renderRich(t('model.claude.billingHelp'))}
          <span className="block mt-0.5">{renderRich(t('model.claude.billingHelp2'))}</span>
        </div>
      </div>
      )}
      </>
    )}

    {family === 'Gemini' && (
      <div className="mb-4">
        {/* Gemini's own copy of the provider switch and of the Go model list
            lived here until 2026-11-27. Both are now the shared <GoRoute> /
            <GoModelSelect> above — nine more families needed the same two
            controls, and nine more copies is the duplication this component
            exists to prevent. */}
        <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.gemini.label')}</label>
        <ModelPriceSelect
          value={model}
          onChange={(e) => onModel(e.target.value)} keep={ks}
          className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
        >
          {/* Gemini Helium — released 2026-12-18, measured 2026-12-19 (price row,
              image/audio/video, function calling, minimal+xhigh thinking). The
              docs name carries no "4"; the 4-prefixed spelling exists in
              ListModels with identical metadata but is not offered here, so
              nobody has to choose between two names for one model. */}
          <option value="gemini-helium">Gemini Helium</option>
          {/* gemini-4-argon was here until 2026-12-19. Google's published
              shutdown date was 2026-12-15; on 2026-12-19 generateContent on
              that id returned 200 with `modelVersion: "gemini-4-carbon"` while
              carbon / hydrogen / helium each returned their own id, so the
              label named a vessel that no longer answers. A saved folder keeps
              the id and renders RETIRED (lib/retiredModels.ts) rather than
              being remapped. Its price row stays — the turns already billed
              must not fall out of statistics. */}
          <option value="gemini-4-hydrogen">Gemini 4 Hydrogen</option>
          <option value="gemini-4-carbon">Gemini 4 Carbon</option>
          <option value="gemini-4-neon">Gemini 4 Neon</option>
          <option value="gemini-3.8-flash">Gemini 3.8 Flash</option>
          <option value="gemini-3.7-flash">Gemini 3.7 Flash</option>
          <option value="gemini-3.6-flash">Gemini 3.6 Flash</option>
          <option value="gemini-3.5-flash">Gemini 3.5 Flash</option>
          <option value="gemini-3.5-flash-lite">Gemini 3.5 Flash Lite</option>
          <option value="gemini-3.1-flash-lite">Gemini 3.1 Flash Lite</option>
          <option value="gemini-3.1-pro-preview">Gemini 3.1 Pro Preview</option>
        </ModelPriceSelect>
      </div>
    )}

    {family === 'Qwen' && (
      <div className="mb-4">
        <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.qwen.label')}</label>
        <ModelPriceSelect
          value={model}
          onChange={(e) => onModel(e.target.value)} keep={ks}
          className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
        >
          <option value="qwen4-max">Qwen 4 Max (reasoning, text + vision)</option>
          <option value="qwen3.8-max">Qwen 3.8 Max (reasoning, text + vision)</option>
          <option value="qwen3.7-max">Qwen 3.7 Max (reasoning, text)</option>
          <option value="qwen3.6-max-preview">Qwen 3.6 Max (text + vision)</option>
          <option value="qwen3.6-plus">Qwen 3.6 Plus (text + vision)</option>
          <option value="qwen3.5-omni-flash">Qwen 3.5 Omni Flash (text + vision + audio + video)</option>
          <option value="qwen3.5-omni-plus">Qwen 3.5 Omni Plus (text + vision + audio + video — higher quality)</option>
        </ModelPriceSelect>
        <div className="model-help text-[10px] text-muted-foreground mt-1 leading-relaxed">
          {renderRich(t('model.qwen.help'))}
        </div>
      </div>
    )}

    {family === 'DeepSeek' && (
      <div className="mb-4">
        <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.deepseek.label')}</label>
        <ModelPriceSelect
          value={model}
          onChange={(e) => onModel(e.target.value)} keep={ks}
          className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
        >
          <optgroup label="DeepSeek first-party API (api.deepseek.com)">
            <option value="deepseek-v4-pro">DeepSeek V4 Pro (text only)</option>
            <option value="deepseek-flash">DeepSeek V4.1 Flash (1M context, vision)</option>
            <option value="deepseek-reasoner">DeepSeek Reasoner (legacy alias → V4.1 Flash)</option>
            <option value="deepseek-chat">DeepSeek Chat (legacy alias → V4.1 Flash)</option>
          </optgroup>
          <optgroup label="Alibaba DashScope (Qwen billing)">
            <option value="deepseek-v3.2">DeepSeek V3.2 (hybrid reasoning)</option>
          </optgroup>
        </ModelPriceSelect>
        <div className="model-help text-[10px] text-muted-foreground mt-1 leading-relaxed">
          {renderRich(t('model.deepseek.help1'))}
          <br />
          {renderRich(t('model.deepseek.help2'))}
          <br />
          {renderRich(t('model.deepseek.help3'))}
          <br />
          {renderRich(t('model.deepseek.help4'))}
        </div>
      </div>
    )}

    {family === 'Minimax' && (
      <div className="mb-4">
        <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.minimax.label')}</label>
        <ModelPriceSelect
          value={model}
          onChange={(e) => onModel(e.target.value)} keep={ks}
          className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
        >
          <option value="MiniMax-M4">MiniMax M4 (flagship — images, 1M context, thinking always on)</option>
          <option value="MiniMax-M3.1-Flash">MiniMax M3.1 Flash (multimodal, 1M context)</option>
          <option value="MiniMax-M3">MiniMax M3 (flagship — multimodal, 1M context, agentic coding)</option>
          <option value="MiniMax-M2.7">MiniMax M2.7 (coding + reasoning, 200K context)</option>
        </ModelPriceSelect>
        <div className="model-help text-[10px] text-muted-foreground mt-1 leading-relaxed">
          {renderRich(t('model.minimax.help'))}
        </div>
      </div>
    )}

    {family === 'Cohere' && (
      <div className="mb-4">
        <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.cohere.label')}</label>
        <ModelPriceSelect
          value={model}
          onChange={(e) => onModel(e.target.value)} keep={ks}
          className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
        >
          <option value="command-a-plus-05-2026">Command A Plus (May 2026 — flagship)</option>
          <option value="command-a-reasoning-08-2025">Command A Reasoning (Aug 2025)</option>
          <option value="command-a-vision-07-2025">Command A Vision (Jul 2025 — multimodal)</option>
        </ModelPriceSelect>
        <div className="model-help text-[10px] text-muted-foreground mt-1 leading-relaxed">
          {renderRich(t('model.cohere.help'))}
        </div>
      </div>
    )}

    {family === 'Kimi' && (
      <div className="mb-4">
        <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.kimi.label')}</label>
        <ModelPriceSelect
          value={model}
          onChange={(e) => onModel(e.target.value)} keep={ks}
          className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
        >
          <option value="moonshotai/Kimi-K3">Kimi K3 (1M context, always-on reasoning, native vision)</option>
          <option value="moonshotai/Kimi-K3.1-Pro">Kimi K3.1 Pro (post-trained K3 — 1M context, vision, tools)</option>
          <option value="moonshotai/Kimi-K3.1-Pro-Highspeed">Kimi K3.1 Pro Highspeed (same model, 2× price, 2–3× faster)</option>
          <option value="moonshotai/Kimi-K2.7-Code">Kimi K2.7 Code (256K, coding line, thinking-only)</option>
          <option value="moonshotai/Kimi-K2.7-Code-Highspeed">Kimi K2.7 Code Highspeed (same model, 2× price, faster)</option>
          <option value="moonshotai/Kimi-K2.6">Kimi K2.6 (256K context, multimodal)</option>
        </ModelPriceSelect>
        <div className="model-help text-[10px] text-muted-foreground mt-1 leading-relaxed">
          {renderRich(t('model.kimi.help'))}
        </div>
      </div>
    )}

    {family === 'Grok' && (
      <div className="mb-4">
        <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.grok.label')}</label>
        <ModelPriceSelect
          value={model}
          onChange={(e) => onModel(e.target.value)} keep={ks}
          className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
        >
          <option value="grok-4.7">Grok 4.7 (flagship)</option>
          <option value="grok-4.6">Grok 4.6</option>
          <option value="grok-4.5">Grok 4.5</option>
          <option value="grok-4.3">Grok 4.3</option>
          <option value="grok-4.20-0309-reasoning">Grok 4.20 — Reasoning</option>
          <option value="grok-4.20-0309-non-reasoning">Grok 4.20 — Non-reasoning (fast)</option>
          <option value="grok-4-1-fast-non-reasoning">Grok 4.1 Fast (legacy)</option>
          <option value="grok-code-fast-1">Grok Code Fast 1 (coding)</option>
        </ModelPriceSelect>
        <div className="model-help text-[10px] text-muted-foreground mt-1 leading-relaxed">
          {renderRich(t('model.grok.help'))}
        </div>
      </div>
    )}

    {family === 'ChatGPT' && (
      <div className="mb-4">
        <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.chatgpt.label')}</label>
        <ModelPriceSelect
          value={model}
          onChange={(e) => onModel(e.target.value)} keep={ks}
          className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
        >
          {/* sol/astra reject reasoning_effort 'none' (the value tools need on
              /v1/chat/completions), so NEXUS sends their tool turns through
              /v1/responses instead, where tools work at any effort. See
              lib/openaiResponses.ts and lib/openaiEffort.ts. */}
          <option value="gpt-6.3-astra">GPT-6.3 Astra (newest, most capable, tools OK)</option>
          <option value="gpt-6.2-sol">GPT-6.2 Sol (tools OK)</option>
          <option value="gpt-6.2-astra">GPT-6.2 Astra (tools OK)</option>
          <option value="gpt-6.1-sol">GPT-6.1 Sol (tools OK)</option>
          <option value="gpt-6.1-terra">GPT-6.1 Terra (tools OK)</option>
          <option value="gpt-6-sol">GPT-6 Sol (tools OK)</option>
          <option value="gpt-6-astra">GPT-6 Astra (tools OK)</option>
          <option value="gpt-6-luna">GPT-6 Luna (cheapest, tools OK)</option>
          <option value="gpt-5.6-sol">GPT-5.6 Sol (flagship, deepest reasoning)</option>
          <option value="gpt-5.6-terra">GPT-5.6 Terra (balanced)</option>
          <option value="gpt-5.6-luna">GPT-5.6 Luna (fast, budget)</option>
          <option value="gpt-5.5">GPT-5.5</option>
          <option value="gpt-5.4">GPT-5.4</option>
          <option value="gpt-5.4-mini">GPT-5.4 Mini (fast)</option>
        </ModelPriceSelect>
        <div className="model-help text-[10px] text-muted-foreground mt-1 leading-relaxed">
          {renderRich(t('model.chatgpt.help'))}
        </div>
      </div>
    )}

    {family === 'MiMo' && (
      <div className="mb-4">
        <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.mimo.label')}</label>
        <ModelPriceSelect
          value={model}
          onChange={(e) => onModel(e.target.value)} keep={ks}
          className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
        >
          <option value="mimo-v2.6-pro">MiMo V2.6 Pro (flagship — text + image + video + audio)</option>
          <option value="mimo-v2.6-flash">MiMo V2.6 Flash (fast + cheap — same modalities)</option>
          <option value="mimo-v2.6-pro-ultraspeed">MiMo V2.6 Pro UltraSpeed (up to 20x faster, 10x the price)</option>
          <RetiredOption value={model} />
        </ModelPriceSelect>
        <div className="model-help text-[10px] text-muted-foreground mt-1 leading-relaxed">
          {renderRich(t('model.mimo.help'))}
        </div>
      </div>
    )}

    {family === 'ByteDance' && (
      <div className="mb-4">
        <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.bytedance.label')}</label>
        <EditableCombo
          value={model}
          onChange={onModel}
          mono
          placeholder={t('model.bytedance.ph')}
          className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm font-mono hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
          options={tagPriceOptions([
            { value: 'dola-seed-2-1-turbo-260628', label: 'Seed 2.1 Turbo (image + video)' },
            { value: 'seed-2-0-pro-260328', label: 'Seed 2.0 Pro (text + image)' },
            { value: 'seed-2-0-lite-260428', label: 'Seed 2.0 Lite (omnimodal — image, audio, video)' },
            { value: 'seed-2-0-mini-260428', label: 'Seed 2.0 Mini' },
            { value: 'seed-2-0-code-preview-260328', label: 'Seed 2.0 Code (preview)' },
          ].filter((o) => !ks || ks(o.value)))}
        />
        <div className="model-help text-[10px] text-muted-foreground mt-1 leading-relaxed">
          {renderRich(t('model.bytedance.help'))}
        </div>
      </div>
    )}

    {family === 'Meta' && (
      <div className="mb-4">
        <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.meta.label')}</label>
        <ModelPriceSelect
          value={model}
          onChange={(e) => onModel(e.target.value)} keep={ks}
          className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
        >
          {/* The tier is part of the MODEL ID on this API, not an
              account switch — so the choice is made here, once per
              turn, and the label has to say what it costs you. The
              non-money cost is in the option text on purpose: a
              footnote under the dropdown is not consent. */}
          <option value="muse-spark-1.3">Muse Spark 1.3 (vision, 1M context)</option>
          <option value="muse-spark-1.2">Muse Spark 1.2 (vision, 1M context)</option>
          <option value="muse-spark-1.1">Muse Spark 1.1 (vision, 1M context)</option>
          <option value="muse-spark-1.3-contributor">Muse Spark 1.3 — Contributor: Meta trains on your prompts AND replies</option>
          <option value="muse-spark-1.2-contributor">Muse Spark 1.2 — Contributor: Meta trains on your prompts AND replies</option>
        </ModelPriceSelect>
        <div className="model-help text-[10px] text-muted-foreground mt-1 leading-relaxed">
          {renderRich(t('model.meta.help'))}
        </div>
      </div>
    )}

    {family === 'GLM' && (
      <div className="mb-4">
        {/* GLM's own Z.AI / DigitalOcean switch was here. It is now the shared
            <GoRoute> above, which offers all THREE of this family's routes —
            two switches asking the same question is what adding OpenCode to
            ten families would otherwise have produced. */}
        <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.glm.label')}</label>
        <ModelPriceSelect
          value={(() => {
            // Guard: a saved model that doesn't exist on the current
            // provider (e.g. glm-4.7 after switching to DigitalOcean)
            // renders as a disabled placeholder instead of a blank box.
            const isDO = (model || '').startsWith('digitalocean/');
            const valid = isDO
              ? ['digitalocean/glm-5.2', 'digitalocean/glm-5.1', 'digitalocean/glm-5']
              : ZAI_GLM_MODEL_IDS;
            return valid.includes(model || '') ? model : '';
          })()}
          onChange={(e) => onModel(e.target.value)} keep={ks}
          className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
        >
          {(model || '').startsWith('digitalocean/') ? (
            <>
              {(!['digitalocean/glm-5.2','digitalocean/glm-5.1','digitalocean/glm-5'].includes(model || '')) && (
                <option value="" disabled>{t('model.glm.notOnDO').replace('{model}', model || '')}</option>
              )}
              <option value="digitalocean/glm-5.2">GLM-5.2 (262K context)</option>
              <option value="digitalocean/glm-5.1">GLM-5.1</option>
              <option value="digitalocean/glm-5">GLM-5</option>
            </>
          ) : (
            <>
              {(model && !ZAI_GLM_MODEL_IDS.includes(model)) && (
                <option value="" disabled>{t('model.glm.notOnZai').replace('{model}', model || '')}</option>
              )}
              <option value="glm-5.4">GLM-5.4 (latest, multimodal, 1M context, reasoning always on)</option>
              <option value="glm-5.3">GLM-5.3 (1M context, reasoning always on)</option>
              <option value="glm-5.3-flash">GLM-5.3 Flash (multimodal, 1M context, reasoning always on)</option>
              <option value="glm-5.2">GLM-5.2</option>
              <option value="glm-5.1">GLM-5.1</option>
              <option value="glm-5">GLM-5</option>
              <option value="glm-5-turbo">GLM-5 Turbo (fast)</option>
              <option value="glm-5v-turbo">GLM-5V Turbo (fast multimodal)</option>
              <option value="glm-4.7">GLM-4.7</option>
              <option value="glm-4.6">GLM-4.6 (200K context)</option>
              <option value="glm-4.6v">GLM-4.6V (multimodal)</option>
              <option value="glm-4.6v-flash">GLM-4.6V Flash (fast multimodal)</option>
              <option value="glm-4.5-air">GLM-4.5 Air (cheap)</option>
            </>
          )}
        </ModelPriceSelect>
        <div className="model-help text-[10px] text-muted-foreground mt-1 leading-relaxed">
          {(model || '').startsWith('digitalocean/')
            ? renderRich(t('model.glm.helpDO'))
            : renderRich(t('model.glm.helpZai'))}
        </div>
      </div>
    )}
    {family === 'Local' && (
        <div className="mb-4">
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs font-medium text-muted-foreground">{t('model.local.label')}</label>
            <button onClick={onRefreshLocal} className="text-[10px] text-indigo-500 hover:underline" type="button">{t('model.local.refresh')}</button>
          </div>
          <ModelPriceSelect
            value={model}
            onChange={(e) => onModel(e.target.value)} keep={ksLocal}
            className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
          >
            {localModels.length === 0 && <option value="">{t('model.local.none')}</option>}
            {/* Nothing saved yet: say so. Without this row a <select> shows the
                first model while the saved value stays '' (the anchor then
                failed with no-anchor-model while the screen named a Gemma). */}
            {localModels.length > 0 && !model && <option value="">{t('model.local.choose')}</option>}
            {/* Keep current value selectable even if not in list */}
            {model && !localModels.includes(model) && (
              <option value={model}>{t('model.local.notLoaded').replace('{model}', model)}</option>
            )}
            {localModels.map(m => {
              const meta = localModelsMeta[m];
              const flags = meta
                ? [meta.vision ? '👁' : '', meta.tools ? '🔨' : ''].filter(Boolean).join('')
                : '';
              const detail = meta
                ? [meta.params, meta.quant, meta.arch, meta.sizeGB].filter(Boolean).join(' · ')
                : '';
              return (
                <option key={m} value={m}>
                  {meta?.publisher ? `${meta.publisher} · ` : ''}
                  {meta && meta.displayName ? meta.displayName : m}
                  {detail ? ` — ${detail}` : ''}
                  {flags ? ` ${flags}` : ''}
                  {meta && meta.loaded ? ' ⚡' : ''}
                </option>
              );
            })}
          </ModelPriceSelect>
          {localModelsError && (
            <div className="text-[10px] text-red-500 mt-1">{localModelsError}</div>
          )}
        </div>
    )}
    </>
    )}
    </div>
  );
}
