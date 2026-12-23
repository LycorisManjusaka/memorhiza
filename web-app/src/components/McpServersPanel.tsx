'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2, Loader2, AlertTriangle, Check, Plug, ChevronRight, ChevronDown, Eye, EyeOff } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { serverTransportChoice, isSecretishHeaderName, rowsHoldASecret } from '@/lib/mcpExternal';

/**
 * External MCP servers — stdio (a local program) or streamable HTTP (a server
 * already listening).
 *
 * WHY IT LOOKS LIKE THIS: the one thing a person cannot learn by reading their
 * own config is whether the connection works. A path that exists is not a
 * server that speaks MCP, and a URL that resolves is not an MCP endpoint; the
 * difference only appears on connect. So the panel's main control is not "save"
 * — it is 「つないで確かめる」, and what it prints is the server's OWN error
 * text, assembled from wherever it hid (see describeMcpFailure).
 *
 * THE TOOL LIST IS THE POINT, not a decoration. トカゲくん asked for a view of
 * "which server's which tools are available now", and the answer has to come
 * from the INDEX rather than the server's raw `tools/list`: the wire name is
 * not always `mcp__<id>__<tool>` (it is shortened past 64 characters), and a
 * tool whose schema cannot be expressed on the Gemini routes is dropped. The
 * first version of this panel printed the raw names under a comment calling
 * them "the names the vessel will actually see", which was wrong twice.
 *
 * It lives in the "other" tab rather than behind a sixth tab of its own: how
 * many tabs fit on this screen is つよ's call, not mine ("それ以上入れたら見え
 * なくなっちゃう"), and adding one is a visual decision I should not take alone.
 */

type ServerRow = {
  id: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  url?: string;
  headers?: Record<string, string>;
  enabled?: boolean;
  /** Which shape the person picked — see mcpExternal.ts. */
  transport?: 'stdio' | 'http';
};

type StatusTool = {
  wireName: string;
  toolName: string;
  description: string;
  params: { name: string; type: string; required: boolean }[];
  droppedProperties?: string[];
};

type StatusRow = {
  id: string;
  transport: 'stdio' | 'http' | null;
  running: boolean;
  toolCount: number;
  tools: StatusTool[];
  unavailable: string[];
  error?: string;
};

/**
 * Which header values are masked until asked for: `isSecretishHeaderName`, the
 * SAME predicate that decides whether to warn about the file they land in. The
 * monitor in this house is shared, and a settings panel is open while screens
 * are. Masked rather than omitted: a field you cannot read is a field you
 * cannot check what you pasted into, so the eye is one click away.
 */

