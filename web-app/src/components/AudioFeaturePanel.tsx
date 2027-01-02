"use client";

import React from 'react';
import { Play, Square, Loader2, Mic, RefreshCw } from 'lucide-react';
import { useLanguage, useT } from '@/lib/i18n';
import { collidesWithOutput } from '@/lib/audioOutputCollision';
import {
  pyDepsPhase,
  pyDepsActionable,
  type PyDepsStatus,
  type PyDepsJobView,
} from '@/lib/audioPyGate';
import EarSpeedRow from './EarSpeedRow';

/**
 * One functional service → one button.
 *
 * The panel below this one lists PROCESSES, which is the right shape for
 * starting and stopping them and the wrong shape for choosing what to run —
 * the useful unit is a combination, and the combinations lived nowhere but in
 * ふわふわ's memory. See `src/lib/audioFeatures.ts` for the whole reasoning.
 *
 * ⚠ EVERYTHING COMES THROUGH PROPS AND THE API. Nothing here imports
 * `audioFeatures.ts`: that module pulls in `nativeEar` → `path`, and a
 * `'use client'` component that reaches a module using `path` or `fs` is what
 * broke the 3000 build on 2026-12-18 — `tsc` passes and `node --test` passes,
 * because tests run on the Node side. The feature catalog is served by
 * /api/services for the same reason the server owns it at all: a feature the UI
 * offers but the server cannot start is a promise the house cannot keep.
 */

export interface FeatureSpecLite {
  kind: string;
  key: string;
  usesVoice: boolean;
  supportsConfirm: boolean;
  needsOutsideDevice?: boolean;
}

export interface AudioFeaturePanelProps {
  catalog: FeatureSpecLite[];
  feature: any | null;
  rows: any[];
  running: boolean;
  mics: any[];
  micsLoading: boolean;
  busy: string | null;
  /** The engine's own codes, from /api/services. */
  languages?: string[];
  /** This install's language, for a feature nobody has configured yet. */
  defaultLanguage?: string;
  onReloadMics: () => void;
  onChange: (next: any) => void;
  onStart: () => void;
  onStop: () => void;
  /**
   * Stop, then start again — one call, so the caller owns the ordering.
   *
   * Used by the GPU row after a cuBLAS install: `add_nvidia_dll_dirs` runs at
   * engine import, so a process that started before the packages existed keeps
   * running on the CPU with the DLLs on disk beside it.
   */
  onRestart: () => Promise<void> | void;
}

/**
 * ⚠ RETRACTED 2026-12-21, kept because it was the limit: `const LANGUAGES =
 * ['ja', 'en', 'ru']`. Everything the comment said about the model mapping was
 * true and still is — the server owns it. What was wrong is that three codes
 * are the languages this house happens to use, not the languages the engine
 * supports, and nothing on screen said which of the two the list was. The 100
 * the model actually accepts now arrive from /api/services alongside `catalog`.
 *
 * The house's own three stay FIRST in the dropdown. A hundred alphabetical
 * codes with Japanese at position 40 is complete and unusable.
 */
const HOUSE_LANGUAGES = ['ja', 'en', 'ru'] as const;

/**
 * Language name in the reader's language, from the browser's own ICU tables.
 *
 * No code→name table of ours: a hundred names per UI language is a hundred
 * strings to translate and a hundred to keep correct, and `Intl.DisplayNames`
 * already holds them for every locale. Falls back to the bare code — which is
 * what the engine takes anyway, so the fallback is never wrong, only terser.
 */
function languageName(code: string, uiLang: string): string {
  try {
    const n = new Intl.DisplayNames([uiLang || 'ja'], { type: 'language' }).of(code);
    return n && n !== code ? `${n} (${code})` : code;
  } catch {
    return code;
  }
}

