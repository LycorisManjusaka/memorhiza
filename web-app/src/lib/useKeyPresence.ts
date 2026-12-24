'use client';

// One shared answer to "which API keys does this install have?" for every
// picker on the page (2026-11-25). Booleans only: the key values are read from
// /api/keys, reduced by keyPresence(), and dropped.
//
// null until the first answer arrives, and null again never: a failed refresh
// keeps the last known answer. lib/providerAccess.ts treats null as "hide
// nothing".

import { useEffect, useState } from 'react';
import { keyPresence, AI_STUDIO_PRESENCE_KEY, CODEX_PRESENCE_KEY, type KeyPresence } from './providerAccess';
import { parseGoRates, type GoRatesFile } from './openCodeRates';

/** Fired by the settings window after it saves keys.json. */
export const KEYS_CHANGED_EVENT = 'nexus:keys-changed';

let cached: KeyPresence | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<(p: KeyPresence | null) => void>();

/**
 * The same /api/runtime-flags answer, kept whole for consumers that need more
 * than a boolean (2026-12-04: the measured OpenCode Go drain rates, which the
 * Model tab shows next to the price). Shares this module's single fetch rather
 * than adding a second one — same endpoint, same refresh triggers.
 */
let cachedRates: GoRatesFile | null = null;
const rateListeners = new Set<(r: GoRatesFile | null) => void>();

/**
 * The fifth kind on that endpoint (2026-12-19): defaults that depend on which
 * ACCOUNT this server runs as — today the VRChat screenshot folder. Shared
 * through the same single fetch for the same reason as the rates above.
 *
 * Unlike the flags, this is NOT under absence discipline: the server always
 * sends it, so `null` here means only "no answer has arrived yet". Consumers
 * must therefore keep their own last-resort literal for the first paint; what
 * this removes is a WRONG account name being the permanent fallback.
 */
let cachedMachine: MachineDefaults | null = null;
const machineListeners = new Set<(m: MachineDefaults | null) => void>();

export interface MachineDefaults {
  vrchatPath: string;
}

/** Validated client-side — this came over HTTP from a route that could have
 *  been changed or proxied, and a non-string here would be pasted straight
 *  into a path field. */
function parseMachineDefaults(raw: unknown): MachineDefaults | null {
  const v = (raw as any)?.vrchatPath;
  return typeof v === 'string' && v.trim() ? { vrchatPath: v } : null;
}

/**
 * One route has no API key to ask about (Gemini via AI Studio, 2026-12-03):
 * what it needs is a Drive folder, a browser profile and a template
 * conversation, and the server answers that on /api/runtime-flags. It is
 * merged in here rather than served from /api/keys because the settings window
 * POSTs keys.json back WHOLE — a synthesised field in that response would be
 * baked into the file (the refusalFallbackModel lesson, 2026-11-11).
 *
 * Both answers are awaited together so one presence object arrives complete. If
 * the flags request fails, the key is simply absent and that route is not
 * offered — which is the right direction for this one: it cannot be reached
 * without the things that probe checks, and a seat that fails when pressed is
 * worse than a seat that waits for the next refresh.
 */
function refresh(): Promise<void> {
  if (inflight) return inflight;
  const keys = fetch('/api/keys')
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
  const flags = fetch('/api/runtime-flags')
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({} as Record<string, unknown>));
  inflight = Promise.all([keys, flags])
    .then(([keyData, flagData]) => {
      const p = keyPresence(keyData);
      // Absence discipline: runtime-flags omits a flag that is off, so this is
      // `true` only when the server said so.
      p[AI_STUDIO_PRESENCE_KEY] = (flagData as any)?.aiStudioReady === true;
      // Same absence discipline, same reason (2026-12-24, ChatGPT via Codex).
      // ⚠ Installed, not signed in — see codexPresenceMeaning().
      p[CODEX_PRESENCE_KEY] = (flagData as any)?.codexReady === true;
      cached = p;
      listeners.forEach((fn) => fn(cached));
      // Validated client-side too: this travelled over HTTP, and the parser is
      // the same pure function the server writes through.
      cachedRates = parseGoRates((flagData as any)?.openCodeRates);
      rateListeners.forEach((fn) => fn(cachedRates));
      cachedMachine = parseMachineDefaults((flagData as any)?.machineDefaults);
      machineListeners.forEach((fn) => fn(cachedMachine));
    })
    .catch(() => {})
    .finally(() => { inflight = null; });
  return inflight;
}

/** null until the first answer arrives, and null if nothing has run on Go yet. */
export function useOpenCodeRates(): GoRatesFile | null {
  const [rates, setRates] = useState<GoRatesFile | null>(cachedRates);
  useEffect(() => {
    rateListeners.add(setRates);
    if (cachedRates) setRates(cachedRates); else void refresh();
    const onChanged = () => { void refresh(); };
    window.addEventListener(KEYS_CHANGED_EVENT, onChanged);
    return () => {
      rateListeners.delete(setRates);
      window.removeEventListener(KEYS_CHANGED_EVENT, onChanged);
    };
  }, []);
  return rates;
}

/** null until the first answer arrives. See parseMachineDefaults. */
export function useMachineDefaults(): MachineDefaults | null {
  const [m, setM] = useState<MachineDefaults | null>(cachedMachine);
  useEffect(() => {
    machineListeners.add(setM);
    if (cachedMachine) setM(cachedMachine); else void refresh();
    const onChanged = () => { void refresh(); };
    window.addEventListener(KEYS_CHANGED_EVENT, onChanged);
    return () => {
      machineListeners.delete(setM);
      window.removeEventListener(KEYS_CHANGED_EVENT, onChanged);
    };
  }, []);
  return m;
}

export function useKeyPresence(): KeyPresence | null {
  const [presence, setPresence] = useState<KeyPresence | null>(cached);
  useEffect(() => {
    listeners.add(setPresence);
    if (cached) setPresence(cached); else void refresh();
    const onChanged = () => { void refresh(); };
    window.addEventListener(KEYS_CHANGED_EVENT, onChanged);
    return () => {
      listeners.delete(setPresence);
      window.removeEventListener(KEYS_CHANGED_EVENT, onChanged);
    };
  }, []);
  return presence;
}
