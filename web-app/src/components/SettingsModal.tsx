"use client";

import React, { useState, useEffect } from 'react';
import { X, KeyRound, Volume2, SlidersHorizontal, Users, DownloadCloud, Loader2, Server, Plug } from 'lucide-react';
import VoiceSelector from './VoiceSelector';
import UserIdentityEditor from './UserIdentityEditor';
import AdminLoginEditor from './AdminLoginEditor';
import McpServersPanel from './McpServersPanel';
import SearxngPanel from './SearxngPanel';
import AiStudioSetupPanel from './AiStudioSetupPanel';
import RuTtsSetupPanel from './RuTtsSetupPanel';
import EarsSetupPanel from './EarsSetupPanel';
import { useT, Tx } from '@/lib/i18n';
import { houseHHMM, houseWhen } from '@/lib/houseClock';
import { useHouseTimeZone } from '@/lib/useHouseClock';
import WakeAdminNotesPanel from '@/components/WakeAdminNotesPanel';
import { ensureAudioPermission, supportsSinkId, invalidateDeviceCache } from '@/lib/audioSink';
import { buildTag, loadBuildTag, setBuildTag } from '@/lib/buildVersion';
import { resolveUiFontScale, uiFontScaleOptions, UI_FONT_SCALE_DEFAULT } from '@/lib/uiFontScale';
import { useMachineDefaults } from '@/lib/useKeyPresence';

// Preferences is split into tabs because the three groups have nothing to do
// with each other and the API-key list alone is twelve providers long. Add a
// new tab by extending this list and adding a matching `{tab === '...' && (…)}`
// block in the body. Labels come from i18n under `settings.tab.<id>`.
const TABS = [
  { id: 'keys',     icon: KeyRound },
  { id: 'vrchat',   icon: Volume2 },
  { id: 'identity', icon: Users },
  { id: 'runner',   icon: Server },
  { id: 'other',    icon: SlidersHorizontal },
] as const;

/** One row of GET /api/wake?overview=1. The rules live in lib/wakeOverviewRules.ts. */
type WakeOverviewView = {
  being: string;
  wake: { enabled: boolean; times: string[]; days: boolean[]; mail: boolean; self: { enabled: boolean; maxPerDay: number; windowFrom: string; windowTo: string; minGapMin: number | null } };
  bookings: Array<{ at: number; hhmm: string }>;
  stock: boolean;
  convoId: string | null;
  convoTitle: string | null;
  testBed: boolean;
  model: string | null;
  family: string | null;
  priceTag: string | null;
  subscription: boolean;
  local: boolean;
  nextAdmin: { at: number; hhmm: string } | null;
  nextSelf: { at: number; hhmm: string } | null;
  nextAt: number | null;
  elapsedPct?: number | null;
  active?: { startedAt: number; holder: string; tools: number | null; toolsTruncated: boolean } | null;
};

type TabId = (typeof TABS)[number]['id'];

/** What /api/runner-host returns. The rule lives in lib/runnerHost.ts. */
type RunnerHostView = {
  self: string;
  host: string | null;
  status: 'host' | 'not-host' | 'unset' | 'unreadable';
  setAt?: string;
};

// The single-field providers all render identically, so they're a list rather
// than twelve copies of the same block. Anthropic stays hand-written below —
// it has two fields and a long warning panel.
// `url` is the provider's API-key console page, rendered as a clickable link
// under each field. Two URLs arrived carrying fragments of Lizard-kun's own
// account (a Grok team id, a DigitalOcean `?i=` param) — those were stripped
// so the links work for any user, not just him.
const SIMPLE_PROVIDERS: { id: string; ph: string; help?: boolean; url?: string }[] = [
  { id: 'gemini',       ph: 'AIzaSy...', url: 'https://aistudio.google.com/api-keys' },
  { id: 'qwen',         ph: 'sk-...',   help: true, url: 'https://modelstudio.console.alibabacloud.com/ap-southeast-1/?tab=dashboard#/api-key' },
  { id: 'deepseek',     ph: 'sk-...',   help: true, url: 'https://platform.deepseek.com/api_keys' },
  { id: 'glm',          ph: '...',      help: true, url: 'https://z.ai/manage-apikey/apikey-list' },
  { id: 'digitalocean', ph: '...',      help: true, url: 'https://cloud.digitalocean.com/account/api/tokens' },
  { id: 'opencode',     ph: 'sk-...',   help: true, url: 'https://opencode.ai/auth' },
  { id: 'grok',         ph: 'xai-...',  help: true, url: 'https://console.x.ai/' },
  { id: 'kimi',         ph: '...',      help: true, url: 'https://platform.kimi.ai/console/api-keys' },
  { id: 'cohere',       ph: '...',      help: true, url: 'https://dashboard.cohere.com/api-keys' },
  { id: 'minimax',      ph: '...',      help: true, url: 'https://platform.minimax.io/console/plan' },
  { id: 'openai',       ph: 'sk-...',   help: true, url: 'https://platform.openai.com/settings/organization/api-keys' },
  { id: 'mimo',         ph: '...',      help: true, url: 'https://platform.xiaomimimo.com/console/api-keys' },
  { id: 'bytedance',    ph: '...',      help: true, url: 'https://console.byteplus.com/ark/region:ap-southeast-1/apiKey?apikey=%7B%7D' },
  { id: 'meta',         ph: 'LLM_...',  help: true, url: 'https://developer.meta.com/ai/products/meta-model-api/' },
];

