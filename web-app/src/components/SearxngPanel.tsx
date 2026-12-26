'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Search, Loader2, AlertTriangle, Check, Download, Play } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { SearxngPanelKind } from '@/lib/searxngInstance';

/**
 * This house's own search instance — is it there, is it up, whose process is it.
 *
 * WHY THIS PANEL EXISTS (トカゲくん, 2026-12-27)
 *   Two installations on one machine, the same commit, and opposite reports:
 *   every search working in one, "bot-check" for every query in the other. The
 *   state sat in a variable inside the server process and was written nowhere —
 *   so the person holding both machines could not tell them apart, and said so:
 *   "なぜ拒否されてしまうのだろう". The state had to become readable before it
 *   could become fixable. His own suggestion was this row.
 *
 * WHY 'ready-shared' IS ITS OWN LINE
 *   Three installations on this machine rendezvous on the same port, and the
 *   one that spawned the process is not necessarily the one you are looking at.
 *   "another installation owns it" is the fact that explains what happens next
 *   when that one is shut down, so it is said out loud rather than smoothed
 *   into a green check.
 */

interface Probe {
  at: number;
  ms: number;
  query: string;
  results: number;
  answeredBy: string[];
  unresponsive: string[];
  unknown: string[];
  error?: string;
}

interface Status {
  installed: boolean;
  kind: SearxngPanelKind;
  error?: string;
  pid?: number;
  url: string;
  job?: { running: boolean; ok?: boolean; tail: string[] } | null;
  probe?: Probe | null;
}

