"use client";

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  X, Mail, Loader2, Trash2, Save, RefreshCw, PenLine, Send,
  MailOpen, Archive, AlertTriangle, Check, Reply, FolderOpen, Paperclip,
  PanelLeft, ChevronLeft, Download, Plus,
} from 'lucide-react';
import EditableCombo from './EditableCombo';
import { useT } from '@/lib/i18n';
import { sentOnClock } from '@/lib/letterTime';
import { getHouseTimeZone } from '@/lib/houseClock';
import { useHouseTimeZone } from '@/lib/useHouseClock';

// ── Mail Manager ────────────────────────────────────────────────────────────
// Human-facing window over local_data/letters/. Opens from the ✉️ header button.
//
// It shows EVERY letter in the store, not one identity's mailbox — including
// mail addressed to a name that has no folder, which no entity will ever be
// told about. Those would otherwise be invisible, so they are flagged here.
//
// The .read / .archived sidecar files remain the single source of truth. This
// window creates and deletes them for you; it is a convenience over editing
// them in Explorer, never a second authority. _status.md stays generated-only.

interface Letter {
  id: string;
  from: string;
  to: string;
  title: string;
  sent: string;
  read: boolean;
  archived: boolean;
  readAt?: string;
  archivedAt?: string;
  body?: string;
  attachments?: string[];
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp)$/i;

type StateFilter = 'all' | 'unread' | 'read' | 'archived';

// The instant, on the house clock (the server process's zone; the browser's
// until that is known). A letter from a house on another clock carries another
// offset in `sent`; printing its characters as-is showed it hours off.
function when(sent: string): string {
  return sentOnClock(sent, getHouseTimeZone());
}

// Rows drawn at first, and added each time the list is scrolled near its end.
// The whole listing is still held (filters and search run over all of it);
// only the DOM is paged, so a store of thousands opens as fast as one of fifty.
const LIST_PAGE = 100;

// "Re: " once, not "Re: Re: Re: ". Matches the common prefixes an entity might
// already have written for itself, in either language.
function replyTitle(title: string): string {
  const t = (title || '').trim();
  return /^\s*(re|reply|返信)\s*[::]/i.test(t) ? t : `Re: ${t}`;
}

