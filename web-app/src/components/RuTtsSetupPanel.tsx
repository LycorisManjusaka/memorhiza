'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DownloadCloud, Loader2, Check, AlertTriangle } from 'lucide-react';
import { useT } from '@/lib/i18n';

/**
 * One button for the Russian TTS engine's dependencies and model downloads.
 *
 * It sits inside the vosk-tts row of Preferences → VRChat/Audio, because that
 * is where a person already looks when that engine will not start — not behind
 * a separate screen they would have to be told about.
 *
 * It renders NOTHING when the engine is already set up and idle. A control
 * that is present and green on every install trains people to stop reading
 * this area (the same reason the "N calls arrived together" notice was removed
 * from the AI Studio route on 2026-12-19: a notice that fires on the normal
 * case is noise, and after that the real one is read as noise too).
 */
export default function RuTtsSetupPanel({ onChanged }: { onChanged?: () => void }) {
  const t = useT();
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const pollRef = useRef<any>(null);
  const wasRunning = useRef(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/tts/ru-setup');
      const d = await r.json();
      setData(d);
      const running = d?.job?.phase === 'running';
      // Tell the parent once, on the edge: the engine row's "configured" and
      // status badge can both change when a setup finishes.
      if (wasRunning.current && !running) onChanged?.();
      wasRunning.current = running;
      return running;
    } catch {
      return false;
    }
  }, [onChanged]);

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

  const start = useCallback(async () => {
    setBusy(true);
    try {
      await fetch('/api/tts/ru-setup', { method: 'POST' });
      await load();
      poll();
    } finally {
      setBusy(false);
    }
  }, [load, poll]);

  if (!data) return null;

  const st = data.state || {};
  const phase = data?.job?.phase;
  const ready = st.bundled && st.deps && st.vosk && st.ruaccent;
  const running = phase === 'running';
  const failed = phase === 'failed';

  // Nothing to say: set up, nothing running, nothing broken.
  if (ready && !running && !failed) return null;

  return (
    <div className="mt-1.5 p-2 rounded-md border border-border bg-muted/30 space-y-1.5">
      <div className="flex items-center gap-2 flex-wrap">
        <button
          onClick={start}
          disabled={busy || running}
          className="text-[10px] px-2 py-1 rounded transition disabled:opacity-35 disabled:cursor-not-allowed bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/25 flex items-center gap-1"
        >
          {running
            ? <Loader2 size={11} className="animate-spin" />
            : failed ? <AlertTriangle size={11} /> : <DownloadCloud size={11} />}
          {running ? t('settings.rutts.working')
            : failed ? t('settings.rutts.retry')
            : t('settings.rutts.prepare')}
        </button>
        <span className="text-[10px] text-muted-foreground">
          {/* Three facts, each one measured by looking at the disk. */}
          <Dot ok={st.deps} label={t('settings.rutts.deps')} />
          {' · '}
          <Dot ok={st.vosk} label={t('settings.rutts.voice')} />
          {' · '}
          <Dot ok={st.ruaccent} label={t('settings.rutts.stress')} />
        </span>
      </div>

      {/* The sentence the server built. Shown verbatim — including the exact
          error text — because a download that failed silently is the thing
          this panel exists to make visible. */}
      <p className={`text-[10px] font-mono leading-relaxed ${failed ? 'text-rose-600 dark:text-rose-400' : 'text-muted-foreground'}`}>
        {data.message}
      </p>

      {/* The one failure Memorhiza authors itself, said in the reader's
          language and with the next step in it. The verbatim line above stays:
          it names which folder was searched, which a translated sentence
          cannot. ふわふわ, 2026-12-19: a new user's first explanation was this
          case, in English, telling them to run pip on a file they could not
          find. */}
      {failed && data?.job?.code === 'no-python' && (
        <p className="text-[10px] text-rose-600 dark:text-rose-400 leading-relaxed">
          {t('settings.rutts.nopython')}{' '}
          <a
            href="https://www.python.org/downloads/windows/"
            target="_blank"
            rel="noreferrer"
            className="underline hover:opacity-80"
          >
            python.org
          </a>
        </p>
      )}

      {!ready && !running && (
        <p className="text-[10px] text-muted-foreground leading-relaxed">
          {t('settings.rutts.help')}
        </p>
      )}
      {/* Where the full text of a failure is. The sentence above is bounded —
          it has to fit under a button — and on 2026-12-19 that bound ate the
          only part that mattered: pip's verdict ("No matching distribution
          found for pip") names no cause, and the cause was in the retry lines
          the screen dropped. This path is how a machine the author cannot
          reach can still hand over the whole thing. */}
      {data?.paths?.log && (
        <p className="text-[10px] text-rose-600/80 dark:text-rose-400/80 leading-relaxed">
          {t('settings.rutts.log')}<br />
          <span className="font-mono opacity-80">{data.paths.log}</span>
        </p>
      )}
      {data?.paths?.models && (
        <p className="text-[10px] text-muted-foreground leading-relaxed">
          {t('settings.rutts.where')}<br />
          <span className="font-mono opacity-80">{data.paths.models}</span>
        </p>
      )}
      {/* Only on a machine that actually fetched one — the answer to "I could
          not find where the ComfyUI-style Python is". */}
      {data?.paths?.runtime && (
        <p className="text-[10px] text-muted-foreground leading-relaxed">
          {t('settings.rutts.runtime')}<br />
          <span className="font-mono opacity-80">{data.paths.runtime}</span>
        </p>
      )}
      {/* Which Python runs the engine here, printed on EVERY machine.
          2026-12-20: the line above is silent on a machine that resolved to a
          venv or that has not fetched anything, which is both machines in this
          house — so "where is the bundled Python?" had no answer on screen, and
          the folder a person went looking for was one I had named in a report
          rather than one the resolver had chosen. */}
      {data?.paths?.interpreter && (
        <p className="text-[10px] text-muted-foreground leading-relaxed">
          {t('settings.rutts.interpreter')}<br />
          <span className="font-mono opacity-80">{data.paths.interpreter}</span>
          {data.paths.interpreterVia && (
            <span className="opacity-60"> — {t(`settings.rutts.via.${data.paths.interpreterVia}`)}</span>
          )}
        </p>
      )}
    </div>
  );
}

function Dot({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}>
      {ok ? <Check size={9} className="inline -mt-0.5" /> : '○'} {label}
    </span>
  );
}
