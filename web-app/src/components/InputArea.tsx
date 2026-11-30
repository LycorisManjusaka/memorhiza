"use client";

import { wireForVessel, videoSplitThresholdBytes } from '@/lib/mediaWireLimits';
import React, { useState, useRef, useCallback, useEffect } from 'react';
import { Send, Paperclip, X, FileText, Image as ImageIcon, Music, Video, File, Square, MessageSquare, ChevronDown, ListPlus, BellOff } from 'lucide-react';
import { v4 as uuidv4 } from 'uuid';
import { uploadAttachment, dataUrlToBlob } from '@/lib/attachmentUrl';
import { SNIFF_BYTES, TEXT_MAX_BYTES, MEDIA_EXT, looksLikeText } from '@/lib/textSniff';
import { withSpeakerTag, nameWorthTagging } from '@/lib/audioSpeakerTag';
import { useT } from '@/lib/i18n';
import { useDevice } from './DeviceProvider';

// Who's speaking in THIS browser. Kept in localStorage, not read back from
// local_data/user_identity.json — that file is a single shared mirror the
// voice changer reads on every utterance, so every browser writes it, but no
// browser should read its OWN identity back from it: doing so meant one
// person's pick silently overwrote what every other open browser displayed
// (they all polled the same file every 30s). Each browser now remembers its
// own choice; a pick still overwrites the shared file, for the voice changer
// and the VRChat/Live pipeline, which have exactly one physical speaker and so
// have no browser to be per-.
const CURRENT_IDENTITY_KEY = 'nexus_current_identity';
function readLocalIdentity(): { name: string; style: string } | null {
  try {
    const raw = localStorage.getItem(CURRENT_IDENTITY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.name !== 'string' || !parsed.name) return null;
    return { name: parsed.name, style: typeof parsed?.style === 'string' ? parsed.style : '' };
  } catch { return null; }
}
function writeLocalIdentity(name: string, style: string) {
  try { localStorage.setItem(CURRENT_IDENTITY_KEY, JSON.stringify({ name, style })); } catch { /* ignore */ }
}