export default function MailModal({
  open,
  onClose,
  onUnreadChange,
}: {
  open: boolean;
  onClose: () => void;
  onUnreadChange?: (n: number) => void;
}) {
  const t = useT();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [letters, setLetters] = useState<Letter[]>([]);
  const [names, setNames] = useState<string[]>([]);
  const [identities, setIdentities] = useState<string[]>([]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Letter | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftText, setDraftText] = useState('');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Filters
  const [stateFilter, setStateFilter] = useState<StateFilter>('all');
  const [who, setWho] = useState('');
  const [q, setQ] = useState('');
  const [shown, setShown] = useState(LIST_PAGE);
  useHouseTimeZone(); // re-render when the house clock is known (lib/houseClock)

  // Compose
  const [composing, setComposing] = useState(false);
  const [cFrom, setCFrom] = useState('');
  const [cTo, setCTo] = useState('');
  // Recipients already added as chips (2026-11-20). `cTo` stays the field
  // being typed into; whatever is still in it at send time is added too, so
  // the old one-name flow works unchanged.
  const [cToList, setCToList] = useState<string[]>([]);
  const splitNames = (s: string) => s.split(/[,，、\n]/).map((x) => x.trim()).filter(Boolean);
  const allRecipients = () => [...new Set([...cToList, ...splitNames(cTo)])];
  const addRecipient = () => {
    const add = splitNames(cTo);
    if (!add.length) return;
    setCToList((prev) => [...new Set([...prev, ...add])]);
    setCTo('');
  };
  const [cTitle, setCTitle] = useState('');
  const [cText, setCText] = useState('');
  // Files picked for the letter being composed. Sent as multipart only when
  // there are any, so a plain letter takes the same JSON path as before.
  const [cFiles, setCFiles] = useState<File[]>([]);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  // Layout. On a phone the list and the letter cannot sit side by side, so the
  // window becomes one pane at a time: picking a letter hides the list, the
  // back button brings it back. On a wide screen the same toggle simply
  // collapses the list to give the letter the whole width.
  const [showList, setShowList] = useState(true);
  const isNarrow = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;
  const openPane = () => { if (isNarrow()) setShowList(false); };

  // Image preview inside the window (a phone has no comfortable "new tab").
  const [preview, setPreview] = useState<{ src: string; name: string } | null>(null);

  const addFiles = (picked: File[]) => { if (picked.length) setCFiles((prev) => [...prev, ...picked]); };

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/letters');
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || t('mail.loadFailed'));
      setLetters(data.letters || []);
      setNames(data.names || []);
      setIdentities(data.identities || []);
      onUnreadChange?.(data.unread || 0);
    } catch (e: any) {
      setError(e?.message || t('mail.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [onUnreadChange, t]);

  useEffect(() => { if (open) load(); }, [open, load]);

  // Reset transient state when the window closes so it never reopens mid-edit.
  useEffect(() => {
    if (open) return;
    setSelectedId(null); setDetail(null); setDirty(false);
    setComposing(false); setConfirmDelete(false); setError(null);
    setShowList(true); setPreview(null); setDragOver(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Escape closes the innermost thing first: the preview, then the window.
      if (preview) setPreview(null); else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, preview]);

  // Load one letter's body on selection.
  useEffect(() => {
    if (!selectedId) { setDetail(null); return; }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/letters?id=${encodeURIComponent(selectedId)}`);
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) throw new Error(data?.error || t('mail.openFailed'));
        setDetail(data.letter);
        setDraftTitle(data.letter.title || '');
        setDraftText(data.letter.body || '');
        setDirty(false);
        setConfirmDelete(false);
      } catch (e: any) {
        if (!cancelled) setError(e?.message || t('mail.openFailed'));
      }
    })();
    return () => { cancelled = true; };
  }, [selectedId, t]);

  const act = async (payload: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/letters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || t('mail.opFailed'));
      return data;
    } catch (e: any) {
      setError(e?.message || t('mail.opFailed'));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const setFlag = async (l: Letter, patch: { read?: boolean; archived?: boolean }) => {
    // Optimistic: the list stays responsive, and load() re-reads the truth.
    setLetters((prev) => prev.map((x) => (x.id === l.id ? { ...x, ...patch } : x)));
    if (detail?.id === l.id) setDetail((d) => (d ? { ...d, ...patch } : d));
    if (await act({ action: 'flags', id: l.id, ...patch })) load();
  };

  const save = async () => {
    if (!detail) return;
    if (await act({ action: 'update', id: detail.id, title: draftTitle, text: draftText })) {
      setDirty(false);
      setSaved(true);
      setTimeout(() => setSaved(false), 1600);
      load();
    }
  };

  const remove = async () => {
    if (!detail) return;
    if (await act({ action: 'delete', id: detail.id })) {
      setSelectedId(null);
      setConfirmDelete(false);
      load();
    }
  };

  // Show the letter's .md in the OS file manager, selected. Its .read and
  // .archived sidecars are sitting right next to it — this window creates and
  // deletes them, but they remain the truth, and sometimes you want the truth
  // in front of you rather than a rendering of it.
  const reveal = async () => {
    if (!detail) return;
    await act({ action: 'reveal', id: detail.id });
  };

  // Reply: swap the two ends, prefix the title, leave the body empty. The
  // letter being answered stays untouched — replying is not reading, and it is
  // not archiving; if it was unread it stays unread until you say otherwise.
  const startReply = (l: Letter) => {
    setCFrom(l.to);
    setCTo(l.from);
    setCToList([]);
    setCTitle(replyTitle(l.title));
    setCText('');
    setCFiles([]);
    // selectedId is kept on purpose: composing takes precedence in the render,
    // so Cancel drops straight back to the letter being answered instead of an
    // empty pane.
    setComposing(true);
    openPane();
  };

  const sendWithFiles = async () => {
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('action', 'create');
      fd.append('from', cFrom);
      for (const name of allRecipients()) fd.append('to', name);
      fd.append('title', cTitle);
      fd.append('text', cText);
      for (const f of cFiles) fd.append('files', f, f.name);
      const res = await fetch('/api/letters', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || t('mail.opFailed'));
      return data;
    } catch (e: any) {
      setError(e?.message || t('mail.opFailed'));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    const r = cFiles.length
      ? await sendWithFiles()
      : await act({ action: 'create', from: cFrom, to: allRecipients(), title: cTitle, text: cText });
    if (r?.ok) {
      setComposing(false);
      setCTitle(''); setCText(''); setCFiles([]); setCToList([]); setCTo('');
      await load();
      setSelectedId(r.id);
      // Some names delivered, some not: say which, instead of a silent success.
      // After load(), which clears the error line.
      if (Array.isArray(r.failed) && r.failed.length) {
        setError(`${t('mail.someFailed')} ${r.failed.join('; ')}`);
      }
    }
  };

  const identitySet = useMemo(() => new Set(identities), [identities]);
  const nameOptions = useMemo(() => names.map((n) => ({ value: n })), [names]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return letters.filter((l) => {
      if (stateFilter === 'unread' && (l.read || l.archived)) return false;
      if (stateFilter === 'read' && !l.read) return false;
      if (stateFilter === 'archived' && !l.archived) return false;
      if (who && l.from !== who && l.to !== who) return false;
      if (needle && !(`${l.title} ${l.from} ${l.to}`.toLowerCase().includes(needle))) return false;
      return true;
    });
  }, [letters, stateFilter, who, q]);

  // A new filter starts from the top again.
  useEffect(() => { setShown(LIST_PAGE); }, [stateFilter, who, q, open]);

  // Mail nobody will ever be told about: the recipient has no folder, so the
  // arrival notice can never fire for it. Worth surfacing — this is exactly the
  // case that used to be invisible.
  const undeliverable = useMemo(
    () => letters.filter((l) => !identitySet.has(l.to) && !l.read && !l.archived).length,
    [letters, identitySet],
  );

  if (!open) return null;

  const stateChip = (l: Letter) => {
    if (l.archived) return <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-500/20 text-zinc-400">{t('mail.chip.archived')}</span>;
    if (l.read) return <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400">{t('mail.chip.read')}</span>;
    return <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-400">{t('mail.chip.unread')}</span>;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-1 sm:p-4" onClick={onClose}>
      <div
        className="relative flex h-[96dvh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl sm:h-[85vh] sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ── header ─────────────────────────────────────────────────────── */}
        <div className="flex items-center gap-2 border-b border-border px-3 py-2 sm:gap-3 sm:px-5 sm:py-3">
          <button
            onClick={() => setShowList((v) => !v)}
            title={t('mail.toggleList')}
            className={`rounded-lg p-1.5 hover:bg-muted ${showList ? 'text-amber-500' : 'text-muted-foreground'}`}
          >
            <PanelLeft className="h-4 w-4" />
          </button>
          <Mail className="hidden h-5 w-5 text-amber-500 sm:block" />
          <h2 className="whitespace-nowrap text-sm font-semibold text-foreground sm:text-base">{t('mail.title')}</h2>
          <span className="hidden text-xs text-muted-foreground sm:inline">
            {t('mail.count').replace('{n}', String(letters.length))}
            {letters.some((l) => !l.read && !l.archived) &&
              t('mail.unreadSuffix').replace('{n}', String(letters.filter((l) => !l.read && !l.archived).length))}
          </span>
          {/* The undeliverable warning used to be a full-width banner that was
              there nearly every time. It is now one small chip; the sentence is
              in its tooltip, and every such letter is already marked amber in
              the list. */}
          {undeliverable > 0 && (
            <span
              title={t('mail.undeliverable').replace('{n}', String(undeliverable))}
              className="flex shrink-0 items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] text-amber-500"
            >
              <AlertTriangle className="h-3 w-3" /> {undeliverable}
            </span>
          )}
          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            <button
              onClick={() => { setComposing(true); setSelectedId(null); setCFiles([]); setCToList([]); openPane(); }}
              title={t('mail.write')}
              className="flex items-center gap-1.5 rounded-lg bg-amber-500/15 px-2 py-1.5 text-xs font-semibold text-amber-500 hover:bg-amber-500/25 sm:px-3"
            >
              <PenLine className="h-3.5 w-3.5" /> <span className="hidden sm:inline">{t('mail.write')}</span>
            </button>
            <button
              onClick={() => act({ action: 'regenerate' }).then(() => load())}
              title={t('mail.regenTitle')}
              className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button onClick={onClose} className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {error && (
          <div className="border-b border-red-500/30 bg-red-500/10 px-5 py-2 text-xs text-red-400">{error}</div>
        )}

        <div className="flex min-h-0 flex-1">
          {/* ── list ─────────────────────────────────────────────────────── */}
          <div className={`${showList ? 'flex' : 'hidden'} w-full min-w-0 flex-col md:w-[45%] md:border-r md:border-border`}>
            <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
              {(['all', 'unread', 'read', 'archived'] as StateFilter[]).map((s) => (
                <button
                  key={s}
                  onClick={() => setStateFilter(s)}
                  className={`rounded-md px-2 py-1 text-xs font-medium ${
                    stateFilter === s ? 'bg-amber-500/20 text-amber-500' : 'text-muted-foreground hover:bg-muted'
                  }`}
                >
                  {t(`mail.filter.${s}`)}
                </button>
              ))}
              <select
                value={who}
                onChange={(e) => setWho(e.target.value)}
                className="ml-auto max-w-[9rem] rounded-md border border-border bg-background px-2 py-1 text-xs outline-none"
              >
                <option value="">{t('mail.everyone')}</option>
                {names.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t('mail.filterPlaceholder')}
              className="border-b border-border bg-background px-3 py-2 text-xs outline-none"
            />
            <div
              className="min-h-0 flex-1 overflow-y-auto"
              onScroll={(e) => {
                const el = e.currentTarget;
                if (shown < filtered.length && el.scrollHeight - el.scrollTop - el.clientHeight < 600) {
                  setShown((n) => n + LIST_PAGE);
                }
              }}
            >
              {loading && letters.length === 0 && (
                <div className="flex items-center justify-center gap-2 p-6 text-xs text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" /> {t('mail.reading')}
                </div>
              )}
              {!loading && filtered.length === 0 && (
                <div className="p-6 text-center text-xs text-muted-foreground">{t('mail.noMatch')}</div>
              )}
              {filtered.slice(0, shown).map((l) => (
                <button
                  key={l.id}
                  onClick={() => { setComposing(false); setSelectedId(l.id); openPane(); }}
                  className={`block w-full border-b border-border/60 px-3 py-2 text-left hover:bg-muted/50 ${
                    selectedId === l.id ? 'bg-muted' : ''
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <span className={`line-clamp-2 break-words text-sm ${!l.read && !l.archived ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}>
                      {l.title || t('mail.noTitle')}
                    </span>
                    <span className="ml-auto shrink-0">{stateChip(l)}</span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                    <span className="truncate">{l.from}</span>
                    <span>→</span>
                    <span className={`truncate ${identitySet.has(l.to) ? '' : 'text-amber-500'}`}>
                      {l.to}{identitySet.has(l.to) ? '' : t('mail.noFolder')}
                    </span>
                    <span className="ml-auto shrink-0 font-mono" title={l.sent}>{when(l.sent)}</span>
                  </div>
                </button>
              ))}
              {shown < filtered.length && (
                <button
                  onClick={() => setShown((n) => n + LIST_PAGE)}
                  className="block w-full px-3 py-2 text-center text-[11px] text-muted-foreground hover:bg-muted/50"
                >
                  {t('mail.showMore').replace('{n}', String(filtered.length - shown))}
                </button>
              )}
            </div>
          </div>

          {/* ── detail / compose ─────────────────────────────────────────── */}
          <div className={`${showList ? 'hidden md:flex' : 'flex'} min-w-0 flex-1 flex-col`}>
            {!showList && (
              <button
                onClick={() => setShowList(true)}
                className="flex items-center gap-1 border-b border-border px-3 py-1.5 text-left text-xs text-muted-foreground hover:bg-muted md:hidden"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> {t('mail.back')}
              </button>
            )}
            {composing ? (
              <div
                className={`relative flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 sm:p-4 ${dragOver ? 'ring-2 ring-inset ring-amber-500/60' : ''}`}
                onDragOver={(e) => {
                  if (!Array.from(e.dataTransfer.types).includes('Files')) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'copy';
                  if (!dragOver) setDragOver(true);
                }}
                onDragLeave={(e) => {
                  // Only when the pointer really leaves the pane, not when it
                  // crosses into one of its children.
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
                }}
                onDrop={(e) => {
                  if (!e.dataTransfer.files?.length) return;
                  e.preventDefault();
                  setDragOver(false);
                  addFiles(Array.from(e.dataTransfer.files));
                }}
              >
                {dragOver && (
                  <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-amber-500/10 text-sm font-semibold text-amber-500">
                    {t('mail.attachDrop')}
                  </div>
                )}
                <p className="text-xs leading-relaxed text-muted-foreground">{t('mail.compose.hint')}</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-foreground">{t('mail.from')}</label>
                    <EditableCombo value={cFrom} onChange={setCFrom} options={nameOptions} placeholder={t('mail.senderPlaceholder')} />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-foreground">{t('mail.to')}</label>
                    {cToList.length > 0 && (
                      <div className="mb-1.5 flex flex-wrap gap-1">
                        {cToList.map((n) => (
                          <span key={n} className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs">
                            {n}
                            <button
                              type="button"
                              onClick={() => setCToList((prev) => prev.filter((x) => x !== n))}
                              className="text-muted-foreground hover:text-foreground"
                              title={t('mail.removeRecipient')}
                              aria-label={t('mail.removeRecipient')}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="flex items-center gap-1">
                      <div className="min-w-0 flex-1">
                        <EditableCombo value={cTo} onChange={setCTo} options={nameOptions} placeholder={t('mail.recipientPlaceholder')} />
                      </div>
                      <button
                        type="button"
                        onClick={addRecipient}
                        disabled={!cTo.trim()}
                        className="shrink-0 rounded-lg border border-border px-2 py-2 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                        title={t('mail.addRecipient')}
                        aria-label={t('mail.addRecipient')}
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-foreground">{t('mail.titleField')}</label>
                  <input
                    value={cTitle}
                    onChange={(e) => setCTitle(e.target.value)}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-amber-500/40"
                  />
                </div>
                {/* Grows into spare room but never shrinks below its content.
                    It used to be `min-h-0 flex-1`: when a phone keyboard cut the
                    pane's height, this box shrank under the textarea's min
                    height, the textarea spilled out, and Attach / Deliver were
                    drawn ON TOP of the text being typed (Pilot, 2026-11-17).
                    Now the pane scrolls instead. */}
                <div className="flex flex-[1_0_auto] flex-col">
                  <label className="mb-1 block text-xs font-semibold text-foreground">{t('mail.letterField')}</label>
                  <textarea
                    value={cText}
                    onChange={(e) => setCText(e.target.value)}
                    onPaste={(e) => {
                      // Pasting a file (a screenshot) attaches it; pasting
                      // text is left alone.
                      const files = Array.from(e.clipboardData?.files || []);
                      if (files.length) { e.preventDefault(); addFiles(files); }
                    }}
                    className="min-h-[14rem] flex-1 resize-y rounded-lg border border-border bg-background p-3 text-sm outline-none focus:ring-2 focus:ring-amber-500/40"
                  />
                </div>
                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      addFiles(Array.from(e.target.files || []));
                      e.target.value = ''; // so picking the same file again still fires
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex items-center gap-1.5 rounded-md bg-muted px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-muted/70"
                  >
                    <Paperclip className="h-3.5 w-3.5" /> {t('mail.attachPick')}
                  </button>
                  {cFiles.length > 0 && (
                    <ul className="mt-2 flex flex-wrap gap-1.5">
                      {cFiles.map((f, i) => (
                        <li key={`${f.name}-${i}`} className="flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[11px] text-foreground">
                          <span className="max-w-[14rem] truncate">{f.name}</span>
                          <span className="text-muted-foreground">{f.size >= 1048576 ? `${(f.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(f.size / 1024))} KB`}</span>
                          <button
                            type="button"
                            onClick={() => setCFiles((prev) => prev.filter((_, j) => j !== i))}
                            title={t('mail.attachRemove')}
                            className="text-muted-foreground hover:text-foreground"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={send}
                    disabled={busy || !cFrom.trim() || allRecipients().length === 0 || !cTitle.trim() || !cText.trim()}
                    className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-black disabled:opacity-40"
                  >
                    <Send className="h-4 w-4" /> {t('mail.deliver')}
                  </button>
                  <button
                    onClick={() => { setComposing(false); if (!selectedId) setShowList(true); }}
                    className="rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-muted"
                  >
                    {t('mail.cancel')}
                  </button>
                </div>
              </div>
            ) : !detail ? (
              <div className="flex flex-1 items-center justify-center p-6 text-center text-xs text-muted-foreground">
                {t('mail.selectHint')}
              </div>
            ) : (
              // The whole letter scrolls as one piece: with many attachments the
              // body used to be squeezed to nothing with no way to reach it.
              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                <div className="border-b border-border px-3 py-2 sm:px-4 sm:py-3">
                  <input
                    value={draftTitle}
                    onChange={(e) => { setDraftTitle(e.target.value); setDirty(true); }}
                    className="w-full bg-transparent text-base font-semibold text-foreground outline-none"
                  />
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                    <span>{detail.from}</span><span>→</span>
                    <span className={identitySet.has(detail.to) ? '' : 'text-amber-500'}>
                      {detail.to}{identitySet.has(detail.to) ? '' : t('mail.noFolderNotified')}
                    </span>
                    <span className="font-mono" title={detail.sent}>{when(detail.sent)}</span>
                    <span className="font-mono opacity-60">{detail.id}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
                  <button
                    onClick={() => startReply(detail)}
                    title={t('mail.replyTitle').replace('{to}', detail.to).replace('{from}', detail.from)}
                    className="flex items-center gap-1.5 rounded-md bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-500 hover:bg-amber-500/25"
                  >
                    <Reply className="h-3.5 w-3.5" /> {t('mail.reply')}
                  </button>
                  <button
                    onClick={() => setFlag(detail, { read: !detail.read })}
                    className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium ${
                      detail.read ? 'bg-emerald-500/20 text-emerald-400' : 'text-muted-foreground hover:bg-muted'
                    }`}
                  >
                    <MailOpen className="h-3.5 w-3.5" /> {detail.read ? t('mail.isRead') : t('mail.markRead')}
                  </button>
                  <button
                    onClick={() => setFlag(detail, { archived: !detail.archived })}
                    className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium ${
                      detail.archived ? 'bg-zinc-500/25 text-zinc-300' : 'text-muted-foreground hover:bg-muted'
                    }`}
                  >
                    <Archive className="h-3.5 w-3.5" /> {detail.archived ? t('mail.isArchived') : t('mail.archive')}
                  </button>
                  <button
                    onClick={reveal}
                    disabled={busy}
                    title={t('mail.showFileTitle')}
                    className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-muted-foreground hover:bg-muted disabled:opacity-40"
                  >
                    <FolderOpen className="h-3.5 w-3.5" /> {t('mail.showFile')}
                  </button>
                  {detail.readAt && <span className="text-[11px] text-muted-foreground">{t('mail.opened').replace('{when}', when(detail.readAt))}</span>}

                  <div className="ml-auto flex items-center gap-2">
                    {saved && <span className="flex items-center gap-1 text-[11px] text-emerald-400"><Check className="h-3 w-3" /> {t('mail.saved')}</span>}
                    <button
                      onClick={save}
                      disabled={!dirty || busy}
                      className="flex items-center gap-1.5 rounded-md bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-500 disabled:opacity-40"
                    >
                      <Save className="h-3.5 w-3.5" /> {t('mail.save')}
                    </button>
                    {confirmDelete ? (
                      <>
                        <span className="text-[11px] text-red-400">{t('mail.deleteConfirm')}</span>
                        <button onClick={remove} className="rounded-md bg-red-500 px-2.5 py-1 text-xs font-semibold text-white">{t('mail.yes')}</button>
                        <button onClick={() => setConfirmDelete(false)} className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted">{t('mail.no')}</button>
                      </>
                    ) : (
                      <button
                        onClick={() => setConfirmDelete(true)}
                        className="rounded-md p-1.5 text-muted-foreground hover:bg-red-500/15 hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {!!detail.attachments?.length && (
                  <div className="border-b border-border px-3 py-2 sm:px-4">
                    <div className="mb-1 text-[11px] text-muted-foreground">
                      {t('mail.attachments').replace('{n}', String(detail.attachments.length))}
                    </div>
                    {/* One row that scrolls sideways, however many there are. */}
                    <div className="flex items-start gap-2 overflow-x-auto pb-1">
                      {detail.attachments.map((name) => {
                        const src = `/api/letters?id=${encodeURIComponent(detail.id)}&file=${encodeURIComponent(name)}`;
                        return IMAGE_EXT.test(name) ? (
                          <button key={name} type="button" onClick={() => setPreview({ src, name })} title={name} className="shrink-0">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={src} alt={name} className="h-16 w-16 rounded border border-border object-cover" />
                          </button>
                        ) : (
                          <a key={name} href={`${src}&download=1`} className="max-w-[12rem] shrink-0 truncate rounded bg-muted px-2 py-1 font-mono text-[11px] hover:underline">
                            {name}
                          </a>
                        );
                      })}
                    </div>
                  </div>
                )}

                <textarea
                  value={draftText}
                  onChange={(e) => { setDraftText(e.target.value); setDirty(true); }}
                  className="min-h-[60dvh] flex-1 shrink-0 resize-none bg-background p-3 font-mono text-sm leading-relaxed outline-none sm:min-h-[16rem] sm:p-4"
                />
              </div>
            )}
          </div>
        </div>

        {preview && (
          <div
            className="absolute inset-0 z-20 flex flex-col bg-black/90"
            onClick={() => setPreview(null)}
          >
            <div className="flex items-center gap-2 px-3 py-2 text-xs text-zinc-300" onClick={(e) => e.stopPropagation()}>
              <span className="min-w-0 flex-1 truncate font-mono">{preview.name}</span>
              <a href={preview.src} target="_blank" rel="noreferrer" className="shrink-0 rounded px-2 py-1 hover:bg-white/10">
                {t('mail.previewOpen')}
              </a>
              <a href={`${preview.src}&download=1`} title={preview.name} className="shrink-0 rounded p-1 hover:bg-white/10">
                <Download className="h-4 w-4" />
              </a>
              <button onClick={() => setPreview(null)} title={t('mail.previewClose')} className="shrink-0 rounded p-1 hover:bg-white/10">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={preview.src} alt={preview.name} className="max-h-full max-w-full object-contain" />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
