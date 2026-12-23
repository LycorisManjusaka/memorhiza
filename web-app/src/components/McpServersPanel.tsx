'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2, Loader2, AlertTriangle, Check, Plug } from 'lucide-react';
import { useT } from '@/lib/i18n';

/**
 * External MCP servers — GitLab, Qt Creator, anything that speaks MCP.
 *
 * WHY IT LOOKS LIKE THIS: the one thing a person cannot learn by reading their
 * own config is whether the command line works. A path that exists is not a
 * server that speaks MCP, and the difference only appears on connect. So the
 * panel's main control is not "save" — it is 「つないで確かめる」, and what it
 * prints is the server's OWN error text, not a summary of it.
 *
 * It lives in the "other" tab rather than behind a sixth tab of its own: how
 * many tabs fit on this screen is つよ's call, not mine ("それ以上入れたら見え
 * なくなっちゃう"), and adding one is a visual decision I should not take alone.
 */

type ServerRow = {
  id: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  enabled?: boolean;
};

type StatusRow = {
  id: string;
  running: boolean;
  toolCount: number;
  tools: string[];
  error?: string;
};

export default function McpServersPanel() {
  const t = useT();
  const [rows, setRows] = useState<ServerRow[] | null>(null);
  const [status, setStatus] = useState<StatusRow[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/mcp-servers');
      const d = await r.json();
      setRows(Array.isArray(d?.servers) ? d.servers : []);
      setStatus(Array.isArray(d?.status) ? d.status : []);
    } catch (e: any) {
      setError(String(e?.message || e));
      setRows([]);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const save = useCallback(async (next: ServerRow[]) => {
    setRows(next);
    setBusy('save');
    setError(null);
    try {
      const r = await fetch('/api/mcp-servers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save', servers: next }),
      });
      const d = await r.json();
      if (d?.error) setError(String(d.error));
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setBusy(null);
    }
  }, []);

  const probe = useCallback(async () => {
    setBusy('probe');
    setError(null);
    try {
      const r = await fetch('/api/mcp-servers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'probe' }),
      });
      const d = await r.json();
      if (Array.isArray(d?.status)) setStatus(d.status);
      if (d?.error) setError(String(d.error));
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setBusy(null);
    }
  }, []);

  if (rows === null) {
    return <div className="text-xs opacity-60 flex items-center gap-2"><Loader2 size={12} className="animate-spin" />…</div>;
  }

  const statusOf = (id: string) => status.find((s) => s.id === id);
  const patch = (i: number, p: Partial<ServerRow>) => {
    const next = rows.map((r, j) => (j === i ? { ...r, ...p } : r));
    void save(next);
  };

  return (
    <div className="space-y-3">
      <div className="text-xs opacity-70 leading-relaxed">{t('settings.mcp.intro')}</div>
      {/* Stated, not hidden: these tools do NOT follow the per-tool checkboxes. */}
      <div className="text-[11px] opacity-60 leading-relaxed">{t('settings.mcp.gateNote')}</div>

      {rows.map((row, i) => {
        const st = statusOf(row.id);
        return (
          <div key={i} className="rounded border border-[var(--border)] p-2 space-y-2">
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={row.enabled !== false}
                onChange={(e) => patch(i, { enabled: e.target.checked })}
                title={t('settings.mcp.enabled')}
              />
              <input
                className="w-32 bg-transparent border border-[var(--border)] rounded px-1 py-0.5 text-xs font-mono"
                value={row.id}
                placeholder="gitlab"
                onChange={(e) => patch(i, { id: e.target.value })}
              />
              <input
                className="flex-1 bg-transparent border border-[var(--border)] rounded px-1 py-0.5 text-xs font-mono"
                value={row.command}
                placeholder="npx"
                onChange={(e) => patch(i, { command: e.target.value })}
              />
              <button
                className="opacity-60 hover:opacity-100"
                title={t('settings.mcp.remove')}
                onClick={() => void save(rows.filter((_, j) => j !== i))}
              >
                <Trash2 size={13} />
              </button>
            </div>
            <input
              className="w-full bg-transparent border border-[var(--border)] rounded px-1 py-0.5 text-xs font-mono"
              value={(row.args || []).join(' ')}
              placeholder={t('settings.mcp.argsPlaceholder')}
              /* Split on whitespace: an argument that contains a space has to
                 be written into mcp_servers.json by hand. Said here rather than
                 silently mangled — a quoting language invented in a text box is
                 a thing nobody can predict from the outside. */
              onChange={(e) => patch(i, { args: e.target.value.split(/\s+/).filter(Boolean) })}
            />
            {/* The tool names the vessel will actually see. Printed because the
                name is not always `mcp__<id>__<tool>`: a name over 64 characters
                is shortened, and then the printed one is the only true one. */}
            {st?.running && (
              <div className="text-[11px] opacity-70 flex items-start gap-1">
                <Check size={11} className="mt-0.5 shrink-0 text-emerald-500" />
                <span className="font-mono break-all">{st.tools.join(', ') || '(0)'}</span>
              </div>
            )}
            {st?.error && (
              <div className="text-[11px] flex items-start gap-1 text-amber-500">
                <AlertTriangle size={11} className="mt-0.5 shrink-0" />
                <span className="break-all whitespace-pre-wrap">{st.error}</span>
              </div>
            )}
          </div>
        );
      })}

      <div className="flex items-center gap-2">
        <button
          className="text-xs px-2 py-1 rounded border border-[var(--border)] flex items-center gap-1"
          onClick={() => void save([...rows, { id: '', command: '', args: [], enabled: true }])}
        >
          <Plus size={12} /> {t('settings.mcp.add')}
        </button>
        <button
          className="text-xs px-2 py-1 rounded border border-[var(--border)] flex items-center gap-1 disabled:opacity-40"
          disabled={busy !== null || rows.length === 0}
          onClick={() => void probe()}
        >
          {busy === 'probe' ? <Loader2 size={12} className="animate-spin" /> : <Plug size={12} />}
          {t('settings.mcp.probe')}
        </button>
      </div>

      {error && (
        <div className="text-[11px] text-amber-500 flex items-start gap-1">
          <AlertTriangle size={11} className="mt-0.5 shrink-0" />
          <span className="break-all">{error}</span>
        </div>
      )}
    </div>
  );
}
