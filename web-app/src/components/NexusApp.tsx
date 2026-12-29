"use client";

import React, { useState, useEffect, useRef } from 'react';
import Sidebar from '@/components/Sidebar';
import ChatArea from '@/components/ChatArea';
import SettingsModal from '@/components/SettingsModal';
import StatsModal from '@/components/StatsModal';
import MailModal from '@/components/MailModal';
import { UserGuidePane, UserGuideModal } from '@/components/UserGuide';
import { v4 as uuidv4 } from 'uuid';
import { orderFolderConversations, buildDeepLink, folderOrderOf } from '@/lib/deepLink';
import type { DeepLink } from '@/lib/deepLink';
import { nextConversationTitle, newerNumberedSibling, pickLatestConversation } from '@/lib/convoNaming';
import { livingChangeOnRename, pastConversationRefusal } from '@/lib/livingConversation';
import { initialFolderSelection } from '@/lib/rootLanding';
import { resolveSoulGeneration, newerSiblingTitleInOrder, titleForGeneration } from '@/lib/soulGeneration';
import { confirmIfBusy } from '@/lib/unloadGuard';
import { loadBuildTag } from '@/lib/buildVersion';
import { resolveUiFontScale } from '@/lib/uiFontScale';
import { firstRunLanguage, hasStoredLanguage, browserLanguageCandidates } from '@/lib/firstRunLanguage';
import { needsSidebarOpener } from '@/lib/paneChrome';
import { beingVesselFamily } from '@/lib/beingVessel';
import { pickMirroredGlobalSettings, mirrorChanged } from '@/lib/serverGlobalSettings';
import type { MirroredGlobalSettings } from '@/lib/serverGlobalSettings';
import { useDevice } from '@/components/DeviceProvider';
import { Menu } from 'lucide-react';
// NexusApp itself renders the provider, so it sits ABOVE the context and must
// use the plain t(key, language) form. Every component below it uses useT().
import { LanguageProvider, t as translate } from '@/lib/i18n';

// ── Per-tab navigation state ────────────────────────────────────────────────
// Which folder/conversation a tab is viewing must be PER-TAB, not shared. Using
// localStorage made every tab fight over one value: opening entity Y in a second
// tab overwrote the shared "last folder", so when the first tab (e.g. with the
// System Prompt Updater open) reloaded, it jumped to entity Y and lost its work.
//
// sessionStorage is isolated per browser tab and survives reloads within that
// tab — exactly what we want. We still mirror to localStorage so a brand-new tab
// or a fresh browser launch (empty sessionStorage) lands on the last-used entity
// instead of the very first folder. Read prefers sessionStorage (this tab's own
// view) and only falls back to localStorage when this tab has no value yet.
function navGet(key: string): string | null {
  try {
    const s = sessionStorage.getItem(key);
    if (s !== null) return s;
    return localStorage.getItem(key);
  } catch { return null; }
}
function navSet(key: string, value: string) {
  try { sessionStorage.setItem(key, value); localStorage.setItem(key, value); } catch {}
}

// First-run language default. The judgement lives in lib/firstRunLanguage.ts
// so it can be tested without a machine in the locale being tested — the bug
// it fixes was found on an install nobody here can reproduce (Russian browser,
// Japanese OS), and was reported by its user, not by a test.
function detectSystemLanguage(): 'en' | 'ja' {
  return firstRunLanguage(browserLanguageCandidates());
}

