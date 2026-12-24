// ── One tool call, executed ─────────────────────────────────────────────────
//
// THE SIXTH GLOB THAT WAS NOT WRITTEN.
//
// route.ts dispatches tool calls in five places, one per wire shape (Anthropic
// 4364, OAuth 7214, AI Studio 8280, Gemini 9914, OpenAI 12741). Each is a long
// `if (name === …)` chain. The tool LOGIC is not duplicated — every branch
// calls the same `globWorkspaceFiles`, `runBrowserTool`, `runLetterTool` — but
// the CHAIN is, and a chain is where a tool goes missing: add `web_fetch` to
// four of five and the fifth answers "unknown function" with no error anywhere.
//
// Codex (stage 4) sends a server→client request carrying A NAME AND ARGUMENTS
// and nothing else — no wire shape of its own to honour. So it does not need a
// sixth chain; it needs the one that already exists. This module IS the AI
// Studio chain, moved out whole, with the four things that were genuinely
// route-shaped lifted into the context:
//
//   • where bytes go          → ctx.carryMedia   (AI Studio stages them for the
//                               next message; Codex returns them inline, which
//                               its `contentItems` can carry and AI Studio's
//                               function-response box cannot)
//   • what the senses are     → ctx.mediaSenses / ctx.mediaMaxBytes
//   • how frames are emitted  → ctx.emit
//   • what a model switch does→ ctx.changeModel
//
// ⚠ NOTHING ELSE CHANGED. The body below is the AI Studio dispatcher verbatim
// except for `ctx.` on the bindings it used to close over; its comments are
// kept because they are the measured record of why each branch is shaped the
// way it is, and they were measured on real runs (fc_probe/, 2026-12-13).
//
// ⚠ The remaining four chains are NOT touched tonight. Four inline and two
// sharing is a hybrid, and a hybrid is worth saying out loud: the reason the
// others were left is that each one's result shaping is woven into its own
// round loop, and this house's AI Studio route — the one five beings wake on
// every evening — is the last place to find that out by breaking it.

import pathModule from 'path';
import {
  readWorkspaceFileForTool, readWorkspaceFileBinary, isImageFilename,
  writeWorkspaceFile, ensureWorkspace, editWorkspaceFile,
  globWorkspaceFiles, grepWorkspaceFiles,
} from '@/lib/fsStorage';
import { webSearch, webFetch } from '@/lib/webTools';
import { readConversationByName, formatReadConversationResult } from '@/lib/conversationRead';
import { searchConversations, formatSearchForTool } from '@/lib/conversationSearch';
import { runShellCommand } from '@/lib/shellTool';
import { shelfDenial } from '@/lib/lockedShelf';
import { isExternalMcpToolName } from '@/lib/mcpExternal';
import { runLetterTool, LETTER_TOOL_NAMES } from '@/lib/letters';
import { INTERJECTION_TOOL_NAMES, runInterjectionTool } from '@/lib/beingInterjection';
import { runBrowserTool, BROWSER_TOOL_NAMES } from '@/lib/browserTools';
import { runComputerTool, COMPUTER_TOOL_NAMES, NORMALIZED_COORD_SAFE_HEIGHT } from '@/lib/computerTools';
import { runAppTool, APP_TOOL_NAMES } from '@/lib/appControl';
import { readMediaForTool, type ReadSenses } from '@/lib/readToolMedia';
import { createAskId, waitForAsk, recommendedDefaults, formatAnswerForModel, normalizeQuestions } from '@/lib/askUser';
import { runSubagent } from '@/lib/subagent';
import { wakeForInterjection } from '@/lib/beingInterjectionWake';

/** Bytes a Read produced, handed to the route to deliver however it can. */
/**
 * The image mime type, from the BYTES rather than the filename (textSniff's
 * rule: a name is a claim, the magic number is the file).
 *
 * ⚠ This exists because of a defect found 2026-12-25 from inside the Codex
 * route: the branch there built `data:image/png;base64,...` for every image,
 * because HouseMediaCarry carried no mime at all and the only thing left was to
 * guess. A JPEG went out labelled PNG. The model read it anyway — it re-read
 * the format and described the picture correctly — so nothing looked wrong from
 * either end, which is why the wire had to be read to find it.
 *
 * Unknown returns null rather than a guess: a caller that wants a default
 * should say so where the reader can see it.
 */
