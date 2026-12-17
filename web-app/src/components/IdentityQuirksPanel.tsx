"use client";

import React, { useState, useCallback } from 'react';
import { Plus, Trash2, ChevronRight, ChevronDown, Save } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { fetchJsonSafe } from '@/lib/fetchJson';
import { warnOnPattern, type QuirkRules } from '@/lib/voiceQuirks';

interface Row { pattern: string; repl: string }

/**
 * One identity's speech quirks, as a collapsed panel under its voice picker.
 *
 * Rows are an ARRAY here, not the Record the file stores. Editing the key of a
 * Record in React means rebuilding the object on every keystroke, which moves
 * the input and loses the caret; an array keeps each row's identity stable
 * while its pattern is being typed. The array is collapsed back to a Record on
 * save, where a duplicated pattern resolves last-wins — the same rule the JSON
 * file itself has.
 *
 * Saving is an explicit button, unlike the debounced auto-save of the identity
 * list above it. A half-typed regular expression is a valid string and would be
 * persisted by a debounce; a half-typed NAME is harmless. The asymmetry is in
 * the data, so the control differs.
 */
export default function IdentityQuirksPanel({ name, allNames }: { name: string; allNames: string[] }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [unshown, setUnshown] = useState<string[]>([]);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    // EVERY identity name, not just this one. The route reports which keys it
    // is not showing; given one name it would report every OTHER person in the
    // house as an unknown key — a warning that is false and alarming at once.
    const data = await fetchJsonSafe<any>(
      `/api/voice-quirks?names=${encodeURIComponent(allNames.join('\n'))}`,
      { quirks: {}, unshown: [] },
    );
    const mine: QuirkRules = (data?.quirks?.[name] ?? {}) as QuirkRules;
    setRows(Object.entries(mine).map(([pattern, repl]) => ({ pattern, repl: String(repl) })));
    setUnshown(Array.isArray(data?.unshown) ? data.unshown : []);
    setLoaded(true);
  }, [name, allNames]);

  const toggle = useCallback(() => {
    const next = !open;
    setOpen(next);
    // Fetch on first open, not on mount: a house with twenty identities would
    // otherwise fire twenty requests for a file almost nobody opens.
    if (next && !loaded) void load();
  }, [open, loaded, load]);

  const save = useCallback(async () => {
    const rules: QuirkRules = {};
    for (const r of rows) {
      const p = r.pattern.trim();
      if (!p) continue;
      rules[p] = r.repl;
    }
    const res = await fetchJsonSafe<any>('/api/voice-quirks', null, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, rules }),
    });
    if (!res || res.error) {
      setStatus({ ok: false, text: res?.error || t('quirks.err.saveFailed') });
      return;
    }
    setStatus({ ok: true, text: t('quirks.saved') });
    setTimeout(() => setStatus(null), 2000);
  }, [rows, name, t]);

  const update = (i: number, patch: Partial<Row>) =>
    setRows(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  return (
    <div className="pt-1">
      <button
        onClick={toggle}
        className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
      >
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        {t('quirks.toggle')}
        {rows.length > 0 && <span className="opacity-70">({rows.length})</span>}
      </button>

      {open && (
        <div className="mt-2 pl-3 border-l border-border space-y-2">
          <p className="text-[10px] text-muted-foreground">{t('quirks.intro')}</p>

          {!loaded ? (
            <p className="text-[10px] text-muted-foreground">{t('quirks.loading')}</p>
          ) : (
            <>
              {rows.length === 0 && (
                <p className="text-[10px] text-muted-foreground">{t('quirks.empty')}</p>
              )}
              {rows.map((r, i) => {
                const warn = warnOnPattern(r.pattern);
                return (
                  <div key={i} className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={r.pattern}
                        onChange={e => update(i, { pattern: e.target.value })}
                        placeholder={t('quirks.patternPh')}
                        className="flex-1 min-w-0 px-2 py-1 bg-background border border-border rounded text-xs font-mono outline-none"
                      />
                      <span className="text-muted-foreground text-xs shrink-0">→</span>
                      <input
                        type="text"
                        value={r.repl}
                        onChange={e => update(i, { repl: e.target.value })}
                        placeholder={t('quirks.replPh')}
                        className="flex-1 min-w-0 px-2 py-1 bg-background border border-border rounded text-xs font-mono outline-none"
                      />
                      <button
                        onClick={() => setRows(rows.filter((_, idx) => idx !== i))}
                        title={t('quirks.remove')}
                        className="p-1 rounded hover:bg-red-500/10 text-red-500 shrink-0"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                    {warn && (
                      <p className="text-[10px] text-amber-500">
                        {t('quirks.warn').replace('{reason}', warn)}
                      </p>
                    )}
                  </div>
                );
              })}

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setRows([...rows, { pattern: '', repl: '' }])}
                  className="flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-dashed border-border text-muted-foreground hover:text-foreground"
                >
                  <Plus size={12} /> {t('quirks.add')}
                </button>
                <button
                  onClick={() => void save()}
                  className="flex items-center gap-1 px-2 py-1 text-[11px] rounded bg-indigo-600/80 hover:bg-indigo-600 text-white"
                >
                  <Save size={12} /> {t('quirks.save')}
                </button>
                {status && (
                  <span className={`text-[10px] ${status.ok ? 'text-emerald-500' : 'text-red-500'}`} role="status">
                    {status.text}
                  </span>
                )}
              </div>

              <p className="text-[10px] text-muted-foreground">{t('quirks.restart')}</p>
              {unshown.length > 0 && (
                <p className="text-[10px] text-amber-500">
                  {t('quirks.unshown')
                    .replace('{n}', String(unshown.length))
                    .replace('{keys}', unshown.join('、'))}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