export default function NexusApp({ deepLink = null }: { deepLink?: DeepLink | null }) {
  // A deep link must beat this tab's remembered folder/conversation, but only
  // for the first selection after load — afterwards the tab navigates normally.
  // Held in a ref (not state) so consuming it can't trigger a re-render race
  // with the selection effect that reads it.
  const pendingLinkRef = useRef<DeepLink | null>(deepLink);
  const [pendingScrollMessageId, setPendingScrollMessageId] = useState<string | null>(
    deepLink?.messageId || null
  );
  const [deepLinkError, setDeepLinkError] = useState<string | null>(null);

  const [conversations, setConversations] = useState<any[]>([]);
  // Tracks the initial /api/logs fetch so the sidebar can show a skeleton
  // placeholder instead of the "No history" empty-state during cold-start.
  // Flips to false on the first response (success or failure).
  const [conversationsLoading, setConversationsLoading] = useState(true);
  const [currentConvoId, setCurrentConvoId] = useState<string | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  // Mail and Statistics are about the house, not the open conversation, so they
  // live here — rendered once, reachable from the Sidebar even on the welcome
  // screen where no ChatArea exists. They used to sit in ChatArea's per-chat
  // header, which hid them whenever no being was open.
  const [isMailOpen, setIsMailOpen] = useState(false);
  const [isStatsOpen, setIsStatsOpen] = useState(false);
  const [mailUnread, setMailUnread] = useState(0);
  useEffect(() => {
    // One cheap read on mount so waiting mail shows in the Sidebar badge
    // without opening the window. Best-effort: a failure just leaves it hidden.
    let cancelled = false;
    fetch('/api/letters')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled && d) setMailUnread(d.unread || 0); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  // NOTE: the context-management keys (now maxConversationLog and
  // autoTrimCopiedMessages, plus maxTokensPerLayer) were moved out of
  // globalSettings into per-folder settings (Folder Settings → Context
  // Management). Old user_settings.json files that still carry them — including
  // the retired `maxRecommendedContext` — are loaded harmlessly: nothing reads
  // them from here anymore.
  const [globalSettings, setGlobalSettings] = useState<any>({
    userName: 'Anonymous',
    theme: 'dark',
  });
  // Gates the persist effect below until the load effect has run. Without it,
  // the first save writes the INITIAL state over the stored one (see the
  // persist effect's comment).
  const settingsLoadedRef = useRef(false);

  const [folders, setFolders] = useState<any[]>([]);
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);

  // ── Is a Claude OAuth token configured on THIS machine? ───────────────────
  // New conversations default to monthly-paid (OAuth) Claude, but the server
  // rejects an OAuth turn with no token outright (hard 400, no silent fallback
  // to the API key — by design). On a machine that only has an API key that
  // default would break every new conversation until the mode is switched by
  // hand, so the default follows what is actually configured here.
  //   null  → not known yet (fetch in flight) → treat as "OAuth", the stated
  //           default; the only cost of being wrong is one loud, actionable 400
  //   true  → OAuth default
  //   false → API-key default
  // The keys blob is NOT in globalSettings (that is localStorage); it only
  // exists server-side, hence the fetch. Only the boolean crosses the wire
  // boundary into component state — never the token itself.
  const [claudeOAuthAvailable, setClaudeOAuthAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/keys')
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled) setClaudeOAuthAvailable(!!(data?.claudeOAuthToken || '').trim());
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // Process-level switches the browser cannot read for itself. Currently one:
  // whether the Absolute Base Binding (and Layer 4) are still optional on this
  // install — see lib/baseBinding.ts. Absent/failed fetch → false → both are
  // treated as burned in, which is the normal case.
  //
  // RE-READ, NOT CACHED FOR THE LIFE OF THE TAB (fixed 2026-10-01, later the
  // same day). This used to be fetched once on mount with a `[]` dependency
  // list, and the old comment claimed being wrong here "can only mis-draw one
  // settings panel". That was only true in ONE direction. The other direction
  // is a lie the interface tells:
  //
  //   tab loaded against a server WITH the override  → it draws the real
  //   checkboxes; the server is then restarted WITHOUT it (RUN.bat instead of
  //   run-optional.bat, or a second instance on another port) → the same tab
  //   keeps drawing switches that the server now ignores. Untick "use
  //   summaries as Layer 4", send, and the index arrives anyway, with nothing
  //   anywhere saying why.
  //
  // Three triggers, all cheap (a few bytes from localhost): mount, returning
  // to the window, and the tab becoming visible again. Restarting a server
  // means leaving this window, so coming back re-reads the truth.
  //
  // RESIDUAL, named rather than papered over: a server restarted into the
  // other mode while this exact tab stays focused the whole time is still
  // wrong until something refocuses it. Closing that fully needs the turn
  // itself to report which mode it ran in, which is five separate stream sites
  // in the chat route — not done.
  const [bindingOptional, setBindingOptional] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const read = () => {
      fetch('/api/runtime-flags')
        .then((r) => r.json())
        .then((data) => { if (!cancelled) setBindingOptional(!!data?.bindingOptional); })
        .catch(() => { /* leave the last known value; a failed poll is not news */ });
    };
    read();
    const onVisible = () => { if (document.visibilityState === 'visible') read(); };
    window.addEventListener('focus', read);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', read);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // Load basic data
  useEffect(() => {
    const savedGlobal = localStorage.getItem('nexus_globalSettings');
    if (savedGlobal) {
      try {
        const parsed = JSON.parse(savedGlobal);
        // Presence of the KEY — not a truthy value — is what says this install
        // has already been through first-run. A saved `''` is an answer, and
        // re-deciding it would replace a choice with a guess on every load.
        if (!hasStoredLanguage(parsed)) parsed.language = detectSystemLanguage();
        setGlobalSettings(parsed);
      } catch (e) {
        // A corrupt blob is NOT "no settings" — it is settings we failed to
        // read. Say so, then leave the stored bytes alone: the save effect
        // below is gated on this ref, so a silent swallow here no longer
        // overwrites whatever is on disk with the initial state.
        console.warn('[settings] stored global settings are unreadable; keeping them untouched', e);
      }
    } else {
      // Nothing saved on this machine yet — detect once from the browser/OS.
      setGlobalSettings((prev: any) => ({ ...prev, language: detectSystemLanguage() }));
    }
    settingsLoadedRef.current = true;
    fetchFolders();
    fetchLogs();
    // Warm the build identifier once. Failure paths (import diagnostics) read
    // it synchronously from the module cache, so it has to be in flight before
    // the first thing can go wrong.
    loadBuildTag();
  }, []);

  // Persist global settings — but never before the load effect above has run.
  //
  // Effects fire in declaration order on mount, so this one used to run with
  // `globalSettings` still closed over the INITIAL state ({userName:'Anonymous',
  // theme:'dark'}) — which carries no `language` at all, and the wrong
  // `userName`. That write landed on top of the real stored settings. The
  // following re-render normally repaired it within milliseconds, which is why
  // it never showed up here: this house runs on a desktop that stays open.
  //
  // On a phone it does not repair. Chrome discards a backgrounded tab (measured
  // in this house: the "phone wakes to Welcome" cold-reload), and a tab killed
  // inside that window leaves the stripped settings as the only copy. The one
  // install that reported losing its language is phone-first.
  //
  // Same shape as the three earlier write-ordering bugs this house has already
  // paid for — a not-yet-loaded writer overwriting a loaded one. The ref is the
  // same fix as `loadFailedRef` in ChatArea.
  useEffect(() => {
    if (!settingsLoadedRef.current) return;
    localStorage.setItem('nexus_globalSettings', JSON.stringify(globalSettings));
  }, [globalSettings]);

  // ── Mirror the two server-read keys into user_settings.json ───────────────
  // localStorage is invisible to a server-side turn, and since the runner
  // migration EVERY turn is built outside the browser. `betrayalDefense` and
  // `maxToolIterations` were read off a file nobody wrote, so the defence was
  // on no matter what the box said. See lib/serverGlobalSettings.ts for the
  // measurement and for why `language` is deliberately NOT mirrored.
  //
  // Fires once after load (the ref starts null), which heals an install where
  // the box was already unticked long ago, and then only when the mirrored
  // subset actually changes — Preferences state moves on every keystroke in
  // the text fields, and none of those belong on disk.
  const mirrorRef = useRef<MirroredGlobalSettings | null>(null);
  useEffect(() => {
    if (!settingsLoadedRef.current) return;
    const next = pickMirroredGlobalSettings(globalSettings);
    if (mirrorRef.current && !mirrorChanged(mirrorRef.current, next)) return;
    mirrorRef.current = next;
    // No opinion to send: an install that never opened Preferences must not
    // overwrite a choice another device made.
    if (Object.keys(next).length === 0) return;
    fetch('/api/user', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    }).catch((e) => {
      // Loud, because the consequence is silent: the screen would keep showing
      // a choice the next turn does not honour.
      console.warn('[settings] could not mirror Preferences to the server', e);
    });
  }, [globalSettings]);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('being-activity');
    channel.onmessage = ({ data }) => {
      setFolders(prev => prev.map(f => f.name === data.name ? { ...f, inactive: data.inactive } : f));
    };
    return () => channel.close();
  }, []);

  const fetchFolders = async () => {
    try {
      const res = await fetch('/api/folders');
      if (res.ok) {
        const data = await res.json();
        setFolders(data);
        // A deep link names its folder, and that wins over this tab's saved one.
        const linked = pendingLinkRef.current
          ? data.find((f: any) => f.name === pendingLinkRef.current!.folderName)
          : null;
        if (pendingLinkRef.current && !linked) {
          setDeepLinkError(`No being named "${pendingLinkRef.current.folderName}".`);
          pendingLinkRef.current = null;
          setPendingScrollMessageId(null);
        }
        // A bare root URL selects nothing — the rule and its reasoning live in
        // lib/rootLanding.ts. Returning null leaves activeFolderId as it is,
        // which on a cold load is null (welcome pane) and on a later refetch
        // (folder created/renamed/deleted) means "don't move the reader".
        const pick = initialFolderSelection({
          arrivedViaDeepLink: !!deepLink,
          linkedFolderId: linked?.id ?? null,
          rememberedFolderId: navGet('nexus_lastFolderId'),
          folderIds: data.filter((f: any) => !f.inactive).map((f: any) => f.id),
        });
        if (pick) setActiveFolderId(pick);
      }
    } catch (e) { }
  };

  const fetchLogs = async () => {
    try {
      const res = await fetch('/api/logs');
      if (res.ok) {
        const data = await res.json();
        setConversations(data);
      }
    } catch (e) { }
    finally {
      // Flip the skeleton off in both success and failure paths so the
      // sidebar lands on either real data or the "No history" empty state.
      setConversationsLoading(false);
    }
  };

  useEffect(() => {
    if (activeFolderId) {
      navSet('nexus_lastFolderId', activeFolderId);

      const activeFolder = folders.find(f => f.id === activeFolderId);
      if (activeFolder) {
        // ── Deep link, consumed once ──────────────────────────────────────
        // Runs BEFORE the normal restore below, otherwise the saved
        // conversation would be selected first and the link would appear to
        // do nothing. Waits for the conversation list: on a cold load this
        // effect fires with `conversations` still empty.
        const link = pendingLinkRef.current;
        if (link && link.folderName === activeFolder.name) {
          if (conversationsLoading) return;      // list not in yet — try again on the next run
          const folderConvos = conversations.filter(c => c.folderName === activeFolder.name);
          if (link.convoId) {
            const target = folderConvos.find(c => c.id === link.convoId);
            if (target) {
              setCurrentConvoId(target.id);
            } else {
              setDeepLinkError(`That conversation is not in "${activeFolder.name}" (it may have been deleted or moved).`);
              setPendingScrollMessageId(null);
            }
          } else {
            // `/c/<folder>` with no id → the row sitting at the top of the
            // sidebar, using the sidebar's own ordering.
            const top = orderFolderConversations(folderConvos, folderOrderOf(activeFolder))[0];
            if (top) setCurrentConvoId(top.id);
            else setDeepLinkError(`"${activeFolder.name}" has no conversations yet.`);
          }
          pendingLinkRef.current = null;
          return;
        }

        const current = conversations.find(c => c.id === currentConvoId);
        // Only auto-reselect a conversation when (a) nothing is selected, or
        // (b) the selected one belongs to a DIFFERENT folder than the active
        // one. Crucially we do NOT reselect when `currentConvoId` is set but
        // momentarily absent from `conversations` (a transient refetch, or a
        // brand-new unsaved chat) — clobbering it there would remount ChatArea
        // and throw away whatever the user is doing (e.g. the open System
        // Prompt Updater).
        const needsReselect =
          currentConvoId === null ||
          (!!current && current.folderName !== activeFolder.name);
        if (needsReselect) {
          const folderConvos = conversations.filter(c => c.folderName === activeFolder.name);
          // On reload, restore THIS tab's exact conversation if it's still in
          // the active folder (sessionStorage is per-tab); otherwise fall back
          // to the most-recently-updated conversation.
          const savedConvoId = navGet('nexus_lastConvoId');
          const saved = savedConvoId ? folderConvos.find(c => c.id === savedConvoId) : undefined;
          if (saved) {
            setCurrentConvoId(saved.id);
          } else if (folderConvos.length > 0) {
            // "Latest" = newest GENERATION (highest <name>_<n>), NOT most-
            // recently-touched. updatedAt lies for an active inhabitant: カナ is
            // alive in カナ_10/_15, so those sorted ABOVE カナ_26 and selecting
            // カナ opened カナ_15. See pickLatestConversation.
            const latest = pickLatestConversation(folderConvos, activeFolder.name) ?? folderConvos[0];
            setCurrentConvoId(latest.id);
          } else {
            setCurrentConvoId(null);
          }
        }
      }
    }
  }, [activeFolderId, folders, conversations, currentConvoId, conversationsLoading]);

  useEffect(() => {
    if (currentConvoId) {
      navSet('nexus_lastConvoId', currentConvoId);
    }
  }, [currentConvoId]);

  const activeFolder = folders.find(f => f.id === activeFolderId);

  // Read here, not threaded down: the drawer's open/close state lives in the
  // device context precisely because the control that opens it and the panel it
  // opens are siblings. This component is now a third opener site.
  const { isMobile, setSidebarOpen, sidebarCollapsed, setSidebarCollapsed } = useDevice();

  // ── Keep the address bar on the visible conversation ─────────────────────
  // history.replaceState, deliberately, for two reasons:
  //
  //  1. It adds NO history entry. pushState would mean that after clicking
  //     through twenty conversations the Back button has to be pressed twenty
  //     times to leave Nexus — sidebar clicks are not "navigation" in the sense
  //     the Back button is about.
  //  2. It does not notify the Next.js router. Using router.push/replace here
  //     would re-run the /c/[...parts] server route, hand NexusApp a fresh
  //     `deepLink` prop, and re-trigger the selection logic against state that
  //     is already correct — a loop fighting itself.
  //
  // The URL stays copy-paste-able and reload-able at all times.
  const urlSyncSkipRef = useRef<boolean>(!!deepLink);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!currentConvoId || !activeFolder) return;
    // The first selection after arriving via a link IS that link — the URL is
    // already right, and rewriting it here would strip a /m/<messageId> anchor
    // before the user could copy or re-share it.
    if (urlSyncSkipRef.current) { urlSyncSkipRef.current = false; return; }
    const next = buildDeepLink(activeFolder.name, currentConvoId);
    if (window.location.pathname !== next) {
      window.history.replaceState(null, '', next);
    }
  }, [currentConvoId, activeFolder]);

  // ── Switch-away guard ────────────────────────────────────────────────────
  // Clicking another conversation or another being while a turn is in flight
  // remounts ChatArea and silently destroys the in-progress reply (the
  // auto-save deliberately skips the POST while streaming, so the reply lives
  // only in memory until it completes). The tab-close guard already blocks the
  // browser's own leave-dialog; this is the in-app equivalent — a confirm()
  // before any USER-initiated switch. Internal/programmatic navigation (deep
  // links, the selection effect) stays unguarded because it is not a choice
  // the reader made mid-turn.
  //
  // The gate and its de-dupe window live in src/lib/unloadGuard.ts, shared with
  // the Sidebar's own guarded actions; here we only supply the wording. The
  // busy label is the same one the tab title shows (e.g. "Cairn read a file"),
  // so the dialog names who is working.
  const confirmSwitchIfBusy = () =>
    confirmIfBusy(busy =>
      translate('app.switch.busyConfirm', globalSettings.language).replace('{busy}', busy)
    );
  // Same gate, different wording: for actions whose jump is a SIDE EFFECT
  // (clone, delete-the-open-one) rather than the point of the click.
  const confirmActionIfBusy = () =>
    confirmIfBusy(busy =>
      translate('app.action.busyConfirm', globalSettings.language).replace('{busy}', busy)
    );
  const guardedSelectConvo = (id: string) => {
    if (id === currentConvoId) return;
    if (!confirmSwitchIfBusy()) return;
    setCurrentConvoId(id);
  };
  const guardedSetActiveFolderId = (id: string) => {
    if (id === activeFolderId) return;
    if (!confirmSwitchIfBusy()) return;
    setActiveFolderId(id);
  };

  const createNewChat = () => {
    if (!activeFolder || activeFolder.inactive) return;
    if (!confirmSwitchIfBusy()) return;
    const newId = uuidv4();
    // `<identity>_<n>` — n is one past the highest number already in use here.
    const title = nextConversationTitle(
      activeFolder.name,
      conversations.filter(c => c.folderName === activeFolder.name).map(c => c.title)
    );
    setCurrentConvoId(newId);
    setConversations([{
      id: newId,
      title,
      updatedAt: Date.now(),
      folderName: activeFolder.name,
      // The family this being is actually on, read off its conversations. Was
      // `settings.aiName || 'Claude'`, which meant Senpai — 75 conversations
      // on Gemini — opened every new one on Claude until someone changed it by
      // hand. `currentConvoId` still holds the conversation that was open: the
      // setter above is queued, not applied.
      aiName: beingVesselFamily(conversations, activeFolder.name, currentConvoId),
      specificModel: activeFolder.settings?.specificModel
    }, ...conversations]);

    // Pin to top of the sidebar ordering. Without this, `orderFolderConversations`
    // keeps every previously-ordered conversation ahead of the new one (it has
    // no index in convoOrder), so a freshly created chat lands at the BOTTOM.
    const existingOrder: string[] = activeFolder.settings?.convoOrder ||
      conversations.filter(c => c.folderName === activeFolder.name).map(c => c.id);
    const newOrder = [newId, ...existingOrder.filter(oid => oid !== newId)];
    fetch('/api/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: activeFolder.name, patch: { convoOrder: newOrder } }),
    }).then(() => fetchFolders()).catch(() => {});
  };

  const deleteChat = async (id: string) => {
    // Deleting some OTHER conversation does not move the reader, so it is not
    // guarded — only deleting the one currently open forces a jump (and takes
    // the in-flight reply's destination with it).
    if (id === currentConvoId && !confirmActionIfBusy()) return;
    try {
      await fetch(`/api/logs/${id}`, { method: 'DELETE' });
      const newConvos = conversations.filter(c => c.id !== id);
      setConversations(newConvos);
      if (currentConvoId === id) {
        setCurrentConvoId(newConvos.length > 0 ? newConvos[0].id : null);
      }
    } catch (e) { }
  };

  // Build a clone title using the " copy(<N>)" suffix convention.
  //   - "Hello"           → "Hello copy(1)"
  //   - "Hello copy(1)"   → "Hello copy(2)"   (recognizes its own suffix)
  //   - "Hello copy(2)"   → "Hello copy(3)"   ...etc
  //   - On collision with another title in the same folder, advance until
  //     we find a free number.
  //
  // Previously this used a CJK "＃<full-width number>" suffix that was
  // intended for character-conversation continuations (managed now by the
  // System Prompt Updater); the user asked the sidebar's Clone action to
  // use a plain English copy-suffix instead.
  const buildCloneTitle = (sourceTitle: string, folderName: string): string => {
    const folderTitles = new Set(
      conversations.filter(c => c.folderName === folderName).map(c => c.title)
    );
    // If the title already ends with " copy(N)", strip it and resume from
    // N+1 — avoids accumulating " copy(1) copy(1) copy(1)" chains.
    const m = sourceTitle.match(/^(.*?)\s+copy\((\d+)\)\s*$/);
    const base = m
      ? m[1].replace(/\s+$/, '')
      : sourceTitle.replace(/\s+$/, '');
    let n = m ? parseInt(m[2], 10) + 1 : 1;
    let candidate = `${base} copy(${n})`;
    while (folderTitles.has(candidate)) {
      n++;
      candidate = `${base} copy(${n})`;
    }
    return candidate;
  };

  const renameChat = async (id: string, newTitle: string) => {
    // For an ordinary being the title IS the order, so a rename can move the
    // being into another conversation (give a past log the largest number and
    // it becomes the living one). That is allowed — it is how a person
    // reorders — but never by accident: ask first, and only in that case.
    const target = conversations.find(c => c.id === id);
    const owner = target ? folders.find(f => f.name === target.folderName) : null;
    if (target && owner && owner.settings?.testBed !== true) {
      const change = livingChangeOnRename(
        conversations.filter(c => c.folderName === target.folderName), owner.name, id, newTitle,
      );
      if (change && !window.confirm(
        translate('sidebar.rename.livingChanges', globalSettings.language).replace('{before}', change.before).replace('{after}', change.after),
      )) return;
    }
    // Optimistic — update sidebar list immediately. The user shouldn't have
    // to wait for the disk write to see their new title.
    setConversations(prev => prev.map(c => c.id === id ? { ...c, title: newTitle } : c));
    try {
      const res = await fetch(`/api/logs/${id}`);
      if (!res.ok) return;
      const data = await res.json();
      data.title = newTitle;
      await fetch('/api/logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // A rename changes metadata, not content: keep updatedAt so an open
        // ChatArea's save-guard base stays valid and the sidebar's "latest"
        // ordering doesn't treat renaming as new activity.
        body: JSON.stringify({ id, logData: data, preserveUpdatedAt: true }),
      });
      // Reconcile in the background (in case the server normalized anything)
      fetchLogs();
    } catch (e) {
      console.error('rename failed:', e);
      fetchLogs(); // roll back to whatever the server actually has
    }
  };

  // Toggle a conversation's "active" flag. Inactive conversations are hidden
  // from the summaries Layer-4 index AND refused by the read_conversation tool
  // (the user designates these "non-public" — the AI must not see them).
  // Missing flag means active; we persist the explicit boolean either way.
  const toggleChatActive = async (id: string) => {
    const current = conversations.find(c => c.id === id);
    const next = !(current?.active !== false); // currently-active → false; inactive → true
    // Optimistic sidebar update.
    setConversations(prev => prev.map(c => c.id === id ? { ...c, active: next } : c));
    try {
      const res = await fetch(`/api/logs/${id}`);
      if (!res.ok) { fetchLogs(); return; }
      const data = await res.json();
      data.active = next;
      await fetch('/api/logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Metadata, same as rename — see preserveUpdatedAt in /api/logs.
        body: JSON.stringify({ id, logData: data, preserveUpdatedAt: true }),
      });
      fetchLogs();
    } catch (e) {
      console.error('toggle active failed:', e);
      fetchLogs();
    }
  };

  // One-time migration: normalize every conversation title in a folder from
  // the legacy "<base>＃<full-width index>" form to the canonical
  // "<base>_<index>" (half-width) used by the System Prompt Updater, layer
  // files and summary files. Invoked from the folder "…" menu.
  const normalizeFolderNames = async (folderName: string) => {
    const fwToHw = (s: string) =>
      s.replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
    const toRename = conversations
      .filter(c => c.folderName === folderName)
      .map(c => {
        const m = String(c.title || '').match(/^(.*?)\s*[_#＃]([0-9０-９]+)\s*$/);
        if (!m) return null;
        const base = m[1].replace(/\s+$/, '');
        const idx = parseInt(fwToHw(m[2]), 10);
        if (isNaN(idx)) return null;
        const next = `${base}_${idx}`;
        return next === c.title ? null : { id: c.id as string, next };
      })
      .filter(Boolean) as Array<{ id: string; next: string }>;
    if (toRename.length === 0) return;
    // Optimistic sidebar update.
    const map = new Map(toRename.map(t => [t.id, t.next]));
    setConversations(prev => prev.map(c => map.has(c.id) ? { ...c, title: map.get(c.id)! } : c));
    // Persist sequentially — each rename loads + rewrites the full log file.
    for (const t of toRename) {
      try {
        const res = await fetch(`/api/logs/${t.id}`);
        if (!res.ok) continue;
        const data = await res.json();
        data.title = t.next;
        await fetch('/api/logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // Renumbering is a rename in bulk — same reasoning.
          body: JSON.stringify({ id: t.id, logData: data, preserveUpdatedAt: true }),
        });
      } catch (e) {
        console.error('normalize rename failed for', t.id, e);
      }
    }
    fetchLogs();
  };

  // Like cloneChat but installs a brand-new system prompt on the clone and
  // bumps the title's "＃<N>" suffix to a caller-specified index (so it
  // matches the layers file we just wrote at <folder>/<folder>_<N>.md).
  // Used by the System Prompt Updater modal — see SystemPromptUpdater.tsx.
  const cloneChatWithSystemPrompt = async ({
    sourceId, newSystemPrompt, newLabel,
  }: { sourceId: string; newSystemPrompt: string; newLabel: string }) => {
    // Only fires when something ELSE is busy: the Soul Updater's own 'spu' key
    // is held by `running`, and its finalize path uses `loading` instead, so
    // the run that calls this is not itself in the registry. What this catches
    // is a finalize pressed while a reply is still streaming underneath.
    if (!confirmActionIfBusy()) return;
    const res = await fetch(`/api/logs/${sourceId}`);
    if (!res.ok) return;
    const data = await res.json();

    const newId = uuidv4();
    data.id = newId;
    data.systemPrompt = newSystemPrompt;

    // Force the title to "<being>_<newLabel>" (half-width), matching the soul
    // file this commit just wrote, `<being>_<newLabel>.md`.
    //
    // Built from the BEING and the label, not edited out of the old title. The
    // old way stripped a trailing `[_#＃]<digits>` and appended — which on
    // `Аналитик_3-2` stripped nothing, because the digits are not at the end,
    // and produced `Аналитик_3-2_4` beside a soul named `Аналитик_4.md`. The
    // label already carries the whole answer (soulGeneration.ts decides it,
    // including the owner's rule that the HEAD drops the hyphen: `3-2` → `4`,
    // so the conversation that goes back out to the web app is `Аналитик_4`
    // and its own future archive can be `_4-1`, `_4-2`, … without colliding).
    //
    // `folderName` is the being everywhere else in this file; falling back to
    // the old stripping keeps a log whose `folderName` is somehow blank from
    // getting a title that starts with "_".
    const oldTitle: string = data.title || 'Untitled';
    const being: string = (data.folderName || '').trim();
    data.title = being
      ? titleForGeneration(being, newLabel)
      : `${oldTitle.replace(/\s*[_#＃][0-9０-９]+\s*$/, '')}_${newLabel}`;

    // Treat the entire cloned history as carry-over context. The new
    // "firstOriginalIsNext" flag is consumed by ChatArea.handleSend when
    // the user types their next message — that new message becomes the
    // actual first-original marker. This replaces the older approach of
    // marking the LAST source-conversation message as the boundary, which
    // wrongly classified the last assistant turn as 'original' even though
    // it came straight from the previous conversation.
    //
    // ⚠ CORRECTION 2026-10-31: "consumed by ChatArea.handleSend" stopped being
    // true when sends moved to the server-side runner — the handler no longer
    // mints the user message, so it cannot name the id the marker lands on.
    // The consumer is now `promotePendingMarker`, called by the runner at the
    // moment it composes that message (runTurnForQueue). Leaving the sentence
    // rather than editing it: it is the record of where the rule used to live,
    // and the rule moving is exactly what broke this feature for a day.
    data.firstOriginalMessageId = null;
    data.firstOriginalIsNext = true;

    // Persist FIRST, switch SECOND. The optimistic-then-POST pattern from the
    // regular cloneChat races: ChatArea's load-by-convoId useEffect fires the
    // moment currentConvoId changes, and if the log file isn't on disk yet it
    // 404s and renders "New Conversation" with empty state. The user has to
    // reload the page to see their cloned conversation populate. Awaiting the
    // POST before the switch closes that window.
    try {
      const res = await fetch('/api/logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: newId, logData: data }),
      });
      // ⚠ The STATUS was never read until 2026-11-02 — only a thrown fetch was
      // caught. `fetch` resolves for a 500, a 502, a gateway timeout and a 401
      // from the admin gate, so on a slow link this went on to switch
      // conversations with nothing written: the new log (including
      // `firstOriginalIsNext` above) did not exist, and the tab presented an
      // empty "New Conversation". SUSPECTED road for パイロット's report that
      // "Next = First Original" came back unarmed after sleeping a being; her
      // link is slow and Lizard-kun could not reproduce it on his.
      //
      // Staying on the current conversation is the honest outcome: the clone
      // did not happen, so the screen should not look like it did.
      if (!res.ok) {
        console.error('clone-with-system-prompt POST failed:', res.status);
        alert(translate('app.cloneFailed', globalSettings.language).replace('{status}', String(res.status)));
        return;
      }
    } catch (e) {
      console.error('clone-with-system-prompt POST failed:', e);
      alert(translate('app.cloneFailed', globalSettings.language).replace('{status}', String((e as Error)?.message || e)));
      return;
    }

    const optimistic = {
      id: newId,
      folderName: data.folderName,
      title: data.title,
      aiName: data.aiName,
      updatedAt: Date.now(),
    };
    setConversations(prev => [optimistic, ...prev]);
    setCurrentConvoId(newId);

    // Background reconcile — fetchLogs gets the canonical log list from disk,
    // fetchFolders refreshes the convoOrder we set below.
    try {
      const folder = folders.find(f => f.name === data.folderName);
      if (folder) {
        const existingOrder: string[] = folder.settings?.convoOrder ||
          conversations.filter(c => c.folderName === folder.name).map((c: any) => c.id);
        const newOrder = [newId, ...existingOrder.filter(oid => oid !== newId)];
        await fetch('/api/folders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: folder.name, patch: { convoOrder: newOrder } }),
        });
        fetchFolders();
      }
      fetchLogs();
    } catch (e) {
      console.error('clone-with-system-prompt reconcile failed:', e);
      fetchLogs();
    }
  };

  const cloneChat = async (id: string) => {
    // Clone OPENS the copy (setCurrentConvoId below), so pressing 複製 on any
    // row — including a row that is not the open conversation — moves the
    // reader away. That is exactly how a turn in flight was lost: the click
    // reads as "make me a copy", not as "leave this conversation". Ask first,
    // and ask BEFORE writing the copy, so declining changes nothing on disk.
    if (!confirmActionIfBusy()) return;
    const res = await fetch(`/api/logs/${id}`);
    if (!res.ok) return;
    const data = await res.json();

    const newId = uuidv4();
    data.id = newId;
    data.title = buildCloneTitle(data.title || 'Untitled', data.folderName || 'Default');

    // A plain clone is a copy, not a fresh start: the first-original marker is
    // carried over unchanged along with everything else. Only the System Prompt
    // Updater's "go to next conversation" path (cloneChatWithSystemPrompt)
    // re-arms the marker, because there the history really is carry-over.

    // Optimistic — insert the new entry at the top of the sidebar immediately.
    const optimistic = {
      id: newId,
      folderName: data.folderName,
      title: data.title,
      aiName: data.aiName,
      updatedAt: Date.now(),
    };
    setConversations(prev => [optimistic, ...prev]);
    setCurrentConvoId(newId);

    try {
      await fetch('/api/logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: newId, logData: data }),
      });

      // Pin to top of folder ordering
      const folder = folders.find(f => f.name === data.folderName);
      if (folder) {
        const existingOrder: string[] = folder.settings?.convoOrder ||
          conversations.filter(c => c.folderName === folder.name).map((c: any) => c.id);
        const newOrder = [newId, ...existingOrder.filter(oid => oid !== newId)];
        fetch('/api/folders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: folder.name, patch: { convoOrder: newOrder } }),
        }).then(() => fetchFolders()).catch(() => {});
      }
      // Background reconcile
      fetchLogs();
    } catch (e) {
      console.error('clone failed:', e);
      fetchLogs();
    }
  };

  // Apply the active folder's theme.
  //
  // A folder's theme is ENTIRELY its local_data/beings/<name>/workspace/theme.css file (loaded
  // into settings.customCss by the API). There is no named-theme list anymore:
  //   • if the folder has a CSS file → inject it (it sets :root variables that
  //     override the dark base), and
  //   • if it has none → the plain `dark` base IS the theme.
  // The dark base is always applied so any variables a theme file doesn't set
  // fall back to sensible dark values.
  useEffect(() => {
    document.documentElement.className = 'dark';

    let styleTag = document.getElementById('folder-custom-css');
    if (!styleTag) {
      styleTag = document.createElement('style');
      styleTag.id = 'folder-custom-css';
      document.head.appendChild(styleTag);
    }
    styleTag.innerHTML = activeFolder?.settings?.customCss || '';
  }, [activeFolder]);

  // Apply the interface font scale.
  //
  // One custom property on <html> drives every text size in the app; all the
  // arithmetic lives in one commented block at the end of globals.css, and
  // src/lib/uiFontScale.ts owns what a stored value means. Nothing else in the
  // app needs to know this setting exists.
  //
  // Set here rather than written into the `folder-custom-css` <style> above
  // because the two have different lifetimes and different owners: that tag is
  // the active being's theme file and is replaced wholesale whenever the being
  // changes, which would drop the font scale on every switch.
  //
  // Known and not papered over: the server's HTML paints before this runs, so
  // a partner at 125% sees one frame at 100%. Killing that needs a blocking
  // inline script in the document head, and this app already applies its THEME
  // the same way (`className = 'dark'` in the effect above), so the font is no
  // worse than what ships today. Fixing it is a separate, deliberate change to
  // every page's HTML — not a side effect of adding a font size.
  useEffect(() => {
    document.documentElement.style.setProperty(
      '--ui-font-scale',
      String(resolveUiFontScale(globalSettings.uiFontScale)),
    );
  }, [globalSettings.uiFontScale]);

  // A mobile browser resolves `100vh` against the LARGE viewport — the height
  // the page would have if the URL bar were hidden. With the chrome visible the
  // shell is therefore TALLER than what you can see: the document itself gains a
  // scrollbar and the input panel sits below the fold. A swipe then scrolls the
  // DOCUMENT instead of the message list, which is exactly what makes the browser
  // chrome slide in and out and the whole screen feel loose. Measured on the phone
  // and reproduced in BlueStacks.
  //
  // Two halves: the shell is `h-dvh` (the CURRENTLY visible height, not the
  // hidden-chrome one), and this flag locks the document so it cannot scroll or
  // overscroll at all. Scoped by attribute rather than a blanket html/body rule
  // so plain pages that SHOULD scroll (/device) are untouched. The cleanup
  // restores whatever was there, so unmounting the shell never leaves the
  // document locked.
  useEffect(() => {
    const el = document.documentElement;
    const prev = el.getAttribute('data-shell');
    el.setAttribute('data-shell', 'app');
    return () => {
      if (prev === null) el.removeAttribute('data-shell');
      else el.setAttribute('data-shell', prev);
    };
  }, []);

  // Is the conversation pane the one rendering? Hoisted out of the JSX because
  // TWO things depend on it now: which pane shows, and whether this component
  // has to supply the drawer opener that ChatArea would otherwise carry (see
  // lib/paneChrome.ts). Inlining it twice would let the two drift, and the
  // direction they'd drift is "no opener on a phone" — the bug being fixed.
  const chatOpen = !!(
    currentConvoId &&
    activeFolder &&
    (!conversations.find(c => c.id === currentConvoId) ||
      conversations.find(c => c.id === currentConvoId)?.folderName === activeFolder.name)
  );

  return (
    <LanguageProvider language={globalSettings.language}>
    <div className="flex h-dvh bg-background text-foreground overflow-hidden font-sans">
      {/* A link that couldn't be followed says so instead of silently landing
          on some other conversation. Dismissible; never auto-clears. */}
      {deepLinkError && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[200] px-4 py-2 rounded-lg border border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300 text-xs flex items-center gap-3 shadow-lg">
          <span>{deepLinkError}</span>
          <button
            onClick={() => setDeepLinkError(null)}
            className="opacity-60 hover:opacity-100 font-semibold"
            aria-label="Dismiss"
          >✕</button>
        </div>
      )}
      <Sidebar
        conversations={conversations}
        conversationsLoading={conversationsLoading}
        currentConvoId={currentConvoId}
        onSelectConvo={guardedSelectConvo}
        onNewChat={createNewChat}
        onDeleteChat={deleteChat}
        onRenameChat={renameChat}
        onCloneChat={cloneChat}
        onToggleActive={toggleChatActive}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenGuide={() => setIsGuideOpen(true)}
        onOpenMail={() => setIsMailOpen(true)}
        onOpenStats={() => setIsStatsOpen(true)}
        mailUnread={mailUnread}
        folders={folders}
        setFolders={setFolders}
        activeFolderId={activeFolderId}
        setActiveFolderId={guardedSetActiveFolderId}
        fetchFolders={fetchFolders}
        fetchLogs={fetchLogs}
        setConversations={setConversations}
        globalSettings={globalSettings}
        bindingOptional={bindingOptional}
      />

      <main className="flex-1 flex flex-col relative min-w-0">
        {/* Mobile only, and OUTSIDE the pane branch below on purpose: whichever
            non-conversation pane renders, this is how the being list is
            reached. Same icon in the same corner as ChatArea's, so it is one
            control that moved, not a second one to learn. */}
        {needsSidebarOpener({ isMobile, chatOpen, sidebarCollapsed }) && (
          <div className="shrink-0 px-3 py-2.5 flex items-center border-b border-border">
            <button
              onClick={() => (isMobile ? setSidebarOpen(true) : setSidebarCollapsed(false))}
              title={translate('layout.openSidebar', globalSettings.language)}
              aria-label={translate('layout.openSidebar', globalSettings.language)}
              className="flex items-center gap-2 px-2.5 py-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <Menu size={20} />
              <span className="text-sm font-medium">
                {translate('layout.openSidebar', globalSettings.language)}
              </span>
            </button>
          </div>
        )}
        {chatOpen ? (
          <ChatArea
            key={currentConvoId}
            convoId={currentConvoId}
            // Consumed once by ChatArea after its messages render, then cleared
            // so a later manual scroll isn't yanked back.
            scrollToMessageId={pendingScrollMessageId}
            onScrolledToMessage={(found: boolean) => {
              if (!found) setDeepLinkError('That message is not in this conversation — it may have been deleted.');
              setPendingScrollMessageId(null);
            }}
            folderName={activeFolder.name}
            aiName={beingVesselFamily(conversations, activeFolder.name, currentConvoId)}
            userName={globalSettings.userName}
            defaultSystemPrompt={activeFolder.settings?.systemPrompt !== undefined ? activeFolder.settings.systemPrompt : ''}
            defaultAttachmentInstruction={activeFolder.settings?.attachmentInstruction !== undefined ? activeFolder.settings.attachmentInstruction : "Note: your partner's chat client automatically injects the contents of attached text files into their messages using <attached_file name=\"filename\">...</attached_file> XML tags. When you see these tags, treat the contents as the actual attached file."}
            defaultModelParams={activeFolder.settings?.modelParams || { temperature: 0.7, topP: 0.95, topK: 40, thinkingLevel: 'medium' }}
            defaultSpecificModel={activeFolder.settings?.specificModel}
            defaultCustomAiName={activeFolder.settings?.customAiName || ''}
            defaultDateTimeVisibility={activeFolder.settings?.dateTimeVisibility || 'all'}
            defaultVrchatMode={activeFolder.settings?.vrchatMode || false}
            defaultVrchatRule={activeFolder.settings?.vrchatRule || ''}
            defaultAiVoice={activeFolder.settings?.aiVoice}
            defaultLiveSessionVoice={activeFolder.settings?.liveSessionVoice || 'Aoede'}
            globalSettings={globalSettings}
            // Decides the billing-mode default for NEW conversations only.
            claudeOAuthAvailable={claudeOAuthAvailable}
            bindingOptional={bindingOptional}
            folders={folders}
            onUpdateTitle={fetchLogs}
            // The name this conversation was created with. It only matters
            // before the first save: with no log on disk, ChatArea would
            // otherwise fall back to "New Conversation" and the title the
            // sidebar is showing would not be the one that gets written.
            plannedTitle={conversations.find(c => c.id === currentConvoId)?.title}
            // Title of the newest `<being>_<n>` in this folder when the open
            // conversation is NOT it — null otherwise. ChatArea turns this into
            // a standing band: continuing in a past generation is a break in
            // the chain, and only this list knows the siblings.
            //
            // Computed here, not in ChatArea, because this component already
            // owns the conversations list; handing the whole list down just to
            // answer one boolean would give ChatArea a second source for
            // something the sidebar is already authoritative about.
            //
            // Fails SILENT, deliberately: a hand-picked title has no number, so
            // `newerNumberedSibling` hands back null and no band appears. A
            // conversation that arrived by import or rename is not "generation
            // N of a chain", and claiming it is would be the display lying.
            newerLogTitle={newerNumberedSibling(
              conversations.find(c => c.id === currentConvoId)?.title,
              activeFolder.name,
              conversations.filter(c => c.folderName === activeFolder.name).map(c => c.title),
            )}
            // Which soul file the open conversation RUNS, and which one the
            // Soul Updater writes. Computed here for the same reason as the
            // band above: for a title outside the `<being>_<n>` convention the
            // next generation is "the row above this one", and this component
            // owns the list the rows come from.
            //
            // A split archive is exactly that case — Аналитик_1-1 … _3-2 — and
            // the Updater used to answer it with two fallbacks at once, writing
            // `beings/Аналитик_1-1/soul/Аналитик_1-1_2.md`. See
            // soulGeneration.ts; the rules are the owner's.
            soulGeneration={resolveSoulGeneration({
              title: conversations.find(c => c.id === currentConvoId)?.title,
              identityName: activeFolder.name,
              newerTitle: newerSiblingTitleInOrder(
                String(currentConvoId),
                conversations.filter(c => c.folderName === activeFolder.name),
                folderOrderOf(activeFolder),
              ),
            })}
            fetchFolders={fetchFolders}
            onCloneWithSystemPrompt={cloneChatWithSystemPrompt}
            // A past conversation does not speak (lib/livingConversation,
            // pastConversationRefusal). The same rule the queue route refuses
            // with, read here so the input can say so before anything is sent.
            inactiveBeing={activeFolder.inactive === true}
            pastConversation={pastConversationRefusal(
              conversations.filter(c => c.folderName === activeFolder.name),
              activeFolder.name,
              String(currentConvoId),
              activeFolder.settings?.testBed === true,
            )}
            onOpenConvo={guardedSelectConvo}
            refreshLogs={fetchLogs}
          />
        ) : !activeFolder && folders.length > 0 ? (
          // Bare root URL on an install that already has inhabitants — nothing
          // is auto-opened (see fetchFolders for why). Deliberately NOT the full
          // guide: the guide below is for a first-time reader who has no
          // identity yet. Whoever stands here has a populated sidebar already
          // and needs exactly one thing — where to click. The guide stays one
          // button away for the case where that reader is new anyway.
          <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-4 px-8 text-center">
            <h1 className="text-2xl font-semibold">
              {translate('app.welcome.title', globalSettings.language)}
            </h1>
            <p className="text-muted-foreground max-w-md">
              {translate(
                isMobile ? 'app.welcome.pickEntityMobile' : 'app.welcome.pickEntity',
                globalSettings.language,
              )}
            </p>
            <button
              onClick={() => setIsGuideOpen(true)}
              className="px-5 py-2 border border-border rounded-full text-sm hover:bg-muted transition-colors"
            >
              {translate('app.welcome.openGuide', globalSettings.language)}
            </button>
          </div>
        ) : (
          // Empty state. The old "Welcome to NEXUS + New Chat" panel was a dead
          // end for a first-time reader: with no identity yet, New Chat has
          // nothing to attach a conversation to. The guide is what someone
          // standing here actually needs, so it IS the empty state.
          //
          // The New Chat button is kept only when an identity already exists —
          // then this is a returning user who just has nothing selected.
          <div className="flex-1 min-h-0 flex flex-col">
            {activeFolder && !activeFolder.inactive && (
              <div className="shrink-0 px-8 pt-6 flex justify-end">
                <button
                  onClick={createNewChat}
                  className="px-6 py-2 bg-primary text-primary-foreground rounded-full font-medium hover:opacity-90 transition-opacity"
                >
                  {translate('app.welcome.newChat', globalSettings.language)}
                </button>
              </div>
            )}
            <UserGuidePane language={globalSettings.language} />
          </div>
        )}
      </main>

      {isSettingsOpen && (
        <SettingsModal
          onClose={() => setIsSettingsOpen(false)}
          globalSettings={globalSettings}
          setGlobalSettings={setGlobalSettings}
        />
      )}

      {isGuideOpen && (
        <UserGuideModal
          language={globalSettings.language}
          onClose={() => setIsGuideOpen(false)}
        />
      )}

      {/* Rendered unconditionally — each self-gates on `open`. MailModal also
          reports its unread count back up so the Sidebar badge stays live. */}
      <StatsModal open={isStatsOpen} onClose={() => setIsStatsOpen(false)} />
      <MailModal open={isMailOpen} onClose={() => setIsMailOpen(false)} onUnreadChange={setMailUnread} />
    </div>
    </LanguageProvider>
  );
}