export default function AudioFeaturePanel(props: AudioFeaturePanelProps) {
  const t = useT();
  const { catalog, feature, rows, running, mics, micsLoading, busy } = props;

  const kind = feature?.kind || catalog[0]?.kind || '';
  const spec = catalog.find(c => c.kind === kind);
  // ⚠ The default comes from the SERVER (user_settings.json — the language the
  // beings actually receive), not from the literal 'ja' that was here and not
  // from the browser's own locale. A Russian install transcribing its first
  // session in Japanese would say nothing about why.
  const language = feature?.language || props.defaultLanguage || 'ja';
  const micName = feature?.micName || '';
  const confirm = !!feature?.confirm;
  const dbThreshold = Number(feature?.dbThreshold) > 0 ? Number(feature.dbThreshold) : 0;
  // ⚠ 0, not the library's 2 — and this literal must stay equal to
  // ear_engine.py's `--vad-level` default, or the panel shows a strictness the
  // engine is not using. Pinned by tests/audioFeatures.test.ts, which reads
  // both files: no compiler looks at the two sides of this boundary.
  // Why 0: measured on 1000W and 180W, 2026-12-21 — see VAD_THRESHOLDS.
  const vadLevel = Number.isFinite(Number(feature?.vadLevel)) ? Number(feature.vadLevel) : 0;
  const outsideLanguage = feature?.outsideLanguage || language;
  const outsideDevice = feature?.outsideDevice || '';

  const uiLang = useLanguage();
  const all = (props.languages && props.languages.length ? props.languages : [...HOUSE_LANGUAGES]);
  const others = all.filter(l => !HOUSE_LANGUAGES.includes(l as any));

  const set = (changes: any) => props.onChange({
    kind, language, micName, confirm, dbThreshold, vadLevel, outsideDevice, outsideLanguage, ...changes,
  });

  const languagePicker = (field: 'language' | 'outsideLanguage', language: string, label: string) => (
    <>
      <span className="text-[10px] text-muted-foreground shrink-0">{t(label)}</span>
      <select
        aria-label={t(label)}
        value={language}
        onChange={e => set({ [field]: e.target.value })}
        disabled={!!busy}
        className="px-2 py-1 bg-background border border-border rounded text-xs outline-none focus:ring-1 focus:ring-emerald-500"
      >
        {HOUSE_LANGUAGES.map(l => (
          <option key={l} value={l}>{t(`audio.feature.lang.${l}`)}</option>
        ))}
        {others.length > 0 && <option disabled>──────────</option>}
        {others.map(l => (
          <option key={l} value={l}>{languageName(l, uiLang)}</option>
        ))}
        {/* A saved code the served list does not contain is shown as itself
            rather than dropped — silently selecting a different language is
            the one outcome this control must never produce. */}
        {language && !all.includes(language) && <option value={language}>{language}</option>}
      </select>
    </>
  );

  // ── The output endpoint the second ear captures ────────────────────────────
  // Asked for only by the feature that has one, and only when it is selected:
  // enumerating loopback endpoints costs a Python process, and a machine using
  // the microphone feature has no use for the answer.
  const [loopbacks, setLoopbacks] = React.useState<{ index: number; name: string }[]>([]);
  const [houseOutputs, setHouseOutputs] = React.useState<string[]>([]);
  const [loopbacksLoading, setLoopbacksLoading] = React.useState(false);
  const [loopbacksAsked, setLoopbacksAsked] = React.useState(false);

  const reloadLoopbacks = React.useCallback(async () => {
    setLoopbacksLoading(true);
    try {
      const res = await fetch('/api/services', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'loopbacks' }),
      });
      if (res.ok) {
        const d = await res.json();
        setLoopbacks(Array.isArray(d.devices) ? d.devices : []);
        setHouseOutputs(Array.isArray(d.outputs) ? d.outputs : []);
      }
    } catch {
      /* keep the previous answer rather than replacing a measured list with [] */
    } finally {
      setLoopbacksLoading(false);
      setLoopbacksAsked(true);
    }
  }, []);

  React.useEffect(() => {
    if (spec?.needsOutsideDevice && !loopbacksAsked) void reloadLoopbacks();
  }, [spec?.needsOutsideDevice, loopbacksAsked, reloadLoopbacks]);

  // ⚠ The SAME function the server composes with, not a copy of it.
  // audioOutputCollision.ts imports nothing, which is what makes it reachable
  // from a client component — see its header for why the twelve lines are not
  // written twice with a test comparing their spelling.
  const collision = React.useMemo(
    () => collidesWithOutput(outsideDevice, houseOutputs),
    [outsideDevice, houseOutputs],
  );

  const upCount = rows.filter(r => r.running).length;
  const missing = rows.filter(r => !r.pathExists).map(r => r.path);

  // ── Python packages for the sinks ──────────────────────────────────────────
  // Fetched here rather than passed down: /api/services answers on every poll
  // of the process list, and asking an interpreter what it has costs a process
  // spawn. This asks once on mount, and then only while an install is running.
  const [pyStatus, setPyStatus] = React.useState<PyDepsStatus | null>(null);
  const [pyJob, setPyJob] = React.useState<PyDepsJobView | null>(null);
  const [pyStartedAt, setPyStartedAt] = React.useState<number | null>(null);
  const [pyTick, setPyTick] = React.useState(0);

  const refreshPy = React.useCallback(async () => {
    try {
      const res = await fetch('/api/audio/py-setup');
      if (!res.ok) return;
      const d = await res.json();
      setPyStatus(d);
      setPyJob(d.job || null);
      setPyStartedAt(d.job?.startedAt ?? null);
    } catch {
      /* leaving the previous answer in place is better than replacing a true
         one with a guess; the panel keeps showing what was last measured */
    }
  }, []);

  React.useEffect(() => { void refreshPy(); }, [refreshPy]);

  const pyPhase = pyDepsPhase(pyStatus, pyJob);
  const pyActionable = pyDepsActionable(pyPhase);
  const pySecs = pyStartedAt ? Math.max(0, Math.round((Date.now() - pyStartedAt) / 1000)) : 0;

  React.useEffect(() => {
    if (pyPhase !== 'installing') return;
    // Two jobs in one timer: advance the seconds a reader watches, and re-ask
    // the server. ⚠ The elapsed count is what tells "still working" apart from
    // "stopped" — ふわふわ, 2026-12-17.
    const id = setInterval(() => { setPyTick(n => n + 1); void refreshPy(); }, 2000);
    return () => clearInterval(id);
  }, [pyPhase, refreshPy]);
  void pyTick; // read only to force the elapsed figure to re-render

  const installPyDeps = React.useCallback(async () => {
    // Optimistic only about the PHASE, never about the outcome: the server
    // decides done/failed by asking the interpreter again after pip exits.
    setPyJob({ phase: 'running', detail: '' });
    setPyStartedAt(Date.now());
    try {
      await fetch('/api/audio/py-setup', { method: 'POST' });
    } catch {
      /* the poll below will read the real state */
    }
    void refreshPy();
  }, [refreshPy]);

  return (
    <div className="px-6 py-3 border-b border-border shrink-0 space-y-2 bg-emerald-500/[0.04]">
      <div className="flex items-center gap-2 flex-wrap">
        <Mic size={14} className="text-muted-foreground shrink-0" />
        <span className="text-[11px] font-semibold shrink-0">{t('audio.feature.label')}</span>
        <select
          value={kind}
          onChange={e => set({ kind: e.target.value })}
          disabled={!!busy}
          className="px-2 py-1 bg-background border border-border rounded text-xs outline-none focus:ring-1 focus:ring-emerald-500 flex-1 min-w-[14rem]"
        >
          {catalog.map(c => (
            <option key={c.kind} value={c.kind}>{t(`audio.feature.${c.key}`)}</option>
          ))}
        </select>

        <button
          onClick={running ? props.onStop : props.onStart}
          disabled={!!busy || !kind}
          className={
            'px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 shrink-0 transition-colors disabled:opacity-40 disabled:cursor-not-allowed ' +
            (running
              ? 'bg-red-500/15 text-red-600 dark:text-red-400 hover:bg-red-500/25'
              : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25')
          }
        >
          {busy === 'feature'
            ? <Loader2 size={13} className="animate-spin" />
            : running ? <Square size={13} /> : <Play size={13} />}
          {running ? t('audio.feature.stop') : t('audio.feature.start')}
        </button>
      </div>

      {spec && <p className="text-[10px] text-muted-foreground pl-6">{t(`audio.feature.${spec.key}Desc`)}</p>}

      <div className="flex items-center gap-2 flex-wrap pl-6">
        {languagePicker('language', language, spec?.needsOutsideDevice ? 'audio.feature.micLanguage' : 'audio.feature.language')}

        <span className="text-[10px] text-muted-foreground shrink-0 ml-2">{t('audio.feature.mic')}</span>
        <select
          value={micName}
          onChange={e => set({ micName: e.target.value })}
          disabled={!!busy}
          className="px-2 py-1 bg-background border border-border rounded text-xs outline-none focus:ring-1 focus:ring-emerald-500 max-w-[20rem] flex-1 min-w-[10rem]"
        >
          {/* Empty means the OS default input. Said plainly rather than left
              blank: on 2026-12-20 ふわふわ's ear bound "Microphone (3- USB PnP
              Sound De" with nothing selected, and the panel's text at the time
              claimed the device came from device_settings.json — a true
              sentence about the voice changer, printed about the ear. */}
          <option value="">{t('audio.feature.micDefault')}</option>
          {mics.map((m: any) => <option key={m.index} value={m.name}>{m.name}</option>)}
          {!!micName && !mics.some((m: any) => m.name === micName) && (
            <option value={micName}>{micName}{t('audio.feature.micAbsent')}</option>
          )}
        </select>
        <button
          onClick={props.onReloadMics}
          disabled={!!busy || micsLoading}
          className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-40 shrink-0"
          title={t('audio.reloadMics')}
        >
          {micsLoading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
        </button>
      </div>

      {/* Microphone sensitivity, in the unit recognize.exe has always used.
          ふわふわ, 2026-12-21: the same physical microphone runs away on 1000W
          and behaves on 180W, and the suppression that existed before is gone.
          0 means "measure the room at startup", which is what every machine did
          until now — so this control appears without changing anybody's setup
          until they move it. */}
      <div className="flex items-center gap-2 flex-wrap pl-6">
        <span className="text-[10px] text-muted-foreground shrink-0">{t('audio.feature.sensitivity')}</span>
        <input
          type="range"
          min={0}
          max={96}
          step={1}
          value={dbThreshold}
          onChange={e => set({ dbThreshold: Number(e.target.value) })}
          disabled={!!busy}
          className="accent-emerald-500 w-40"
        />
        <span className="text-[10px] font-mono text-muted-foreground shrink-0 w-28">
          {dbThreshold > 0
            ? `${dbThreshold} dB ≈ rms ${Math.round(10 ** (dbThreshold / 20))}`
            : t('audio.feature.sensitivityAuto')}
        </span>

        <span className="text-[10px] text-muted-foreground shrink-0 ml-2">{t('audio.feature.vad')}</span>
        <select
          value={String(vadLevel)}
          onChange={e => set({ vadLevel: Number(e.target.value) })}
          disabled={!!busy}
          className="px-2 py-1 bg-background border border-border rounded text-xs outline-none focus:ring-1 focus:ring-emerald-500"
        >
          {/* ⚠ The marker below follows the default, which moved 2→0 on
              2026-12-22. Left pointing at 2, it would have labelled the one
              setting both of ふわふわ's machines had to move away from as
             「既定」. */}
          {[0, 1, 2, 3].map(n => (
            <option key={n} value={String(n)}>{n}{n === 0 ? t('audio.feature.vadDefault') : ''}</option>
          ))}
        </select>
      </div>

      {/* The output endpoint whose sound the second ear transcribes. Offered
          only by the feature that has one, so no other setup grows a control
          it cannot use. */}
      {spec?.needsOutsideDevice && (
        <div className="space-y-1 pl-6">
          <div className="flex items-center gap-2 flex-wrap">
            {languagePicker('outsideLanguage', outsideLanguage, 'audio.feature.outsideLanguage')}
            <span className="text-[10px] text-muted-foreground shrink-0">{t('audio.feature.outside')}</span>
            <select
              value={outsideDevice}
              onChange={e => set({ outsideDevice: e.target.value })}
              disabled={!!busy}
              className="px-2 py-1 bg-background border border-border rounded text-xs outline-none focus:ring-1 focus:ring-emerald-500 max-w-[22rem] flex-1 min-w-[10rem]"
            >
              <option value="">{t('audio.feature.outsideDefault')}</option>
              {loopbacks.map(d => <option key={d.index} value={d.name}>{d.name}</option>)}
              {!!outsideDevice && !loopbacks.some(d => d.name === outsideDevice) && (
                <option value={outsideDevice}>{outsideDevice}{t('audio.feature.micAbsent')}</option>
              )}
            </select>
            <button
              onClick={reloadLoopbacks}
              disabled={!!busy || loopbacksLoading}
              className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-40 shrink-0"
              title={t('audio.reloadMics')}
            >
              {loopbacksLoading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
            </button>
          </div>
          {/* ⚠ Said here, where the choice is made. The cost of getting this
              wrong is the being hearing itself — its own sentence returns as an
              outside voice, lands in ear_log.txt, and can be read out again. */}
          {collision && (
            <p className="text-[10px] text-amber-600 dark:text-amber-400">
              {t('audio.feature.outsideCollision').replace('{device}', collision)}
            </p>
          )}
          {!collision && loopbacksAsked && loopbacks.length === 0 && (
            <p className="text-[10px] text-amber-600 dark:text-amber-400">{t('audio.feature.outsideNone')}</p>
          )}
          <p className="text-[10px] text-muted-foreground">{t('audio.feature.outsideHelp')}</p>
        </div>
      )}

      {spec?.supportsConfirm && (
        <label className="flex items-center gap-2 pl-6 text-[10px] text-muted-foreground cursor-pointer">
          <input
            type="checkbox"
            checked={confirm}
            onChange={e => set({ confirm: e.target.checked })}
            disabled={!!busy}
            className="accent-emerald-500"
          />
          {t('audio.feature.confirm')}
        </label>
      )}

      {/* The Python packages the sinks import. See lib/audioPyGate.ts for why
          `ready` is a sentence and not a silence. */}
      <div className="flex items-center gap-2 flex-wrap pl-6">
        <span
          className={
            'text-[10px] shrink-0 ' +
            (pyPhase === 'ready'
              ? 'text-muted-foreground'
              : pyPhase === 'installing'
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-amber-600 dark:text-amber-400')
          }
        >
          {pyPhase === 'ready' && `✓ ${t('audio.feature.pyReady')}`}
          {pyPhase === 'installing' && `${t('audio.feature.pyInstalling')}${pySecs ? ` (${pySecs}s)` : ''}`}
          {pyPhase === 'missing' && `${t('audio.feature.pyMissing')}: ${(pyStatus?.missing || []).join(', ')}`}
          {pyPhase === 'failed' && `${t('audio.feature.pyFailed')}: ${pyJob?.detail || ''}`}
          {pyPhase === 'no-python' && t('audio.feature.pyNoPython')}
          {pyPhase === 'unreadable' && t('audio.feature.pyUnreadable')}
          {pyPhase === 'absent' && t('audio.feature.pyAbsent')}
        </span>
        {/* The interpreter, named. Printed in every state that HAS one, because
            "which Python is this?" is a question ふわふわ asked on three
            separate nights and the answer was in a log she does not read. */}
        {pyStatus?.python && (
          <span className="text-[10px] font-mono text-muted-foreground/70 break-all">{pyStatus.python}</span>
        )}
        {pyActionable && (
          <button
            onClick={installPyDeps}
            disabled={!!busy || pyPhase === 'installing'}
            className="px-2 py-1 text-[10px] font-semibold rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 shrink-0 disabled:opacity-40"
          >
            {t('audio.feature.pyInstall')}
          </button>
        )}
      </div>

      {/* Graphics card or CPU — beside the button that starts the ear, which is
          where トカゲくん sent it on 2026-12-24 after a day of it being two
          screens away in Preferences. It owns its own fetching and refreshing;
          see EarSpeedRow for why each trigger is an event and not a clock. */}
      <EarSpeedRow running={running} busy={busy} onRestart={props.onRestart} />

      {/* What this feature is made of, right now. Shown because a combination
          that a person cannot see is the thing this layer exists to replace —
          and because a row whose file is missing has to be nameable. */}
      {rows.length > 0 && (
        <div className="pl-6 text-[10px] font-mono text-muted-foreground space-y-0.5">
          {rows.map((r: any) => (
            <div key={r.id} className="flex items-center gap-1.5">
              <span className={r.running ? 'text-emerald-500' : 'text-muted-foreground/50'}>●</span>
              <span className={r.pathExists ? '' : 'text-red-500'}>{r.label}</span>
            </div>
          ))}
          <div className="pt-0.5 not-italic">
            {running
              ? t('audio.feature.allUp')
              : t('audio.feature.someUp').replace('{n}', String(upCount)).replace('{total}', String(rows.length))}
          </div>
          {missing.length > 0 && (
            <div className="text-red-500">{t('audio.feature.missing')}: {missing.join(' / ')}</div>
          )}
        </div>
      )}
    </div>
  );
}