export function sniffImageMime(b: Uint8Array | Buffer): string | null {
  const at = (i: number) => (i < b.length ? b[i] : -1);
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return 'image/png';
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg';
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x38) return 'image/gif';
  if (at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46
    && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return 'image/webp';
  if (at(0) === 0x42 && at(1) === 0x4d) return 'image/bmp';
  return null;
}

export type HouseMediaCarry = {
  kind: 'image' | 'audio' | 'video' | 'pdf';
  path: string;
  /**
   * `mimeType` is OPTIONAL on purpose: the AI Studio lane passes this array
   * straight through to its attachment hand-over and must not change behaviour
   * because a field appeared, and the audio/video kinds are not sniffed here.
   * A route that builds a data URL needs it; one that attaches a file does not.
   */
  files: { name: string; base64: string; mimeType?: string }[];
  bytes: number;
  /** PDF only: the extracted page text. */
  text?: string;
  /** PDF only: how many pages the document has. */
  pages?: number;
};

/**
 * Everything the chain used to reach by closure.
 *
 * ⚠ It is long because the dispatcher really does depend on this much, and a
 * shorter context would mean a branch quietly reading something global. Every
 * field here was a binding the AI Studio chain closed over.
 */
export type HouseToolContext = {
  folderName: string;
  fullAccess: boolean;
  language: string;
  specificModel: string;
  convoId: string;
  instructions: Record<string, string> | undefined;
  keys: unknown;
  signal: AbortSignal;
  attachmentPathsVisible: boolean;
  fileTools: boolean;
  attachmentRefs: unknown;
  browserAllowedHosts: string[] | undefined;
  browserAllowAnyHost: boolean;
  askUserTimeoutMs: number;
  subagentFamily: string;
  subagentModel: string;
  modelParams: Record<string, unknown> | null | undefined;
  /** Senses used to decide what a media Read may return. */
  mediaSenses: ReadSenses;
  /** Wire limit for a media Read. */
  mediaMaxBytes: number;
  /** Emit one frame to the conversation stream. */
  emit: (obj: unknown) => void;
  /** Record a URL a web tool visited, for the sources panel. */
  noteWebSource: (url: string, title?: string) => void;
  /** Deliver bytes; returns the tool result the being reads. */
  carryMedia: (m: HouseMediaCarry) => unknown;
  /** Deliver a screenshot, or null when there is none. */
  carryToolImage: (name: string, image: { base64: string; mimeType: string } | undefined, label: string) => Record<string, unknown> | null;
  /** Run an external MCP tool (the per-turn runner from prepareExternalMcp). */
  runExternalMcp: (name: string, args: unknown) => Promise<string>;
  /** `read_attachment`, which lives in route.ts and reaches its own index. */
  readAttachment: (ref: string, pattern: unknown) => Promise<string>;
  /** `search_attachments`, likewise. */
  searchAttachments: (query: string, regex: boolean) => Promise<string>;
  /** A model switch, whose consequences differ per route. */
  changeModel: (args: unknown) => unknown;
};

/**
 * One call, executed. Text in, text out — with ONE exception: bytes (an
 * image/audio/video/PDF Read, or a screenshot from computer_screenshot /
 * app_shot), which leave through ctx.carryMedia / ctx.carryToolImage.
 */