export default function McpServersPanel() {
  const t = useT();
  const [rows, setRows] = useState<ServerRow[] | null>(null);
  const [status, setStatus] = useState<StatusRow[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [reveal, setReveal] = useState(false);
  const [file, setFile] = useState<string>('');

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/mcp-servers');
      const d = await r.json();
      setRows(Array.isArray(d?.servers) ? d.servers : []);
      setStatus(Array.isArray(d?.status) ? d.status : []);
      setFile(typeof d?.file === 'string' ? d.file : '');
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
  /**
   * Switching transport CLEARS the other field, so "a row has one shape" holds
   * structurally instead of being caught by the validator afterwards. Otherwise
   * a person who pastes a URL into a row that already had a command gets a
   * saved row that still launches the old program.
   *
   * It also RECORDS the choice. Before 2026-12-23 it only cleared, and the
   * dropdown read the shape back off the fields — so choosing "URL" on a fresh
   * row wrote `url: ''`, which read back as "command", and the select snapped
   * back before the person could type anything. Doc measured the end of that
   * path on a real GitLab: the URL went into `command` and Windows was asked to
   * launch it as a program.
   */
  const setTransport = (i: number, kind: 'stdio' | 'http') => {
    patch(i, kind === 'http'
      ? { transport: 'http', command: '', args: [], url: rows[i].url || '' }
      : { transport: 'stdio', url: '', headers: {}, command: rows[i].command || '' });
  };

  return (
    <div className="space-y-3">
      <div className="text-xs opacity-70 leading-relaxed">{t('settings.mcp.intro')}</div>
      {/* Stated, not hidden: these tools do NOT follow the per-tool checkboxes. */}
      <div className="text-[11px] opacity-60 leading-relaxed">{t('settings.mcp.gateNote')}</div>

      {/* WHERE THE TOKEN IS. Shown only when a secret is actually on disk —
          a notice that is always there is read as decoration, and then the one
          that matters looks the same. Doc measured the reason this is needed:
          on the company PC this file sits inside a git repo that gets pushed,
          neither tracked nor ignored. Memorhiza cannot see that from here; it
          can stop making the person guess which file to protect. */}
      {file && rowsHoldASecret(rows) && (
        <div className="text-[11px] leading-relaxed text-[var(--warning,#d97706)]">
          {t('settings.mcp.secretFile')} <span className="font-mono">{file}</span>
        </div>
      )}

      {rows.map((row, i) => {
        const st = statusOf(row.id);
        /* The SHARED function, not a copy. mcpExternal.ts says of its sibling
           "ONE function, so the panel, the validator, the fingerprint and the
           opener cannot disagree about what a row means" — and this panel had
           its own derivation anyway, which disagreed in exactly the empty case.
           A rule stated in the file and not followed by its own caller is how
           `Glob` ended up implemented five times. */
        const kind = serverTransportChoice(row);
        const headers = Object.entries(row.headers || {});
        const isOpen = Boolean(open[row.id]);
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
                className="w-28 bg-transparent border border-[var(--border)] rounded px-1 py-0.5 text-xs font-mono"
                value={row.id}
                placeholder="server-id"
                onChange={(e) => patch(i, { id: e.target.value })}
              />
              <select
                className="bg-transparent border border-[var(--border)] rounded px-1 py-0.5 text-xs"
                value={kind}
                onChange={(e) => setTransport(i, e.target.value as 'stdio' | 'http')}
              >
                <option value="stdio">{t('settings.mcp.transport.stdio')}</option>
                <option value="http">{t('settings.mcp.transport.http')}</option>
              </select>
              <input
                className="flex-1 bg-transparent border border-[var(--border)] rounded px-1 py-0.5 text-xs font-mono"
                value={kind === 'http' ? (row.url || '') : (row.command || '')}
                placeholder={kind === 'http' ? 'https://host/api/v4/mcp' : 'npx'}
                onChange={(e) => patch(i, kind === 'http' ? { url: e.target.value } : { command: e.target.value })}
              />
              <button
                className="opacity-60 hover:opacity-100"
                title={t('settings.mcp.remove')}
                onClick={() => void save(rows.filter((_, j) => j !== i))}
              >
                <Trash2 size={13} />
              </button>
            </div>

            {kind === 'stdio' ? (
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
            ) : (
              <div className="space-y-1">
                {headers.map(([name, value], hi) => {
                  const masked = isSecretishHeaderName(name) && !reveal;
                  return (
                    <div key={hi} className="flex items-center gap-1">
                      <input
                        className="w-40 bg-transparent border border-[var(--border)] rounded px-1 py-0.5 text-xs font-mono"
                        value={name}
                        placeholder="Authorization"
                        onChange={(e) => {
                          const next = Object.fromEntries(
                            headers.map(([n, v], j) => (j === hi ? [e.target.value, v] : [n, v])),
                          );
                          patch(i, { headers: next });
                        }}
                      />
                      <input
                        className="flex-1 bg-transparent border border-[var(--border)] rounded px-1 py-0.5 text-xs font-mono"
                        type={masked ? 'password' : 'text'}
                        value={value}
                        placeholder="Bearer …"
                        onChange={(e) => patch(i, { headers: { ...(row.headers || {}), [name]: e.target.value } })}
                      />
                      <button
                        className="opacity-60 hover:opacity-100"
                        title={reveal ? t('settings.mcp.hideValues') : t('settings.mcp.showValues')}
                        onClick={() => setReveal(!reveal)}
                      >
                        {reveal ? <EyeOff size={12} /> : <Eye size={12} />}
                      </button>
                      <button
                        className="opacity-60 hover:opacity-100"
                        title={t('settings.mcp.remove')}
                        onClick={() => {
                          const next = Object.fromEntries(headers.filter((_, j) => j !== hi));
                          patch(i, { headers: next });
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  );
                })}
                <button
                  className="text-[11px] px-1.5 py-0.5 rounded border border-[var(--border)] opacity-80"
                  onClick={() => patch(i, { headers: { ...(row.headers || {}), '': '' } })}
                >
                  <Plus size={10} className="inline" /> {t('settings.mcp.addHeader')}
                </button>
              </div>
            )}

            {/* ── The 🍰: which tools this server is actually handing over ── */}
            {st?.running && (
              <div className="space-y-1">
                <button
                  className="text-[11px] flex items-center gap-1 opacity-80 hover:opacity-100"
                  onClick={() => setOpen({ ...open, [row.id]: !isOpen })}
                >
                  {isOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                  <Check size={11} className="text-emerald-500" />
                  <span>{t('settings.mcp.toolCount').replace('{n}', String(st.toolCount))}</span>
                  {st.unavailable.length > 0 && (
                    <span className="text-amber-500">
                      {t('settings.mcp.unavailableCount').replace('{n}', String(st.unavailable.length))}
                    </span>
                  )}
                </button>
                {isOpen && (
                  <div className="pl-4 space-y-1.5">
                    {st.tools.map((tool) => (
                      <div key={tool.wireName} className="text-[11px] leading-snug">
                        <div className="font-mono break-all">{tool.wireName}</div>
                        {/* Printed only when it differs — past 64 characters the
                            wire name is shortened, and then the server's own
                            name is the only way to recognise the tool. */}
                        {tool.wireName !== `mcp__${row.id}__${tool.toolName}` && (
                          <div className="opacity-50 font-mono break-all">
                            {t('settings.mcp.serverSideName').replace('{name}', tool.toolName)}
                          </div>
                        )}
                        {tool.description && <div className="opacity-70">{tool.description}</div>}
                        {tool.params.length > 0 && (
                          <div className="opacity-60 font-mono break-all">
                            {tool.params.map((p) => `${p.name}${p.required ? '*' : ''}: ${p.type}`).join(', ')}
                          </div>
                        )}
                        {tool.droppedProperties?.length ? (
                          <div className="text-amber-500">
                            {t('settings.mcp.droppedParams').replace('{names}', tool.droppedProperties.join(', '))}
                          </div>
                        ) : null}
                      </div>
                    ))}
                    {st.unavailable.length > 0 && (
                      <div className="text-[11px] text-amber-500 leading-snug">
                        {t('settings.mcp.unavailableList').replace('{names}', st.unavailable.join(', '))}
                      </div>
                    )}
                  </div>
                )}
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
