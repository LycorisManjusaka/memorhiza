'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DownloadCloud, Loader2, AlertTriangle, Check, Zap, Turtle, HelpCircle } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { earsSpeedRowVisible } from '@/lib/earsPanelGate';
import { earSpeedPollMs, cudaRestartDecision } from '@/lib/earSpeedRow';

/**
 * GPU or CPU, in the audio session — beside the button that starts the ear.
 *
 * ⚠ IT LIVED IN PREFERENCES FOR ONE DAY AND トカゲくん SENT IT BACK, 2026-12-24:
 *
 *   「オーディオセッションから起動してるのに、基本設定を見なければならない」
 *   「耳を実行してから、タブをリロードして基本設定をもう一度見る。
 *     新規ユーザーは、そこは絶対見つからない」
 *
 * Both halves were true and they are different defects. The first is placement:
 * the answer was two screens away from the control it is about. The second is
 * worse — the panel it lived in fetched once on mount, so the row a person read
 * had been composed before the ear they just started existed, and the only way
 * to the right answer was a reload nobody would guess at.
 *
 * So this component owns its own data and its own refresh. The triggers are
 * each a real event rather than a clock:
 *
 *   mount                  → the usual case, an ear already up
 *   `running` flips        → somebody pressed Start or Stop right here
 *   3 s while booting      → the engine answers 503 for ~18 s while it loads
 *                            the model, and 'unknown' during that window is a
 *                            true answer that must not be the last one
 *   2 s while installing   → pip is running; same cadence as the py-deps row
 *
 * ⚠ No gate on which feature is selected. All three in the catalog
 * (mic-transcribe, voicechanger, voicechanger-ears) run an ear, so a condition
 * on feature kind could never be false — and a branch that cannot fire reads
 * like a case somebody handled.
 */

export interface EarSpeedRowProps {
  /** Is the audio feature — and therefore the ear — up right now? */
  running: boolean;
  /** The session's busy key, so this never fights the Start/Stop button. */
  busy: string | null;
  /** Stop, then start, the feature. Called at most once per install. */
  onRestart: () => Promise<void> | void;
}

type Speed = {
  code: string;
  deviceCompute: string;
  approxMb: number;
  undo?: string;
  pythonMismatch?: string;
};