export default function SearxngPanel() {
  const t = useT();
  const [st, setSt] = useState<Status | null>(null);
  const [busy, setBusy] = useState<'' | 'start' | 'install' | 'probe'>('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/searxng', { cache: 'no-store' });
      if (r.ok) setSt((await r.json()) as Status);
    } catch { /* the panel simply shows nothing new */ }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // ⚠ Polling is driven by an EVENT (an install running), not by a clock that
  // ticks forever on an idle Preferences screen — the same rule the ear speed
  // row follows. An idle panel asks once.
  useEffect(() => {
    if (!st?.job?.running) {
      if (timer.current) { clearTimeout(timer.current); timer.current = null; }
      return;
    }
    timer.current = setTimeout(() => { void load(); }, 2000);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [st?.job?.running, st, load]);

  const post = async (action: 'start' | 'install' | 'probe') => {
    setBusy(action);
    try {
      const r = await fetch('/api/searxng', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (r.ok) setSt((await r.json()) as Status);
    } catch { /* leave the previous state on screen rather than inventing one */ }
    setBusy('');
    void load();
  };

  const kind = st?.kind;
  const installing = !!st?.job?.running;

  const line = (): { icon: React.ReactNode; text: string } => {
    switch (kind) {
      case 'ready-owned':
        return { icon: <Check size={13} className="text-emerald-500" />, text: t('settings.searxng.state.readyOwned') };
      case 'ready-shared':
        return { icon: <Check size={13} className="text-emerald-500" />, text: t('settings.searxng.state.readyShared') };
      case 'starting':
        return { icon: <Loader2 size={13} className="animate-spin text-indigo-400" />, text: t('settings.searxng.state.starting') };
      case 'failed':
        return { icon: <AlertTriangle size={13} className="text-destructive" />, text: t('settings.searxng.state.failed') };
      case 'not-installed':
        return { icon: <AlertTriangle size={13} className="text-amber-500" />, text: t('settings.searxng.state.notInstalled') };
      case 'idle':
        return { icon: <Search size={13} className="opacity-60" />, text: t('settings.searxng.state.idle') };
      default:
        return { icon: <Loader2 size={13} className="animate-spin opacity-50" />, text: '' };
    }
  };
  const { icon, text } = line();

  return (
    <div>
      <h4 className="text-sm font-semibold flex items-center gap-2 mb-1">
        <Search size={14} /> {t('settings.searxng.heading')}
      </h4>
      <div className="text-xs opacity-70 leading-relaxed mb-2">{t('settings.searxng.intro')}</div>

      <div className="flex items-center gap-2 text-sm">
        {icon}
        <span className="text-foreground">{text}</span>
        {st?.pid ? <span className="text-[11px] opacity-50 font-mono">pid {st.pid}</span> : null}
        {kind && kind !== 'not-installed' && (
          <span className="text-[11px] opacity-50 font-mono">{st?.url}</span>
        )}
      </div>

      {kind === 'failed' && st?.error && (
        <div className="mt-1 text-xs text-destructive/90 font-mono break-all leading-relaxed">{st.error}</div>
      )}

      <div className="flex items-center gap-2 mt-2">
        {st && st.installed && kind !== 'ready-owned' && kind !== 'ready-shared' && (
          <button
            onClick={() => void post('start')}
            disabled={busy !== '' || installing}
            className="px-2 py-1 text-xs rounded border border-border hover:bg-accent disabled:opacity-50 flex items-center gap-1"
          >
            {busy === 'start' ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
            {t('settings.searxng.start')}
          </button>
        )}
        {st && st.installed && (
          <button
            onClick={() => void post('probe')}
            disabled={busy !== '' || installing}
            className="px-2 py-1 text-xs rounded border border-border hover:bg-accent disabled:opacity-50 flex items-center gap-1"
          >
            {busy === 'probe' ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />}
            {t('settings.searxng.probe')}
          </button>
        )}
        {st && !st.installed && (
          <button
            onClick={() => void post('install')}
            disabled={busy !== '' || installing}
            className="px-2 py-1 text-xs rounded border border-border hover:bg-accent disabled:opacity-50 flex items-center gap-1"
          >
            {installing || busy === 'install' ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
            {t('settings.searxng.install')}
          </button>
        )}
      </div>

      {/* ⚠ THE READING THAT CAN COME OUT BADLY (2026-12-27)
          The state row above says "running", and on the day two houses could
          not search at all it said "running" and was right. What it cannot say
          is whether anything ANSWERS. This block is one real query: how many
          results, which engines they came from, which engines failed, and
          which names this instance did not know. Zero results with a healthy
          process is the exact state the row above renders as a green check. */}
      {st?.probe && (
        <div className="mt-2 text-[11px] leading-relaxed">
          <div className="opacity-60 font-mono break-all">
            {t('settings.searxng.probe.query')
              .replace('{q}', st.probe.query)
              .replace('{ms}', String(st.probe.ms))}
          </div>
          {st.probe.error ? (
            <div className="text-destructive/90 font-mono break-all">
              {t('settings.searxng.probe.failed')}: {st.probe.error}
            </div>
          ) : (
            <>
              <div className={st.probe.results > 0 ? 'text-emerald-500' : 'text-amber-500'}>
                {st.probe.results > 0
                  ? t('settings.searxng.probe.hits').replace('{n}', String(st.probe.results))
                  : t('settings.searxng.probe.zero')}
              </div>
              {st.probe.answeredBy.length > 0 && (
                <div className="opacity-70 font-mono break-all">
                  {t('settings.searxng.probe.answeredBy').replace('{list}', st.probe.answeredBy.join(', '))}
                </div>
              )}
              {st.probe.unresponsive.length > 0 && (
                <div className="text-amber-500/90 font-mono break-all">
                  {t('settings.searxng.probe.unresponsive').replace('{list}', st.probe.unresponsive.join(', '))}
                </div>
              )}
              {st.probe.unknown.length > 0 && (
                <div className="text-amber-500/90 font-mono break-all">
                  {t('settings.searxng.probe.unknown').replace('{list}', st.probe.unknown.join(', '))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ⚠ The installer's own last lines, not a progress bar. It fetches about
          110 MB and then runs pip, and ふわふわ's rule is that a wait with
          nothing to read cannot be told apart from a wait that has stopped. */}
      {st?.job && (installing || st.job.tail.length > 0) && (
        <div className="mt-2 text-[11px] font-mono opacity-70 leading-relaxed whitespace-pre-wrap break-all">
          {installing ? `${t('settings.searxng.installing')}\n` : ''}
          {st.job.tail.slice(-6).join('\n')}
        </div>
      )}
    </div>
  );
}
