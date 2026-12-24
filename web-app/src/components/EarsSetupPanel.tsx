'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DownloadCloud, Loader2, AlertTriangle, Check, Zap, Turtle } from 'lucide-react';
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
  // From the running ears' own status ports, via describeEarSpeed — never from
  // the disk. An older server that does not send this leaves the row out
  // entirely rather than rendering a guess.
  const speed = data.speed as {
    code: string; deviceCompute: string; approxMb: number;
    undo?: string; pythonMismatch?: string;
  } | undefined;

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

      {/* GPU or CPU — the row トカゲくん asked for on 2026-12-24, after ドック's
          company PC ran the ear on the CPU at ~9 s per utterance for a day. The
          engine had printed the whole diagnosis, correctly, in its console:

            "a normal user cannot even open cmd. They do not know what a command
             line IS."

          ⚠ NOTHING IS DRAWN WHEN NO EAR IS RUNNING ('unknown'), and that is
          deliberate rather than a gap. Whether this machine needs cuBLAS cannot
          be answered from the disk — it reaches an ear from the CUDA Toolkit,
          from pip, or not at all, and this desk is a live example of the first
          (v12.8 on PATH, zero pip packages, GPU at full speed). A row that
          guessed before the ladder ran would offer 630 MB to machines already
          using their GPU. So the button appears after the ear has answered,
          once, which is also when a person has a reason to care.

          ⚠ And the install does NOT restart the ear. add_nvidia_dll_dirs runs
          at engine import, so a process that started before the packages
          existed keeps running on the CPU with the DLLs on disk beside it.
          Restarting from here was rejected: an audio session is somebody's live
          microphone, and cutting a conversation to fix a latency is the wrong
          trade. The sentence says it instead. */}
      {speed && speed.code !== 'unknown' && (
        <div className="space-y-1">
          <div className="flex items-start gap-1.5 text-[11px]">
            {speed.code === 'fast'
              ? <Zap size={13} className="mt-0.5 shrink-0 text-emerald-500" />
              : <Turtle size={13} className="mt-0.5 shrink-0 text-amber-500" />}
            <span>
              {speed.code === 'fast' ? t('settings.ears.gpuFast') : t('settings.ears.cpuSlow')}
              {speed.deviceCompute && (
                <code className="ml-1.5 opacity-60">{speed.deviceCompute}</code>
              )}
            </span>
          </div>

          {speed.code === 'slow-fixable' && (
            <button
              onClick={() => start('cublas')}
              disabled={!!busy || running}
              className="flex items-center gap-1.5 rounded px-2 py-1 text-xs border border-[var(--border)] hover:bg-[var(--hover)] disabled:opacity-50"
            >
              {running && data?.job?.model === 'cublas'
                ? <Loader2 size={13} className="animate-spin" />
                : <DownloadCloud size={13} />}
              {t('settings.ears.getCuda')}
              <span className="opacity-60">({speed.approxMb} MB)</span>
            </button>
          )}

          {/* ⚠ Said before the wait, not during it. Measured 2026-12-24: pip
              through a pipe prints one line per wheel when that wheel is done,
              with no moving bar, so the only reading during the minutes in
              between is a file name that changes. Telling a person that in
              advance is what stops the wait from looking like a hang —
              ふわふわ's 2026-12-20 complaint, met as far as this install can. */}
          {running && data?.job?.model === 'cublas' && (
            <div className="text-[11px] opacity-70">{t('settings.ears.cudaWait')}</div>
          )}

          {/* ⚠ Said plainly, because pip cannot help here and a download button
              would spend ten minutes proving it. */}
          {speed.code === 'slow-no-gpu' && (
            <div className="text-[11px] opacity-70">{t('settings.ears.noGpu')}</div>
          )}

          {/* After a successful install: the one action left, which this
              endpoint deliberately does not take on the person's behalf. */}
          {data?.job?.model === 'cublas' && data?.job?.phase === 'done' && (
            <div className="flex items-start gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
              <Check size={13} className="mt-0.5 shrink-0" />
              <span>{t('settings.ears.cudaDone')}</span>
            </div>
          )}

          {/* ⚠ The interpreter the ear is running differs from the one pip
              would be aimed at. Installing would then succeed and change
              nothing — the 180W pyperclip shape of 2026-12-22, where the fix
              landed in an environment the program never read. */}
          {speed.pythonMismatch && (
            <div className="flex items-start gap-1.5 text-[11px] text-amber-600 dark:text-amber-400">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              <span className="break-all">
                {t('settings.ears.pyMismatch')} <code>{speed.pythonMismatch}</code>
              </span>
            </div>
          )}

          {/* Undo, as text. See the route: not a button on purpose. */}
          {speed.undo && (
            <div className="text-[11px] opacity-50 break-all">
              {t('settings.ears.cudaUndo')} <code>{speed.undo}</code>
            </div>
          )}
        </div>
      )}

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
