'use client';

// One shared answer to "what does the Codex route currently hold?" for every
// screen that asks (2026-12-24, Stage 2).
//
// Same arrangement as useKeyPresence: one module-level cache, one in-flight
// request, listeners, and a failed refresh keeps the last known answer. The
// differences from that module are all consequences of one measurement — this
// endpoint costs a network round trip (1.57s cold, 0.55s warm), where
// /api/runtime-flags is disk only:
//
//   1. It is LAZY. Nothing is fetched until a component actually mounts this
//      hook, so a picker that never opens the ChatGPT family never pays for it.
//      runtime-flags, being cheap, is fetched for every picker on the page.
//   2. `null` means "no answer yet" and is a STATE THE SCREEN MUST SHOW, not
//      one it hides. Three times this month an unknown state was hidden rather
//      than shown, and トカゲくん walked into the third one today (the ear's
//      speed row drew nothing at all while no ear was running). So the hook
//      hands back `loading` as well as the answer, and the row says "not known
//      yet" rather than disappearing.
//
// ⚠ It does NOT poll. The sign-in state and the two percentages do change under
// us, but a timer here would start a child process on a machine whose owner is
// not using this route — exactly what today's division between the two
// endpoints exists to avoid. Refresh is on mount and on explicit request.

import { useCallback, useEffect, useState } from 'react';
import { parseCodexStatusResponse, type CodexStatus } from './codexAppServer';

let cached: CodexStatus | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<(s: CodexStatus | null) => void>();

/** Fired after anything that could change sign-in state or the allowances. */
export const CODEX_CHANGED_EVENT = 'nexus:codex-changed';

function refresh(): Promise<void> {
  if (inflight) return inflight;
  inflight = fetch('/api/codex/status', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((raw) => {
      // Validated client-side: this travelled over HTTP, and `models` goes
      // straight into a <select> and then into a model id.
      const parsed = parseCodexStatusResponse(raw);
      // A response that does not parse leaves the previous answer standing,
      // rather than replacing a real answer with an empty one.
      if (parsed) {
        cached = parsed;
        listeners.forEach((fn) => fn(cached));
      }
    })
    .catch(() => {
      /* keep the last known answer; the row shows what it has */
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export type CodexStatusHook = {
  /** null until the first answer arrives — a state to SHOW, not to hide. */
  status: CodexStatus | null;
  /** True while the first answer is still in flight. */
  loading: boolean;
  reload: () => Promise<void>;
};

/**
 * `enabled: false` subscribes but asks nothing.
 *
 * ⚠ This argument exists because React forbids calling a hook conditionally,
 * and the picker draws ONE component for every family. Without it, opening the
 * Gemini tab would start a Codex child process to answer a question the Gemini
 * tab never asks — which is the whole reason this endpoint is separate from
 * /api/runtime-flags in the first place.
 */
export function useCodexStatus(opts?: { enabled?: boolean }): CodexStatusHook {
  const enabled = opts?.enabled !== false;
  const [status, setStatus] = useState<CodexStatus | null>(cached);
  const [loading, setLoading] = useState<boolean>(enabled && cached === null);

  useEffect(() => {
    if (!enabled) { setLoading(false); return; }
    listeners.add(setStatus);
    let alive = true;
    const done = () => { if (alive) setLoading(false); };
    if (cached === null) refresh().then(done, done);
    else setLoading(false);
    const onChanged = () => { void refresh(); };
    window.addEventListener(CODEX_CHANGED_EVENT, onChanged);
    return () => {
      alive = false;
      listeners.delete(setStatus);
      window.removeEventListener(CODEX_CHANGED_EVENT, onChanged);
    };
  }, [enabled]);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      await refresh();
    } finally {
      setLoading(false);
    }
  }, []);

  return { status, loading, reload };
}