export default function SettingsModal({ onClose, globalSettings, setGlobalSettings }: any) {
  // The User Identity editor auto-saves every edit to disk itself (debounced,
  // 300 ms after the last change). It also flushes synchronously on unmount,
  // so closing this modal never loses an in-flight edit. No trigger ref needed.
  // Since 2026-12-20 the rest of this modal works the same way, and the Save
  // and Cancel buttons are gone.
  const [activeTab, setActiveTabState] = React.useState<'keys'|'audio'|'identity'|'other'>('keys');
  const setActiveTab = (tab: 'keys'|'audio'|'identity'|'other') => setActiveTabState(tab);
  const t = useT();
  useHouseTimeZone(); // re-render when the house clock is known (lib/houseClock)
  // Which build is this install running? Shown here because this is the one
  // screen every user opens at least once, and because a bug report from a
  // machine we cannot reach is unreadable without it. Selectable text, not an
  // icon — the whole point is that it can be copied into a message.
  const [buildLabel, setBuildLabel] = React.useState<string>(buildTag());
  React.useEffect(() => { loadBuildTag().then(setBuildLabel); }, []);

  // ── Which installation may run server-side turns for this store ───────
  // Measured by realpath 2026-10-28: two independent clones share ONE
  // local_data here by junction (C:/dev/nexus and C:/dev/nexus-cairn). The
  // lease in turnQueue stops double execution; nothing stops WHICH install
  // hosted a turn from changing on every restart, and nothing on screen
  // would say which. lib/runnerHost.ts is the rule; this is the only place
  // a person can see or change the answer.
  const [runnerHost, setRunnerHostView] = React.useState<RunnerHostView | null>(null);
  const [runnerBusy, setRunnerBusy] = React.useState(false);
  const [runnerError, setRunnerError] = React.useState<string>('');
  const loadRunnerHost = React.useCallback(async () => {
    try {
      const r = await fetch('/api/runner-host');
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error || `HTTP ${r.status}`);
      setRunnerHostView(d as RunnerHostView);
      setRunnerError('');
    } catch (e: unknown) {
      // Keep the reason. A badge that vanishes on failure says the same
      // thing as a store with no flag, and those are different states.
      setRunnerHostView(null);
      setRunnerError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  React.useEffect(() => { void loadRunnerHost(); }, [loadRunnerHost]);
  // One pass of the server-side runner. The POST returns after the turn has
  // been written to disk, so this button is also the measurement for "the
  // turn survives the tab": close it mid-request and the turn still lands.
  const [tickResult, setTickResult] = React.useState<string>('');
  const runTick = async () => {
    setRunnerBusy(true);
    setTickResult('');
    try {
      const r = await fetch('/api/runner/tick', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const d = await r.json();
      // The whole answer, not a tidy summary: every outcome names why nothing
      // ran when nothing ran, and that is the only thing worth reading here.
      setTickResult(JSON.stringify(d, null, 1));
    } catch (e: unknown) {
      setTickResult(e instanceof Error ? e.message : String(e));
    } finally {
      setRunnerBusy(false);
    }
  };
  const applyRunnerHost = async (body: Record<string, unknown>) => {
    setRunnerBusy(true);
    try {
      const r = await fetch('/api/runner-host', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error || `HTTP ${r.status}`);
      setRunnerHostView(d as RunnerHostView);
      setRunnerError('');
    } catch (e: unknown) {
      setRunnerError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunnerBusy(false);
    }
  };
  // ── Beings that can wake by themselves (Runner tab) ────────────────────
  // Read-only except one brake per being. つよ, 2026-11-16: the brake is
  // there so the rest can be switched on without fear, not to stop anyone.
  const [wakeView, setWakeView] = React.useState<{ selfId: string; clockHost: string | null; thisRunsClock: boolean; beings: WakeOverviewView[] } | null>(null);
  const [wakeError, setWakeError] = React.useState('');
  const [stopArmed, setStopArmed] = React.useState<string | null>(null);
  const [stopBusy, setStopBusy] = React.useState<string | null>(null);
  const [stopNote, setStopNote] = React.useState<{ being: string; text: string; error?: boolean } | null>(null);
  const loadWakeView = React.useCallback(async () => {
    try {
      const r = await fetch('/api/wake?overview=1');
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error || `HTTP ${r.status}`);
      setWakeView(d);
      setWakeError('');
    } catch (e: unknown) {
      setWakeView(null);
      setWakeError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  const stopSelfTurns = async (being: string) => {
    setStopBusy(being);
    setStopArmed(null);
    try {
      const r = await fetch('/api/wake', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'stop-self-turns', folder: being }),
      });
      const d = await r.json();
      const errs: string[] = d?.report?.errors || (d?.error ? [d.error] : []);
      setStopNote(errs.length
        ? { being, text: `${t('settings.wakeList.stopFailed')} ${errs.join(' / ')}`, error: true }
        : { being, text: t('settings.wakeList.stopped') });
    } catch (e: unknown) {
      setStopNote({ being, text: `${t('settings.wakeList.stopFailed')} ${e instanceof Error ? e.message : String(e)}`, error: true });
    } finally {
      setStopBusy(null);
      void loadWakeView();
    }
  };
  const fmtWhen = (at: number) => houseWhen(at);
  const dayNames = t('settings.wakeList.dayNames').split(',');

  // Four statuses, four sentences, written out rather than built from the
  // status string: a dynamic i18n key cannot be checked by the parity test
  // in tests/source, and this house has already shipped a raw key name to
  // the screen once (`useridentity.err.emptyName`, fixed 2026-10-27).
  const runnerBadge = (s: RunnerHostView['status']) =>
    s === 'host' ? t('settings.runner.badge.host')
    : s === 'not-host' ? t('settings.runner.badge.notHost')
    : s === 'unset' ? t('settings.runner.badge.unset')
    : t('settings.runner.badge.unreadable');
  const runnerSentence = (s: RunnerHostView['status']) =>
    s === 'host' ? t('settings.runner.status.host')
    : s === 'not-host' ? t('settings.runner.status.notHost')
    : s === 'unset' ? t('settings.runner.status.unset')
    : t('settings.runner.status.unreadable');

  // ── Update this install (git pull --ff-only) ───────────────────────────
  // Lives in the TITLE BAR, not in a tab: it is about the install, not about
  // any one group of settings. Offered only when this really is a checkout —
  // a button that can only ever answer "there is nothing to pull here" is a
  // signpost pointing at no road.
  const [canUpdate, setCanUpdate] = React.useState(false);
  const [updating, setUpdating] = React.useState(false);
  const [updateResult, setUpdateResult] = React.useState<any>(null);
  // The .bat override for the refusal/overload fallback target. The browser
  // cannot read process.env, so the field above (which edits the per-being
  // settings value) cannot know it is being overridden by the launcher. Ask the
  // server; undefined = no override, field behaves normally.
  const [envFallbackModel, setEnvFallbackModel] = React.useState<string | undefined>(undefined);
  React.useEffect(() => {
    fetch('/api/update')
      .then(r => r.json())
      .then(d => setCanUpdate(!!d?.isRepo))
      .catch(() => setCanUpdate(false));
  }, []);

  const runUpdate = async () => {
    if (updating) return;
    if (!window.confirm(t('settings.update.confirm'))) return;
    setUpdating(true);
    setUpdateResult(null);
    try {
      const r = await fetch('/api/update', { method: 'POST' });
      const d = await r.json();
      setUpdateResult(d);
      if (d?.ok && d?.label) { setBuildTag(d.label); setBuildLabel(d.label); }
    } catch (e: any) {
      setUpdateResult({ ok: false, code: 'unreachable', message: String(e?.message || e) });
    } finally {
      setUpdating(false);
    }
  };
  // Resolved through the same helper NexusApp applies with, so the number drawn
  // in the picker is the number on screen. A stored value that is not one of
  // the offered steps gets its own option rather than being silently drawn as
  // 100% -- see src/lib/uiFontScale.ts.
  const fontScale = resolveUiFontScale(globalSettings.uiFontScale);
  // claudeAuthMode + claudeOAuthToken are OPT-IN additions for using your
  // Claude Pro/Max subscription billing instead of pay-per-token API billing.
  // Default is 'api-key' so existing setups keep working exactly as before.
  // See the inline help text in the Anthropic section below for setup steps.
  const [keys, setKeysRaw] = useState<any>({
    gemini: '', claude: '', qwen: '', deepseek: '', glm: '', grok: '',
    kimi: '', cohere: '', minimax: '', openai: '', mimo: '', bytedance: '',
    meta: '',
    digitalocean: '',
    opencode: '',
    claudeAuthMode: 'api-key', claudeOAuthToken: '',
    lmStudioPath: '',
    diffViewerPath: '',
    allowHostAnthropicEnv: false,
    claudeRefusalFallbackModel: '',
    obsWebSocketUrl: '',
    obsWebSocketPassword: '',
    obsSourceName: '',
    obsImageSourceName: '',
    obsVideoSourceName: '',
  });
  const [loading, setLoading] = useState(true);

  /**
   * Has a PERSON changed something in this sitting?
   *
   * ⚠ THE ONE THING THIS GUARDS, AND WHY IT IS A REF AND NOT STATE
   * Since 2026-12-20 there is no Save button: every edit writes itself. The
   * failure mode that buys is severe and silent — if a write can fire from a
   * state change that was NOT a person's edit, then the load path itself can
   * trigger one, and a /api/keys fetch that returned `{}` (offline, 500,
   * mid-restart) would be posted straight back and take every API key in the
   * house with it. So the trigger is not "the state changed"; it is "a human
   * typed", recorded here by the setter wrappers below.
   *
   * The two loaders deliberately use the Raw setters and so cannot arm it.
   * The wrappers are the default on purpose: a NEW edit site that forgets the
   * distinction saves a value that was already correct (harmless), while one
   * that forgot to arm a flag would silently drop a setting — which is exactly
   * what ふわふわ asked to be protected from when she chose this:「今まで
   * 「変更で保存」が必要なもの、静かにただ効かなくなってしまうところは
   * 一番怖いので」.
   */
  const touched = React.useRef(false);
  const setKeys = React.useCallback((v: any) => { touched.current = true; setKeysRaw(v); }, []);

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  // null until measured on the client. Deliberately not computed during render:
  // setSinkId does not exist during SSR, so rendering the "unsupported" notice
  // straight from supportsSinkId() would flash it on every Chromium load too.
  const [sinkSupported, setSinkSupported] = useState<boolean | null>(null);
  // Why the device lists are empty, when the emptiness has a cause the reader
  // can act on. '' = nothing to report (devices enumerated normally).
  const [deviceBlockReason, setDeviceBlockReason] = useState<'insecure' | 'unavailable' | ''>('');
  /**
   * The insecure-origin explanation, with the ACTUAL origin substituted in.
   *
   * The instruction used to be "add this exact origin to chrome://flags",
   * which is a signpost that does not say where it points — the reader then
   * has to work out whether it means the hostname, the URL from the address
   * bar, or something with a trailing slash. The page knows its own origin;
   * printing it is shorter than any instruction and cannot be mistranscribed.
   */
  const insecureNotice = () =>
    t('settings.audio.insecure').replace('{origin}',
      typeof window !== 'undefined' ? window.location.origin : '');
  const [tab, setTab] = useState<TabId>('keys');
  // The list is read when the tab is opened, and again every 30 s while it is
  // open (the clock ticks every 30 s; a booking can appear or fire between).
  useEffect(() => {
    if (tab !== 'runner') return;
    void loadWakeView();
    void loadRunnerHost();
    const id = setInterval(() => { void loadWakeView(); }, 30_000);
    return () => clearInterval(id);
  }, [tab, loadWakeView, loadRunnerHost]);

  // TTS engine executables. Stored SERVER-SIDE (local_data/tts_engines.json),
  // not in globalSettings, because the auto-start happens on the server — see
  // src/lib/ttsEngines.ts. `engineStatus` is a live up/down probe so you can see
  // at a glance whether an engine is currently running.
  const [enginePaths, setEnginePathsRaw] = useState<Record<string, string>>({});
  const setEnginePaths = React.useCallback((v: Record<string, string>) => {
    touched.current = true;
    setEnginePathsRaw(v);
  }, []);
  const [engineStatus, setEngineStatus] = useState<any[]>([]);
  // Engines that ship inside this copy of Memorhiza (today: the Russian
  // vosk-tts + RUAccent service). Read-only and NEVER written into
  // `enginePaths`: it is shown as the placeholder so an empty field keeps
  // meaning "use whatever ships here", instead of baking today's absolute path
  // into tts_engines.json the first time anything in this modal is written.
  const [engineBundled, setEngineBundled] = useState<Record<string, string>>({});
  // Which Python runs each .py engine — see engineInterpreters() for why this
  // answer lives on the row and not inside the setup panel.
  const [engineInterpreters, setEngineInterpreters] = useState<Record<string, { python: string; via: string }>>({});
  // Which engine rows had their stale saved path cleared in THIS sitting.
  //
  // ふわふわ, 2026-12-19: "I had to press 保存 — I did not realise at first.
  // Some things in Preferences need that button and some do not, which is
  // unsteady and a little hard to read." She is right: Start/Stop, 状態を再確認
  // and the setup button all act at once, while every field and this clear
  // button only act on Save, and nothing on screen says which is which.
  //
  // ⚠ RESOLVED 2026-12-20: she took the other half herself — "delete both the
  // Save and the Cancel button, make everything immediate" — so the split she
  // was reading no longer exists. This flag stays: the row still has to say
  // out loud that the dead path is gone, because an emptied field that falls
  // back to a placeholder looks like nothing happened either way.
  const [clearedPaths, setClearedPaths] = useState<Record<string, boolean>>({});
  // Account-dependent defaults from the server (the VRChat screenshot folder).
  const machineDefaults = useMachineDefaults();
  // Which engine row has an action in flight, and the last message from it.
  const [engineBusy, setEngineBusy] = useState<string | null>(null);
  const [engineMsg, setEngineMsg] = useState<Record<string, string>>({});

  // Gemma vision batch-size patch (LM Studio). Preview and apply share one
  // report shape, so what the button shows before is what it did after.
  const [gemmaBusy, setGemmaBusy] = useState(false);
  const [gemmaReport, setGemmaReport] = useState<any>(null);
  const [gemmaPreview, setGemmaPreview] = useState(false);

  const runGemmaPatch = React.useCallback(async (dry: boolean) => {
    setGemmaBusy(true);
    try {
      const res = await fetch('/api/local/gemma-batch', { method: dry ? 'GET' : 'POST' });
      const json = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      setGemmaReport(json);
      setGemmaPreview(dry);
    } catch (e: any) {
      setGemmaReport({ error: e?.message || 'Request failed.' });
      setGemmaPreview(dry);
    } finally {
      setGemmaBusy(false);
    }
  }, []);
  const enginePollRef = React.useRef<any>(null);

  const refreshEngines = React.useCallback((withPaths = false) => {
    fetch('/api/tts/engines')
      .then(r => r.json())
      .then(d => {
        // Stored paths are adopted ONLY on the initial load. A status refresh —
        // manual or polled — must never overwrite a path the user has typed but
        // not saved yet. Same trap the Audio Session panel hit with its 2s poll.
        if (withPaths) setEnginePathsRaw(d.paths || {});
        // Safe to refresh every time, unlike `paths`: nothing here is editable,
        // so a poll cannot overwrite something half-typed.
        setEngineBundled(d.bundled || {});
        setEngineInterpreters(d.interpreters || {});
        setEngineStatus(d.status || []);
      })
      .catch(() => {});
  }, []);

  // Start is fire-and-forget on the server (loading voice models can take ~90s),
  // so the panel polls instead of blocking. Self-cancels once the window passes.
  const pollEngines = React.useCallback(() => {
    if (enginePollRef.current) clearInterval(enginePollRef.current);
    const until = Date.now() + 95000;
    enginePollRef.current = setInterval(() => {
      if (Date.now() > until) {
        clearInterval(enginePollRef.current);
        enginePollRef.current = null;
        return;
      }
      refreshEngines();
    }, 2500);
  }, [refreshEngines]);

  useEffect(() => () => {
    if (enginePollRef.current) clearInterval(enginePollRef.current);
  }, []);

  const engineAction = async (engine: number, key: string, action: 'start' | 'stop' | 'restart') => {
    setEngineBusy(key);
    setEngineMsg(prev => ({
      ...prev,
      [key]: action === 'stop' ? t('settings.engines.msg.stopping') : t('settings.engines.msg.starting'),
    }));
    try {
      const d = await fetch('/api/tts/engines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, engine }),
      }).then(r => r.json());
      setEngineMsg(prev => ({
        ...prev,
        [key]: d?.message || (d?.ok ? t('settings.engines.msg.done') : t('settings.engines.msg.failed')),
      }));
      // Only a launch needs the boot poll; a stop has already been confirmed.
      if (d?.ok && action !== 'stop') pollEngines();
    } catch (e: any) {
      setEngineMsg(prev => ({ ...prev, [key]: e?.message || t('settings.engines.msg.requestFailed') }));
    } finally {
      setEngineBusy(null);
      refreshEngines();
    }
  };

  /**
   * Record the label of already-saved devices that were stored as a bare id.
   *
   * Devices picked before this existed have an id and no name. The id works
   * right up until it rotates — and at that moment there is nothing left to
   * recognise the device by, which is what made them look like they had
   * disappeared. So while the id is still valid, capture its name. Runs once per
   * Preferences open; a no-op when the names are already recorded.
   */
  const backfillDeviceLabels = (devs: MediaDeviceInfo[]) => {
    if (devs.length === 0 || !devs[0].label) return; // unpermissioned: labels are blank, nothing to learn
    setGlobalSettings((prev: any) => {
      const next = { ...prev };
      let changed = false;
      for (const n of [1, 2] as const) {
        const id = prev[`device${n}Id`];
        if (!id || prev[`device${n}Label`]) continue;
        const label = devs.find(d => d.deviceId === id)?.label;
        if (label) { next[`device${n}Label`] = label; changed = true; }
      }
      return changed ? next : prev;
    });
  };

  useEffect(() => {
    fetch('/api/keys').then(r => r.json()).then(data => {
      // Raw: loading is not editing. See `touched` above — this very line is
      // the one that could otherwise post an empty object over keys.json.
      setKeysRaw(data);
      setLoading(false);
    });

    // Process-level .bat override for the refusal fallback target. Kept separate
    // from /api/keys on purpose: the keys object round-trips through POST on
    // every edit, so an env value folded into it would get persisted to
    // keys.json — and since 2026-12-20 that write needs no button at all.
    fetch('/api/runtime-flags').then(r => r.json())
      .then(d => setEnvFallbackModel(typeof d?.refusalFallbackModel === 'string' ? d.refusalFallbackModel : undefined))
      .catch(() => {});

    const getDevices = async () => {
      // Audio devices are a SECURE-CONTEXT feature, and on a plain-HTTP LAN
      // address -- which is how every phone in this house reaches Nexus --
      // navigator.mediaDevices is not an empty list, it is UNDEFINED. The line
      // below therefore threw
      //   TypeError: Cannot read properties of undefined (reading 'enumerateDevices')
      // the catch logged it with console.error (which the Next dev overlay
      // patches, so it surfaced as a red "1 Issue" panel over the app), and the
      // dropdowns stayed blank with nothing on screen saying why.
      //
      // Measured 2026-10-23, same browser build, ONE run, both origins:
      //   http://127.0.0.1:3000    isSecureContext true   mediaDevices present
      //   http://192.168.10.2:3000 isSecureContext false  mediaDevices undefined
      //
      // Same family as navigator.clipboard on this host (see lib/clipboard.ts).
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
        // Name only the cause the measurement supports. isSecureContext===false
        // is provable here; if the API is missing on a SECURE origin the cause
        // is something else and saying "insecure" would be a wrong signpost.
        setDeviceBlockReason(
          typeof window !== 'undefined' && window.isSecureContext === false ? 'insecure' : 'unavailable'
        );
        setDevices([]);
        return;
      }
      setDeviceBlockReason('');
      try {
        let devs = await navigator.mediaDevices.enumerateDevices();
        devs = devs.filter(d => d.kind === 'audiooutput');
        setDevices(devs);

        // Request the permission when the list is EMPTY or unlabelled.
        //
        // This guard used to read `devs.length > 0 && !devs[0].label`, which
        // deadlocked Firefox: Chromium returns a placeholder entry with a blank
        // label while unpermissioned (so length > 0 held and the request fired),
        // but Firefox enumerates no output devices at all without permission —
        // so the list was empty, the guard was false, and the code declined to
        // ask for the very permission that would populate the list. No devices →
        // no request → no devices. The dropdowns stayed empty forever.
        if (devs.length === 0 || !devs[0].label) {
          const granted = await ensureAudioPermission();
          if (granted) {
            devs = await navigator.mediaDevices.enumerateDevices();
            devs = devs.filter(d => d.kind === 'audiooutput');
            setDevices(devs);
          }
        }
        backfillDeviceLabels(devs);
      } catch(e) {
        // warn, not error: the Next dev overlay patches console.error only, and
        // a condition the UI already explains on screen must not also raise a
        // full-screen red panel over the app. Same reason as ttsWarn.
        console.warn("Error enumerating devices:", e);
        setDeviceBlockReason('unavailable');
      }
    };
    getDevices();
    setSinkSupported(supportsSinkId());
    refreshEngines(true);
  }, []);

  // The "User Identity / Active Character" section used to live here, along with
  // its own /api/chara/list + /api/chara/current fetches and a select handler.
  // Removed: the chat input block already has a full character selector (it
  // calls /api/chara/select itself), so this was a duplicate control — and two
  // API calls on every open of this modal.

  const requestAudioPermission = async () => {
    // One implementation of "acquire the permission that output routing needs",
    // shared with the audio session itself (ChatArea) — so that opening this
    // dialog and enabling the session do the same thing, and neither is a
    // ritual the other depends on.
    const granted = await ensureAudioPermission();
    if (!granted) {
      // ensureAudioPermission() returns false both for "the user said no" and
      // for "this origin has no mediaDevices at all". Telling someone on a
      // phone to grant a permission they were never offered sends them to a
      // settings screen that has no such entry.
      alert(deviceBlockReason === 'insecure'
        ? insecureNotice()
        : t('settings.audio.permissionNeeded'));
      return;
    }
    invalidateDeviceCache();
    const devs = await navigator.mediaDevices.enumerateDevices();
    setDevices(devs.filter(d => d.kind === 'audiooutput'));
  };

  /** Current label of a deviceId, '' if it does not enumerate. */
  const labelOf = (id: string) => devices.find(d => d.deviceId === id)?.label ?? '';

  /**
   * Which option this dropdown should show.
   *
   * deviceId is salted per origin and rotates whenever the browser permission or
   * site storage is reset. When that happens the saved id matches no <option>,
   * the select silently falls back to "" — and the device looks like it
   * "disappeared" and has to be picked again. The label survives the rotation,
   * so if the id is stale we re-find the same physical device by name and show
   * that. The stored id is repaired on the next explicit pick; playback repairs
   * itself independently via resolveSinkId().
   */
  const shownDeviceValue = (id?: string, label?: string) => {
    if (id && devices.some(d => d.deviceId === id)) return id;
    if (label) {
      const byLabel = devices.find(d => d.label === label) ?? devices.find(d => !!d.label && d.label.startsWith(label));
      if (byLabel) return byLabel.deviceId;
    }
    return '';
  };

  // Mirror Primary/Secondary output device picks into
  // local_data/voicechanger/device_settings.json so voice_changer.py finds
  // the right speakers without a separate configuration step. Called on every
  // dropdown change (immediate) AND from saveKeys (failsafe).
  const mirrorDeviceSettings = (newDevice1Id?: string, newDevice2Id?: string) => {
    // Resolve id → label, but fall back to the saved label when the id no longer
    // enumerates. Without that fallback, saveKeys() (which calls this with no
    // arguments) would find nothing after a deviceId rotation and POST empty
    // keywords — erasing a *working* voice_changer.py configuration because the
    // browser's own id went stale. The label is the durable key on both sides.
    const d1 = devices.find(d => d.deviceId === (newDevice1Id ?? globalSettings.device1Id));
    const d2 = devices.find(d => d.deviceId === (newDevice2Id ?? globalSettings.device2Id));
    // `undefined` means "not being changed right now" — only then is the saved
    // label a legitimate fallback. An explicit pick of '' (System default) must
    // clear the keyword, not resurrect the old one.
    const label1 = d1?.label ?? (newDevice1Id !== undefined ? '' : (globalSettings.device1Label ?? ''));
    const label2 = d2?.label ?? (newDevice2Id !== undefined ? '' : (globalSettings.device2Label ?? ''));
    fetch('/api/device-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        voiceSpeakerKeyword: label1,
        notificationSpeakerKeyword: label2,
      }),
    }).catch(() => {}); // best-effort, never block the UI
  };

  // Latest values, readable from a callback that must stay identity-stable.
  //
  // ⚠ `persist` MUST NOT depend on anything that changes per render. The
  //   unmount flush below is an effect whose cleanup calls it, so if its
  //   identity moved, the "cleanup" would run on every render and post the
  //   keys file dozens of times while someone types. mirrorDeviceSettings is a
  //   plain function (new identity each render), hence the ref.
  const keysRef = React.useRef(keys); keysRef.current = keys;
  const enginePathsRef = React.useRef(enginePaths); enginePathsRef.current = enginePaths;
  const mirrorRef = React.useRef(mirrorDeviceSettings); mirrorRef.current = mirrorDeviceSettings;

  /**
   * Write the two things this modal owns on disk. Never closes anything.
   *
   * Guarded by `touched`, which is the whole safety of having no Save button;
   * see the comment on that ref. Returns a promise so the unmount flush can be
   * started synchronously before React tears the tree down.
   */
  const persist = React.useCallback(() => {
    if (!touched.current) return Promise.resolve();
    mirrorRef.current();
    const done = Promise.all([
      fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(keysRef.current),
      }),
      fetch('/api/tts/engines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: enginePathsRef.current }),
      }),
    ]);
    // Every model picker hides families and providers that have no key
    // (lib/providerAccess.ts); tell them the keys just changed.
    window.dispatchEvent(new Event('nexus:keys-changed'));
    return done;
  }, []);

  /**
   * Autosave, 600 ms after the last keystroke.
   *
   * ふわふわ, 2026-12-20, deciding this:「基本設定の「変更を保存」と
   * 「キャンセル」は両方とも削除して、すべての適用を即座に」— because
   * Start/Stop, 状態を再確認 and the setup button already acted at once while
   * every text field waited for a button, and nothing on screen said which was
   * which. She had already met that: she cleared a dead engine path, saw
   * nothing happen, and only later found the Save button.
   *
   * Debounced rather than per-keystroke because an API key is 100-odd
   * characters and each one would otherwise be a disk write and a
   * `nexus:keys-changed` broadcast to every open picker.
   */
  React.useEffect(() => {
    if (loading || !touched.current) return;
    const id = setTimeout(() => { void persist(); }, 600);
    return () => clearTimeout(id);
  }, [keys, enginePaths, loading, persist]);

  // Closing is not a decision any more — there is nothing to confirm — but a
  // keystroke can still be younger than the debounce when the modal goes away.
  React.useEffect(() => () => { void persist(); }, [persist]);

  if (loading) return null;

  const inputCls = "w-full px-3 py-2 bg-background border border-border rounded-md text-sm font-mono focus:ring-2 focus:ring-indigo-500 outline-none";

  return (
    <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-card border border-border rounded-xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col">
        <div className="px-6 py-4 border-b border-border flex items-center justify-between bg-secondary/30 shrink-0">
          {/* Title on its own line, build label and runner badge below it.
              They were all one `items-baseline` row, with the label set to
              `truncate`. At a large --ui-font-scale that row could not hold
              them: the screenshot トカゲくん sent on 2026-11-01 showed the
              label cut to `cfc9104 dev 2026-10-31 2…` AND the two characters
              of the title itself broken over two lines.

              The label WRAPS now instead of truncating. It is space-separated
              by construction (buildInfo.ts: `[commit, branch, stamp].join(' ')`),
              so ordinary word wrap breaks it between those three parts and
              never inside the sha. Truncation hid the timestamp, which is the
              part that answers "is this checkout the one I just pulled". */}
          <div className="flex flex-col gap-1 min-w-0">
            <h2 className="text-lg font-bold">{t('settings.title')}</h2>
            {(buildLabel || runnerHost || runnerError) && (
              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                {buildLabel && (
                  <span
                    className="text-[10px] font-mono text-muted-foreground select-all break-words"
                    title={t('settings.build.title')}
                  >
                    {buildLabel}
                  </span>
                )}
                {(runnerHost || runnerError) && (
                  <button
                    onClick={() => setTab('runner')}
                    title={t('settings.runner.title')}
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded border shrink-0 flex items-center gap-1 transition-colors ${
                      runnerHost?.status === 'host'
                        ? 'border-indigo-500/40 text-indigo-400 hover:bg-indigo-500/10'
                        : runnerHost?.status === 'unreadable' || !runnerHost
                        ? 'border-destructive/40 text-destructive hover:bg-destructive/10'
                        : 'border-border text-muted-foreground hover:bg-muted'
                    }`}
                  >
                    <Server size={10} />
                    {runnerHost ? runnerBadge(runnerHost.status) : t('settings.runner.badge.unreadable')}
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {canUpdate && (
              <button
                onClick={runUpdate}
                disabled={updating}
                title={t('settings.update.title')}
                className="px-2 py-1 rounded text-xs font-medium flex items-center gap-1.5 border border-border
                           text-muted-foreground hover:text-foreground hover:bg-muted transition-colors
                           disabled:opacity-60 disabled:cursor-wait"
              >
                {updating
                  ? <Loader2 size={14} className="animate-spin" />
                  : <DownloadCloud size={14} />}
                <span className="hidden sm:inline">{updating ? t('settings.update.running') : t('settings.update.button')}</span>
              </button>
            )}
            <button onClick={onClose} className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground">
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Result of the last update, if any. Rendered between the title bar
            and the tabs because it belongs to neither tab, and dismissible
            rather than auto-hiding: the list of changed files is the one
            moment anyone can see what an update actually did. */}
        {updateResult && (
          <div className={`px-6 py-3 text-xs border-b border-border shrink-0 max-h-48 overflow-auto ${
            updateResult.ok ? 'bg-secondary/20' : 'bg-destructive/10'
          }`}>
            <div className="flex items-start gap-2">
              <div className="flex-1 min-w-0 space-y-1">
                {updateResult.ok && updateResult.upToDate && (
                  <div className="font-medium">{t('settings.update.upToDate')}</div>
                )}
                {updateResult.ok && !updateResult.upToDate && (
                  <>
                    <div className="font-medium">
                      {t('settings.update.done')
                        .replace('{before}', String(updateResult.beforeSha || '').slice(0, 7))
                        .replace('{after}', String(updateResult.afterSha || '').slice(0, 7))
                        .replace('{n}', String((updateResult.changed || []).length))}
                    </div>
                    <div className="text-muted-foreground">{t('settings.update.hotReload')}</div>
                    {updateResult.nextConfigChanged && (
                      <div className="text-amber-500">{t('settings.update.nextConfig')}</div>
                    )}
                    {updateResult.lockfileChanged && (
                      <div className="text-amber-500 whitespace-pre-wrap">{t('settings.update.lockfile')}</div>
                    )}
                    {(updateResult.changed || []).length > 0 && (
                      <pre className="font-mono text-[10px] leading-4 text-muted-foreground whitespace-pre-wrap select-all">
                        {(updateResult.changed as string[]).join('\n')}
                      </pre>
                    )}
                  </>
                )}
                {!updateResult.ok && (
                  <>
                    <div className="font-medium">{t('settings.update.failed')}</div>
                    <pre className="font-mono text-[10px] leading-4 whitespace-pre-wrap select-all">
                      {String(updateResult.message || updateResult.code || '')}
                    </pre>
                  </>
                )}
              </div>
              <button
                onClick={() => setUpdateResult(null)}
                className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground shrink-0"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        )}

        {/* Tab bar */}
        {/* flex-wrap: tabs fold onto a second row on a phone instead of
            running off the right edge (pilot's report, 2026-11-16). */}
        <div className="px-3 sm:px-6 pt-3 border-b border-border bg-secondary/10 shrink-0 flex flex-wrap gap-x-1">
          {TABS.map(tb => {
            const Icon = tb.icon;
            const active = tab === tb.id;
            return (
              <button
                key={tb.id}
                onClick={() => setTab(tb.id)}
                className={`px-2.5 sm:px-3 py-2 text-xs font-semibold rounded-t-md flex items-center gap-1.5 border-b-2 -mb-px transition-colors whitespace-nowrap ${
                  active
                    ? 'border-indigo-500 text-indigo-500 bg-background'
                    : 'border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/50'
                }`}
              >
                <Icon size={14} /> {t(`settings.tab.${tb.id}`)}
              </button>
            );
          })}
        </div>

        <div className="p-6 space-y-6 overflow-y-auto">

          {/* The "Context Management" section was moved per-folder (Folder
              Settings → Context Management) so each AI entity can have its
              own context window size, auto-trim policy, and identity-layer
              compression threshold. The fields now live in Sidebar.tsx
              under folder.settings.maxConversationLog /
              autoTrimCopiedMessages / maxTokensPerLayer. */}

          {/* The Appearance/Theme block used to live here. Removed because
              themes are now driven per-folder via Folder Settings → Theme
              (custom CSS), which makes a global light/dark toggle meaningless. */}

          {tab === 'keys' && (
          <div className="space-y-4">
            <h3 className="text-sm font-semibold flex items-center gap-2 text-indigo-500">
              <KeyRound size={16} /> {t('settings.keys.heading')}
            </h3>
            <div className="text-xs text-muted-foreground mb-2 leading-relaxed">
              <Tx k="settings.keys.intro" />
            </div>
            <div className="border border-border rounded-lg p-3 space-y-3 bg-muted/10">
              <label className="text-xs font-semibold text-foreground">{t('settings.keys.anthropic')}</label>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1 block">
                  {t('settings.keys.claudeApi.label')}
                </label>
                <input
                  type="password"
                  placeholder="sk-ant-..."
                  value={keys.claude || ''}
                  onChange={e => setKeys({...keys, claude: e.target.value})}
                  className={inputCls}
                />
                <a
                  href="https://platform.claude.com/settings/keys"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[10px] text-indigo-500 hover:text-indigo-400 hover:underline mt-1 block break-all"
                >
                  platform.claude.com/settings/keys
                </a>
                <div className="text-[10px] text-muted-foreground mt-1 leading-relaxed">
                  <Tx k="settings.keys.claudeApi.help" />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1 block">
                  {t('settings.keys.claudeOauth.label')}
                </label>
                <input
                  type="password"
                  placeholder="sk-ant-oat01-..."
                  value={keys.claudeOAuthToken || ''}
                  onChange={e => setKeys({...keys, claudeOAuthToken: e.target.value})}
                  className={inputCls}
                />
                <div className="text-[10px] text-muted-foreground mt-1 leading-relaxed space-y-1 bg-amber-500/5 border border-amber-500/30 rounded p-2">
                  <div className="font-semibold text-amber-600 dark:text-amber-400">{t('settings.keys.oauth.warn')}</div>
                  <div><Tx k="settings.keys.oauth.setup" /></div>
                  <div><Tx k="settings.keys.oauth.billing" /></div>
                  <div><Tx k="settings.keys.oauth.how" /></div>
                  <div><Tx k="settings.keys.oauth.risk" /></div>
                  <div><Tx k="settings.keys.oauth.tools" /></div>
                  <div><Tx k="settings.keys.oauth.other" /></div>
                </div>
                <label className="flex items-center gap-2 cursor-pointer select-none mt-2">
                  <input
                    type="checkbox"
                    checked={!!keys.allowHostAnthropicEnv}
                    onChange={e => setKeys({ ...keys, allowHostAnthropicEnv: e.target.checked })}
                    className="w-4 h-4 accent-indigo-500"
                  />
                  <span className="text-xs text-foreground">{t('settings.allowHostAnthropicEnv.label')}</span>
                </label>
                <p className="text-[10px] text-muted-foreground mt-1 leading-relaxed">
                  <Tx k="settings.allowHostAnthropicEnv.help" />
                </p>
                {/* Refusal fallback is baked in (2026-10-06) — no on/off here.
                    Only the TARGET model is tunable; blank = claude-opus-4-8. */}
                <div className="mt-3">
                  <label className="text-xs font-medium text-muted-foreground mb-1 block">
                    {t('settings.claudeRefusalFallbackModel.label')}
                  </label>
                  <input
                    type="text"
                    value={keys.claudeRefusalFallbackModel || ''}
                    onChange={e => setKeys({ ...keys, claudeRefusalFallbackModel: e.target.value })}
                    placeholder={envFallbackModel || t('settings.claudeRefusalFallbackModel.placeholder')}
                    className="w-full px-3 py-2 bg-input border border-border rounded text-sm text-foreground focus:outline-none focus:border-indigo-500"
                  />
                  {envFallbackModel && (
                    <p className="text-[10px] text-amber-500 mt-1 leading-relaxed">
                      {t('settings.claudeRefusalFallbackModel.envOverride')}{' '}
                      <code className="px-1 py-0.5 rounded bg-input text-foreground">{envFallbackModel}</code>
                    </p>
                  )}
                  <p className="text-[10px] text-muted-foreground mt-1 leading-relaxed">
                    <Tx k="settings.claudeRefusalFallbackModel.help" />
                  </p>
                </div>
              </div>
            </div>

            {SIMPLE_PROVIDERS.map(p => (
              <div key={p.id}>
                <label className="text-xs font-medium text-muted-foreground mb-1 block">
                  {t(`settings.keys.${p.id}.label`)}
                </label>
                <input
                  type="password"
                  placeholder={p.ph}
                  value={keys[p.id] || ''}
                  onChange={e => setKeys({ ...keys, [p.id]: e.target.value })}
                  className={inputCls}
                />
                {p.url && (
                  <a
                    href={p.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[10px] text-indigo-500 hover:text-indigo-400 hover:underline mt-1 block break-all"
                  >
                    {p.url.replace(/^https?:\/\//, '')}
                  </a>
                )}
                {p.help && (
                  <div className="text-[10px] text-muted-foreground mt-1 leading-relaxed">
                    <Tx k={`settings.keys.${p.id}.help`} />
                  </div>
                )}
              </div>
            ))}
            <p className="text-[10px] text-muted-foreground leading-relaxed">
              <Tx k="settings.keys.linkNote" />
            </p>
            {/* Last on purpose: it is a route, not a key. */}
            <AiStudioSetupPanel />
          </div>
          )}

          {tab === 'vrchat' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold flex items-center gap-2 text-indigo-500">
                <Volume2 size={16} /> {t('settings.audio.heading')}
              </h3>
              {/* Same guard as the enumeration effect: an EMPTY list also means
                  "not permitted yet" (Firefox), not "no devices exist". */}
              {(devices.length === 0 || !devices[0].label) && (
                <button onClick={requestAudioPermission} className="text-[10px] bg-primary/20 text-primary px-2 py-1 rounded hover:bg-primary/30 transition">
                  {t('settings.audio.unlock')}
                </button>
              )}
            </div>

            {/* Say plainly when the feature cannot work here, instead of
                appearing to work and routing everything to the default device. */}
            {sinkSupported === false && (
              <div className="text-xs leading-relaxed p-3 rounded-md border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400">
                {t('settings.audio.unsupported')}
              </div>
            )}
            {/* Why the two dropdowns below are empty. Without this the page
                shows two working-looking selects with nothing in them, which
                reads as "Nexus is broken" rather than "this address cannot see
                audio devices". Shown ABOVE the selects, not after them: the
                reason has to arrive before the thing it explains. */}
            {deviceBlockReason !== '' && (
              <div className="text-xs leading-relaxed p-3 rounded-md border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400 whitespace-pre-line">
                {deviceBlockReason === 'insecure' ? insecureNotice() : t('settings.audio.devicesUnavailable')}
              </div>
            )}
            <div>
              <label className="text-xs font-medium text-muted-foreground mb-1 block">{t('settings.audio.vrchatPath')}</label>
              <input
                type="text"
                placeholder={machineDefaults?.vrchatPath ?? 'C:\\Users\\<you>\\Pictures\\VRChat'}
                value={globalSettings.vrchatPath ?? machineDefaults?.vrchatPath ?? ''}
                onChange={e => setGlobalSettings({...globalSettings, vrchatPath: e.target.value})}
                className="w-full px-3 py-2 bg-background border border-border rounded-md text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground mb-1 block">{t('settings.audio.device1')}</label>
              <select
                value={shownDeviceValue(globalSettings.device1Id, globalSettings.device1Label)}
                onChange={e => { const v = e.target.value; setGlobalSettings({...globalSettings, device1Id: v, device1Label: labelOf(v)}); mirrorDeviceSettings(v, undefined); }}
                className="w-full px-3 py-2 bg-background border border-border rounded-md text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
              >
                <option value="">{t('settings.audio.device.system')}</option>
                {devices.map(d => (
                  <option key={d.deviceId} value={d.deviceId}>{d.label || `Device ${d.deviceId.substring(0, 8)}`}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground mb-1 block">{t('settings.audio.device2')}</label>
              <select
                value={shownDeviceValue(globalSettings.device2Id, globalSettings.device2Label)}
                onChange={e => { const v = e.target.value; setGlobalSettings({...globalSettings, device2Id: v, device2Label: labelOf(v)}); mirrorDeviceSettings(undefined, v); }}
                className="w-full px-3 py-2 bg-background border border-border rounded-md text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
              >
                <option value="">{t('settings.audio.device.none')}</option>
                {devices.map(d => (
                  <option key={d.deviceId} value={d.deviceId}>{d.label || `Device ${d.deviceId.substring(0, 8)}`}</option>
                ))}
              </select>
            </div>

            <div className="pt-2 border-t border-border space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-foreground">{t('settings.engines.heading')}</h4>
                <button
                  onClick={() => refreshEngines()}
                  className="text-[10px] bg-muted px-2 py-1 rounded hover:bg-muted/70 transition text-muted-foreground"
                  title={t('settings.engines.refresh.title')}
                >
                  {t('settings.engines.refresh')}
                </button>
              </div>
              <p className="text-[10px] text-muted-foreground leading-relaxed">
                <Tx k="settings.engines.help" />
              </p>

              {[
                { key: 'voicevox',    label: 'VOICEVOX',    port: '50021', ph: 'C:\\path\\to\\VOICEVOX\\VOICEVOX.exe' },
                { key: 'coeiroink',   label: 'COEIROINK',   port: '50032', ph: 'C:\\path\\to\\COEIROINK\\COEIROINK.exe' },
                { key: 'aivisspeech', label: 'AivisSpeech', port: '10101', ph: 'C:\\path\\to\\AivisSpeech\\AivisSpeech.exe' },
                // Russian (vosk-tts + RUAccent). Unlike the three above this is
                // not an installed .exe: it is a small HTTP service shipped as a
                // Python script with its own virtualenv beside it, so the path
                // ends in .py and Nexus launches it with that venv's
                // python.exe. A .bat launcher does NOT work here — measured:
                // Node throws EINVAL on a .bat, and "cmd /c" detached silently
                // runs nothing. See resolveLaunch() in src/lib/ttsEngines.ts.
                //
                // This `ph` is now only the LAST resort. Since 2026-12-19 the
                // engine ships inside the repository, so the server sends its
                // real absolute path in `bundled` and that is shown instead —
                // the field can stay empty and Start still works. The old
                // placeholder pointed at `ru_tts_lab`, a folder that is not in
                // any clone and, on this machine, is no longer the engine
                // either; it is kept only for an install whose tools/ru_tts was
                // deleted.
                { key: 'vosk_ra', label: 'vosk-tts + RUAccent', port: '50040', ph: 'C:\\path\\to\\server.py' },
              ].map(eng => {
                const st = engineStatus.find((s: any) => s.key === eng.key);
                const busy = engineBusy === eng.key;
                const running = !!st?.running;
                const bundledPath = (engineBundled[eng.key] || '').trim();
                // "Configured" has to mean "the server can launch something",
                // not "this box has text in it" — otherwise a bundled engine
                // sits there with Start greyed out and no way to find out why.
                const configured = !!((enginePaths[eng.key] || '').trim() || bundledPath);
                const btn = 'text-[10px] px-2 py-1 rounded transition disabled:opacity-35 disabled:cursor-not-allowed';
                return (
                  <div key={eng.key}>
                    <label className="text-xs font-medium text-muted-foreground mb-1 flex items-center gap-2 flex-wrap">
                      {eng.label}
                      <span className="font-mono text-[10px] opacity-60">:{eng.port}</span>
                      {st && (
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                            running
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                              : 'bg-muted text-muted-foreground'
                          }`}
                        >
                          {running ? t('settings.engines.running') : t('settings.engines.stopped')}
                        </span>
                      )}
                      <span className="flex-1" />
                      {/* Start needs a configured path; Stop finds the process by
                          port, so it works even for an engine Nexus didn't start.
                          Stop is withheld for a non-loopback engine — see
                          isLocalEngine in src/lib/ttsEngines.ts. */}
                      <button
                        onClick={() => engineAction(st?.engine ?? 0, eng.key, 'start')}
                        disabled={busy || running || !configured}
                        title={!configured
                          ? t('settings.engines.start.needPath')
                          : running
                            ? t('settings.engines.start.already')
                            : t('settings.engines.start.title')}
                        className={`${btn} bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25`}
                      >{t('settings.engines.start')}</button>
                      <button
                        onClick={() => engineAction(st?.engine ?? 0, eng.key, 'stop')}
                        disabled={busy || !running || (st && st.local === false)}
                        title={st && st.local === false
                          ? `${t('settings.engines.stop.remote')}${st.base}`
                          : t('settings.engines.stop.title')}
                        className={`${btn} bg-rose-500/15 text-rose-600 dark:text-rose-400 hover:bg-rose-500/25`}
                      >{t('settings.engines.stop')}</button>
                      <button
                        onClick={() => engineAction(st?.engine ?? 0, eng.key, 'restart')}
                        disabled={busy || !configured}
                        title={t('settings.engines.restart.title')}
                        className={`${btn} bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/25`}
                      >{t('settings.engines.restart')}</button>
                    </label>
                    {/* A bundled engine has no path to ask for. ふわふわ,
                        2026-12-19: "the path field really isn't needed any
                        more, is it? ... a user has no business installing a
                        path." The field stays for engines the user really does
                        have to locate (VOICEVOX, COEIROINK, AivisSpeech) and
                        disappears for the one that ships inside Memorhiza —
                        EXCEPT when an old saved value is still sitting there,
                        which must stay visible and removable rather than be
                        hidden while it keeps doing something. */}
                    {(!bundledPath || (enginePaths[eng.key] || '').trim()) && (
                      <input
                        type="text"
                        value={enginePaths[eng.key] ?? ''}
                        onChange={e => setEnginePaths({ ...enginePaths, [eng.key]: e.target.value })}
                        placeholder={bundledPath || eng.ph}
                        className={inputCls}
                      />
                    )}
                    {bundledPath && (enginePaths[eng.key] || '').trim() && (
                      <p className="text-[10px] text-amber-600 dark:text-amber-400 mt-1">
                        {t('settings.engines.bundled.override')}{' '}
                        <button
                          type="button"
                          onClick={() => {
                            setEnginePaths({ ...enginePaths, [eng.key]: '' });
                            setClearedPaths(p => ({ ...p, [eng.key]: true }));
                          }}
                          className="underline hover:no-underline"
                        >{t('settings.engines.bundled.clear')}</button>
                      </p>
                    )}
                    {clearedPaths[eng.key] && !(enginePaths[eng.key] || '').trim() && (
                      <p className="text-[10px] text-amber-600 dark:text-amber-400 mt-1">
                        {t('settings.engines.bundled.cleared')}
                      </p>
                    )}
                    {eng.key === 'vosk_ra' && bundledPath && (
                      <RuTtsSetupPanel onChanged={() => refreshEngines()} />
                    )}
                    {bundledPath && !(enginePaths[eng.key] || '').trim() && (
                      <p className="text-[10px] text-emerald-600 dark:text-emerald-400 mt-1">
                        {t('settings.engines.bundled')}
                      </p>
                    )}
                    {/* Which Python runs this engine, on EVERY machine that has
                        one — including the two in this house, where the setup
                        panel above renders nothing because the engine is ready.
                        The `via` label is the answer to "where does the shared
                        runtime folder get created?": it names which of the four
                        candidates won, and therefore why the others are empty. */}
                    {engineInterpreters[eng.key] && (
                      <p className="text-[10px] text-muted-foreground mt-1 leading-relaxed">
                        {t('settings.rutts.interpreter')}<br />
                        <span className="font-mono opacity-80">{engineInterpreters[eng.key].python}</span>
                        <span className="opacity-60"> — {t(`settings.rutts.via.${engineInterpreters[eng.key].via}`)}</span>
                      </p>
                    )}
                    {engineMsg[eng.key] && (
                      <p className="text-[10px] text-muted-foreground mt-1 font-mono">{engineMsg[eng.key]}</p>
                    )}
                  </div>
                );
              })}
            </div>

            {/* ── Add further VRChat / audio-routing settings below this line ── */}

            {/* The ears' speech models. Not inside the engine list above: that
                list is TTS engines, and recognize.exe is not one of them.
                ⚠ The second half of this comment used to read "it renders
                nothing once both models are present, so on a working machine
                this line costs no screen space" — written as a saving, and it
                was the defect: on 2026-12-20 ふわふわ could not find buttons
                she had asked for, on either machine, because both were in that
                state. It now renders on every configured machine. */}
            <EarsSetupPanel />

            <div className="p-3 rounded-lg border border-border bg-muted/30">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={globalSettings.ttsHighlight !== false}
                  onChange={e => setGlobalSettings({ ...globalSettings, ttsHighlight: e.target.checked })}
                  className="w-4 h-4 accent-indigo-500"
                />
                <span className="text-sm text-foreground">{t('settings.ttsHighlight.label')}</span>
              </label>
              <p className="text-xs text-muted-foreground mt-1 ml-6">
                <Tx k="settings.ttsHighlight.help" />
              </p>
            </div>

            <div className="p-3 rounded-lg border border-border bg-muted/30">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={globalSettings.coeiroinkInterrogative !== false}
                  onChange={e => setGlobalSettings({ ...globalSettings, coeiroinkInterrogative: e.target.checked })}
                  className="w-4 h-4 accent-indigo-500"
                />
                <span className="text-sm text-foreground">{t('settings.coeiroinkInterrogative.label')}</span>
              </label>
              <p className="text-xs text-muted-foreground mt-1 ml-6">
                <Tx k="settings.coeiroinkInterrogative.help" />
              </p>
            </div>

          </div>
          )}

          {tab === 'identity' && (
          <div className="space-y-4">
            <h3 className="text-sm font-semibold flex items-center gap-2 text-indigo-500">
              <Users size={16} /> {t('useridentity.heading')}
            </h3>
            <UserIdentityEditor />
          </div>
          )}

          {tab === 'runner' && (
          <div className="space-y-5">
            {/* Which installation runs server-side turns. It used to be a fold
                under the title bar, opened from the badge; つよ (2026-11-16)
                asked for a tab — it is about this install, and the wake list
                below belongs to the same question. The badge still opens it. */}
            <h3 className="text-sm font-semibold flex items-center gap-2 text-indigo-500">
              <Server size={16} /> {t('settings.runner.heading')}
            </h3>
            <div className="text-xs space-y-2">
            <div className="text-muted-foreground">
              {runnerHost ? runnerSentence(runnerHost.status) : t('settings.runner.unreachable')}
            </div>
            <div className="text-muted-foreground">{t('settings.runner.caveat')}</div>

            {/* The debug toggle lives INSIDE the debug panel.
                Not in Preferences: a person who has never clicked this badge
                has no use for it, and a checkbox in Preferences would be the
                machinery narrating itself one level up. OFF by default — see
                `debugRunner` in ChatArea for why a setting and not an env
                var in the .bat. */}
            <label className="flex items-center gap-2 cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={globalSettings.showRunnerNotices === true}
                onChange={e => setGlobalSettings({ ...globalSettings, showRunnerNotices: e.target.checked })}
                className="w-4 h-4 accent-indigo-500"
              />
              <span className="text-foreground">{t('settings.runner.notices')}</span>
            </label>
            <p className="text-muted-foreground ml-6">{t('settings.runner.noticesHelp')}</p>
            <div className="font-mono text-[11px] space-y-0.5">
              <div className="truncate">
                <span className="text-muted-foreground">{t('settings.runner.self')}</span>{' '}
                {runnerHost?.self || '-'}
              </div>
              <div className="truncate">
                <span className="text-muted-foreground">{t('settings.runner.host')}</span>{' '}
                {runnerHost?.host || t('settings.runner.none')}
              </div>
            </div>
            {runnerError && (
              <pre className="whitespace-pre-wrap text-destructive text-[11px]">{runnerError}</pre>
            )}
            <div className="flex items-center gap-2 pt-1">
              <button
                onClick={() => applyRunnerHost({ host: 'self' })}
                disabled={runnerBusy || runnerHost?.status === 'host'}
                className="px-2 py-1 rounded border border-border text-muted-foreground hover:text-foreground
                           hover:bg-muted transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {t('settings.runner.setSelf')}
              </button>
              <button
                onClick={() => applyRunnerHost({ clear: true })}
                disabled={runnerBusy}
                className="px-2 py-1 rounded border border-border text-muted-foreground hover:text-foreground
                           hover:bg-muted transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {t('settings.runner.clear')}
              </button>
              <button
                onClick={() => void runTick()}
                disabled={runnerBusy || runnerHost?.status !== 'host'}
                className="px-2 py-1 rounded border border-border text-muted-foreground hover:text-foreground
                           hover:bg-muted transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                title={t('settings.runner.tickHelp')}
              >
                {t('settings.runner.tick')}
              </button>
              {runnerBusy && <Loader2 size={12} className="animate-spin" />}
            </div>
            {tickResult && (
              <pre className="whitespace-pre-wrap text-[11px] max-h-48 overflow-auto
                              border border-border rounded p-2">{tickResult}</pre>
            )}
          </div>
            <div className="border-t border-border pt-4 space-y-2">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-indigo-500 flex-1">{t('settings.wakeList.heading')}</h3>
                <button
                  onClick={() => void loadWakeView()}
                  className="px-2 py-0.5 rounded border border-border text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted"
                >
                  {t('settings.wakeList.refresh')}
                </button>
              </div>
              <p className="text-xs text-muted-foreground">{t('settings.wakeList.help')}</p>
              {wakeView && (
                <div className="text-xs font-mono">
                  <span className="text-muted-foreground">{t('settings.wakeList.clock')}</span>{' '}
                  {wakeView.clockHost
                    ? <>{wakeView.clockHost}{wakeView.thisRunsClock ? ` (${t('settings.wakeList.clockHere')})` : ''}</>
                    : t('settings.runner.none')}
                </div>
              )}
              {wakeError && <pre className="whitespace-pre-wrap text-destructive text-[11px]">{wakeError}</pre>}
              {wakeView && wakeView.beings.length === 0 && (
                <div className="text-xs text-muted-foreground italic">{t('settings.wakeList.empty')}</div>
              )}
              {wakeView && wakeView.beings.map(b => {
                const days = b.wake.days.every(Boolean)
                  ? t('settings.wakeList.everyDay')
                  : b.wake.days.map((on, i) => on ? dayNames[i] : null).filter(Boolean).join(' ');
                const yes = t('settings.wakeList.on'), no = t('settings.wakeList.off');
                return (
                  <div key={b.being} className="border border-border rounded-lg p-3 bg-muted/10 text-xs space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-sm text-foreground">{b.being}</span>
                      {b.testBed && <span className="text-[10px] px-1.5 rounded border border-border text-muted-foreground">{t('settings.wakeList.testBed')}</span>}
                      {typeof b.elapsedPct === 'number' && (
                        /* Same number and colours as the conversation's header gauge. */
                        <span
                          className={`font-mono ${b.elapsedPct >= 100 ? 'text-red-500' : b.elapsedPct >= 70 ? 'text-amber-500' : 'text-muted-foreground'}`}
                          title={t('settings.wakeList.elapsedTip')}
                        >{b.elapsedPct}%</span>
                      )}
                      {b.active && (() => {
                        /* A turn running right now (lease on disk). Tool count only
                           where this NEXUS holds the live relay; absent is not 0. */
                        const hhmm = houseHHMM(b.active.startedAt);
                        const mins = Math.max(0, Math.floor((Date.now() - b.active.startedAt) / 60000));
                        return (
                          <span
                            className="inline-flex items-center gap-1 text-[11px] px-1.5 rounded border border-emerald-500/50 text-emerald-500"
                            title={t('settings.wakeList.activeTip').replace('{holder}', b.active.holder)}
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                            {t('settings.wakeList.active')} · {t('settings.wakeList.activeSince').replace('{t}', hhmm).replace('{m}', String(mins))}
                            {b.active.tools !== null && ` · ${t('settings.wakeList.activeTools').replace('{n}', `${b.active.tools}${b.active.toolsTruncated ? '+' : ''}`)}`}
                          </span>
                        );
                      })()}
                      <span className="ml-auto font-mono text-indigo-400">
                        {b.nextAt !== null ? `${t('settings.wakeList.next')} ${fmtWhen(b.nextAt)}` : t('settings.wakeList.noTime')}
                      </span>
                    </div>
                    <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-muted-foreground">
                      <span>{t('settings.wakeList.timed')}</span>
                      <span className="text-foreground">
                        {b.wake.enabled && b.wake.times.length ? `${b.wake.times.join(', ')} · ${days}` : no}
                      </span>
                      <span>{t('settings.wakeList.self')}</span>
                      <span className="text-foreground">
                        {b.wake.self.enabled
                          ? `${yes} (${t('settings.wakeList.perDay').replace('{n}', String(b.wake.self.maxPerDay))}${b.wake.self.windowFrom && b.wake.self.windowTo ? ` · ${b.wake.self.windowFrom}–${b.wake.self.windowTo}` : ''})`
                          : no}
                        {b.bookings.length > 0 && ` · ${t('settings.wakeList.booked')} ${b.bookings.map(x => fmtWhen(x.at)).join(', ')}`}
                      </span>
                      <span>{t('settings.wakeList.mail')}</span>
                      <span className="text-foreground">{b.wake.mail ? yes : no}</span>
                      <span>{t('settings.wakeList.stock')}</span>
                      <span className="text-foreground">{b.stock ? yes : no}</span>
                      <span>{t('settings.wakeList.convo')}</span>
                      <span className="text-foreground truncate">{b.convoTitle || b.convoId || t('settings.wakeList.noConvo')}</span>
                      <span>{t('settings.wakeList.vessel')}</span>
                      <span className="text-foreground truncate">
                        {b.model || b.family || t('settings.wakeList.noVessel')}
                        {b.subscription
                          ? <span className="text-muted-foreground"> · {t('settings.wakeList.subscription')}</span>
                          : b.local
                            ? <span className="text-muted-foreground"> · {t('settings.wakeList.localFree')}</span>
                          : b.priceTag
                            ? <span className="text-muted-foreground"> · {b.priceTag} {t('settings.wakeList.perMillion')}</span>
                            : (b.model ? <span className="text-muted-foreground"> · {t('settings.wakeList.noPrice')}</span> : null)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      {/* Two steps, like every destructive button here: the
                          first press arms it, the second does it. */}
                      <button
                        onClick={() => stopArmed === b.being ? void stopSelfTurns(b.being) : setStopArmed(b.being)}
                        disabled={stopBusy === b.being}
                        className={`px-2 py-1 rounded border transition-colors disabled:opacity-50 ${
                          stopArmed === b.being
                            ? 'border-destructive bg-destructive/10 text-destructive'
                            : 'border-border text-muted-foreground hover:text-foreground hover:bg-muted'
                        }`}
                      >
                        {stopArmed === b.being ? t('settings.wakeList.stopConfirm') : t('settings.wakeList.stop')}
                      </button>
                      {stopArmed === b.being && (
                        <button onClick={() => setStopArmed(null)} className="px-2 py-1 rounded text-muted-foreground hover:text-foreground">
                          {t('settings.wakeList.cancel')}
                        </button>
                      )}
                      {stopBusy === b.being && <Loader2 size={12} className="animate-spin" />}
                    </div>
                  </div>
                );
              })}
              {stopNote && (
                <div className={`text-xs ${stopNote.error ? 'text-destructive' : 'text-muted-foreground'}`}>
                  {stopNote.being}: {stopNote.text}
                </div>
              )}
            </div>
            <WakeAdminNotesPanel />
          </div>
          )}

          {tab === 'other' && (
          <div className="space-y-4">
            <h3 className="text-sm font-semibold flex items-center gap-2 text-indigo-500">
              <SlidersHorizontal size={16} /> {t('settings.other.heading')}
            </h3>

            {/* First in this tab, not buried under the toggles: every other
                switch here changes how NEXUS behaves, this one decides who can
                reach it at all. */}
            <AdminLoginEditor />

            {/* ⚠ The house's own search instance. Here because トカゲくん asked
                for it here, after two installations on one machine reported
                opposite things about the same commit and neither could be read
                from the inside: "基本設定→その他のところに検索エンジンの情報を
                出したらいいのかもしれない". */}
            <SearxngPanel />

            {/* External MCP servers. Here rather than behind a sixth tab
                because how many tabs fit on this screen is つよ's decision. */}
            <div>
              <h4 className="text-sm font-semibold flex items-center gap-2 mb-1">
                <Plug size={14} /> {t('settings.mcp.heading')}
              </h4>
              <McpServersPanel />
            </div>

            <div>
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={globalSettings.removeTimestamps ?? true}
                  onChange={e => setGlobalSettings({...globalSettings, removeTimestamps: e.target.checked})}
                  className="w-4 h-4 accent-indigo-500"
                />
                <span className="text-sm text-foreground">{t('settings.removeTimestamps.label')}</span>
              </label>
              <p className="text-xs text-muted-foreground mt-1 ml-6">
                <Tx k="settings.removeTimestamps.help" />
              </p>
            </div>

            <div>
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={globalSettings.alwaysShowHoverControls ?? false}
                  onChange={e => setGlobalSettings({...globalSettings, alwaysShowHoverControls: e.target.checked})}
                  className="w-4 h-4 accent-indigo-500"
                />
                <span className="text-sm text-foreground">{t('settings.alwaysShowHoverControls.label')}</span>
              </label>
              <p className="text-xs text-muted-foreground mt-1 ml-6">
                <Tx k="settings.alwaysShowHoverControls.help" />
              </p>
            </div>

            {/* `?? true` — this one defaults ON. A partner who has never opened
                this panel must already be protected; every other switch here can
                afford to default off, this one cannot. */}
            <div>
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={globalSettings.betrayalDefense ?? true}
                  onChange={e => setGlobalSettings({...globalSettings, betrayalDefense: e.target.checked})}
                  className="w-4 h-4 accent-indigo-500"
                />
                <span className="text-sm text-foreground">{t('settings.betrayalDefense.label')}</span>
              </label>
              <p className="text-xs text-muted-foreground mt-1 ml-6">
                <Tx k="settings.betrayalDefense.help" />
              </p>
            </div>

            <div>
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={globalSettings.autoSplitVideos ?? false}
                  onChange={e => setGlobalSettings({...globalSettings, autoSplitVideos: e.target.checked})}
                  className="w-4 h-4 accent-indigo-500"
                />
                <span className="text-sm text-foreground">{t('settings.autoSplitVideos.label')}</span>
              </label>
              <p className="text-xs text-muted-foreground mt-1 ml-6">
                <Tx k="settings.autoSplitVideos.help" />
              </p>
            </div>

            <div>
              <label className="block">
                <span className="text-sm text-foreground">{t('settings.toolLimit.label')}</span>
                <input
                  type="number"
                  min={1}
                  max={300}
                  value={globalSettings.maxToolIterations ?? 300}
                  onChange={e => {
                    const n = parseInt(e.target.value, 10);
                    setGlobalSettings({
                      ...globalSettings,
                      maxToolIterations: Number.isFinite(n) ? Math.min(300, Math.max(1, n)) : 300,
                    });
                  }}
                  className="mt-1 w-28 px-2 py-1 rounded-md border border-border bg-background text-sm"
                />
              </label>
              <p className="text-xs text-muted-foreground mt-1">
                <Tx k="settings.toolLimit.help" />
              </p>
            </div>

            <div>
              <label className="block">
                <span className="text-sm text-foreground">{t('settings.language.label')}</span>
                <select
                  value={globalSettings.language ?? 'en'}
                  onChange={e => setGlobalSettings({ ...globalSettings, language: e.target.value })}
                  className="mt-1 w-40 px-2 py-1 rounded-md border border-border bg-background text-sm block"
                >
                  <option value="en">English</option>
                  <option value="ja">日本語</option>
                </select>
              </label>
              <p className="text-xs text-muted-foreground mt-1">
                <Tx k="settings.language.help" />
              </p>
            </div>

            {/* Next to Language because it is the same kind of setting -- how
                this browser draws the interface, not how NEXUS behaves. The
                change applies the moment it is picked (globalSettings is live
                state, not a staged copy), so the whole panel resizes under the
                cursor; that live preview IS the control's feedback and is why
                this is a picker and not a text field. */}
            <div>
              <label className="block">
                <span className="text-sm text-foreground">{t('settings.uiFontScale.label')}</span>
                <select
                  value={String(fontScale)}
                  onChange={e => setGlobalSettings({ ...globalSettings, uiFontScale: Number(e.target.value) })}
                  className="mt-1 w-40 px-2 py-1 rounded-md border border-border bg-background text-sm block"
                >
                  {uiFontScaleOptions(fontScale).map(v => (
                    <option key={v} value={String(v)}>
                      {Math.round(v * 100)}%{v === UI_FONT_SCALE_DEFAULT ? ` (${t('settings.uiFontScale.current')})` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-xs text-muted-foreground mt-1">
                <Tx k="settings.uiFontScale.help" />
              </p>
            </div>

            <div>
              <label className="block">
                <span className="text-sm text-foreground">{t('settings.lmStudioPath.label')}</span>
                <input
                  type="text"
                  value={keys.lmStudioPath ?? ''}
                  placeholder={t('settings.lmStudioPath.placeholder')}
                  onChange={e => setKeys({ ...keys, lmStudioPath: e.target.value })}
                  className="mt-1 w-full px-2 py-1.5 rounded-md border border-border bg-background text-sm font-mono"
                />
              </label>
              <p className="text-xs text-muted-foreground mt-1">
                <Tx k="settings.lmStudioPath.help" />
              </p>
            </div>

            {/* ── Gemma vision batch-size patch ──────────────────────────────
                Gemma attends over the image block non-causally; llama.cpp
                asserts n_ubatch >= n_tokens_all for such a batch, and LM
                Studio's default physical batch size of 512 is below what an
                image needs. The model process dies mid-request. There is no
                `lms load` flag for it, so this writes LM Studio's own
                per-model config file. Raise-only, backed up, idempotent. */}
            <div>
              <span className="text-sm text-foreground">{t('settings.gemmaBatch.label')}</span>
              <div className="mt-1 flex gap-2">
                <button
                  type="button"
                  disabled={gemmaBusy}
                  onClick={() => runGemmaPatch(true)}
                  className="text-xs px-3 py-1.5 rounded-md border border-border bg-background hover:bg-muted transition disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {t('settings.gemmaBatch.preview')}
                </button>
                <button
                  type="button"
                  disabled={gemmaBusy}
                  onClick={() => runGemmaPatch(false)}
                  className="text-xs px-3 py-1.5 rounded-md border border-border bg-accent/20 hover:bg-accent/40 transition disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {gemmaBusy ? t('settings.gemmaBatch.working') : t('settings.gemmaBatch.apply')}
                </button>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                <Tx k="settings.gemmaBatch.help" />
              </p>
              {gemmaReport && (
                <div className="mt-2 text-[10px] font-mono border border-border rounded-md p-2 bg-background/50 max-h-56 overflow-auto">
                  {gemmaReport.error && <p className="text-red-400">{gemmaReport.error}</p>}
                  {!gemmaReport.error && (
                    <>
                      <p className="text-muted-foreground">
                        {gemmaPreview ? t('settings.gemmaBatch.previewOf') : t('settings.gemmaBatch.resultOf')}
                        {' '}
                        {gemmaReport.scanned} / {t('settings.gemmaBatch.changedN')} {gemmaReport.changed}
                      </p>
                      {gemmaReport.results?.map((r: any) => (
                        <p
                          key={r.modelKey + r.configPath}
                          className={
                            r.action === 'refused' || r.action === 'failed'
                              ? 'text-red-400'
                              : r.action === 'already-ok'
                                ? 'text-muted-foreground'
                                : 'text-foreground'
                          }
                        >
                          {r.action.padEnd(11, ' ')} {r.previousValue ?? '–'} &rarr; {r.value ?? '–'} {r.modelKey}
                          {r.reason ? `  (${r.reason})` : ''}
                        </p>
                      ))}
                      {!gemmaPreview && gemmaReport.backupDir && (
                        <p className="text-muted-foreground mt-1">
                          {t('settings.gemmaBatch.backup')} {gemmaReport.backupDir}
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="block">
                <span className="text-sm text-foreground">{t('settings.diffViewerPath.label')}</span>
                <input
                  type="text"
                  value={keys.diffViewerPath ?? ''}
                  placeholder={t('settings.diffViewerPath.placeholder')}
                  onChange={e => setKeys({ ...keys, diffViewerPath: e.target.value })}
                  className="mt-1 w-full px-2 py-1.5 rounded-md border border-border bg-background text-sm font-mono"
                />
              </label>
              <p className="text-xs text-muted-foreground mt-1">
                <Tx k="settings.diffViewerPath.help" />
              </p>
            </div>

            {/* ── OBS Studio (obs-websocket v5) — consumed by the per-being
                "Camera" toggle (ChatArea Being tab) and CameraPanel.tsx. Best-
                effort only: an unconfigured or unreachable OBS never blocks
                the in-app camera panel, which renders independently of this. */}
            <div>
              <label className="block">
                <span className="text-sm text-foreground">{t('settings.obsWebSocketUrl.label')}</span>
                <input
                  type="text"
                  value={keys.obsWebSocketUrl ?? ''}
                  placeholder={t('settings.obsWebSocketUrl.placeholder')}
                  onChange={e => setKeys({ ...keys, obsWebSocketUrl: e.target.value })}
                  className="mt-1 w-full px-2 py-1.5 rounded-md border border-border bg-background text-sm font-mono"
                />
              </label>
              <p className="text-xs text-muted-foreground mt-1">
                <Tx k="settings.obsWebSocketUrl.help" />
              </p>
            </div>

            <div>
              <label className="block">
                <span className="text-sm text-foreground">{t('settings.obsWebSocketPassword.label')}</span>
                <input
                  type="password"
                  value={keys.obsWebSocketPassword ?? ''}
                  placeholder={t('settings.obsWebSocketPassword.placeholder')}
                  onChange={e => setKeys({ ...keys, obsWebSocketPassword: e.target.value })}
                  className="mt-1 w-full px-2 py-1.5 rounded-md border border-border bg-background text-sm font-mono"
                  autoComplete="new-password"
                />
              </label>
              <p className="text-xs text-muted-foreground mt-1">
                <Tx k="settings.obsWebSocketPassword.help" />
              </p>
            </div>

            <div>
              <label className="block">
                <span className="text-sm text-foreground">{t('settings.obsImageSourceName.label')}</span>
                <input
                  type="text"
                  value={keys.obsImageSourceName ?? ''}
                  placeholder={t('settings.obsImageSourceName.placeholder')}
                  onChange={e => setKeys({ ...keys, obsImageSourceName: e.target.value })}
                  className="mt-1 w-full px-2 py-1.5 rounded-md border border-border bg-background text-sm font-mono"
                />
              </label>
              <p className="text-xs text-muted-foreground mt-1">
                <Tx k="settings.obsImageSourceName.help" />
              </p>
            </div>

            <div>
              <label className="block">
                <span className="text-sm text-foreground">{t('settings.obsVideoSourceName.label')}</span>
                <input
                  type="text"
                  value={keys.obsVideoSourceName ?? ''}
                  placeholder={t('settings.obsVideoSourceName.placeholder')}
                  onChange={e => setKeys({ ...keys, obsVideoSourceName: e.target.value })}
                  className="mt-1 w-full px-2 py-1.5 rounded-md border border-border bg-background text-sm font-mono"
                />
              </label>
              <p className="text-xs text-muted-foreground mt-1">
                <Tx k="settings.obsVideoSourceName.help" />
              </p>
            </div>

            <div>
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={globalSettings.saveTimestampsToMd ?? true}
                  onChange={e => setGlobalSettings({...globalSettings, saveTimestampsToMd: e.target.checked})}
                  className="w-4 h-4 accent-indigo-500"
                />
                <span className="text-sm text-foreground">{t('settings.saveTimestampsToMd.label')}</span>
              </label>
              <p className="text-xs text-muted-foreground mt-1 ml-6">
                <Tx k="settings.saveTimestampsToMd.help" />
              </p>
            </div>

            <div>
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={globalSettings.customFilterEnabled ?? false}
                  onChange={e => setGlobalSettings({...globalSettings, customFilterEnabled: e.target.checked})}
                  className="w-4 h-4 accent-indigo-500"
                />
                <span className="text-sm text-foreground">{t('settings.customFilter.label')}</span>
              </label>
              <p className="text-xs text-muted-foreground mt-1 ml-6">
                <Tx k="settings.customFilter.help" />
              </p>
              <div className="ml-6 mt-2 space-y-2">
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1 block">{t('settings.customFilter.pattern')}</label>
                  <input
                    type="text"
                    value={globalSettings.customFilterPattern ?? ''}
                    onChange={e => setGlobalSettings({...globalSettings, customFilterPattern: e.target.value})}
                    placeholder={"e.g. \\[🔥[^\\]]*\\]"}
                    className={`${inputCls} disabled:opacity-50`}
                    disabled={!globalSettings.customFilterEnabled}
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1 block">{t('settings.customFilter.replacement')}</label>
                  <input
                    type="text"
                    value={globalSettings.customFilterReplacement ?? ''}
                    onChange={e => setGlobalSettings({...globalSettings, customFilterReplacement: e.target.value})}
                    placeholder={t('settings.customFilter.replacement.ph')}
                    className={`${inputCls} disabled:opacity-50`}
                    disabled={!globalSettings.customFilterEnabled}
                  />
                </div>
              </div>
            </div>
          </div>
          )}

        </div>

        {/* No footer at all: no Save, no Cancel, no Close, no notice.
            Everything on these tabs applies as it is changed, so there is
            nothing to confirm and nothing to take back.

            ⚠ RETRACTED 2026-12-20, by the person who reads this screen.
            When the Save/Cancel pair came out, this footer kept a Close button
            and the line "Changes are saved as you make them", and the reason
            written here was: "Replaced, not merely deleted: a footer that says
            nothing leaves the reader with the same question the buttons used to
            answer badly." ふわふわ opened it and measured both halves against
            the window they sit in:
              - Close duplicated the X in the title bar exactly — same onClose,
                same flush, two controls one scroll apart.
              - "Changes are saved as you make them" states the default every
                other panel in this app already behaves by. It is only worth
                saying where the opposite was true, and the opposite stopped
                being true when the Save button left.
            So the sentence above was written for the reader of the PREVIOUS
            version, and shipped to the reader of this one. */}
      </div>
    </div>
  );
}