export default function EarSpeedRow({ running, busy, onRestart }: EarSpeedRowProps) {
  const t = useT();
  const [data, setData] = useState<any>(null);
  const [restart, setRestart] = useState<'none' | 'running' | 'done' | 'idle'>('none');
  const restartedFor = useRef<number | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/ears/setup');
      setData(await r.json());
    } catch {
      /* keep the last measured answer rather than replacing it with a guess */
    }
  }, []);

  // Mount, and every time the ear is started or stopped from this very panel.
  useEffect(() => { void load(); }, [load, running]);

  const speed = data?.speed as Speed | undefined;
  const job = data?.job;
  const installing = job?.phase === 'running' && job?.model === 'cublas';

  // The cadence is a tested function, not an `if` here — see earSpeedRow.ts.
  const everyMs = earSpeedPollMs(job, running, speed?.code);
  useEffect(() => {
    if (everyMs === null) return;
    const id = setInterval(() => { void load(); }, everyMs);
    return () => clearInterval(id);
  }, [everyMs, load]);

  /**
   * ⚠ REVERSED 2026-12-24, the same day it was written. The route and the old
   * panel both said, in prose:
   *
   *   "Restarting from here was rejected: an audio session is somebody's live
   *    microphone, and cutting a conversation to fix a latency is the wrong
   *    trade."
   *
   * トカゲくん asked for the restart, and his reading is better than mine. The
   * ear being interrupted is one taking nine seconds per utterance — it is not
   * a conversation anybody is having. And the person pressing this button has
   * just waited minutes for 630 MB; leaving them one more manual step, named
   * only in a sentence, is where ふわふわ's machines lost two buttons.
   *
   * ⚠ Fires at most once per install, keyed on the job's start. Without the
   * ref, every poll that sees `done` would restart the ear again.
   *
   * ⚠ Does nothing when no ear is up — then there is nothing to restart, and
   * the next Start reads the DLLs anyway. The ref is still claimed, so a later
   * Start cannot trigger a restart for an install that already finished.
   */
  useEffect(() => {
    const { act, claim } = cudaRestartDecision(job, running, restartedFor.current);
    if (act === 'none') return;
    restartedFor.current = claim ?? null;
    if (act === 'idle') { setRestart('idle'); return; }
    setRestart('running');
    void (async () => {
      try { await onRestart(); } finally { setRestart('done'); void load(); }
    })();
  }, [job, running, onRestart, load]);

  const install = useCallback(async () => {
    try {
      await fetch('/api/ears/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'cublas' }),
      });
    } catch {
      /* the poll below reads the real state from the server */
    }
    void load();
  }, [load]);

  // An older server that does not send this field leaves the row out entirely,
  // rather than rendering a guess about a machine it said nothing about.
  if (!speed || !earsSpeedRowVisible(speed.code)) return null;

  const elapsed = installing && job?.startedAt
    ? Math.max(0, Math.round((Date.now() - job.startedAt) / 1000))
    : 0;

  return (
    <div className="space-y-1 pl-6">
      {speed.code === 'unknown' ? (
        <div className="flex items-start gap-1.5 text-[10px] text-muted-foreground">
          <HelpCircle size={12} className="mt-0.5 shrink-0" />
          <span>{running ? t('settings.ears.speedBooting') : t('settings.ears.speedUnknown')}</span>
        </div>
      ) : (
        <div className="flex items-start gap-1.5 text-[10px]">
          {speed.code === 'fast'
            ? <Zap size={12} className="mt-0.5 shrink-0 text-emerald-500" />
            : <Turtle size={12} className="mt-0.5 shrink-0 text-amber-500" />}
          <span className={speed.code === 'fast' ? 'text-muted-foreground' : 'text-amber-600 dark:text-amber-400'}>
            {speed.code === 'fast' ? t('settings.ears.gpuFast') : t('settings.ears.cpuSlow')}
            {speed.deviceCompute && (
              <code className="ml-1.5 opacity-60">{speed.deviceCompute}</code>
            )}
          </span>
        </div>
      )}

      {speed.code === 'slow-fixable' && (
        <button
          onClick={install}
          disabled={!!busy || installing || restart === 'running'}
          className="px-2 py-1 text-[10px] font-semibold rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 disabled:opacity-40 flex items-center gap-1.5"
        >
          {installing ? <Loader2 size={12} className="animate-spin" /> : <DownloadCloud size={12} />}
          {t('settings.ears.getCuda')}
          <span className="opacity-60">({speed.approxMb} MB)</span>
        </button>
      )}

      {/* ⚠ Said before the wait, not during it. Measured 2026-12-24: pip through
          a pipe prints one line per wheel when that wheel is done, with no
          moving bar, so the only reading in between is a file name that
          changes — ふわふわ's 2026-12-20 rule, met as far as this install can.
          The elapsed count is the other half of it: it is what tells "still
          working" apart from "stopped". */}
      {installing && (
        <div className="text-[10px] text-emerald-600 dark:text-emerald-400 break-all">
          {t('settings.ears.cudaWait')}
          {elapsed ? ` (${elapsed}s)` : ''}
          {job?.detail ? ` · ${job.detail}` : ''}
        </div>
      )}

      {job?.model === 'cublas' && job?.phase === 'failed' && (
        <div className="flex items-start gap-1.5 text-[10px] text-amber-600 dark:text-amber-400">
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          <span className="break-all">{job.detail || ''}</span>
        </div>
      )}

      {/* ⚠ Said plainly, because pip cannot help here and a download button
          would spend ten minutes proving it. */}
      {speed.code === 'slow-no-gpu' && (
        <div className="text-[10px] text-muted-foreground">{t('settings.ears.noGpu')}</div>
      )}

      {/* The three outcomes of an install are different sentences, because they
          leave the person with different work: none, none, and one Start. The
          row above is the evidence for whether it worked — this says what was
          done, and promises nothing about the result. */}
      {restart !== 'none' && (
        <div className="flex items-start gap-1.5 text-[10px] text-emerald-600 dark:text-emerald-400">
          {restart === 'running'
            ? <Loader2 size={12} className="mt-0.5 shrink-0 animate-spin" />
            : <Check size={12} className="mt-0.5 shrink-0" />}
          <span>
            {restart === 'running' && t('settings.ears.cudaRestarting')}
            {restart === 'done' && t('settings.ears.cudaRestarted')}
            {restart === 'idle' && t('settings.ears.cudaDoneIdle')}
          </span>
        </div>
      )}

      {/* ⚠ The interpreter the ear is running differs from the one pip would be
          aimed at. Installing would then succeed and change nothing — the 180W
          pyperclip shape of 2026-12-22, where the fix landed in an environment
          the program never read. */}
      {speed.pythonMismatch && (
        <div className="flex items-start gap-1.5 text-[10px] text-amber-600 dark:text-amber-400">
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          <span className="break-all">
            {t('settings.ears.pyMismatch')} <code>{speed.pythonMismatch}</code>
          </span>
        </div>
      )}

      {/* Undo, as text. Not a button on purpose: nobody benefits from making
          their own ear slower, so a one-click version is a mis-click with a
          nine-second per-utterance cost and no visible cause. */}
      {speed.undo && (
        <div className="text-[10px] text-muted-foreground/60 break-all">
          {t('settings.ears.cudaUndo')} <code>{speed.undo}</code>
        </div>
      )}
    </div>
  );
}
