'use client';

// Preferences -> API Keys, last section: the Google AI Studio route.
//
// It sits with the API keys because it answers the same question for one
// route — "can this install reach it" — but it is not a key: the turn goes
// through a signed-in browser window and a Drive folder (lib/aiStudioBridge).
//
// The panel shows each condition separately. A single "ready / not ready"
// would leave the person guessing which of five things is missing, and three
// of the five are theirs to do outside Memorhiza (see the text under it).
//
// Clear is a two-step button, not window.confirm: a native confirm cannot be
// accepted from an automated browser, and a confirmation nobody can test is
// not one worth shipping.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, LogIn, Trash2, Check, Minus } from 'lucide-react';
import { useT, Tx } from '@/lib/i18n';

type Status = {
  engine: boolean; venv: boolean; profile: boolean; drive: boolean; template: boolean;
  driveDir?: string; ready: boolean; probeError?: string;
  noDesktop?: boolean; stateDir?: string;
  job: { phase: string; tail: string[]; error?: string };
  clearError?: string;
};

const RUNNING = new Set(['venv', 'packages', 'browser', 'login']);

export default function AiStudioSetupPanel() {
  const t = useT();
  const [st, setSt] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/aistudio', { cache: 'no-store' });
      if (r.ok) setSt(await r.json());
    } catch { /* keep what is shown */ }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // Poll only while a job is running; an idle panel asks once.
  const running = !!st && RUNNING.has(st.job.phase);
  useEffect(() => {
    if (!running) return;
    timer.current = setTimeout(() => { void load(); }, 2000);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [running, st, load]);

  const post = async (action: 'login' | 'clear') => {
    setBusy(true); setClearError(null);
    try {
      const r = await fetch('/api/aistudio', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) });
      const j = await r.json().catch(() => null);
      if (j && typeof j === 'object' && 'job' in j) setSt(j);
      if (action === 'clear' && j?.clearError) setClearError(String(j.clearError));
    } catch { /* the next load shows the truth */ }
    setBusy(false); setArmed(false);
  };

  const Row = ({ ok, k }: { ok: boolean; k: string }) => (
    <li className="flex items-start gap-1.5">
      {ok ? <Check className="w-3 h-3 mt-0.5 text-emerald-500 shrink-0" /> : <Minus className="w-3 h-3 mt-0.5 text-amber-500 shrink-0" />}
      <span className={ok ? 'text-foreground/80' : 'text-amber-500'}>{t(k)}</span>
    </li>
  );

  const phase = st?.job.phase || 'idle';
  return (
    <div className="pt-3 border-t border-border">
      <label className="text-xs font-medium text-muted-foreground mb-1 block">{t('settings.aistudio.heading')}</label>
      <div className="text-[10px] text-muted-foreground leading-relaxed mb-2"><Tx k="settings.aistudio.intro" /></div>

      {/* A server with no desktop cannot show the log-in window at all, so the
          button is taken away rather than left to fail: the .bat below is the
          only way in from here. Clear still works — deleting a folder needs no
          window. */}
      {st?.noDesktop && (
        <p className="text-[10px] text-amber-500 leading-relaxed mb-2">
          {t('settings.aistudio.noDesktop')}
          {st.stateDir ? <code className="ml-1 px-1 py-0.5 rounded bg-input text-foreground break-all">{st.stateDir}\aistudio_login.bat</code> : null}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 mb-2">
        <button
          type="button"
          disabled={busy || running || !!st?.noDesktop}
          onClick={() => post('login')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs"
        >
          {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogIn className="w-3.5 h-3.5" />}
          {t('settings.aistudio.login')}
        </button>
        {!armed ? (
          <button
            type="button"
            disabled={busy || running || !st?.profile}
            onClick={() => setArmed(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-border hover:border-red-400 disabled:opacity-50 text-xs text-foreground"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {t('settings.aistudio.clear')}
          </button>
        ) : (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => post('clear')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-xs"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {t('settings.aistudio.clearConfirm')}
            </button>
            <button type="button" onClick={() => setArmed(false)} className="px-2 py-1.5 text-xs text-muted-foreground hover:text-foreground">
              {t('settings.aistudio.cancel')}
            </button>
          </>
        )}
      </div>

      {phase !== 'idle' && (
        <div className={`text-[10px] leading-relaxed mb-2 ${phase === 'error' ? 'text-red-400' : 'text-amber-500'}`}>
          {t(`settings.aistudio.phase.${phase}`)}
          {phase === 'error' && st?.job.error ? ` ${st.job.error}` : ''}
          {running && st?.job.tail?.length ? (
            <pre className="mt-1 text-[10px] text-muted-foreground whitespace-pre-wrap break-all">{st.job.tail.slice(-3).join('\n')}</pre>
          ) : null}
        </div>
      )}
      {clearError && <p className="text-[10px] text-red-400 leading-relaxed mb-2">{clearError}</p>}

      {st && (
        <ul className="text-[10px] leading-relaxed space-y-0.5 mb-2">
          <Row ok={st.venv} k="settings.aistudio.check.venv" />
          <Row ok={st.profile} k="settings.aistudio.check.profile" />
          <Row ok={st.drive} k="settings.aistudio.check.drive" />
          <Row ok={st.template} k="settings.aistudio.check.template" />
        </ul>
      )}
      {st?.drive && st.driveDir && (
        <p className="text-[10px] text-muted-foreground leading-relaxed mb-2 break-all">
          {t('settings.aistudio.driveDir')} <code className="px-1 py-0.5 rounded bg-input text-foreground">{st.driveDir}</code>
        </p>
      )}

      {st?.venv && st.stateDir && (
        <p className="text-[10px] text-muted-foreground leading-relaxed mb-2 break-all">
          {t('settings.aistudio.batHelp')} <code className="px-1 py-0.5 rounded bg-input text-foreground">{st.stateDir}</code>
        </p>
      )}

      <div className="text-[10px] text-muted-foreground leading-relaxed space-y-1.5">
        <div><Tx k="settings.aistudio.driveHelp" /></div>
        <div><Tx k="settings.aistudio.templateHelp" /></div>
        <div className="text-amber-500/90"><Tx k="settings.aistudio.dataHelp" /></div>
        <div><Tx k="settings.aistudio.limitsHelp" /></div>
      </div>
    </div>
  );
}