const InputArea = React.forwardRef(function InputArea({ onSend, onStop, isGenerating, disabled, aiName, specificModel, vrchatMode, globalSettings, convoId, stockOnly }: any, ref: any) {
  const t = useT();
  // Enter means different things on the two layouts — see handleKeyDown.
  const { isMobile } = useDevice();
  const [text, setText] = useState('');
  // ── "Your press was received" ────────────────────────────────────────────
  //
  // REPORTED 2026-11-03 (津代): "you press the button and nothing happens for
  // about ten seconds." Half of that complaint was the runner (fixed in
  // runTurnForQueue — see the check above deps.chatPost) and half is here:
  // handleStop deliberately does NOT clear `loading`, because the reload that
  // decides what the turn produced has to run first. So the spinner, the
  // disabled input and this very button all stayed exactly as they were, and
  // the only honest reading of the screen was "the click missed".
  //
  // LOCAL state and not a prop, because the fact on display belongs to the
  // BUTTON ("this was pressed"), not to the turn. Threading it down from
  // ChatArea would make a second source of truth about one event, and it is
  // the shape that broke the first-original marker when sends moved house.
  // Cleared by `isGenerating` going false — the one signal that always
  // arrives, whichever way the turn ends.
  const [stopPressed, setStopPressed] = useState(false);
  useEffect(() => { if (!isGenerating) setStopPressed(false); }, [isGenerating]);
  const [userName, setUserName] = useState('');
  // Which VRChat transcript file is being cleared right now ('kohai' | 'ear').
  const [clearing, setClearing] = useState<string | null>(null);

  /**
   * Discard the pending transcript for ONE side.
   *
   * The server backs the file up before truncating, so a mis-click is
   * recoverable from voicechanger/{kohai,ear}_backup/. Also clears the poll
   * baseline so the input box doesn't immediately re-fill from the text that
   * was just discarded.
   */
  const clearVrchatLog = async (which: 'kohai' | 'ear') => {
    setClearing(which);
    try {
      const r = await fetch('/api/vrchat/logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(which === 'kohai' ? { clearKohai: true } : { clearEar: true }),
      });
      const d = await r.json();
      if (!d.ok) {
        alert(
          t('input.clearFailed')
            .replace('{file}', which === 'kohai' ? 'kohai.txt' : 'ear_log.txt')
            .replace('{error}', d.error || 'unknown error')
        );
      } else {
        // Refresh the visible transcript NOW rather than waiting for the next
        // poll. The poll deliberately ignores an EMPTY transcript (so it can't
        // wipe something typed by hand while the files are empty) — which meant
        // clearing the last remaining text left it stuck on screen until the
        // next utterance arrived.
        try {
          const g = await fetch('/api/vrchat/logs');
          if (g.ok) setText(((await g.json())?.text || '').trim());
        } catch { /* the next poll will catch up */ }
      }
    } catch (e: any) {
      alert(t('input.clearFailed2').replace('{error}', e.message));
    }
    setClearing(null);
  };
  // Identities from local_data/character_map.json, for the speaker dropdown.
  const [charaList, setCharaList] = useState<
    { name: string; engine?: string; character?: string; defaultStyle?: string; hasVoice?: boolean }[]
  >([]);
  // Read the registry. Kept as one named function because it is now called from
  // three places (mount, the editor's save event, tab refocus) and a copy per
  // caller is how call sites drift apart. A failed read leaves the list ALONE
  // rather than emptying it: a transient error must not make the speaker you
  // already picked vanish from the dropdown.
  const loadCharaList = useCallback(async () => {
    try {
      const r = await fetch('/api/chara/list');
      if (!r.ok) return;
      const d = await r.json();
      if (Array.isArray(d?.characters)) setCharaList(d.characters);
    } catch { /* keep whatever is on screen */ }
  }, []);
  // Speaking styles the CURRENT identity's character offers, asked of the engine
  // live. Only fetched while the Audio Session is on — off it, nothing is spoken,
  // so a style would be a control with no effect.
  const [styleList, setStyleList] = useState<string[]>([]);
  const [activeStyle, setActiveStyle] = useState<string>('');
  const [attachments, setAttachments] = useState<any[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Expose imperative setText/getText so the parent (ChatArea) can drive the
  // input from the live VRChat transcript poll and read it back when sending.
  // getUserName (2026-11-30): the selected identity lives HERE, in this
  // browser's localStorage — ChatArea has no copy of it. Its two audio-session
  // auto-senders need it to tag their text (lib/audioSpeakerTag.ts).
  React.useImperativeHandle(ref, () => ({
    setText: (t: string) => setText(t ?? ''),
    getText: () => text,
    getUserName: () => userName,
  }), [text, userName]);

  // Auto-grow the textarea whenever text changes. Resets to 'auto' first so
  // the element can also shrink (e.g. after send clears the input).
  React.useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
  }, [text]);

  React.useEffect(() => {
    // Load THIS browser's own choice first. Only when it has never chosen one
    // (fresh browser/profile) do we ask the server for a starting point — the
    // shared file's current fallback — and that's a one-time bootstrap, not an
    // ongoing subscription: nothing here writes the shared file just for
    // having loaded it.
    //
    // ⚠ CHANGED 2026-11-20 (Аналитик, Pilot's house): this bootstrap used to run
    // ONCE. If that single fetch failed (server restarting, phone waking on a
    // dropped connection) the name stayed '' for the life of the page, and every
    // message was saved with name: null — 12 of them in a row on the 20th. The
    // dropdown hid it too: with '' matching no option, the browser DISPLAYED the
    // first option ("Anonymous") while the state was empty. Now a page with no
    // name retries on every focus until it gets one, and the dropdown shows an
    // explicit "choose" row while empty (see the <select> below).
    const bootstrap = () => {
      if (readLocalIdentity()) return;
      fetch('/api/chara/current').then(r => (r.ok ? r.json() : null)).then(data => {
        const name = typeof data?.name === 'string' ? data.name : '';
        const style = typeof data?.style === 'string' ? data.style : '';
        if (name && !readLocalIdentity()) { setUserName(name); setActiveStyle(style); writeLocalIdentity(name, style); }
      }).catch(() => {});
    };
    const local = readLocalIdentity();
    if (local) {
      setUserName(local.name);
      setActiveStyle(local.style);
    } else {
      bootstrap();
    }
    // Populate the speaker dropdown from character_map.json — shared registry,
    // not per-browser state, so this one still comes straight from the server.
    loadCharaList();
    // Re-sync from localStorage on two signals: the native 'storage' event
    // (fires in OTHER tabs of this same browser the instant one of them
    // writes the key — the cross-tab sync the old 30s server poll used to
    // approximate, now instant and without touching any other browser) and
    // the custom 'nx-chara-changed' event (fires in the SAME tab, for any
    // other InputArea mounted on the same page).
    const resync = () => {
      const l = readLocalIdentity();
      if (l) { setUserName(l.name); setActiveStyle(l.style); }
    };
    window.addEventListener('storage', resync);
    window.addEventListener('nx-chara-changed', resync as EventListener);
    // The LIST needs its own refresh signal. It used to be fetched once on
    // mount, which meant a user identity added in Settings was invisible in this
    // dropdown until the page was reloaded — and adding your own identity is the
    // very first thing a new user does, so the first thing they did appeared not
    // to work. Two triggers, for two different distances:
    //
    //   • 'nx-chara-map-changed' — same tab, fired by the identity editor the
    //     moment its POST to /api/character-map succeeds. Instant.
    //   • window 'focus' — the registry is a SERVER file, so another tab, another
    //     browser, or a hand edit of character_map.json leaves no in-page signal
    //     at all. Re-reading when this tab is looked at again covers all three
    //     without any of them having to know this component exists.
    //
    // Refetching is one small JSON file read (no TTS engine is consulted), so
    // the cheap trigger is affordable. Deliberately NOT on the <select>'s own
    // focus: that lands while the native popup is already open on Windows, where
    // replacing <option> children mid-popup is a visible glitch.
    const reloadList = () => { void loadCharaList(); bootstrap(); };
    window.addEventListener('nx-chara-map-changed', reloadList);
    window.addEventListener('focus', reloadList);
    return () => {
      window.removeEventListener('storage', resync);
      window.removeEventListener('nx-chara-changed', resync as EventListener);
      window.removeEventListener('nx-chara-map-changed', reloadList);
      window.removeEventListener('focus', reloadList);
    };
    // loadCharaList is a stable useCallback with no deps — listed so the lint
    // rule sees it, not because this effect should ever re-run.
  }, [loadCharaList]);

  // The style dropdown's contents. Asked of the running engine (falling back to
  // its cached catalog) rather than remembered, because the whole reason indices
  // were abandoned is that this list changes underneath us. Re-fetched whenever
  // the identity changes, since styles belong to one specific character.
  React.useEffect(() => {
    if (!vrchatMode) { setStyleList([]); return; }
    if (!userName) { setStyleList([]); return; }
    let cancelled = false;
    // Ask about THIS browser's identity by name — not the shared file's
    // "current" — so two browsers with two different identities selected each
    // see their own styles rather than whichever one last touched the file.
    const qs = new URLSearchParams({ name: userName });
    if (activeStyle) qs.set('style', activeStyle);
    fetch(`/api/chara/styles?${qs.toString()}`)
      .then(r => r.json())
      .then(d => {
        if (cancelled) return;
        setStyleList(Array.isArray(d?.styles) ? d.styles : []);
        if (typeof d?.style === 'string') setActiveStyle(d.style);
      })
      .catch(() => { if (!cancelled) setStyleList([]); });
    return () => { cancelled = true; };
  }, [vrchatMode, userName]);

  // ── Draft autosave / restore ──────────────────────────────────────────────
  // Persist the in-progress message so a page reload (or crash) doesn't lose it.
  // localStorage only — one small string per conversation, no server/disk cost.
  // Debounced (write 800 ms after typing stops) so we don't thrash on every
  // keystroke; a beforeunload/unmount flush guarantees a draft survives an
  // immediate reload or a conversation switch. Attachments are intentionally NOT
  // saved (base64 blobs would blow the ~5 MB localStorage quota). Disabled in
  // VRChat mode, where the input is a live transcript, not a user draft.
  const draftKey = convoId ? `nexus_draft_${convoId}` : null;
  const draftStateRef = useRef({ text, draftKey, vrchatMode });
  draftStateRef.current = { text, draftKey, vrchatMode };
  const prevDraftKeyRef = useRef<string | null>(null);

  // Write a draft. `allowRemove` clears an emptied draft — used ONLY on the
  // timer-based debounce path. The reload/unmount flush passes allowRemove=false
  // (save-only): React StrictMode does mount→cleanup→mount, and the cleanup runs
  // while `text` is still '' (the restored value hasn't committed), so a
  // remove-on-empty there would wipe the freshly restored draft.
  const writeDraft = (key: string | null, value: string, vr: boolean, allowRemove: boolean) => {
    if (vr || !key) return;
    try {
      if (value.trim()) { localStorage.setItem(key, value); console.debug('[draft] save', key, `${value.length} chars`); }
      else if (allowRemove) { localStorage.removeItem(key); console.debug('[draft] clear', key); }
    } catch (e) { console.debug('[draft] write failed', e); }
  };

  // Restore this conversation's draft when the conversation changes; flush the
  // outgoing one first so nothing typed in the last debounce window is lost.
  React.useEffect(() => {
    const prevKey = prevDraftKeyRef.current;
    if (prevKey && prevKey !== draftKey) {
      // `text` state still holds the OUTGOING conversation's draft at this point
      // (the setText below hasn't run yet this tick). Save-only.
      writeDraft(prevKey, draftStateRef.current.text, draftStateRef.current.vrchatMode, false);
    }
    prevDraftKeyRef.current = draftKey;
    if (vrchatMode) return;
    let saved = '';
    try { if (draftKey) saved = localStorage.getItem(draftKey) || ''; } catch { /* ignore */ }
    console.debug('[draft] restore', { convoId, draftKey, foundChars: saved.length });
    setText(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [convoId]);

  // Debounced save 800 ms after typing stops (this path may clear an emptied draft).
  React.useEffect(() => {
    if (vrchatMode || !draftKey) return;
    const t = setTimeout(() => writeDraft(draftKey, text, vrchatMode, true), 800);
    return () => clearTimeout(t);
  }, [text, draftKey, vrchatMode]);

  // Flush on reload/close AND on unmount (covers a conversation switch that
  // remounts this component). SAVE-ONLY — never removes (see writeDraft note).
  React.useEffect(() => {
    const saveOnly = () => {
      const s = draftStateRef.current;
      writeDraft(s.draftKey, s.text, s.vrchatMode, false);
    };
    window.addEventListener('beforeunload', saveOnly);
    return () => {
      window.removeEventListener('beforeunload', saveOnly);
      saveOnly();
    };
  }, []);

  // Switch the active speaker for THIS browser: saved to localStorage (the
  // real source of truth for who this browser is speaking as) and mirrored to
  // local_data/user_identity.json via /api/chara/select for the voice changer
  // and the VRChat/Live pipeline, which read only that file. Switching
  // identity drops any style override — a style belongs to one character.
  const handleCharaSelect = async (newName: string) => {
    if (!newName) return;
    setUserName(newName); // optimistic
    setActiveStyle('');
    writeLocalIdentity(newName, '');
    window.dispatchEvent(new CustomEvent('nx-chara-changed', { detail: { name: newName } }));
    try {
      await fetch('/api/chara/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName }),
      });
    } catch { /* this browser's own state already updated; only the shared
                 mirror file (voice changer / other browsers' next bootstrap)
                 missed the write */ }
  };

  // Switch the speaking style for this session only, for THIS browser's
  // identity. Sends `name` explicitly now — the server used to infer "whose
  // style is this" from its own stored "current" identity, which is no longer
  // necessarily what this browser has selected.
  const handleStyleSelect = async (newStyle: string) => {
    setActiveStyle(newStyle); // optimistic
    writeLocalIdentity(userName, newStyle);
    window.dispatchEvent(new CustomEvent('nx-chara-changed', { detail: { name: userName } }));
    try {
      await fetch('/api/chara/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: userName, style: newStyle || null }),
      });
    } catch { /* the 30s poll will reconcile if this fails */ }
  };

  const [isDragging, setIsDragging] = useState(false);

  // Convert PNG to JPEG client-side to stay under Anthropic's 5MB-per-image cap.
  // Also downscales to maxDim so the result reflects what Claude/Gemini actually
  // see (both downsample large images server-side anyway).
  const convertPngToJpeg = async (
    file: File,
    maxDim: number,
    quality = 0.9
  ): Promise<{ dataUrl: string; width: number; height: number; size: number } | null> => {
    if (file.type !== 'image/png') return null;
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = objectUrl;
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('image load failed'));
        setTimeout(() => reject(new Error('image load timeout')), 5000);
      });

      let w = img.naturalWidth || 1024;
      let h = img.naturalHeight || 1024;
      if (w > maxDim || h > maxDim) {
        const scale = maxDim / Math.max(w, h);
        w = Math.round(w * scale);
        h = Math.round(h * scale);
      }

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      // White background since JPEG has no alpha channel
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      const b64 = dataUrl.split(',')[1] || '';
      const size = Math.ceil((b64.length * 3) / 4);
      return { dataUrl, width: w, height: h, size };
    } catch {
      return null;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  const processFiles = async (files: File[]) => {
    const newAttachments = await Promise.all(files.map(async (file) => {
      // Media detection first — these three have a native modality and must NOT
      // be turned into text. `file.type` is unreliable on Windows for anything
      // uncommon (it is frequently empty), so the extension is a fallback.
      const ext = (file.name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
      const isImage = file.type.startsWith('image/') || MEDIA_EXT.image.has(ext);
      const isAudio = file.type.startsWith('audio/') || MEDIA_EXT.audio.has(ext);
      const isVideo = file.type.startsWith('video/') || MEDIA_EXT.video.has(ext);

      // SVG is an image MIME but no provider accepts it as an image, so sending
      // it down the media path guarantees it is dropped. It is markup — read it.
      const isSvg = /^image\/svg/i.test(file.type) || ext === 'svg';

      // ANY non-media file is a text candidate. The old rule was an extension
      // allowlist (txt|md|csv|json|py|js|ts|jsx|tsx|css|html), so a .srt, .log,
      // .yaml, .sql, .ini, .rs, .go — anything not on the list — was classified
      // as binary, pushed to the provider as a media block with a mime it does
      // not accept, and silently dropped. The entity correctly reported that it
      // could not see the file. Sniffing the bytes is the right test: what makes
      // a file readable is its contents, not its name.
      const textCandidate = isSvg || !(isImage || isAudio || isVideo);

      let isText = false;
      let textData = null;
      let dataUrl: string | null = null;
      let tokens = 0;
      // Clip length, kept for audio AND video. It is the only input the frame
      // plan needs (videoFramePlan.ts) to say what a video costs when it is
      // decoded to frames for a local model — and this is the one moment the
      // browser can measure it, because the file object exists here and not
      // later. 0 = not measurable; the counter must then fall back rather than
      // reconstruct a duration out of the token estimate.
      let durationSec = 0;
      let finalName = file.name;
      let finalType = file.type;
      let finalSize = file.size;

      if (textCandidate) {
        // Sniff a prefix rather than reading the whole file: a 500 MB blob must
        // never be decoded just to discover it is binary.
        const probe = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
        if (looksLikeText(probe)) {
          isText = true;
          if (file.size > TEXT_MAX_BYTES) {
            // Injected verbatim into the prompt on EVERY turn, so an unbounded
            // read is a context-window accident waiting to happen. Truncate
            // loudly — a silent cut would look like the model ignoring content.
            const head = await file.slice(0, TEXT_MAX_BYTES).text();
            textData = `${head}\n\n[… truncated by Memorhiza: file is ${(file.size / 1048576).toFixed(1)} MB, ` +
              `only the first ${(TEXT_MAX_BYTES / 1048576).toFixed(0)} MB is attached …]`;
          } else {
            textData = await file.text();
          }
        }
        // Genuinely binary: fall through to the payload path. The server turns
        // any non-media payload into an honest one-line descriptor rather than
        // dumping mojibake, so the handling lives in one place and old
        // conversations with an already-attached file get it too.
      }

      if (isText) {
        if (aiName) {
          try {
            const res = await fetch('/api/tokens', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ text: textData, model: aiName })
            });
            if (res.ok) {
              const data = await res.json();
              tokens = data.tokens || 0;
            }
          } catch(e) {}
        }
      } else {
        const isClaude = aiName?.toLowerCase().includes('claude');

        let imgW = 0, imgH = 0;

        if (isImage) {
          // Try to convert PNG → JPEG. Skip non-PNG (already efficient) and on conversion failure.
          const targetMaxDim = isClaude ? 1568 : 3072;
          const converted = await convertPngToJpeg(file, targetMaxDim, 0.9);
          if (converted) {
            dataUrl = converted.dataUrl;
            imgW = converted.width;
            imgH = converted.height;
            finalName = file.name.replace(/\.png$/i, '.jpg');
            finalType = 'image/jpeg';
            finalSize = converted.size;
          }
        }

        // NOTE: a FileReader used to read EVERY non-converted file into a base64
        // `data:` URL right here. It's gone. Payloads now upload as raw bytes to
        // the content-addressed store, so a 500 MB video no longer becomes a
        // ~680 MB string in the page just to be attached. `dataUrl` is now set
        // only when the canvas conversion above produced one — and that payload
        // is already downscaled, so converting it back to bytes is cheap.

        const objectUrl = URL.createObjectURL(file);

        if (isImage) {
           if (!imgW || !imgH) {
             const img = new Image();
             img.src = objectUrl;
             await new Promise((r) => {
               img.onload = r as any;
               setTimeout(r, 500); // fallback timeout
             });
             imgW = img.width || 1024;
             imgH = img.height || 1024;
           }

           let w = imgW, h = imgH;

           if (isClaude) {
             const maxDim = 1568;
             if (w > maxDim || h > maxDim) {
                 const scale = maxDim / Math.max(w, h);
                 w = w * scale;
                 h = h * scale;
             }
             tokens = Math.ceil((w * h) / 750);
           } else {
             const maxDim = 3072;
             if (w > maxDim || h > maxDim) {
                 const scale = maxDim / Math.max(w, h);
                 w = w * scale;
                 h = h * scale;
             }
             if (w <= 384 && h <= 384) {
                 tokens = 258;
             } else {
                 tokens = Math.ceil(w / 768) * Math.ceil(h / 768) * 258;
             }
           }
        } else if (isAudio || isVideo) {
           const media = document.createElement(isAudio ? 'audio' : 'video');
           media.src = objectUrl;
           await new Promise((r) => {
             media.onloadedmetadata = r;
             setTimeout(r, 500); // fallback timeout
           });
           const duration = media.duration || 0;
           durationSec = Number.isFinite(duration) && duration > 0 ? duration : 0;
           if (isClaude) {
             tokens = Math.ceil(duration * 100) || 1000;
           } else {
             tokens = Math.ceil(duration * (isAudio ? 32 : 263)) || 1000;
           }
        }
        URL.revokeObjectURL(objectUrl);
      }

      // Auto-split oversize videos. OpenAI-compatible providers reject any single
      // inline `data:` URI over 20 MiB; when this common setting is on (default),
      // re-encode at CRF 28 server-side and, if still too big, split into
      // <name>_part1.mp4, … each under the cap. Falls back to the original file
      // on any failure (the send-time preflight will then surface the size error).
      // Threshold is expressed in RAW bytes now that we no longer build a base64
      // string to measure. 15 MiB raw encodes to just over the 20 MiB base64 cap
      // (base64 length = ceil(n/3)*4), so this is the same trigger point as the
      // old `dataUrl.length > 20 MiB` check — just without materializing the
      // string to find out.
      const autoSplit = globalSettings?.autoSplitVideos === true;
      // The trigger follows the vessel this conversation is on right now: a
      // wire measured to take more than 20 MiB is not split below its limit.
      if (isVideo && autoSplit && file.size > videoSplitThresholdBytes(wireForVessel(aiName, specificModel))) {
        try {
          const fd = new FormData();
          fd.append('file', file, file.name);
          const res = await fetch('/api/attachments/split-video', { method: 'POST', body: fd });
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data.parts) && data.parts.length > 0) {
              const perPartTokens = Math.max(1, Math.ceil((tokens || 1000) / data.parts.length));
              // Segments are cut on a near-even time grid, so each carries
              // roughly an equal slice of the clip. Approximate — but it is an
              // approximation of a measured number, not of nothing.
              const perPartDuration = durationSec > 0 ? durationSec / data.parts.length : 0;
              // The split route already wrote each part into the store, so the
              // parts arrive as refs — no payload crosses back to the browser.
              return data.parts.map((p: any) => ({
                id: uuidv4(),
                name: p.name,
                type: p.mimeType || 'video/mp4',
                size: p.size || 0,
                isText: false, isImage: false, isAudio: false, isVideo: true,
                textData: null,
                ref: p.ref,
                tokens: perPartTokens,
                ...(perPartDuration > 0 ? { durationSec: perPartDuration } : {}),
                fileObj: null,
              }));
            }
          }
        } catch { /* fall through and return the original, unsplit video */ }
      }

      // Externalize the payload. Text attachments are NOW content-addressed too:
      // the ref is what lets a HIDDEN text attachment be revived later via the
      // read_attachment tool (the hash is the index). `textData` is kept
      // alongside for the inline preview + the visible inline injection, so
      // nothing about the visible path regresses. Upload the EXACT text that
      // would be injected inline — so a read_attachment returns the same bytes
      // the model sees when the attachment is visible.
      //
      // Uploading the original File streams the bytes with no conversion at
      // all. The one exception is a canvas-converted PNG→JPEG, which exists
      // only as a data URL — but it's already downscaled, so turning it back
      // into bytes is cheap.
      let ref: string | null = null;
      if (isText) {
        if (textData) {
          const stored = await uploadAttachment(new Blob([textData], { type: 'text/plain' }), 'text/plain');
          if (stored) { ref = stored.ref; if (stored.size) finalSize = stored.size; }
        }
      } else {
        const payload: Blob | null = dataUrl ? dataUrlToBlob(dataUrl) : file;
        if (payload) {
          const stored = await uploadAttachment(payload, finalType);
          if (stored) {
            ref = stored.ref;
            if (stored.size) finalSize = stored.size;
          }
        }
        // Safety net: the upload failed AND there's no in-page copy (no canvas
        // conversion happened), so read the file inline the way this always
        // used to. Without this, a storage failure would produce an attachment
        // carrying no payload at all.
        if (!ref && !dataUrl) {
          const reader = new FileReader();
          dataUrl = await new Promise((resolve) => {
            reader.onload = (e) => resolve(e.target?.result as string);
            reader.readAsDataURL(file);
          });
        }
      }

      return {
        id: uuidv4(),
        name: finalName,
        type: finalType,
        size: finalSize,
        isText, isImage, isAudio, isVideo,
        textData,
        // Exactly one of these carries the payload. `ref` is the normal case;
        // `dataUrl` is the fallback when the upload failed, so a storage problem
        // degrades to the old inline behavior instead of losing the attachment.
        ...(ref ? { ref } : dataUrl ? { dataUrl } : {}),
        tokens,
        ...(durationSec > 0 ? { durationSec } : {}),
        fileObj: file
      };
    }));

    // A video may expand into several parts, so flatten before appending.
    setAttachments(prev => [...prev, ...newAttachments.flat()]);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    await processFiles(Array.from(e.target.files));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    // Attaching is allowed WHILE generating — an interjection carries its
    // attachments (image/audio/video or a ref hand-off). So gate only on
    // `disabled`, never on `isGenerating`. Same for handleDrop + the paperclip.
    if (!disabled) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (disabled || !e.dataTransfer.files) return;
    await processFiles(Array.from(e.dataTransfer.files));
  };

  const removeAttachment = (id: string) => {
    setAttachments(attachments.filter(a => a.id !== id));
  };

  /**
   * What the send button does WHILE a turn is running.
   *
   *   'interject' — delivered into the running turn at its next tool step, and
   *                 never appended to the log. This is the default, and it is
   *                 the emergency brake: トカゲくん stopped a 35-minute
   *                 decoding loop with it on 2026-10-26 (the `court` incident).
   *                 Making it anything but one keystroke away would cost that.
   *   'send'      — added to the STOCK, to be run as the next turn.
   *
   * Idle, there is no choice to make: the stock and a direct send are the same
   * thing, so the button is always the paper plane.
   *
   * Scope of the override: ONE TURN. It resets to 'interject' whenever the
   * generating state flips, and not otherwise.
   *
   * SUPERSEDED 2026-10-27 (つよ, testing, as トカゲくん's proxy). The first
   * version also reset after EVERY send, per his wording 「その状態を覚えない。
   * 毎回手動で送信に直す」. Her report from actually using it: 「まだ妖怪が考えて
   * る最中にさぁ、モードを固定にしてほしいの。つまり、一回「送信」を選んだら
   * さぁ、ずーっと送信のまま。回るのは、ターンが終わったときね」 — stocking two
   * messages into one running turn meant reaching for the chevron twice.
   *
   * My argument for the per-send reset was that a sticky override lets an
   * urgent "stop doing that" land in the stock instead of interrupting. That
   * cost is real but it is NOT SILENT: the button itself carries the mode —
   * amber MessageSquare for interject, paper plane for send (see the render
   * below) — so the state that decides where the next message goes is the
   * thing you are about to click. A one-turn scope keeps the dangerous
   * direction out of the *next* turn, which is where a forgotten mode would
   * actually surprise someone.
   */
  /*
   * REWORKED 2026-11-12 (つよ): the paper plane now means ONE thing — "this
   * message starts a turn now" — and putting a message in the stock got its
   * own mark (ListPlus) and is offered in BOTH states:
   *     idle     : plane = send now (default)     | ListPlus = stock
   *     thinking : bubble = interject (default)   | ListPlus = stock
   * Before this, the plane meant "send now" idle and "stock" mid-turn, and
   * idle had no way to add to the stock at all. Her reason for the idle
   * option: people can leave messages a few at a time without waking the
   * being, and whatever starts the next turn (the "run now" button today, a
   * timer later) delivers them together as one batch.
   *
   * So the state is no longer a mode but one bit: did the sender pick the
   * stock. The default is derived from isGenerating and is never stored.
   * Scope is unchanged: it resets whenever the generating state flips.
   */
  /*
   * A THIRD CHOICE 2026-11-28 (トカゲくん): 'quiet' — leave the message without
   * waking them. It is added to the conversation log and no model is called
   * (lib/quietLeave.ts). Only when that cannot be done right now (a turn is
   * running) does it wait in the stock, where it never starts a turn by itself
   * (lib/quietStock.ts). So the one bit
   * became "which of the two stock kinds, if any". Scope unchanged.
   */
  const [stockPicked, setStockPicked] = useState<false | 'stock' | 'quiet'>(false);
  const [modeMenuAt, setModeMenuAt] = useState<{ left: number; bottom: number } | null>(null);
  useEffect(() => {
    setStockPicked(false);
    setModeMenuAt(null);
  }, [isGenerating]);
  type SendMode = 'interject' | 'send' | 'stock' | 'quiet';
  const defaultMode: SendMode = isGenerating ? 'interject' : 'send';
  // A soul update is running (2026-11-20, トカゲくん): no turn may start, so the
  // only thing the button can do is stock — and the picker is hidden rather
  // than offering a choice the server would refuse.
  const effectiveMode: SendMode = stockPicked === 'quiet' ? 'quiet' : (stockOnly || stockPicked) ? 'stock' : defaultMode;
  const modeLabelKey = (m: SendMode) => `input.mode.${m}`;
  const modeIcon = (m: SendMode, size: number, tinted: boolean) =>
    m === 'interject' ? <MessageSquare size={size} className={tinted ? 'text-amber-500' : undefined} />
    : m === 'stock' ? <ListPlus size={size} className={tinted ? 'text-sky-500' : undefined} />
    : m === 'quiet' ? <BellOff size={size} className={tinted ? 'text-slate-500' : undefined} />
    : <Send size={size} className={tinted ? 'text-indigo-500' : undefined} />;

  const handleSend = () => {
    if (!text.trim() && attachments.length === 0) return;
    let finalText = text;
    const trimmedName = userName.trim();
    // Skip the prefix when the name is empty OR the literal fallback
    // "Anonymous" (or legacy "User") — anonymous/default messages don't need
    // a meaningless tag burning tokens.
    //
    // In the audio session the text is USUALLY the merged "[Name] ..."
    // transcript, which must not be wrapped in a second tag — but it can also
    // be typed, and typed text has no tag of its own. So there the tag is
    // added only when one isn't there already (トカゲくん, 2026-11-30;
    // lib/audioSpeakerTag.ts). Untouched outside the session: a manually typed
    // bracket there has always been wrapped, and this change is not about that.
    if (vrchatMode) {
      finalText = withSpeakerTag(text, trimmedName);
    } else if (nameWorthTagging(trimmedName)) {
      finalText = `[${trimmedName}]\n${text}`.trim();
    }
    // The third argument is additive: the only other caller (ChatArea's VRChat
    // auto-send) passes two and gets today's behaviour unchanged.
    onSend(finalText, attachments, { mode: effectiveMode, from: trimmedName });
    // The mode is NOT reset here — it lives for the turn (see sendMode above).
    setModeMenuAt(null);
    setText('');
    setAttachments([]);
    // Sent — drop the saved draft so a reload doesn't restore an already-sent message.
    try { if (draftKey) localStorage.removeItem(draftKey); } catch { /* ignore */ }
  };

  /**
   * Enter sends on desktop; on mobile it is just a newline.
   *
   * A soft keyboard's return key is the ONLY newline key a phone has — there is
   * no modifier to reach for — so binding it to send makes a multi-line message
   * impossible to type without discovering Shift+Enter on a keyboard that
   * doesn't show a Shift. Worse, the send is one keystroke away from every
   * paragraph break: a half-written message leaves before it's finished. Mobile
   * therefore sends by the button only (the same contract the phone web apps
   * use), and the button is always on screen next to the field.
   *
   * The split is by DEVICE, not by whether a physical keyboard is attached: a
   * tablet with a Bluetooth keyboard gets the mobile rule and has to tap send.
   * That is the accepted cost of classifying from the User-Agent — the browser
   * cannot tell us which keyboard produced a keystroke, and the alternative
   * (guessing from key timing or `pointer: coarse`) would be a worse signal that
   * fails silently. See lib/deviceClass.ts for why resolution is never consulted.
   */
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (isMobile) return; // let the textarea insert the newline itself
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handlePaste = async (e: React.ClipboardEvent) => {
    const items = Array.from(e.clipboardData.items);
    const fileItems = items.filter(item => item.kind === 'file');
    if (fileItems.length === 0) return; // let normal text paste through
    e.preventDefault();
    const files = fileItems
      .map(item => item.getAsFile())
      .filter((f): f is File => f !== null);
    if (files.length > 0) await processFiles(files);
  };

  const getIcon = (att: any) => {
    if (att.isText) return <FileText size={14} className="text-blue-500" />;
    if (att.isImage) return <ImageIcon size={14} className="text-green-500" />;
    if (att.isAudio) return <Music size={14} className="text-yellow-500" />;
    if (att.isVideo) return <Video size={14} className="text-purple-500" />;
    return <File size={14} className="text-gray-500" />;
  };

  return (
    <>
    <div
      className={`bg-card border shadow-xl rounded-2xl overflow-hidden transition-all ${
        isDragging ? 'border-indigo-500 bg-indigo-500/5 ring-4 ring-indigo-500/20 scale-[1.02]' : 'border-border focus-within:ring-2 focus-within:ring-indigo-500/50'
      }`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-2 p-3 border-b border-border bg-muted/30">
          {attachments.map(att => (
            <div key={att.id} className="flex items-center gap-2 bg-background border border-border rounded-lg px-2 py-1.5 text-xs font-medium shadow-sm">
              {getIcon(att)}
              <span className="max-w-[120px] truncate">{att.name}</span>
              {att.tokens > 0 && <span className="text-muted-foreground bg-muted px-1.5 py-0.5 rounded text-[10px]">{att.tokens} t</span>}
              <button onClick={() => removeAttachment(att.id)} className="ml-1 text-muted-foreground hover:text-red-500">
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="flex items-end gap-2 p-2">
        <div className="flex flex-col items-center gap-1">
          {/* VRChat-only: drop the pending transcript for one side without
              touching the other. `{clear:true}` (used on send) always truncates
              BOTH files, which is wrong when you only want to discard, say,
              mis-recognized speech of your own. Equivalent to the
              clear_kohai.bat / clear_ear.bat pair, and backed up the same way. */}
          {vrchatMode && (
            <div className="flex flex-col gap-1">
              <button
                onClick={() => clearVrchatLog('kohai')}
                disabled={disabled || !!clearing}
                className="px-2 py-1 text-sm rounded bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-40 transition-colors leading-none"
                title={t('input.clearKohai')}
              >
                {clearing === 'kohai' ? '…' : '🗣️🗑️'}
              </button>
              <button
                onClick={() => clearVrchatLog('ear')}
                disabled={disabled || !!clearing}
                className="px-2 py-1 text-sm rounded bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-40 transition-colors leading-none"
                title={t('input.clearEar')}
              >
                {clearing === 'ear' ? '…' : '👂🗑️'}
              </button>
            </div>
          )}
          <button
            onClick={() => fileInputRef.current?.click()}
            className="p-3 text-muted-foreground hover:text-foreground hover:bg-muted rounded-xl transition-colors"
            disabled={disabled}
          >
            <Paperclip size={20} />
          </button>
        </div>
        <input 
          type="file" 
          multiple 
          className="hidden" 
          ref={fileInputRef} 
          onChange={handleFileChange} 
        />
        <div className="flex-1 flex flex-col">
          <div className="flex items-center gap-1">
            <select
              value={userName}
              onChange={(e) => handleCharaSelect(e.target.value)}
              title={t('input.speakerTitle')}
              className="px-2 pt-2 text-xs text-muted-foreground bg-transparent outline-none font-medium cursor-pointer hover:text-foreground"
            >
              {/* The native option list ignores Tailwind utilities and falls back
                  to the OS default (white-on-white under dark themes). Force the
                  theme colors explicitly via CSS variables so it's always legible. */}
              {charaList.length === 0 && (
                <option value="" style={{ backgroundColor: 'var(--background)', color: 'var(--foreground)' }}>{t('input.noCharacters')}</option>
              )}
              {/* No name yet: show that honestly. Without this row the browser
                  displays the first identity while the state is '' (the
                  <select> trap), and messages go out with no name. */}
              {charaList.length > 0 && !userName && (
                <option value="" style={{ backgroundColor: 'var(--background)', color: 'var(--foreground)' }}>{t('input.chooseSpeaker')}</option>
              )}
              {/* Keep the current name visible even if it's not in the map. */}
              {userName && !charaList.some(c => c.name === userName) && (
                <option value={userName} style={{ backgroundColor: 'var(--background)', color: 'var(--foreground)' }}>{userName}</option>
              )}
              {charaList.map(c => (
                <option key={c.name} value={c.name} style={{ backgroundColor: 'var(--background)', color: 'var(--foreground)' }}>{c.name}</option>
              ))}
            </select>
            {/* Style is only offered while the Audio Session is on: off it,
                nothing is spoken, so the control would have no effect. An
                identity with no voice has no styles either, and the dropdown
                simply isn't rendered. */}
            {vrchatMode && styleList.length > 0 && (
              <select
                value={activeStyle}
                onChange={(e) => handleStyleSelect(e.target.value)}
                title={t('input.styleTitle')}
                className="px-2 pt-2 text-xs text-muted-foreground bg-transparent outline-none cursor-pointer hover:text-foreground"
              >
                <option value="" style={{ backgroundColor: 'var(--background)', color: 'var(--foreground)' }}>{t('input.styleDefault')}</option>
                {/* Keep an in-effect style visible even if the engine no longer
                    lists it (renamed character, engine down and cache stale). */}
                {activeStyle && !styleList.includes(activeStyle) && (
                  <option value={activeStyle} style={{ backgroundColor: 'var(--background)', color: 'var(--foreground)' }}>{activeStyle}</option>
                )}
                {styleList.map(s => (
                  <option key={s} value={s} style={{ backgroundColor: 'var(--background)', color: 'var(--foreground)' }}>{s}</option>
                ))}
              </select>
            )}
          </div>
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            disabled={disabled}
            placeholder={isGenerating
              ? t('chat.interject.placeholder')
              : t(isMobile ? 'input.placeholder.mobile' : 'input.placeholder')}
            className="w-full max-h-48 min-h-[44px] bg-transparent resize-none pb-3 pt-1 px-2 outline-none text-sm overflow-y-auto"
            rows={1}
          />
        </div>
        {isGenerating && (
          <button
            onClick={() => { setStopPressed(true); onStop(); }}
            // Disabled rather than merely restyled. A second press is harmless
            // server-side (turnStop answers 'already') but it tells the person
            // nothing new, and a live-looking button that changes nothing is
            // the exact reading this whole fix exists to remove.
            disabled={stopPressed}
            className={`p-3 text-white rounded-xl transition-colors shadow-sm ${
              stopPressed
                ? 'bg-red-400 cursor-default animate-pulse'
                : 'bg-red-500 hover:bg-red-600'
            }`}
            title={t(stopPressed ? 'input.stopping' : 'input.stop')}
            aria-label={t(stopPressed ? 'input.stopping' : 'input.stop')}
          >
            <Square size={18} className="fill-current" />
          </button>
        )}
        <div className="flex flex-col items-center gap-1">
          {/* The picker is offered in both states since 2026-11-12: idle it
              chooses between starting a turn and only stocking the message. */}
          {!disabled && !stockOnly && (
            <button
              onClick={(e) => {
                if (modeMenuAt) { setModeMenuAt(null); return; }
                const r = e.currentTarget.getBoundingClientRect();
                setModeMenuAt({
                  left: r.left + r.width / 2,
                  bottom: window.innerHeight - r.top + 6,
                });
              }}
              className="px-2 py-0.5 text-muted-foreground hover:text-foreground hover:bg-muted rounded-lg transition-colors leading-none"
              title={t('input.mode.pick')}
            >
              <ChevronDown size={14} />
            </button>
          )}
          <button
            onClick={handleSend}
            disabled={disabled || (!text.trim() && attachments.length === 0)}
            // Idle names the ACTION, not a mode. The picker above only exists
            // while a turn runs, so idle has no alternative to choose — and a
            // title saying "send as a message" would imply there is one. (This
            // button had no title at all before 2026-10-27; the mode label got
            // applied to both states by the same edit that added it.)
            title={stockOnly && effectiveMode !== 'quiet' ? t('input.mode.soulUpdating') : t(modeLabelKey(effectiveMode))}
            className={`p-3 rounded-xl disabled:opacity-50 disabled:cursor-not-allowed hover:opacity-90 transition-opacity shadow-sm ${
              effectiveMode === 'interject'
                ? 'bg-amber-500 text-white'
                : effectiveMode === 'stock'
                  ? 'bg-sky-600 text-white'
                  : effectiveMode === 'quiet'
                    ? 'bg-slate-600 text-white'
                    : 'bg-primary text-primary-foreground'
            }`}
          >
            {/* MessageSquare is already this house's mark for an interjection
                (MessageBubble renders the mid-turn event with it, in amber), so
                the button and the log entry it produces look like each other. */}
            {modeIcon(effectiveMode, 18, false)}
          </button>
        </div>
      </div>
      </div>
      {/* Rendered OUTSIDE the bordered box on purpose: that box is
          `overflow-hidden` (and gains a transform while dragging), either of
          which would clip or re-anchor a popup placed inside it. */}
      {modeMenuAt && (
        <>
          <div className="fixed inset-0 z-[90]" onClick={() => setModeMenuAt(null)} />
          <div
            className="fixed z-[91] -translate-x-1/2 bg-card border border-border rounded-xl shadow-xl overflow-hidden text-sm"
            style={{ left: modeMenuAt.left, bottom: modeMenuAt.bottom }}
          >
            {([defaultMode, 'stock', 'quiet'] as SendMode[]).map((m) => (
              <button
                key={m}
                onClick={() => { setStockPicked(m === 'stock' || m === 'quiet' ? m : false); setModeMenuAt(null); textareaRef.current?.focus(); }}
                className={`w-full text-left px-3 py-2 flex items-start gap-2 hover:bg-muted transition-colors ${
                  effectiveMode === m ? 'bg-muted/60' : ''
                }`}
              >
                <span className="mt-0.5 shrink-0">
                  {modeIcon(m, 14, true)}
                </span>
                <span className="flex flex-col">
                  <span className="font-medium whitespace-nowrap">
                    {t(modeLabelKey(m))}
                  </span>
                  <span className="text-[11px] text-muted-foreground whitespace-nowrap">
                    {t(m === 'stock' ? (isGenerating ? 'input.mode.stockHintBusy' : 'input.mode.stockHintIdle') : `input.mode.${m}Hint`)}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
});

export default InputArea;
