'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DownloadCloud, Loader2, AlertTriangle, Check } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { earsPanelVisible } from '@/lib/earsPanelGate';

/**
 * Two buttons for the ears' speech models — one Japanese, one everything else.
 *
 * It sits in the recognizer row of Preferences → VRChat/Audio for the same
 * reason the TTS one sits in the vosk row: that is where a person already looks
 * when the ears will not hear, not behind a screen they would have to be told
 * about.
 *
 * ⚠ RETRACTED, 2026-12-20, same evening it was written. The header here said:
 *
 *   "IT RENDERS NOTHING WHEN BOTH MODELS ARE THERE AND NOTHING IS RUNNING.
 *    Same gate as the TTS panel, for the same measured reason ... So anything
 *    that must be readable on a WORKING machine does not belong in this
 *    component; it belongs in the engine row."
 *
 * The warning was correct and I wrote the buttons underneath it anyway. Both of
 * ふわふわ's machines hid them, for two different reasons, and she had asked
 * for these buttons by name:
 *
 *   1000W: both models present  → 'ready'          → whole panel gone
 *   180W : no recognize.exe     → 'no-recognizer'  → buttons gone, prose only
 *
 * The gate now lives in `earsPanelVisible` in src/lib/earsPanelGate.ts, where a
 * test can disagree with it, and it hides this area only while nothing is
 * known yet — never for being fine. The reasoning is in that file, including
 * why it is a separate file from earsSetup.ts.
 */
export default function EarsSetupPanel() {
  const t = useT();
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const pollRef = useRef<any>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/ears/setup');
      const d = await r.json();
      setData(d);
      return d?.job?.phase === 'running';
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    void load();
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [load]);

  /**
   * ⚠ WRITTEN 2026-12-24 for the GPU/CPU row, which moved out the same day.
   * It stays, for a smaller but real reason of its own: the prose right here
   * tells a person to swap models by DELETING a folder on disk, and without
   * this the panel would keep showing the check mark for a model that is gone
   * until somebody thought to close Preferences and open it again.
   *
   * ⚠ Bounded by the modal, not by a timer: NexusApp renders SettingsModal as
   * `{isSettingsOpen && <SettingsModal/>}`, so this component only exists while
   * a person has the screen open, and the interval dies with it.
   *
   * ⚠ Skips while the 2 s job poll owns the refresh, so a download does not
   * get two fetches of the same endpoint racing to set the same state.
   */
  useEffect(() => {
    const watch = setInterval(() => {
      if (pollRef.current) return;
      void load();
    }, 5000);
    return () => clearInterval(watch);
  }, [load]);

  const poll = useCallback(() => {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      const stillRunning = await load();
      if (!stillRunning && pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    }, 2000);
  }, [load]);

  const start = useCallback(async (key: string) => {
    setBusy(key);
    try {
      await fetch('/api/ears/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: key }),
      });
      await load();
      poll();
    } finally {
      setBusy(null);
    }
  }, [load, poll]);

  if (!data) return null;

  const status = data.status || {};
  const code = status.code as string;
  const running = code === 'running';
  const models: any[] = Array.isArray(data.models) ? data.models : [];

  // The gate is a tested function, not an `if` here — see earsPanelGate.ts.
  if (!earsPanelVisible(code)) return null;

  const sentence = (() => {
    if (running) {
      const mb = status.bytes ? ` · ${(status.bytes / (1024 * 1024)).toFixed(1)} MB` : '';
      // The detail comes from the downloader verbatim — pip's and HuggingFace's
      // words are theirs, and translating output nobody produced would invent
      // a sentence. Only the frame around it is in the reader's language.
      return `${t('settings.ears.working')} (${status.elapsed ?? 0}s): ${status.detail || ''}${mb}`;
    }
    if (code === 'failed') return `${t('settings.ears.failed')}: ${status.detail || ''}`;
    // 'ready' must not fall through to "this model is not here yet" — that
    // sentence is false the moment both are present, which is exactly the
    // state the panel used to hide in rather than describe.
    if (code === 'ready') return t('settings.ears.swap');
    return t('settings.ears.missing');
  })();

  return (
    <div className="mt-2 space-y-2">
      {/* Every model gets a row, present or not. A model that is already here
          shows as a check with its repo id rather than vanishing: the question
          a person brings to this area is usually "which one am I running, and
          can I change it", and a list that only shows gaps cannot answer the
          first half.

          ⚠ No `code !== 'no-recognizer'` guard any more. That code cannot occur
          since 2026-12-21, when the models stopped living beside recognize.exe,
          and a branch that can never fire is a reader's dead end: it looks like
          a case somebody handled. */}
      <div className="flex flex-wrap items-center gap-2">
        {models.map((m) => (m.present ? (
          <span
            key={m.key}
            className="flex items-center gap-1.5 rounded px-2 py-1 text-xs border border-[var(--border)] opacity-70"
          >
            <Check size={13} className="text-emerald-500" />
            <span className="font-mono">{m.repoId}</span>
          </span>
        ) : (
          <button
            key={m.key}
            onClick={() => start(m.key)}
            disabled={!!busy || running}
            className="flex items-center gap-1.5 rounded px-2 py-1 text-xs border border-[var(--border)] hover:bg-[var(--hover)] disabled:opacity-50"
          >
            {running && data?.job?.model === m.key
              ? <Loader2 size={13} className="animate-spin" />
              : <DownloadCloud size={13} />}
            {m.key === 'ja' ? t('settings.ears.getJa') : t('settings.ears.getOther')}
            <span className="opacity-60">({m.approxMb} MB)</span>
          </button>
        )))}
      </div>

      <div className="flex items-start gap-1.5 text-[11px] opacity-80">
        {code === 'failed' && <AlertTriangle size={13} className="mt-0.5 shrink-0 text-amber-500" />}
        <span className="break-all">{sentence}</span>
      </div>

      {/* ⚠ THE GPU/CPU ROW MOVED OUT OF HERE on 2026-12-24, the day after it
          arrived. It now lives in `EarSpeedRow`, rendered by
          `AudioFeaturePanel` — beside the button that starts the ear. The
          reasoning, and トカゲくん's two sentences that caused it, are in that
          file's header.

          Kept as a comment rather than deleted silently, because the pointer is
          the useful part: anyone reading this panel is looking at ear setup,
          and "where did the speed go" has to have an answer here.

          ⚠ The block that stood below said, among other things:

            "the install does NOT restart the ear ... Restarting from here was
             rejected: an audio session is somebody's live microphone, and
             cutting a conversation to fix a latency is the wrong trade."

          That refusal was also reversed the same day, for a better reason than
          I had: the ear being interrupted is one at nine seconds per utterance.
          See EarSpeedRow. */}

      {/* Where the bytes land, so a person can delete them. Printed whenever
          this panel is visible at all: ふわふわ asked for it directly ("could
          you tell me the download location? so I can delete it by hand"), and
          a path that only exists in a report disappears when the report is
          read. */}
      {data.cacheDir && (
        <div className="text-[11px] opacity-60 break-all">
          {t('settings.ears.where')} <code>{data.cacheDir}</code>
        </div>
      )}
    </div>
  );
}