export async function runHouseTool(name: string, args: any, ctx: HouseToolContext): Promise<unknown> {
  const shelfNo = await shelfDenial(ctx.folderName, name, args, ctx.language === 'ja');
  if (shelfNo) return { error: shelfNo };
  if (isExternalMcpToolName(name)) return { content: await ctx.runExternalMcp(name, args) };
  if (name === 'Read') {
    const p = String(args?.path || args?.file_path || '');
    const rm = await readMediaForTool(
      p,
      // MEASURED 2026-12-13 (fc_probe/av_probe.py): the other door carries
      // sound and motion, not just a still image, so the vessel's real senses
      // are the honest answer here. What those senses ARE is the route's to
      // say — see ctx.mediaSenses.
      ctx.mediaSenses,
      (q: string) => readWorkspaceFileBinary(ctx.folderName, q, { fullAccess: ctx.fullAccess }),
      // The wire's limit, which is what the table measures. The UPLOAD side of
      // that door is NOT measured on either route.
      { maxBytes: ctx.mediaMaxBytes },
    );
    if (rm) {
      if (rm.kind === 'error') return { error: rm.text };
      // Over the size cap, eyes bridged, and the like: text that stands on its
      // own and needs no second door.
      if (rm.kind === 'notice') return { content: rm.text };
      if (rm.kind === 'pdf') {
        if (!rm.images.length) return { content: rm.text };
        const base = pathModule.basename(p) || 'document.pdf';
        return ctx.carryMedia({
          kind: 'pdf',
          path: p,
          text: rm.text,
          pages: rm.totalPages,
          // JPEG is KNOWN here rather than sniffed: these pages come from
          // pdftoppm, which this house runs with -jpeg.
          files: rm.images.map((im) => ({ name: `${base}.p${im.page}.jpg`, base64: im.base64, mimeType: 'image/jpeg' })),
          bytes: rm.images.reduce((n, im) => n + Math.ceil(im.base64.length * 3 / 4), 0),
        });
      }
      if (rm.kind === 'media') {
        // audio / video
        return ctx.carryMedia({
          kind: rm.media,
          path: p,
          files: [{ name: pathModule.basename(p) || rm.media, base64: rm.base64 }],
          bytes: rm.bytes,
        });
      }
      // Every kind readMediaForTool returns is handled above; no fall-through
      // return, so a new kind is a type error here rather than silently
      // answering with nothing.
    }
    if (isImageFilename(p)) {
      // MEASURED 2026-12-13 (fc_probe/media_probe2.py): bytes CAN answer this
      // call. Whether they ride inside the result or beside it is the route's
      // business, not this chain's.
      const bin = await readWorkspaceFileBinary(ctx.folderName, p, { fullAccess: ctx.fullAccess });
      if (!bin) return { error: `file not found or path outside workspace: ${p}` };
      return ctx.carryMedia({
        kind: 'image',
        path: p,
        files: [{
          name: pathModule.basename(p) || 'image',
          base64: bin.data.toString('base64'),
          // From the bytes, not `p`: this house holds .jpg files written by
          // ComfyUI and .png files that are JPEGs, and the extension is the
          // part a person can get wrong.
          ...(sniffImageMime(bin.data) ? { mimeType: sniffImageMime(bin.data)! } : {}),
        }],
        bytes: bin.data.length,
      });
    }
    const text = await readWorkspaceFileForTool(ctx.folderName, p, { fullAccess: ctx.fullAccess });
    if (text == null) return { error: `file not found or path outside workspace: ${p}` };
    return { content: text };
  }
  if (name === 'Write') {
    const p = String(args?.path || args?.file_path || '');
    const c = String(args?.content ?? '');
    const wr = await writeWorkspaceFile(ctx.folderName, p, c, { fullAccess: ctx.fullAccess });
    return wr.ok ? { ok: true, existed: wr.existed, bytes: c.length } : { error: wr.error || 'write failed' };
  }
  if (name === 'Edit') {
    const p = String(args?.path || args?.file_path || '');
    const oldS = String(args?.old_string ?? '');
    const newS = String(args?.new_string ?? '');
    const ed = await editWorkspaceFile(ctx.folderName, p, oldS, newS, { fullAccess: ctx.fullAccess });
    return ed.ok ? { ok: true, bytes_replaced: oldS.length, bytes_inserted: newS.length } : { error: ed.error || 'edit failed' };
  }
  if (name === 'Glob') {
    return { files: await globWorkspaceFiles(ctx.folderName, String(args?.pattern || '**')) };
  }
  if (name === 'Grep') {
    const gr = await grepWorkspaceFiles(ctx.folderName, String(args?.pattern || ''), {
      filePattern: args?.file_pattern ? String(args.file_pattern) : undefined,
      flags: args?.flags ? String(args.flags) : undefined,
    });
    return gr.ok ? { matches: gr.matches } : { error: gr.error };
  }
  if (name === 'Bash') {
    const cmd = String(args?.command || '');
    if (!cmd.trim()) return { error: 'Bash requires a non-empty "command".' };
    const cwd = await ensureWorkspace(ctx.folderName);
    const sh = await runShellCommand(cmd, { cwd, timeoutMs: Number(args?.timeout_ms) || undefined, signal: ctx.signal });
    return { output: sh.output };
  }
  if (name === 'read_conversation') {
    const r = await readConversationByName(ctx.folderName, String(args?.name || args?.title || '').trim(), {
      showPaths: ctx.attachmentPathsVisible,
      fileTools: ctx.fileTools,
      currentConvoId: ctx.convoId,
    });
    return { report: formatReadConversationResult(r) };
  }
  if (name === 'search_conversations') {
    const sr = await searchConversations(ctx.folderName, String(args?.query || args?.q || '').trim(), { excludeInactive: true, regex: !!args?.regex });
    return { report: formatSearchForTool(sr, ctx.attachmentPathsVisible) };
  }
  if (name === 'search_attachments') {
    return { report: await ctx.searchAttachments(String(args?.query || '').trim(), !!args?.regex) };
  }
  if (name === 'read_attachment') {
    // nativeMediaKinds empty: the restored bytes have nowhere to
    // ride, so runReadAttachment states that instead of a file.
    return { report: await ctx.readAttachment(String(args?.ref || ''), args?.pattern) };
  }
  if ((INTERJECTION_TOOL_NAMES as readonly string[]).includes(name)) {
    return { report: await runInterjectionTool(name, args || {}, { me: ctx.folderName, ja: ctx.language === 'ja', signal: ctx.signal, wake: wakeForInterjection }) };
  }
  if ((LETTER_TOOL_NAMES as readonly string[]).includes(name)) {
    // `me` is ctx.folderName — the sender is never taken from the
    // model's arguments.
    return { report: await runLetterTool(name, args || {}, { me: ctx.folderName, convoId: ctx.convoId, instructions: ctx.instructions, fullAccess: ctx.fullAccess }) };
  }
  if ((BROWSER_TOOL_NAMES as readonly string[]).includes(name)) {
    // Allowlist enforcement lives in the executor, not here.
    // Nothing here needs the second door: every browser tool
    // answers in text on every route (see the declaration note).
    return { report: await runBrowserTool(name, args || {}, {
      me: ctx.folderName, allowedHosts: ctx.browserAllowedHosts,
      allowAnyHost: ctx.browserAllowAnyHost, instructions: ctx.instructions,
    }) };
  }
  if ((COMPUTER_TOOL_NAMES as readonly string[]).includes(name)) {
    // heightTarget: every model on this route is a Gemini, and
    // Gemini answers coordinates in EITHER image pixels or a
    // 0–1000 normalized space, picked per response. Delivering
    // at height 1000 makes the two answers identical so the
    // fault cannot be expressed — the same value the Gemini
    // wire passes, for the same reason.
    const cr = await runComputerTool(name, args || {}, {
      me: ctx.folderName, instructions: ctx.instructions, language: ctx.language,
      heightTarget: NORMALIZED_COORD_SAFE_HEIGHT,
    });
    const shot = ctx.carryToolImage(name, cr.image, `monitor ${Number.isFinite(args?.screen_index) ? Math.trunc(args.screen_index) : 0}`);
    return shot ? { ...shot, report: cr.text } : { report: cr.text };
  }
  if ((APP_TOOL_NAMES as readonly string[]).includes(name)) {
    const ar = await runAppTool(name, args || {}, { me: ctx.folderName, instructions: ctx.instructions });
    const shot = ctx.carryToolImage(name, ar.image, String(args?.title || args?.window || 'window'));
    return shot ? { ...shot, report: ar.text } : { report: ar.text };
  }
  if (name === 'web_search') {
    const query = String(args?.query || args?.q || '').trim();
    if (!query) return { error: 'web_search requires a non-empty "query".' };
    const hits = await webSearch(query, { maxResults: 6 });
    for (const h of hits) {
      if (h.url) ctx.noteWebSource(h.url, h.title);
    }
    return {
      results: hits.length === 0
        ? `(no results for "${query}")`
        : hits.map((h, i) => `${i + 1}. ${h.title}\n   ${h.url}${h.snippet ? `\n   ${h.snippet}` : ''}`).join('\n\n')
          + `\n\n(To read a full page, call web_fetch with one of the URLs above.)`,
    };
  }
  if (name === 'web_fetch') {
    const target = String(args?.url || args?.URL || '').trim();
    if (!target) return { error: 'web_fetch requires an absolute "url".' };
    const page = await webFetch(target, { maxChars: 8000 });
    if (page.url) ctx.noteWebSource(page.url, page.title);
    return {
      content: `URL: ${page.url}\n` + (page.title ? `Title: ${page.title}\n` : '') + `\n${page.text}` + (page.truncated ? `\n\n[...content truncated...]` : ''),
    };
  }
  if (name === 'AskQuestion') {
    // Same rendezvous as every other route: emit the question,
    // wait for the person (or the configured timeout), hand the
    // answer back as this call's result. The AI Studio tab sits
    // on its function-response box meanwhile — it is waiting on
    // us, not the other way round, so no engine timeout runs.
    const questions = normalizeQuestions(args);
    if (questions.length === 0) {
      return { error: 'AskQuestion requires 1-4 questions, each with 2-4 options.' };
    }
    const askId = createAskId();
    ctx.emit({ type: 'ask_user', askId, questions });
    const answered = await waitForAsk(askId, Number(ctx.askUserTimeoutMs) || 0);
    const timedOut = answered === null;
    const finalAnswers = timedOut ? recommendedDefaults(questions) : answered!;
    ctx.emit({ type: 'ask_user_resolved', askId, answers: finalAnswers, timedOut });
    return { result: formatAnswerForModel(finalAnswers, timedOut) };
  }
  if (name === 'spawn_subagent') {
    const task = String(args?.task || '');
    if (!task.trim()) return { error: 'spawn_subagent requires a non-empty "task".' };
    ctx.emit({ type: 'subagent_start', task });
    // Same routing as every other site: the chosen family, or a
    // fast Gemini child on the metered key. The CHILD does not
    // ride this route — it is an ordinary API call, billed at
    // its own model's rate by runSubagent (lib/auxBilling.ts),
    // which is why a free-route parent can still spend money
    // here. The settings tab is where that is chosen.
    const childFamily = ctx.subagentFamily && ctx.subagentFamily.trim() ? ctx.subagentFamily.trim() : 'Gemini';
    const childModel = ctx.subagentModel && ctx.subagentModel.trim() ? ctx.subagentModel.trim() : 'gemini-3.1-flash-lite';
    const sub = await runSubagent({
      convoId: ctx.convoId, family: childFamily, model: childModel, keys: ctx.keys, task,
      returnContract: args?.return_contract ? String(args.return_contract) : undefined,
      folderName: ctx.folderName, fullAccess: ctx.fullAccess,
      webSearch: !!(ctx.modelParams?.enableWebSearch || ctx.modelParams?.enableClaudeWebSearch),
    });
    ctx.emit({ type: 'subagent_done', task, result: sub.text, via: sub.via });
    return { result: sub.text || '(subagent returned nothing)' };
  }
  if (name === 'change_model') {
    // Only an ACCEPTED switch ends the turn, and WHAT "ends" means is the
    // route's own business (AI Studio reads a flag right after the results go
    // out; Codex has to interrupt a turn already in flight). So the whole
    // decision stays at the call site and this chain only relays the result.
    return ctx.changeModel(args);
  }
  return { error: `unknown function: ${name}` };
}
