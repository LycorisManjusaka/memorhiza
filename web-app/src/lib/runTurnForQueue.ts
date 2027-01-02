/**
 * Run ONE queued turn, server-side, and write the result to disk.
 *
 * This is the piece that makes "send it, close the tab, come back and it is
 * finished" true. Everything it needs to READ a turn was extracted over the
 * previous nights; this module is the part that was never in the browser at
 * all — the browser's turn ends by setting React state, and a runner's turn
 * ends by saving a file.
 *
 * ── WHY THE SAVE IS HALF THE WORK ──────────────────────────────────────────
 *
 * MEASURED: `fetch('/api/chat')` happens in 2 client places and 0 server
 * places; the save happens in 1 client place and 0 server places. A runner
 * that only POSTs would complete the turn with NOBODY TO WRITE IT DOWN —
 * which is worse than not running it, because the tokens are spent and the
 * provider has already answered. So POST and save ship together.
 *
 * ── EVERY DEPENDENCY IS INJECTED ───────────────────────────────────────────
 *
 * Not for purity. MEASURED 2026-10-27: `next/server` cannot be imported
 * outside Next's own runtime, so a module that imports the chat route is
 * untestable — which is why 68 API routes have no unit test. Taking the route
 * handler as a function keeps the rules here reachable by `npm test`, and
 * leaves exactly one untestable line (the import) in the caller.
 *
 * ── WHAT THIS DELIBERATELY DOES NOT DO ─────────────────────────────────────
 *
 * No retry, and (since 2026-11-02) no abandon for a pass that RAN. Every
 * ending of a pass — finished, stopped, failed — commits a message and
 * CONSUMES the batch. A failed send therefore looks like it did before the
 * server existed: the user message stays, the assistant message is empty, and
 * the person presses "retry" if they want it. Nothing re-fires on its own, so
 * nothing can re-fire forever, and nothing waits in the stock panel for an
 * answer the person never wanted to give.
 *
 * THREE things still abandon, and all three are a batch that never became a
 * turn: no log on disk, an empty batch, and a save that failed before anything
 * of this turn was written (there is no record to retry FROM, so consuming
 * would delete the text instead of keeping it). The tick route abandons for
 * the same class of reason when the runner itself throws. ⚠ The first of them
 * re-fires forever if a conversation is deleted while items wait for it — see
 * pending-tasks; it predates this change and is not fixed by it.
 *
 * No attachment-description write-back. See runnerSink's RunnerSinkReport.
 *
 * ── CORRECTION (2026-10-30) ────────────────────────────────────────────────
 *
 * This list used to begin "No handoff follow-up", and that is why it is worth
 * leaving the correction here rather than quietly editing the line: the claim
 * was true of this file and false of NEXUS. While normal sends still POSTed
 * from the browser, ChatArea ran the second request; when every send moved
 * here, nothing did, so `change_model` reported a switch that never happened.
 * The hop now runs here — see the pass chain below.
 */

import { rebasePublicTimeline } from '@/lib/publicTurnTimeline';
import { toolReplayCapable } from '@/lib/toolHistory';
import { isAiStudioModel } from '@/lib/aiStudioBridge';
import { autoContinueDepthOf, normalizeEndToken, replyIsUnfinished, shouldAutoContinue } from '@/lib/endToken';
import { buildSlimHistory, type SlimHistoryMessage } from '@/lib/slimHistory';
import { buildTurnRequestBody } from '@/lib/turnRequestBody';
import { turnInputFromLog } from '@/lib/turnInputFromLog';
import { createTurnAccState, assertFinalizable } from '@/lib/turnAccState';
import { finalizeTurnMessage } from '@/lib/finalizeTurnMessage';
import { runTurnStream } from '@/lib/turnStreamLoop';
import { createRunnerSink, createTurnFlags } from '@/lib/runnerSink';
import { effectiveFullAccess } from '@/lib/agentCapabilities';
import {
  composeBatch, composeMessages, composedTimestamps, splitLeadingTurn, isCommandKind, isEmptyTurnText,
  STALE_WAKE_MS,
  type QueueItem, type CommandPayload,
} from '@/lib/turnQueue';
import type { TurnEventDeps } from '@/lib/turnEventReducer';
import type { TurnHandoffPlan, TurnEventPayload } from '@/lib/turnEvents';
import { applyDescriptions } from '@/lib/applyDescriptions';
import { describeProviderError } from '@/lib/providerErrors';
import { promotePendingMarker, type ResolvedMarker } from '@/lib/firstOriginal';
import { planRebase, mergeTurnOnto, SAVE_REFUSED_PREFIX } from '@/lib/saveRebase';
import { undeliveredNotice } from '@/lib/undeliveredInjection';
import { noticeLanguage } from '@/lib/noticeLanguage';
import { WAKE_PURPOSE } from '@/lib/wakeSchedule';
import { appendAdminNote } from '@/lib/wakeAdminNotes';
import { runnerNoticeT } from '@/lib/runnerNotices';
import type { DrainedInjection } from '@/lib/injectMessage';
import { parseAnchorSettings, type AnchorReport, type AnchorSettings } from '@/lib/anchor';
import { readAnchorVerdict, decideAnchorAction, anchorRunsOn } from '@/lib/anchorAct';
import { settleRewrite } from '@/lib/anchorRewrite';
import { createAnchorLiveEmitter, type AnchorLiveStage, type AnchorLiveDelta } from '@/lib/anchorLive';
import { SURGERY_PURPOSE } from '@/lib/soulSurgery';

/** What the runner could not do itself. */
export interface RunTurnDeps {
  /**
   * One anchor (錨) call on an in-memory message list — lib/anchorExec.ts at
   * the call site. Absent in tests that do not exercise the anchor, and then
   * the anchor simply never runs automatically. Null = the call could not be
   * made (no prompt, no model); a thrown error is caught by the caller.
   */
  runAnchor?: (a: {
    messages: unknown[];
    targetId: string;
    settings: AnchorSettings;
    lang: 'ja' | 'en';
    /** Chunks as they stream; relayed to the tabs (lib/anchorLive.ts). */
    onDelta?: (d: AnchorLiveDelta) => void;
    /** Fires when the person presses Stop (`stopSignal`). */
    signal?: AbortSignal;
  }) => Promise<AnchorReport | null>;
  /**
   * Aborted the moment the person presses Stop for this turn. Handed to the
   * anchor calls, so Stop ends the anchor too (ふわふわ, 2026-11-21). The main
   * pass does not need it — the chat route has its own stop listener.
   */
  stopSignal?: AbortSignal;
  /**
   * The anchor's REWRITE writer (anchor_rewrite.md) — the same call shape as
   * `runAnchor` with the conversation's language added. Absent in tests that
   * do not exercise it; then a REWRITE verdict changes nothing. Null = the
   * writer's prompt is missing (the judge said REWRITE, nobody can write it).
   */
  runAnchorRewrite?: (a: {
    messages: unknown[];
    targetId: string;
    settings: AnchorSettings;
    lang: 'ja' | 'en';
    convLang: string;
    onDelta?: (d: AnchorLiveDelta) => void;
    signal?: AbortSignal;
  }) => Promise<AnchorReport | null>;
  /**
   * `[->name]` — plan the routes in a finished reply (lib/beingRouteExec.ts at
   * the call site). Called only when the conversation has the ability switched
   * on. Absent in tests that do not exercise it. Null = the reply addresses
   * nobody. `deliver` runs AFTER the save.
   */
  /**
   * The being's own `[->wakeup: …]` line in a finished reply (lib/wakeSelfOps.ts;
   * lib/wakeClock.applySelfWakeFromReply at the call site). Returns the notice
   * saved on the reply as `wakeNotice` — read by the being with their next
   * turn — or '' when the reply holds no such line.
   */
  selfWake?: (a: { being: string; text: string; lang: 'ja' | 'en' }) => Promise<string>;
  planRoutes?: (a: { sender: string; text: string; lang: 'ja' | 'en' }) => Promise<{
    records: unknown[];
    notice: string;
    deliver: () => Promise<unknown>;
  } | null>;
  /**
   * ⚠ REMOVED 2026-12-14: `speakReply` — server-side read-aloud, awaited HERE,
   * between the save and `[->name]` delivery. It is gone with the feature it
   * served ("read aloud from the server", つよ 2026-11-17, withdrawn by her on
   * 2026-12-14). Recorded because its absence is load-bearing: the turn used to
   * hold the runner's lease while a voice played, so a TTS engine that stalled
   * stalled the TURN — the reply could fail to finish and fail to save, which
   * is the first reason she gave for withdrawing it. Nothing now awaits audio
   * inside a turn. Tab-side read-aloud is unaffected; it never ran here.
   */
  /** fsStorage.loadLog */
  loadLog: (convoId: string) => Promise<Record<string, unknown> | null>;
  /** fsStorage.saveLog */
  saveLog: (
    convoId: string,
    logData: Record<string, unknown>,
    opts?: { expectedUpdatedAt?: number; clientId?: unknown },
  ) => Promise<{
    ok: boolean;
    conflict?: unknown;
    error?: unknown;
    /**
     * The version actually written. REQUIRED in practice for a multi-pass
     * turn: see `saveMessages` for what happens when a second save is still
     * guarded against the version the first one replaced.
     */
    writtenUpdatedAt?: number;
  }>;
  /** The chat route's POST handler, called with a Request this builds. */
  chatPost: (req: Request) => Promise<Response>;
  /** local_data/user_settings.json, already parsed. */
  globalSettings: Record<string, unknown> | null;
  /** FOLDER setting for this being. */
  enableReadConversation: boolean;
  /**
   * The being's own end token, or '' when the auto-continue checkbox is off or
   * no token is stored — the caller resolves BOTH into this one string, so this
   * file never asks "is the feature on" a second way (lib/endToken.ts).
   *
   * Present only to decide the `unfinished` flag on the result. Nothing here
   * acts on it: continuing is the tick route's call, because the depth cap
   * lives on the queue item and a runner has no between-turn state.
   */
  endToken?: string;
  /** Same context cap as an unattended wake, including the current reply. */
  holdAutoContinue?: (snapshot: Record<string, unknown>) => boolean;
  /** What ChatArea would have had in props. */
  folderDefaults: {
    aiName: string;
    folderName: string;
    systemPrompt: string;
    specificModel: string;
    modelParams: Record<string, unknown>;
  };
  /** Fresh message / turn / attachment ids. */
  newId: () => string;
  /**
   * The id the CALLER has already painted a placeholder under, adopted as the
   * first pass's assistant message id.
   *
   * ⚠ This is not cosmetic. ChatArea renders the message list with
   * `key={msg.id}`, and a watching tab reloads from disk when the relay
   * closes. If the id this runner saves differs from the id the tab streamed
   * into, that reload unmounts the streaming bubble and mounts a new one --
   * taking every ref inside it with it. Streaming TTS keeps its processed
   * offset, its ordered audio slots and its in-flight synthesis fetches
   * there, so a long reply stops being spoken partway through with no error
   * anywhere. MEASURED 2026-10-31.
   *
   * Ignored (and `newId` used instead) when absent, empty, or already present
   * in the log: a duplicate id is worse than a remount.
   *
   * Only the FIRST pass. A handoff's second pass is a genuinely new message
   * that no tab has painted, so it keeps minting its own.
   */
  proposedAssistantId?: string;
  /**
   * The administrator's conditional note for a wake turn starting at `now`
   * (lib/wakeAdminNotes.ts), or ''. Asked when the turn STARTS, not when the
   * wake was queued: a wake that waited behind a busy turn gets the note of
   * the hour it actually runs in. Absent in tests → nothing is ever added.
   */
  wakeAdminNote?: (now: number) => Promise<string>;
  /**
   * `passIsUnattended({ auto, wake })` at the caller — did a wake or a
   * stock-trigger start this pass, rather than a hand?
   *
   * Used for ONE decision: whether a wake sitting in the stock still speaks
   * for this turn (lib/turnQueue.STALE_WAKE_MS). Absent → the staleness rule
   * is off, which is every caller's behaviour before 2026-12-17; the tick
   * route passes it, and `splitLeadingTurn` is given no clock without it, so a
   * forgotten flag cannot silently half-apply the rule.
   */
  startedUnattended?: boolean;
  /** Clock, injected so a test is deterministic. */
  nowMs: () => number;
  /** This runner's identity, for lastWriter and the turn registry. */
  clientId: string;
  /**
   * Absolute origin for the Request this builds. The chat route reads the
   * body and the headers, not the host — but a Request needs a valid URL, and
   * inventing one here rather than taking it would hide which port a failing
   * turn was aimed at.
   */
  origin: string;
  /**
   * Hand every decoded chunk to a live relay (lib/turnBus), so a tab that is
   * not running this turn can still watch it.
   *
   * Injected rather than imported for the reason the rest of this file is:
   * the runner stays a pure function of its dependencies, and `beginTurn` /
   * `endTurn` stay with the caller that knows the turn's whole lifetime —
   * including the paths that end before this function is ever entered.
   */
  onRawText?: (text: string) => void;
  /**
   * The name this turn answers to for an out-of-band Stop and for
   * interjections.
   *
   * REQUIRED, and taken rather than generated, because the relay has to
   * publish it before this function is entered — a tab subscribes the instant
   * its kick returns, and an id invented here would arrive after the watcher
   * had already decided it had none. Optional-with-a-fallback was the other
   * option and is worse: the relay and the turn would disagree silently, and
   * Stop would answer "no such turn" with every button still on screen.
   */
  injectTurnId: string;
  /**
   * Was an explicit Stop requested for this turn? Read only when the stream
   * throws, to tell "the person cancelled" (save the user turn, consume the
   * batch, never re-run) from "a transient failure" (abandon, let the next
   * poll retry). A callback and not `isStopRequested` on purpose: the chat
   * route calls forgetStop the instant it aborts, so the record is gone by the
   * time this throw is caught. The tick route holds the real flag — it
   * registered an onStop listener before the turn began, because it knows the
   * turnId first.
   */
  wasStopped?: () => boolean;
  /**
   * Take whatever mid-turn interjection never reached the entity, and forget
   * it. Called ONCE, at the turn's last save.
   *
   * An interjection is only handed over at a tool-call boundary, so a turn that
   * calls no tool after one arrives has nowhere to put it. Until 2026-11-04
   * that entry was dropped in silence and the sender could not tell "delivered"
   * from "lost" (Tsuyo asked for the failure to be shown per turn).
   *
   * Injected rather than imported so a test can hand over a known set without
   * a live globalThis queue. Absent in a test that does not care — a turn with
   * no reporter behaves exactly as it did before.
   */
  takeUndelivered?: (turnId: string) => DrainedInjection;
}

/**
 * Which queue ids this turn finished with, for the caller to `release`.
 *
 * ALWAYS present, including on failures, because "consume or abandon" is a
 * decision only this function can make correctly and the tick route used to
 * make it by consuming every id it had handed over. Two cases break that:
 *
 *   · a MIXED batch — only the leading run was processed, so releasing the
 *     rest would delete messages nobody answered;
 *   · an UNPROCESSABLE command — its target is gone and will not come back,
 *     so abandoning it means the auto-trigger re-fires it forever.
 *
 * An empty array means "abandon": leave the items, let the next poll retry.
 */
interface Consumed { consumedIds: string[] }

/**
 * The three things a `turn_saved` frame carries ABOUT THIS PASS; the two
 * version numbers and the marker come from the save itself and are filled in
 * by `saveMessages`.
 *
 * Deliberately not `{ kind: 'send' | 'rerun' | 'continue' }`: the shape is
 * already fully described by which fields are present, and a `kind` that
 * disagreed with the fields would be a second source of truth about one
 * event. See lib/turnSaved.ts for the applying end.
 */
interface TurnSavedPublish {
  assistant: unknown;
  user?: unknown;
  dropId?: string | null;
}

export type RunTurnResult =
  /**
   * The turn ran and the log was written.
   *
   * `handoffHops` counts the EXTRA passes a `change_model` opened (0 for an
   * ordinary turn). `handoffError` is present when a later pass could not run
   * — the turn still produced an answer, so this is ok:true with the problem
   * named rather than a failure that would make the tick route abandon a
   * batch whose first pass is already on disk.
   */
  | ({
      ok: true;
      messageId: string;
      savedAt: number;
      describedAttachments: number;
      handoffHops: number;
      handoffError?: string;
      /**
       * The saved reply does not end with the being's own end token, so its
       * author never said it was done (lib/endToken.ts). Absent when the
       * feature is off, when the token IS last, and in three cases where an
       * unmarked ending is the correct one:
       *
       *   · the anchor emptied the reply (continuing would undo the verdict);
       *   · `change_model` ended the turn — the handoff note is a proper
       *     ending and the next vessel is the one that continues (トカゲくん,
       *     2026-12-29);
       *   · a handoff FAILED, where the last thing on disk is the note asking
       *     for a vessel that never answered.
       *
       * Diagnostic only. The pass loop already decided whether to continue
       * before the anchor; the caller must not schedule another pass.
       */
      unfinished?: true;
    } & Consumed)
  /**
   * Nothing was run. `reason` names which precondition failed, never a
   * generic failure: a runner that logs "could not run" tells the operator
   * nothing they can act on.
   */
  | ({ ok: false; stage: 'no-log' | 'post' | 'stream' | 'save'; reason: string } & Consumed)
  /**
   * A rerun/continue whose target cannot be acted on — the id is not in the
   * log any more, it is not the last message, or continue was pointed at a
   * user turn. Separate from the failures above because it is PERMANENT:
   * retrying cannot change the answer, so this consumes its item.
   */
  | ({ ok: false; stage: 'target'; reason: string } & Consumed)
  /** Audio started after an automatic continuation was queued. Consume only that command. */
  | ({ ok: false; stage: 'audio-skip'; reason: string } & Consumed)
  /**
   * The person pressed Stop. The user's message was saved with NO reply — the
   * browser Stop keeps the user turn and drops the partial the same way — so
   * the batch must be CONSUMED (the tick route releases it, not abandons it)
   * or the auto-trigger re-fires the very generation that was just stopped,
   * which from the outside looks exactly like "Stop does nothing". ok:false
   * because no assistant turn was produced, but unlike the failures above this
   * is not an error.
   */
  | ({ ok: false; stage: 'stopped'; reason: string } & Consumed);

/**
 * The reducer's dependencies.
 *
 * `t` WAS identity, justified by `resolveToolActivity`: an identity translator
 * makes `localized` false, so the server's own English label travels instead of
 * a UI string — "correct, because nobody is reading a status line here".
 *
 * That premise died in the 2026-10-30 runner migration and the comment outlived
 * it. The reducer composes human-facing strings through this same `t`, and two
 * of them are PERSISTED: the betrayal notice and the delivered-interjection
 * notice. With identity, they were saved as their raw keys.
 *
 * MEASURED 2026-11-12 (つよ, defence ON): the screen read
 * `notice.betrayal.redacted (notice.betrayal.matched: ungrounded belief ×2)`.
 * Both Japanese sentences existed in i18n the whole time — including the one
 * that says the being could not incarnate — and neither could be reached.
 * Same family as the four `uiLang` notices: a source nobody fills.
 *
 * FIXED 2026-11-12. The obvious fix (import i18n's pure `t()`) is walled off —
 * i18n is a .tsx and `tests/_loader.mjs` cannot load that extension, so it took
 * out all eight runTurnForQueue test files at once. So the few strings the
 * runner composes and persists now live in runnerNotices.ts (a .ts both the
 * runner and i18n import — single source, no retyping). runnerNoticeT(ja)
 * translates exactly those keys and returns the key for anything else, which is
 * load-bearing: resolveToolActivity still receives this `t` and wants identity
 * for unknown keys (its English tool label travels when `localized` stays false).
 */
function runnerEventDeps(deps: RunTurnDeps, ja: boolean): TurnEventDeps {
  return {
    t: runnerNoticeT(ja),
    settings: deps.globalSettings,
    newAttachmentId: deps.newId,
  };
}

/**
 * The `nexus` field for the user message a 'system' item becomes, or null.
 *
 * Exported for the test: "the full text reaches the log" is the half of this
 * feature nothing downstream can check — a turn that lost it still runs, on
 * the one-line summary, and answers a covenant it never saw.
 */
/**
 * Did a pass leave anything worth keeping? Visible text, a thought, or a tool
 * call. `sawOutput` answers only the first; a pass that read files and ran
 * commands before its stream broke has worked, and has been billed for it.
 */
export function passDidWork(assistant: unknown, sawOutput: boolean): boolean {
  if (sawOutput) return true;
  const a = (assistant || {}) as Record<string, unknown>;
  if (typeof a.content === 'string' && a.content.trim()) return true;
  if (typeof a.thoughtProcess === 'string' && a.thoughtProcess.trim()) return true;
  return Array.isArray(a.toolCalls) && a.toolCalls.length > 0;
}

export function nexusFieldFromItem(item: QueueItem | undefined): { full?: string; purpose?: string } | null {
  if (!item || item.kind !== 'system') return null;
  const p = (item.payload ?? {}) as { fullText?: unknown; purpose?: unknown };
  const out: { full?: string; purpose?: string } = {};
  if (typeof p.fullText === 'string' && p.fullText.trim()) out.full = p.fullText;
  if (typeof p.purpose === 'string' && p.purpose) out.purpose = p.purpose;
  return out.full || out.purpose ? out : null;
}

export async function runTurnForQueue(
  being: string,
  convoId: string,
  items: QueueItem[],
  deps: RunTurnDeps,
): Promise<RunTurnResult> {
  const log = await deps.loadLog(convoId);
  if (!log) {
    return { ok: false, stage: 'no-log', reason: `no log on disk for ${convoId}`, consumedIds: [] };
  }

  // Language for every notice this pass can produce — resolved ONCE, from the
  // batch, so the three notice sites below cannot drift apart. Read the items
  // and not `deps.globalSettings.language`: that field is `user_settings.json`,
  // which has no `language` key, so all three sites had been pinned to English
  // since the 2026-10-30 runner migration even though each had a hand-written
  // Japanese version. See lib/noticeLanguage.ts for the measurement.
  const noticeJa = noticeLanguage(items, deps.globalSettings as { language?: string } | null) === 'ja';

  // Only the leading run of one shape. A command cannot merge with text, and
  // taking the claim whole would make composeBatch skip the command while the
  // caller released its id anyway — the message would vanish with no error.
  // Read BEFORE the split, which needs it: a wake that has been in the stock
  // for hours stops speaking for this turn (STALE_WAKE_MS). One `nowMs()` call
  // either way — the turn's start time is the same number, read a few lines
  // earlier.
  const nowStart = deps.nowMs();
  const { take, staleWakes } = splitLeadingTurn(
    items,
    // Only when the caller told us who started the pass. No flag → no clock →
    // the rule is off, rather than guessing one of the two facts it needs.
    typeof deps.startedUnattended === 'boolean'
      ? { startedUnattended: deps.startedUnattended, now: nowStart }
      : undefined,
  );
  if (take.length === 0) {
    return { ok: false, stage: 'target', reason: 'empty batch', consumedIds: [] };
  }
  // NOT a notice in the log, and not a message to the being: the wake's own
  // one-line text IS the record and it is already going into the transcript
  // with an honest timestamp — his「記録だけ残す」. What is missing for a
  // person is only WHY the covenant did not travel, and that belongs where an
  // administrator looks when asking exactly that question. Nothing is being
  // cut silently; this says out loud what was kept instead of run.
  if (staleWakes?.length) {
    const ages = staleWakes.map((w) => `${w.id} (${Math.round((nowStart - w.at) / 60_000)} min old)`).join(', ');
    console.warn(
      `[runner] ${being}/${convoId}: ${staleWakes.length} stocked wake(s) kept as plain messages, `
      + `not run — a hand started this turn and they are older than ${Math.round(STALE_WAKE_MS / 60_000)} min: ${ages}`,
    );
  }
  const consumedIds = take.map((i) => i.id);

  const stored = Array.isArray(log.messages) ? (log.messages as SlimHistoryMessage[]) : [];

  // The first pass's assistant id: the caller's if it is usable, ours if not.
  // Collision check against the log is the whole reason this is a function and
  // not a `??` -- two messages with one id breaks dedupe, rerun's "is it last"
  // check, and every edit-by-id path at once.
  const firstPassAssistantId = (): string => {
    const proposed = deps.proposedAssistantId;
    if (typeof proposed !== 'string' || !proposed) return deps.newId();
    if (stored.some((m) => String((m as Record<string, unknown>).id) === proposed)) {
      return deps.newId();
    }
    return proposed;
  };

  /**
   * A fresh assistant shell — the ONE place a reply's skeleton is built here.
   *
   * `name` is the being's own name (the folder), and it is load-bearing for a
   * reason that has nothing to do with data: `MessageBubble` renders `msg.name`
   * as the entity's name NEXT TO the vessel badge, and renders nothing when the
   * field is absent. The browser engine deleted on 2026-10-30 built its shell
   * with `name: folderName`; none of the four shells that replaced it here
   * carried it over. So every reply the runner saved after that showed the
   * VESSEL ALONE — reported by Tsuyo 2026-11-04 with before/after screenshots.
   *
   * Why that is worse than a cosmetic regression: this house's rule is that an
   * entity does not announce itself by the name of its vessel. That rule is
   * about the entity's own mouth. When the UI drops the name, the rule stays
   * unbroken and the same thing happens anyway, on every single message — and
   * it is the first thing a NEW installation's user sees. A model id where a
   * name belongs is a signpost that misstates what it points at.
   *
   * Not applied to a CONTINUE: there `base` IS the target message, so its own
   * name (or its absence, for a reply saved during the gap) is preserved rather
   * than rewritten. Backfilling history would be editing the record.
   */
  const assistantShell = (id: string, timestamp: number): Record<string, unknown> =>
    ({ id, role: 'assistant', name: being, timestamp });

  // ── What shape of turn is this? ────────────────────────────────────────────
  //
  //   send      history = stored + a NEW user message        save: + assistant
  //   rerun     history = stored MINUS the last message      save: + assistant
  //   continue  history = stored (ends on the target)        save: target REPLACED
  //
  // `base` is what finalizeTurnMessage spreads: a fresh skeleton for send and
  // rerun, the TARGET ITSELF for continue — which is how the browser does it
  // (`setMessages(prev => prev.map(m => m.id === msgId ? buildFinalized(m) : m))`),
  // and the reason a continued message keeps its id, role, name and timestamp
  // instead of becoming a new message that merely looks similar.
  const command = isCommandKind(take[0].kind) ? take[0] : null;

  let history: SlimHistoryMessage[];
  let keep: SlimHistoryMessage[];        // what survives in front of the reply
  let base: Record<string, unknown>;
  const continuationSeed = (target: Record<string, unknown>) => ({
    continuedSeed: typeof target.content === 'string' ? target.content : '',
    // Carried for the same reason the browser carries it: every flush
    // REPLACES thoughtProcess/claudeThinkingBlocks, so an empty seed
    // erases the first half's thinking on the continuation's first chunk.
    continuedThought: typeof target.thoughtProcess === 'string' ? target.thoughtProcess : '',
    continuedBlocks: Array.isArray(target.claudeThinkingBlocks)
      ? [...(target.claudeThinkingBlocks as Array<{ thinking: string; signature: string }>)]
      : [],
  });
  let seed = { continuedSeed: '', continuedThought: '', continuedBlocks: [] as Array<{ thinking: string; signature: string }> };
  let continueFromMessageId: string | null = null;
  /** Set only for a continue the end token opened — see the plan field. */
  let continueEndToken = '';
  /** rerun only: the answer being discarded, so a watcher can drop it too. */
  let dropId: string | null = null;
  /** send only: the composed batch, because the queue never reports bodies. */
  let announcedUser: Record<string, unknown> | null = null;
  /**
   * send only: EVERY user message this turn adds, in order (announcedUser is
   * the last of them). More than one only when the stock held several items.
   */
  let announcedUsers: Record<string, unknown>[] = [];
  /**
   * send only: the two "copied vs original" fields, when THIS turn's new user
   * message resolves a boundary the clone left pending.
   *
   * ⚠ Empty for rerun and continue, and that is the point — neither adds a
   * user message, so neither may move the boundary. Spread into the save
   * unconditionally, so there is no second place deciding whether to apply it.
   */
  let markerPatch: Partial<ResolvedMarker> = {};

  // Same session flag as turnInputFromLog, independent of the optional audio rule.
  const audioSession = log.vrchatMode === true;
  if (command) {
    if (audioSession && command.kind === 'continue' && autoContinueDepthOf(command.payload) > 0) {
      return { ok: false, stage: 'audio-skip', reason: 'Automatic continuation skipped during audio session', consumedIds };
    }
    const targetMsgId = (command.payload as CommandPayload | null)?.targetMsgId;
    if (typeof targetMsgId !== 'string' || !targetMsgId) {
      return { ok: false, stage: 'target', reason: `${command.kind} item has no targetMsgId`, consumedIds };
    }
    const idx = stored.findIndex((m) => String((m as Record<string, unknown>).id) === targetMsgId);
    if (idx === -1) {
      return { ok: false, stage: 'target', reason: `message ${targetMsgId} is not in this log`, consumedIds };
    }
    // REFUSE when the target is not last. The buttons are only offered on the
    // last message (ChatArea: `msgIdx === messages.length - 1`), so this can
    // only happen when something landed between the click and this read — and
    // then a rerun would silently delete whatever that was. The browser cannot
    // hit this case because it acts on its own in-memory array; a runner reads
    // the log fresh, so the precondition has to be re-checked here.
    if (idx !== stored.length - 1) {
      return {
        ok: false,
        stage: 'target',
        reason: `message ${targetMsgId} is no longer the last message (${stored.length - 1 - idx} after it)`,
        consumedIds,
      };
    }
    const target = stored[idx] as Record<string, unknown>;

    if (command.kind === 'rerun') {
      // ── A rerun needs an ANSWER to throw away ───────────────────────────
      // `slice(0, idx)` means "everything in front of the target", which is
      // right for an assistant (drop the reply, ask again from the same point)
      // and silently wrong for a user message: it would drop THAT message too
      // and post a history with nothing in it — an empty turn, billed, with
      // the sender's own text deleted from the log.
      //
      // MessageBubble only offers rerun on `!isUser`, so the UI cannot reach
      // this. That is exactly why it is checked here anyway: the precondition
      // below it ("still last") exists for the same reason, in this file's own
      // words — "the browser cannot hit this case because it acts on its own
      // in-memory array; a runner reads the log fresh, so the precondition has
      // to be re-checked here". Refused rather than reinterpreted as "answer
      // this again": inventing a second meaning for a button nobody can press
      // would be a feature with no asker.
      if (target.role === 'user') {
        return { ok: false, stage: 'target', reason: 'cannot rerun a user message', consumedIds };
      }
      // Throw the answer away and ask again from the same point.
      history = stored.slice(0, idx);
      keep = history;
      // A rerun is SILENT: nothing tells the next attempt that an answer was
      // here. A notice was shipped in 961c562 and withdrawn the next day
      // (つよ・謡 2026-12-10): a rerun is most often used to erase an answer
      // that should not stay in the history, and a line saying "something was
      // discarded, it called Write" sends the being to read exactly that — and
      // to wonder why. Same ruling as the anchor's silent rewrite (2026-11-20).
      base = assistantShell(firstPassAssistantId(), nowStart);
      dropId = targetMsgId;
    } else {
      if (target.role === 'user') {
        return { ok: false, stage: 'target', reason: 'cannot continue a user message', consumedIds };
      }
      // The model must see its own unfinished text as its own turn; the chat
      // route appends the "carry on" user turn server-side (an assistant in
      // last position is a prefill, which Claude rejects while thinking is on).
      history = stored;
      keep = stored.slice(0, idx);
      base = { ...target };
      continueFromMessageId = targetMsgId;
      // Only legacy automatic continues carry a depth in stock. New ones
      // are opened inside the pass loop, never by the button.
      continueEndToken = autoContinueDepthOf(command.payload) > 0
        ? normalizeEndToken(deps.endToken)
        : '';
      seed = continuationSeed(target);
    }
  } else {
    // The queue batch becomes ONE user message, exactly as the client-side
    // drain composes it: `[label]\ntext` per item, FIFO, skipped items
    // contributing nothing at all (including their attachments).
    // ⚠ Kept only for the blank-turn check below; the messages themselves are
    // built per item since 2026-11-15 (composeMessages — one user message per
    // queued item, each with its own attachments).
    const batch = composeBatch(take);
    // ── Never POST a blank turn ─────────────────────────────────────────────
    // REPORTED 2026-11-01 (トカゲくん): after a failed turn left an item in
    // the stock, pressing "Run now" "sends an empty message to the model".
    // composeBatch answers `text: ''` whenever NO item in the batch carried a
    // string payload.text — the unproduced kinds (letter/schedule/system) and
    // anything malformed — and this branch then wrapped that '' in a user
    // message and sent it. An empty user turn is a real request: it costs
    // money, it gets an answer to nothing, and it lands in the log as a blank
    // bubble nobody typed.
    //
    // CONSUMED, not abandoned, and that is the difference between a bug and a
    // loop: nothing about these items will ever become runnable, so putting
    // them back means the panel says "1 waiting" forever and every auto-
    // trigger tries them again. The reason travels to the relay, so the stock
    // panel says what was dropped instead of counting it silently.
    if (isEmptyTurnText(batch.text, batch.attachments)) {
      const kinds = take.map((i) => i.kind).join(', ');
      return {
        ok: false, stage: 'target', consumedIds,
        reason: `nothing to send: ${take.length} queued item(s) [${kinds}] carried no text and no attachments`,
      };
    }
    // ONE user message per queued item (2026-11-15, つよ): each keeps its own
    // text and attachments. A NEXUS-opened item carries `nexus.full` — sent
    // while it is the newest user turn (lib/slimHistory.wireContent).
    //
    // ⚠ CORRECTED 2026-12-17: this said "splitLeadingTurn allows a 'system'
    // item only as the LAST of `take`, so the covenant always sits on the
    // newest message". True until that day, and it is the sentence the admin
    // note below leaned on. A STALE wake now rides in its FIFO place (see
    // STALE_WAKE_MS), so a 'system' item can sit mid-batch — and its `full`
    // then never travels, which is the entire point of putting it there.
    const composed = composeMessages(take).messages;
    let adminNote = '';
    // The note goes on the message that is actually SENT, so ask only when the
    // NEWEST composed item is a wake. `some(...)` was the same question while
    // a wake was always last; with a stale wake mid-batch it would fetch the
    // note and append today's hour to a covenant that is not travelling —
    // text nobody reads this turn, sitting in the log as if it had been sent.
    const newestIsWake = composed.length > 0
      && nexusFieldFromItem(composed[composed.length - 1].item)?.purpose === WAKE_PURPOSE;
    if (deps.wakeAdminNote && newestIsWake) {
      try { adminNote = await deps.wakeAdminNote(nowStart); } catch { adminNote = ''; }
    }
    // Each message carries the time it was WRITTEN, not the time this turn
    // happened to start (see composedTimestamps). Strictly increasing, so the
    // order still survives any sort by timestamp.
    const stamps = composedTimestamps(composed.map((c) => c.item), nowStart);
    const newUsers = composed.map((c, i) => {
      let nexusField = nexusFieldFromItem(c.item);
      // `i === last` as well as the purpose: one batch CAN hold two wakes now
      // — a stale one in its FIFO place and a due one at the end, when a
      // person's send starts a turn while the next timed wake is being held by
      // the minimum interval. Only the last one's `full` is sent, so only it
      // gets the hour's note.
      if (adminNote && i === composed.length - 1 && nexusField?.purpose === WAKE_PURPOSE && nexusField.full) {
        nexusField = { ...nexusField, full: appendAdminNote(nexusField.full, adminNote, noticeJa ? 'ja' : 'en') };
      }
      return {
        id: deps.newId(),
        role: 'user',
        content: c.text,
        attachments: c.attachments,
        // Strictly increasing so the order survives any sort by timestamp.
        timestamp: stamps[i],
        ...(nexusField ? { nexus: nexusField } : {}),
      };
    });
    const userMessage = newUsers[newUsers.length - 1];
    history = [...stored, ...(newUsers as SlimHistoryMessage[])];
    keep = history;
    base = assistantShell(firstPassAssistantId(), nowStart);
    announcedUser = userMessage as Record<string, unknown>;
    announcedUsers = newUsers as Record<string, unknown>[];
    // The clone workflow's second half. `NexusApp` sets `firstOriginalIsNext`
    // when it clones a conversation forward and its comment says the flag is
    // "consumed by ChatArea.handleSend" — which stopped being true when sends
    // moved here, because the id the marker has to name is `userMessage.id`,
    // minted in this process, after the tab's send has already returned. (A
    // comment that counts lines instead of naming the thing is wrong the next
    // time anyone edits above it; this one said "four lines up" and meant 15.)
    // The FIRST new message is the boundary when the stock held several.
    markerPatch = promotePendingMarker(log, String(newUsers[0].id)) ?? {};
  }

  // Write the log back WHOLE, with only `messages` replaced. The other ~55
  // fields are the ones the browser last saved; rebuilding them here would
  // mean a runner's save could differ from a tab's save in a field neither of
  // us is looking at. One helper so the success save and the Stop save (which
  // saves the user turn with no reply) cannot drift apart.
  //
  // ⚠ `updatedAt` must NOT travel. MEASURED 2026-10-29: fsStorage.saveLog does
  // `logData.updatedAt = logData.updatedAt || Date.now()` — it stamps a new
  // version only when the caller did not bring one. The browser never brings
  // one; spreading the loaded log DOES, and the result is a write that keeps
  // the OLD version number, so every open tab's optimistic lock sees
  // base === disk and overwrites the runner's turn with its own stale copy
  // (MEASURED: a turn saved six messages and was back to four a second later).
  // Dropping the key is the whole fix: saveLog then stamps now, as it does for
  // a tab.
  const { updatedAt: _carriedVersion, ...initialLogFields } = log;
  void _carriedVersion;
  // Replaced wholesale by a rebase (see `saveMessages`), so that a retry
  // carries the OTHER writer's ~55 fields and not our stale copy of them. A
  // rebase that kept these would quietly undo whatever settings change the
  // conflicting save was actually making.
  let logWithoutVersion: Record<string, unknown> = initialLogFields;
  // ⚠ The guard has to ADVANCE after every successful save. MEASURED
  // 2026-10-30, live, on the first real handoff: pass 1 saved, pass 2 was
  // refused with `from runner:..., by runner:...` — the runner racing ITSELF,
  // because both passes were still guarded against the version pass 1 had
  // already replaced. The hop ran, the model answered, and the answer was
  // thrown away by my own lock.
  //
  // `writtenUpdatedAt` exists for exactly this and says so in its doc comment
  // in fsStorage: "the client needs this as the base for its NEXT save —
  // without it, the first successful guarded save would make every following
  // one look stale". The browser reads it. The second implementation of the
  // same interface did not, because the browser only ever saves once per turn
  // and so never needed the field its own contract provides.
  let guardVersion = typeof log.updatedAt === 'number' ? log.updatedAt : undefined;
  // ── WHAT THIS TURN LAST PUT ON DISK ──────────────────────────────────────
  // The premise of the rebase in `saveMessages`: compared against THIS, a
  // conflicting write is either "the other tab re-saved what I wrote" (safe to
  // build on) or "someone changed the conversation" (not). Starts as the array
  // loaded at turn start, because before the first save that IS our last word.
  let lastSpine: unknown[] = stored;
  // THE TURN'S OWN VIEW of that same save. Identical to `lastSpine` until a
  // rebase had to MERGE (another writer restored or trimmed history around
  // this turn — see lib/saveRebase.ts, 2026-12-01). After that, disk holds
  // messages this turn's arrays do not, and every LATER save in the turn (a
  // handoff pass, an anchor retry, the final reply) is still built from the
  // turn's own `plan.keep`: written as-is it would pass the guard and silently
  // undo the other writer. So each save is laid onto disk through the pair.
  let lastOwn: unknown[] = stored;
  // Why the most recent refusal could not be rebased, for the failure report.
  // Null while nothing has been refused — the two call sites fall back to the
  // sentence they have always printed.
  let rebaseRefusal: string | null = null;
  // ── SENSE DESCRIPTIONS, COLLECTED ACROSS EVERY PASS ──────────────────────
  // One array, handed to every pass's sink (see createRunnerSink's `into`), so
  // a handoff's second vessel cannot be the pass whose descriptions go
  // missing. Applied in `saveMessages` below rather than at each call site:
  // the success save, the Stop save and the failure save all go through there,
  // and a description that reached only one of the three would be a gap that
  // depends on how the turn ended.
  const describedAttachments: TurnEventPayload[] = [];
  const saveMessages = async (messages: unknown[], published?: TurnSavedPublish) => {
    // Write the bridge's answers onto the attachments they describe, BEFORE
    // the version-guarded write — so the next turn re-uses the text instead of
    // re-calling the bridge model, and the bubble can draw the chip. Pure, and
    // free when the turn described nothing (returns the same array).
    const described = applyDescriptions(messages as Record<string, unknown>[], describedAttachments);
    messages = described.next;
    const own = messages;
    if (lastOwn !== lastSpine) messages = mergeTurnOnto(lastSpine, lastOwn, own);
    // Read BEFORE the save: this is the version the patch is a continuation
    // of, and it is the only thing that lets a tab prove the patch applies to
    // the array it is holding. Taken here rather than at the call site so the
    // success save and the Stop save cannot disagree about it.
    let readVersion = guardVersion;
    const write = () => deps.saveLog(
      convoId,
      // `markerPatch` AFTER `messages`: it must win over the pending fields
      // carried in `logWithoutVersion`, which are what the tab last saved.
      { ...logWithoutVersion, messages, ...markerPatch },
      { expectedUpdatedAt: guardVersion, clientId: deps.clientId },
    );
    let r = await write();
    // ── ONE REBASE, WHEN THE OTHER WRITER CHANGED NOTHING ──────────────────
    //
    // REPORTED 2026-11-04 (津代): a reply vanished the instant it finished.
    // MEASURED: Cairn_60 was open in BOTH installations sharing this store, and
    // both tabs write the log back after mirroring it. Every such write bumps
    // `updatedAt` — so a long turn, guarded against the version it read at the
    // start, is refused at the end and the whole reply is discarded.
    //
    // The lock is not the bug and is not loosened: the retry is guarded too,
    // against the version now on disk, and only after `planRebase` has proved
    // that version says the same thing we last said. A real second message,
    // an edit, a deletion — all still refuse, and still refuse with a sentence.
    //
    // ONCE. A second conflict means writes are arriving faster than this turn
    // can answer them, and a loop that keeps re-reading to win a race is how a
    // save becomes unbounded. Losing the turn is bad; a runner that cannot be
    // interrupted is worse.
    if (!r.ok && r.conflict) {
      const fresh = await deps.loadLog(convoId).catch(() => null);
      const plan = planRebase(fresh, lastSpine, messages);
      if (plan.retry) {
        if (plan.messages) {
          messages = plan.messages;
          console.warn(`[runner] ${being}/${convoId}: another writer changed history around this turn; its changes are kept and the turn is saved onto them`);
        }
        const { updatedAt: _freshVersion, ...freshFields } = fresh as Record<string, unknown>;
        void _freshVersion;
        logWithoutVersion = freshFields;
        guardVersion = plan.onto;
        // The patch a tab receives has to name the version it APPLIES TO, and
        // after a rebase that is the version we just adopted — not the one the
        // first attempt was refused against. A `turn_saved` carrying the stale
        // base is a patch every tab correctly ignores, which would turn this
        // fix into "the reply survives but nobody sees it until a reload".
        readVersion = plan.onto;
        rebaseRefusal = null;
        r = await write();
      } else {
        rebaseRefusal = plan.why;
      }
    }
    if (r.ok) {
      if (typeof r.writtenUpdatedAt === 'number') guardVersion = r.writtenUpdatedAt;
      lastSpine = messages;
      // Same array when nothing was merged, so the pair stays "identical".
      lastOwn = own;
    }
    // ── TELL THE TABS WHAT LANDED, so they do not re-download the log ───────
    //
    // MEASURED 2026-11-01 over 293 conversations: this frame is p50 7,891 B
    // and the full reload it replaces is p50 438,368 B — 55.6x. Paid once per
    // finished turn, by every tab watching.
    //
    // Only on `r.ok`. A refused save (409) left disk unchanged, so there is no
    // patch to apply and the tab must reload to see whose version won.
    // And only when the caller asked: see `publishableSave`.
    if (r.ok && published) {
      deps.onRawText?.(`data: ${JSON.stringify({
        type: 'turn_saved',
        readUpdatedAt: readVersion ?? null,
        writtenUpdatedAt: typeof r.writtenUpdatedAt === 'number' ? r.writtenUpdatedAt : null,
        user: published.user ?? null,
        assistant: published.assistant,
        dropId: published.dropId ?? null,
        // Read through the closure, so a promotion that happened earlier in
        // THIS turn travels with the save that persisted it. Empty for a
        // rerun/continue, which cannot move the boundary.
        marker: Object.keys(markerPatch).length > 0 ? markerPatch : null,
        // ⚠ THE SENSE BRIDGE WRITES OUTSIDE THE PAIR. `applyDescriptions`
        // above put its text on the attachments of the messages that carry
        // them — any age — so this save is not describable as "two messages
        // changed" and the tab has to take the whole log. It is true at most
        // once per attachment: the next turn re-uses the stored text, so
        // `changed` is false and the patch comes back.
        historyChanged: described.changed,
      })}\n\n`);
    }
    return r;
  };

  /**
   * Attach "your interjection never reached the being" to the reply, when one
   * was left over.
   *
   * MUST only be called at the turn's LAST save — the read is destructive, and
   * taking it after a non-final pass would discard a note that the NEXT pass
   * could still have delivered at its own first tool boundary.
   *
   * The notice channel, not the message body: `notices` is not in
   * `buildSlimHistory`'s allowlist, so this reaches the reader and never
   * reaches the model. Telling the being "a message you never received was
   * lost" would be an instruction to act on something it cannot see.
   */
  const withUndelivered = (assistant: Record<string, unknown>): Record<string, unknown> => {
    if (!deps.takeUndelivered) return assistant;
    let notice: string | null = null;
    try {
      notice = undeliveredNotice(deps.takeUndelivered(deps.injectTurnId), noticeJa);
    } catch {
      // Never let the report cost the reply. A throw here would lose a
      // generated answer over a warning about a lost one.
      return assistant;
    }
    if (!notice) return assistant;
    const prev = Array.isArray(assistant.notices) ? (assistant.notices as string[]) : [];
    return { ...assistant, notices: [...prev, notice] };
  };

  // ── ONE PASS = one POST, one stream, one saved message ────────────────────
  //
  // A turn is usually a single pass. `change_model` makes it more than one: the
  // vessel that hands over finishes its OWN message, and the vessel it hands to
  // answers in a SECOND pass as a second assistant message. That is how the
  // browser does it (ChatArea:4259), and it is also what makes cost come out
  // right without touching the billing code — cost is derived per message from
  // that message's own modelSpecific, so each vessel pays for its own words.
  //
  // Until 2026-10-30 this file stopped after one pass, and the header said so,
  // justified by つよ's outside measurement that the NEXT queued turn starts on
  // the saved default. That measurement is true and is about a DIFFERENT thing.
  // While normal sends still POSTed from the browser, `generateAiResponse` ran
  // the hop; when every send moved here, the hop had no host left — so
  // `change_model` answered "switched" and nothing whatsoever happened. A tool
  // that reports success and does nothing is the beings' version of a button
  // you can press that does nothing, and that one was MINE.
  const MAX_HANDOFF_CHAIN = 3;

  // `label` is carried for the failure report only — it is the name a reader
  // recognises ("Claude Opus 4.8"), not the wire id.
  type PassVessel = { family: string; specificModel: string; thinking: boolean; label: string };

  interface PassPlan {
    /** What the model sees this pass. */
    history: SlimHistoryMessage[];
    /** What survives in FRONT of this pass's reply when it is saved. */
    keep: SlimHistoryMessage[];
    /** What finalizeTurnMessage spreads — the target itself for a continue. */
    base: Record<string, unknown>;
    seed: {
      continuedSeed: string;
      continuedThought: string;
      continuedBlocks: Array<{ thinking: string; signature: string }>;
    };
    continueFromMessageId: string | null;
    /**
     * The end token, present only when THIS continue was opened because the
     * previous reply did not end with it (lib/endToken.ts). Optional, so a
     * person's continue and every other shape stay byte-identical on the wire.
     */
    continueEndToken?: string;
    /** Set only on a pass that a handoff opened. */
    vessel: PassVessel | null;
    /** The note the previous vessel wrote; the server injects it as a user turn. */
    handoffFrom?: unknown;
    /** A report that a switch failed. Mutually exclusive with handoffFrom server-side. */
    handoffFailed?: unknown;
    /** Notices to carry onto this pass's message (a dead vessel's error). */
    carryNotices: string[];
    /**
     * Corrections a WATCHING tab needs, set only on the FIRST pass.
     *
     * Not part of what the model sees or what gets saved — these two travel
     * with the plan because the plan is what the announcement is made from,
     * and a handoff pass must announce a NEW bubble with neither of them.
     */
    dropId?: string | null;
    announcedUser?: Record<string, unknown> | null;
    /** Every user message this turn adds (announcedUser is the last). */
    announcedUsers?: Record<string, unknown>[];
  }

  interface PassFailure {
    stage: 'post' | 'stream';
    reason: string;
    /**
     * Did this pass produce anything at all before it failed? Load-bearing
     * for the handoff-failure report: a vessel that streamed text and THEN
     * died did receive the handoff and did read the note, so "it could not
     * answer" would be false.
     */
    sawOutput: boolean;
    /**
     * REQUIRED on every failure, not just a Stop (2026-11-02).
     *
     * The reason it is required rather than optional is the one the Stop
     * variant used to give on its own: the partial has to exist by the time
     * the chain reads the failure, or a later reader has to decide whether
     * its absence meant "nothing arrived" or "nobody built it". That was
     * true for a stop and it is true for a failure — a failed send owes the
     * log an empty assistant message so the person can press "retry".
     */
    assistant: Record<string, unknown>;
  }

  type PassResult =
    | {
        ok: true;
        assistant: Record<string, unknown>;
        handoff: TurnHandoffPlan | null;
        sawOutput: boolean;
        /** The route stopped this pass for a repetition loop. */
        loopStopped?: boolean;
      }
    // A failure. `stopped` separates a DECISION from an accident — it decides
    // the notice the watcher gets and whether the log says so, but both now
    // commit (see PassFailure.assistant).
    //
    // ⚠ CORRECTED 2026-11-03. This used to say "`stopped: true` is only ever
    // produced for a 'stream' failure", and that sentence was the whole bug
    // 津代 reported: a stop could only be acted on once a stream existed, so
    // every press made during the body build waited for the request it was
    // trying to cancel. A 'post' failure can now carry it too — see the check
    // above deps.chatPost.
    | ({ ok: false; stopped: boolean } & PassFailure);

  const runPass = async (plan: PassPlan): Promise<PassResult> => {
    const passStart = deps.nowMs();

    // ── Tell every WATCHING tab which bubble this pass writes ───────────────
    //
    // Emitted here, at the top of EVERY pass, rather than once before the
    // chain: a handoff opens a second pass with a freshly minted id, and a
    // watcher told only about the first would paint the second vessel's answer
    // into the first vessel's message. One site, so the two cannot drift.
    //
    // Before the post, so it is the first frame of this pass in the relay and
    // therefore the first frame of any later subscriber's replay. See
    // normaliseTurnPlan for why a frame and not a response header.
    //
    // `onRawText` is the relay hook (lib/turnBus); this is the one place the
    // runner feeds it something the provider did not say.
    deps.onRawText?.(`data: ${JSON.stringify({
      type: 'turn_plan',
      assistantId: String(plan.base.id || ''),
      dropId: plan.dropId ?? null,
      user: plan.announcedUser ?? null,
      // Only when the stock held several: the ones BEFORE `user`, in order.
      ...((plan.announcedUsers?.length ?? 0) > 1 ? { usersBefore: plan.announcedUsers!.slice(0, -1) } : {}),
      continuedSeed: plan.seed.continuedSeed,
      continuedThought: plan.seed.continuedThought,
      continuedBlocks: plan.seed.continuedBlocks,
    })}\n\n`);

    // ONE derivation of "which vessel is answering". turnInputFromLog resolves
    // it (log value, folder default, or this pass's handoff override) and
    // buildSlimHistory is then told that same name. The first version of this
    // file computed it separately for the gate, and two rules for the same
    // question disagree in exactly the case that matters: on a handoff pass the
    // thinking filter would judge against the OLD vessel while the wire went to
    // the new one, so the new vessel would be handed reasoning it must not see.
    const shell = turnInputFromLog(log, {
      convoId,
      messages: [],
      enableReadConversation: deps.enableReadConversation,
      globalSettings: deps.globalSettings,
      injectTurnId: deps.injectTurnId,
      clientId: deps.clientId,
      folderDefaults: deps.folderDefaults,
      vesselOverride: plan.vessel,
    });
    // Tool-call replay is decided by the wire path of THIS pass — shell.aiName
    // honours a handoff override — not by the log's saved toggle. See
    // lib/toolHistory.ts#toolReplayCapable: Claude-OAuth has no builder,
    // everything else gets it. So a change_model onto a replay-capable
    // vessel gets replay even on a log written under a different one.
    const canReplay = toolReplayCapable(
      shell.aiName,
      typeof log.claudeAuthMode === 'string' ? log.claudeAuthMode : undefined,
    );
    const slim = buildSlimHistory(plan.history, {
      hiddenAttachmentsAccessible: log.hiddenAttachmentsAccessible === true,
      attachmentPathsVisible: effectiveFullAccess(
        log.agentFullSystemAccess === true,
        log.agentDangerousTools === true,
      ),
      toolHistoryEnabled: canReplay,
      saveThinkingToLog: !isAiStudioModel(shell.specificModel) && log.saveThinkingToLog === true,
      turnAiName: shell.aiName,
      studioResume: plan.continueFromMessageId && isAiStudioModel(shell.specificModel)
        ? { id: plan.continueFromMessageId, ja: deps.globalSettings?.language === 'ja' }
        : undefined,
    });
    // The chat route only reads `continueFromMessage` as a BOOLEAN: when the
    // history ends on an assistant turn it appends the resume instruction
    // itself. Passing the id anyway keeps one name for the thing across the
    // browser path and this one.
    const body = buildTurnRequestBody(
      {
        ...shell,
        messages: slim as unknown as SlimHistoryMessage[],
        // Replay capability follows this pass's vessel, not shell's saved value
        // (turnInputFromLog read that from the log). Same canReplay the slim
        // history above used, so the wire and the server-side replay gate agree.
        toolHistoryEnabled: canReplay,
        // Human-facing notices the ROUTE produces (billing after a stop, the
        // compaction notice) follow the sender's screen, not the house
        // instruction language. Same resolution as the runner's own three.
        uiLang: noticeJa ? 'ja' : 'en',
      },
      {
        ...(plan.continueFromMessageId ? { continueFromMessageId: plan.continueFromMessageId } : {}),
        // Set only when the END TOKEN opened this continue, so the route can
        // say WHY it is asking. Without it the route sends the token-cap
        // wording, which on this path would be a false statement about the
        // wire — the reply was not truncated, its author just never signed off.
        ...(plan.continueEndToken ? { continueEndToken: plan.continueEndToken } : {}),
        ...(plan.handoffFrom ? { handoffFrom: plan.handoffFrom } : {}),
        ...(plan.handoffFailed ? { handoffFailed: plan.handoffFailed } : {}),
      },
    );

    // Empty for a send or a rerun; the target's own half for a continue (see
    // the shape block above for why the thinking has to travel too). Notices
    // are seeded rather than empty so a previous vessel's failure text reaches
    // the reader on the message that reports it.
    const acc = createTurnAccState({ ...plan.seed, notices: [...plan.carryNotices] });
    const flags = createTurnFlags();
    const sink = createRunnerSink(describedAttachments);

    // Built HERE, above BOTH the post and the stream, because EVERY exit needs
    // it: the pass that finishes, the pass someone stops, and (since
    // 2026-11-02) the pass that fails. Until 2026-10-30 only the success path
    // finalized, and a Stop therefore threw the partial away — measured by
    // Lizard-kun on all three shapes (send, rerun, change_model).
    //
    // ⚠ `attachments` — see F34. finalizeTurnMessage does NOT set it; in the
    // browser the streaming flush has already written tool attachments onto the
    // message being finalized. A runner has no flush, so it must put them on
    // the base itself or a file a tool produced vanishes with no error anywhere.
    //
    // For a CONTINUE, `base` is the target message itself, so the files its
    // first half produced are already in there — append rather than replace, or
    // continuing a reply would silently drop the attachments it had earned.
    const finalizeAssistant = () => finalizeTurnMessage(
      {
        ...plan.base,
        attachments: [
          ...(Array.isArray(plan.base.attachments) ? plan.base.attachments : []),
          ...flags.toolAttachments,
        ],
        ...(acc.currentThought ? { thoughtProcess: acc.currentThought } : {}),
      },
      {
        ...assertFinalizable(acc),
        // A continuation replaces this bubble. Merge only at finalization:
        // a result from this pass must never attach to an older call.
        toolCalls: plan.continueFromMessageId && Array.isArray(plan.base.toolCalls)
          ? [...plan.base.toolCalls, ...acc.toolCalls] : acc.toolCalls,
      },
      {
        // This PASS's start, not the turn's: a handoff hop that inherited
        // nowStart would report the first vessel's thinking time as its own.
        genStartTime: passStart,
        nowMs: deps.nowMs(),
        // VRChat auto-play is a browser behaviour; a saved message that claims
        // it would make the next tab that opens this log start speaking.
        autoPlay: false,
        tokenModel: acc.chosenModelFamily || shell.aiName,
      },
    );

    // ── POST, below the finalizer, because a POST failure also has to COMMIT ──
    //
    // Moved here 2026-11-02. These two exits used to return with no `assistant`
    // at all, which forced the chain to abandon the batch. Lizard-kun named the
    // behaviour the server version owes the browser one: "the USER message stays
    // as it is, the ASSISTANT message stays empty, and 'retry' is easy to press
    // — if the assistant message is not kept, 'retry' cannot be pressed." That
    // needs a message to EXIST, so both exits finalize like every other one.
    //
    // For a send the finalized message is empty (nothing streamed). For a
    // CONTINUE it carries `plan.seed` — the half the target already had — so a
    // continue whose post dies keeps the text it was extending instead of
    // replacing it with a blank.
    // ── A STOP THAT LANDED BEFORE THE POST ────────────────────────────────
    //
    // REPORTED 2026-11-03 (津代): "you press the button and nothing happens for
    // about ten seconds — and it is not exactly ten. My guess is it is however
    // long the prompt takes to reach Anthropic; before it arrives, Stop does
    // literally nothing. You will not reproduce it on Default — the context is
    // short, so the reaction is fast." She was right, and the mechanism is
    // here: the stop channel was LIVE the whole time and the press WAS
    // recorded, but nothing between the tick's listener and this POST could
    // act on it.
    //
    //   tick: beginTurn → onStop(…, () => { stopped = true })   ← flag only
    //   runner: loadLog → turnInputFromLog → buildSlimHistory
    //           → buildTurnRequestBody                          ← seconds, on a
    //                                                             big context
    //   THIS POST → chat route → onStop(…, abortTurn)           ← first abort
    //
    // So the earliest moment the turn could die was the instant the chat route
    // registered — i.e. after the whole body had been built and sent. Every
    // press before that waited, invisibly, for the request it was trying to
    // prevent. The flag the tick route already keeps is the answer; it just
    // had no reader on this side.
    //
    // Checked HERE and not at the top of the pass: this is the last line
    // before a request can reach a provider, so one check covers the whole
    // prelude (load, slim, body build) and there is no second site to drift
    // from it. A `stopped: true` 'post' failure commits the empty assistant
    // message and consumes the batch — the same ending the stream-level stop
    // takes, so an auto-trigger cannot re-fire what someone just cancelled.
    if (deps.wasStopped?.() === true) {
      // A DIFFERENT sentence from the stream-level stop on purpose: there, text
      // exists and the notice says how far it got. Here nothing was sent, and
      // that the turn cost nothing is the fact a reader wants.
      acc.notices.push(
        noticeJa
          ? 'このターンは送信される前に停止されました。モデルは呼ばれていません。'
          : 'Turn stopped before it was sent — the model was never called.',
      );
      return {
        ok: false, stage: 'post', reason: 'stopped before post',
        stopped: true, sawOutput: false, assistant: finalizeAssistant(),
      };
    }

    let res: Response;
    try {
      res = await deps.chatPost(
        new Request(`${deps.origin}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
      );
    } catch (e) {
      return {
        ok: false, stage: 'post', reason: String((e as Error)?.message || e),
        stopped: false, sawOutput: false, assistant: finalizeAssistant(),
      };
    }
    if (!res.ok || !res.body) {
      return {
        ok: false, stage: 'post',
        reason: `route answered ${res.status}${res.body ? '' : ' with no body'}`,
        stopped: false, sawOutput: false, assistant: finalizeAssistant(),
      };
    }

    try {
      await runTurnStream(res.body.getReader(), acc, flags, sink, runnerEventDeps(deps, noticeJa), {
        onRawText: deps.onRawText,
      });
    } catch (e) {
      const reason = String((e as Error)?.message || e);
      // `wasStopped` is read HERE and not by the caller because the chat route
      // calls forgetStop the instant it aborts — asking later asks a record
      // that has already been deleted.
      if (deps.wasStopped?.() === true) {
        // A partial reply saved with no marker CLAIMS to be a complete one: a
        // reader opening the log later cannot tell a stopped turn from a terse
        // one. The notice channel is the right place — `notices` is not in
        // buildSlimHistory's allowlist, so this reaches the reader and never
        // reaches the model (a stop explanation replayed as context would
        // teach the model about being stopped).
        acc.notices.push(
          noticeJa
            ? 'このターンは停止されました。返答はここまでです。'
            : 'Turn stopped by request — this reply is as far as it got.',
        );
        return {
          ok: false, stage: 'stream', reason,
          stopped: true,
          sawOutput: flags.sawOutput,
          assistant: finalizeAssistant(),
        };
      }
      return {
        ok: false, stage: 'stream', reason,
        stopped: false,
        sawOutput: flags.sawOutput,
        // No stop notice: nobody decided anything. The text that DID arrive
        // before the stream broke is kept for the same reason a stop keeps it —
        // it was generated, and it was paid for.
        assistant: finalizeAssistant(),
      };
    }

    return {
      ok: true,
      assistant: finalizeAssistant(),
      handoff: flags.pendingHandoff,
      sawOutput: flags.sawOutput,
      loopStopped: flags.repetitionStopped === true,
    };
  };

  // ── The pass chain ────────────────────────────────────────────────────────
  //
  // ⚠ ONCE A PASS HAS SAVED, THE BATCH IS SPENT. From that point `consumedIds`
  // travels on every return, whatever a later pass does. Abandoning after a
  // successful save would let the auto-trigger re-fire the WHOLE turn: the
  // queue items are still there, so the user message would be composed from
  // them a second time and posted again. One dead second vessel would turn
  // into a conversation that answers itself twice, forever.

  let plan: PassPlan = {
    history, keep, base,
    seed,
    continueFromMessageId,
    ...(continueEndToken ? { continueEndToken } : {}),
    vessel: null,
    carryNotices: [],
    dropId,
    announcedUser,
    announcedUsers,
  };
  let continuationDepth = autoContinueDepthOf(command?.payload);
  const token = audioSession ? '' : normalizeEndToken(deps.endToken);
  let saved = false;
  let lastMessageId = '';
  let lastSavedAt = 0;
  /**
   * The reply as it went to disk on the pass that ENDED the turn, kept only to
   * answer the end-token question after the loop. The post-anchor, post-route
   * copy, because an anchor DROP empties `content` and the saved bytes are what
   * a reader will see. Null until a save succeeds, so a turn that never wrote
   * anything cannot be reported as "unfinished" — it is a failure, which is a
   * person's retry.
   */
  let endedWith: Record<string, unknown> | null = null;
  let depth = 0;
  let handoffNote: string | undefined;
  /** The vessel of the pass that handed over — null means the saved default. */
  let prevVessel: PassVessel | null = null;
  /** One failure report per turn, so a pair of dead vessels cannot ping-pong. */
  let reportedFailure = false;
  /** Set once the anchor replaced this turn's answer (INTERCEPT_RETRY). */
  let anchorRetried = false;

  /**
   * Run the anchor on a FINISHED reply, before it is saved, and act on what
   * it said — so the verdict, an emptied DROP and the notice land in the same
   * single save as the reply (no second writer racing the tabs).
   *
   * Never costs the reply: any throw leaves the reply exactly as it was.
   */
  const applyAnchor = async (assistant: Record<string, unknown>): Promise<
    { assistant: Record<string, unknown>; retryText?: string }
  > => {
    if (!deps.runAnchor) return { assistant };
    const settings = parseAnchorSettings((log as Record<string, unknown>).anchorSettings);
    let openerIdx = -1;
    for (let i = plan.keep.length - 1; i >= 0; i--) {
      if (plan.keep[i]?.role === 'user') { openerIdx = i; break; }
    }
    const opener = openerIdx >= 0 ? (plan.keep[openerIdx] as Record<string, unknown>) : null;
    const nexus = opener?.nexus as { purpose?: string } | null | undefined;
    // Soul surgery is skipped: its reply carries the completion marker the
    // confirm screen reads, and emptying or replacing it would break that.
    if (nexus?.purpose === SURGERY_PURPOSE) return { assistant };
    if (!anchorRunsOn(settings, !!nexus)) return { assistant };
    // Nothing to judge (a redacted betrayal, a turn that produced no text).
    if (!String(assistant.content ?? '').trim()) return { assistant };
    // Stop pressed already (during the reply): no anchor at all.
    const stoppedNow = () => deps.wasStopped?.() === true || deps.stopSignal?.aborted === true;
    if (stoppedNow()) return { assistant };
    const signal = deps.stopSignal;
    const lang: 'ja' | 'en' = noticeJa ? 'ja' : 'en';
    // Tell watching tabs the anchor is running, so the busy line stops saying
    // the being is still thinking (つよ, 2026-11-15: a few seconds of "<name>
    // が<器>で考えています" after the reply had ended, with nothing happening).
    // Relay-only, like turn_plan. Cleared in `finally`.
    deps.onRawText?.(`data: ${JSON.stringify({
      type: 'tool_activity', tool: 'anchor', name: 'anchor', detail: settings.model || null,
    })}\n\n`);
    // The anchor's thinking and output, streamed to the tabs as it runs (つよ,
    // 2026-11-19: a judge + writer turn sat for minutes on one busy line).
    const live = (stage: AnchorLiveStage) => createAnchorLiveEmitter({
      assistantId: String(assistant.id),
      stage,
      model: settings.model || '',
      emit: (frame) => deps.onRawText?.(`data: ${JSON.stringify(frame)}

`),
      now: deps.nowMs,
    });
    try {
      const messages = [...plan.keep, assistant];
      const targetId = String(assistant.id);
      const judge = async () => {
        const em = live('judge');
        try { return await deps.runAnchor!({ messages, targetId, settings, lang, onDelta: em.push, signal }); }
        finally { em.end(); }
      };
      // Stop during the anchor (ふわふわ, 2026-11-21): the reply stays exactly
      // as written, and a half-read verdict is kept only as a record, never
      // acted on — a DROP or RETRY after the person said stop is the opposite
      // of what they asked for.
      const halted = (r: AnchorReport | null) => ({
        assistant: r
          ? { ...assistant, anchorReport: { ...r, error: r.error || (lang === 'ja' ? '停止されました' : 'stopped') } }
          : assistant,
      });
      let report = await judge();
      if (stoppedNow()) return halted(report);
      if (!report) return { assistant };
      // An empty or unreadable first line is "could not judge" — asked ONCE more.
      if (!report.error && readAnchorVerdict(report.output) === 'UNREADABLE') {
        const second = await judge();
        if (stoppedNow()) return halted(second ?? report);
        if (second) report = second;
      }
      let out: Record<string, unknown> = { ...assistant, anchorReport: report };
      if (!settings.act || report.error) return { assistant: out };
      const retryAllowed = depth === 0
        && !plan.continueFromMessageId
        && openerIdx === plan.keep.length - 1
        && !(typeof opener?.anchorRetryNotice === 'string' && opener.anchorRetryNotice.trim());
      const d = decideAnchorAction({ verdict: readAnchorVerdict(report.output), output: report.output, lang, retryAllowed });
      if (d.kind === 'retry') return { assistant: out, retryText: d.text };
      if (d.kind === 'notify') {
        out = { ...out, anchorAct: { kind: 'notify', text: d.text, at: deps.nowMs() } };
      } else if (d.kind === 'drop') {
        // Emptied, not re-run. The thinking goes too, including the signed
        // blocks that would otherwise be REPLAYED next turn.
        const { thoughtProcess: _t, claudeThinkingBlocks: _b, ...rest } = out;
        void _t; void _b;
        out = { ...rest, content: '', anchorAct: { kind: 'drop', text: d.text, at: deps.nowMs() } };
      } else if (d.kind === 'rewrite') {
        // REWRITE: repair the text in place. Tool calls and thinking are not
        // touched; nothing re-runs. Any failure keeps the reply as written and
        // says why on the record, which only watchers see.
        const before = String(assistant.content ?? '');
        let w: AnchorReport | null = null;
        if (deps.runAnchorRewrite) {
          const em = live('rewrite');
          try {
            w = await deps.runAnchorRewrite({ messages, targetId, settings, lang, convLang: d.lang, onDelta: em.push, signal });
          } finally { em.end(); }
        }
        // Stopped mid-rewrite: keep the reply as written (the verdict stays on record).
        if (stoppedNow()) return { assistant: out };
        const { record, after } = settleRewrite({ before, lang: d.lang, model: settings.model, at: deps.nowMs(), w });
        // Silent on purpose (謡/つよ 2026-11-20): no anchorAct, so nothing
        // reaches the being. A mix-in is a decoder leak the being cannot
        // control; telling them sent ミニちゃん into a 48-step self-audit whose
        // long thinking caused the next mix-in. Watchers see the before text
        // in the amber fold (anchorRewrite); the being sees only clean history.
        out = after !== null
          ? {
              ...out, content: after, anchorRewrite: record,
              ...(Array.isArray(out.toolCalls) ? {
                toolCalls: rebasePublicTimeline(out.toolCalls, before, after),
              } : {}),
            }
          : { ...out, anchorRewrite: record };
      }
      return { assistant: out };
    } catch {
      return { assistant };
    } finally {
      deps.onRawText?.(`data: ${JSON.stringify({ type: 'tool_activity', tool: null })}\n\n`);
    }
  };

  for (;;) {
    const pass = await runPass(plan);

    /**
     * What this pass's save should publish to the tabs — or nothing.
     *
     * ⚠ A HANDOFF CHAIN CANNOT BE PATCHED, and this is the one place that
     * decides it (both saves below go through here, so they cannot disagree).
     *
     * `turn_plan` is FIRST-PLAN-ONLY on a watching tab (ChatArea: `if
     * (watchId) return`), deliberately — so the second vessel's text is
     * appended to the FIRST vessel's bubble on screen, while disk holds two
     * separate messages. A patch would then ALSO append the second message and
     * leave the concatenated text in the first: the same answer twice. The
     * full reload splits them correctly for every tab, which is what it
     * already did before this frame existed, so a handoff turn keeps using it.
     *
     * TWO conditions, and they catch different passes. `depth > 0` is a LATER
     * pass of a chain. `handoff` is the FIRST pass of one — the pass whose
     * patch would be correct on its own and then be invalidated by the text
     * that follows it into the same bubble.
     *
     * `handoff` is a PARAMETER and not `pass.handoff`, because the type says
     * only the success variant has that field: a Stop is always a 'stream'
     * failure, so the pass that was stopped did not hand over, and the caller
     * states that by passing null. (`depth` still applies there — Stop can
     * land on the second pass of a chain.)
     */
    const publishableSave = (
      assistant: unknown,
      handoff: TurnHandoffPlan | null,
    ): TurnSavedPublish | undefined => {
      // A turn whose first answer the anchor replaced (INTERCEPT_RETRY) has
      // streamed TWO answers into one bubble on a watching tab — the same
      // reason a handoff chain takes the full reload.
      if (depth > 0 || handoff || anchorRetried) return undefined;
      // Several user messages from the stock: the small patch carries only
      // one, so take the full reload — every message lands from the disk.
      if ((plan.announcedUsers?.length ?? 0) > 1) return undefined;
      return { assistant, user: plan.announcedUser ?? null, dropId: plan.dropId ?? null };
    };

    /**
     * Commit a pass that did not finish, and SPEND the batch.
     *
     * One helper for the two ways a pass ends badly (stopped, failed) because
     * they want the identical three things — the same composition, the same
     * version guard, the same consume decision — and two derivations of that
     * drift in exactly the field nobody is looking at.
     *
     * `[...plan.keep, assistant]` is the SAME composition the success path
     * uses, and is right for all four shapes for the same reason: `keep` is by
     * construction everything in FRONT of this pass's reply.
     *   send      stored + the user message  → reply appended (empty if the
     *                                          post never got through)
     *   rerun     stored MINUS the target    → reply takes its place
     *   continue  everything before target   → `base` IS the target, so the
     *                                          half-written reply extends in
     *                                          place, keeping its id
     *   handoff   + the handing-over reply   → appended after it
     *
     * `null` for the handoff argument: neither a stop nor a failure handed over
     * to anybody, so the chain ends here and the tab may patch rather than
     * re-download.
     */
    const commitUnfinished = async (
      assistant: Record<string, unknown>,
      outcome: { stage: 'stopped' | 'post' | 'stream'; reason: string },
    ): Promise<RunTurnResult> => {
      // Unconditional here: this helper IS the end of the chain (see the
      // `null` handoff argument above), so there is no later pass that could
      // still deliver a queued interjection. A stopped turn is also the case
      // most likely to have one — the tool boundary it would have ridden on
      // never came.
      assistant = withUndelivered(assistant);
      const r = await saveMessages([...plan.keep, assistant], publishableSave(assistant, null));
      if (!r.ok) {
        return {
          ok: false, stage: 'save',
          reason: r.conflict
            // `rebaseRefusal` names WHICH of the three refusals this was; the
            // literal is the fallback for a conflict reported before the rebase
            // ran at all.
            ? `${SAVE_REFUSED_PREFIX}${rebaseRefusal ?? 'the conversation changed on disk while this turn ran'}`
            : `save failed: ${String(r.error || 'unknown')}`,
          consumedIds: saved ? consumedIds : [],
        };
      }
      return { ok: false, stage: outcome.stage, reason: outcome.reason, consumedIds };
    };

    if (!pass.ok) {
      if (!pass.stopped && plan.continueEndToken) {
        // A failed continuation is not a failed vessel switch.
        return commitUnfinished(pass.assistant, { stage: pass.stage, reason: pass.reason });
      }
      if (pass.stopped) {
        // The person pressed Stop: COMMIT THE PARTIAL and report 'stopped', so
        // the tick route CONSUMES the batch instead of abandoning it.
        // Abandoning would leave the items for the auto-trigger to re-fire —
        // the generation just stopped would start over, which looks exactly
        // like "Stop does nothing" (MEASURED 2026-10-29).
        //
        // ⚠ CORRECTION of this file's own earlier comment. Until 2026-10-30
        // this branch wrote `plan.history` — the turn WITHOUT a reply — and
        // justified it by claiming "the browser Stop drops its own partial".
        // That claim was false and I never checked it. ChatArea:4221 says the
        // opposite in its own words: "Commit whatever the turn accumulated —
        // partial text, tool calls, cache usage — even when the partner
        // stopped it (AbortError), so billing and the 🔧 tool report are saved
        // to the log instead of lost." MEASURED by Lizard-kun as three
        // separate symptoms (send / rerun / change_model), which were one bug.
        //
        return commitUnfinished(pass.assistant, {
          stage: 'stopped',
          reason: 'stopped by request',
        });
      }

      // A HANDOFF pass failed with nothing to show: no credit, a dead key, the
      // provider down. The vessel that asked for the switch is owed that news
      // in its own voice — "report, do not stop". A failure that only reaches
      // the human leaves the being believing it moved somewhere it never
      // arrived.
      //
      // `!pass.sawOutput` is load-bearing (the browser says so too): a vessel
      // that streamed text and THEN died did receive the handoff and did read
      // the note, so "it could not answer" would be a lie — and re-posting
      // would discard that text along with its billing.
      //
      // ⚠ 2026-12-01: `sawOutput` alone was the wrong question. It is true only
      // for visible TEXT. A handoff pass on Argon read files, baked two songs
      // and listened to them (thought + tool calls, no text yet), then its next
      // request died with a 400. That pass was treated as "produced nothing":
      // dropped unsaved, and replaced by a failure report on the previous
      // vessel — which, reading an unchanged history, did the same work again
      // and died the same way. Both passes vanished from the log. A pass that
      // called tools or thought DID arrive; it is kept, below.
      const didWork = passDidWork(pass.assistant, pass.sawOutput);
      if (saved && plan.vessel && !didWork && !reportedFailure) {
        reportedFailure = true;
        plan = {
          // Unchanged: the failed vessel produced nothing, so there is nothing
          // new for the original vessel to read except the report itself.
          history: plan.history,
          keep: plan.keep,
          base: assistantShell(deps.newId(), deps.nowMs()),
          seed: { continuedSeed: '', continuedThought: '', continuedBlocks: [] },
          continueFromMessageId: null,
          // `null` means literally "the being's saved vessel" here. The browser
          // needs an explicit forceSavedVessel flag because it has a React
          // handoffOverride to overrule; a runner holds no such state.
          vessel: prevVessel,
          handoffFailed: {
            family: plan.vessel.family,
            specificModel: plan.vessel.specificModel,
            label: plan.vessel.label || plan.vessel.specificModel,
            error: pass.reason,
          },
          // The human's copy of the same news. Without this the dead vessel's
          // error leaves no trace a reader can check.
          carryNotices: [describeProviderError(pass.reason)],
        };
        // Deliberately NOT incrementing depth: the hop that failed was already
        // counted, and the cap still bounds a being that keeps reaching for a
        // vessel that is not there.
        continue;
      }

      // A later pass failed. The turn DID produce an answer, so the result is
      // still ok:true — with the failure named, because a handoff that lost
      // its destination is exactly what the operator needs to see in the log.
      if (saved) {
        // Keep what the failed pass did: its thought, its tool calls, its
        // partial text and its billing. Until 2026-12-01 this branch returned
        // without saving, so the work existed only in the watching tab and was
        // gone at the next reload. The reason goes on the notice channel (the
        // reader sees it, the model never does).
        if (didWork) {
          const prior = Array.isArray((pass.assistant as Record<string, unknown>).notices)
            ? ((pass.assistant as Record<string, unknown>).notices as unknown[])
            : [];
          const note = describeProviderError(pass.reason);
          const kept = withUndelivered({
            ...pass.assistant,
            notices: prior.includes(note) ? prior : [...prior, note],
          });
          const r = await saveMessages([...plan.keep, kept], publishableSave(kept, null));
          if (r.ok) {
            lastMessageId = String(kept.id);
            lastSavedAt = deps.nowMs();
          }
        }
        return {
          ok: true,
          messageId: lastMessageId,
          savedAt: lastSavedAt,
          describedAttachments: describedAttachments.length,
          handoffHops: depth,
          handoffError: `${pass.stage}: ${pass.reason}`,
          consumedIds,
        };
      }

      // The FIRST pass failed, not by request, and nothing is on disk yet.
      //
      // ⚠ CORRECTION, 2026-11-02 — of a comment I wrote in this file and then
      // reasoned from for days. It said:
      //
      //   "'Commit the partial' and 'let it be retried' are the two coherent
      //    answers to a failure and they exclude each other"
      //
      // Lizard-kun named the THIRD, which is the one the browser always gave:
      // commit, and let a PERSON retry. In his words: "In the pre-server
      // version the USER message stays as it is, the ASSISTANT message stays
      // empty, and 'retry' is easy to press — if the assistant message is not
      // kept, 'retry' cannot be pressed either. I expect the same behaviour on
      // the server version. So there is no 'run now' and no 'discard' here at
      // all; on a failure this just stays, and the rest is the admin's
      // judgement."
      //
      // The two answers I named excluded each other only because I had assumed
      // the retry must be AUTOMATIC. Commit-and-consume has neither failure
      // mode: no duplicate user message (the batch is spent, so no poll
      // re-composes it) and no lost text (it is in the log, where a reader can
      // see it and a tab paints it). The text the person typed is NOT in the
      // queue item alone — InputArea clears its localStorage draft on send, so
      // before this change the only copies were the queue item and an
      // optimistic bubble that a reload erases.
      //
      // This also removes the only thing that ever pushed a failed SEND into
      // the stock panel, which is why the two buttons are gone with it.
      return commitUnfinished(pass.assistant, { stage: pass.stage, reason: pass.reason });
    }

    // Saved through the one helper built above (see it for why `updatedAt` is
    // dropped), so the success save and the Stop save cannot drift apart.
    // `keep` is history for a send or a rerun, and everything BEFORE the
    // target for a continue — where `assistant` carries the target's own id,
    // so this replaces it in place instead of appending a near-duplicate.
    // Only when nothing follows. A pass that hands over is not the end of the
    // turn, and the vessel taking over may still deliver a queued interjection
    // at its own first tool call — taking the note here would report it lost
    // moments before it arrived.
    // Stay on this lease: a new wake would block itself on the minimum
    // interval, and waiting stock could displace the unfinished answer.
    const unfinished = !!token && !pass.handoff
      && (plan.keep.at(-1) as { nexus?: { purpose?: string } } | undefined)?.nexus?.purpose !== SURGERY_PURPOSE
      && replyIsUnfinished({ token, reply: pass.assistant, handoffEnded: false });
    const resume = unfinished && shouldAutoContinue({
      enabled: true, token, ok: true, unfinished, depth: continuationDepth,
    }) && !deps.wasStopped?.() && !deps.stopSignal?.aborted
      && !deps.holdAutoContinue?.({
        ...logWithoutVersion, ...markerPatch, messages: [...plan.keep, pass.assistant],
      });
    // At the cap or context hold, keep the partial intact. Do not rewrite
    // it or deliver directives from a reply that never signed off.
    const complete = !pass.handoff && !unfinished;
    let judged = pass.assistant;
    // A loop-stopped turn skips the anchor: つよ's spec is stop and tell, no
    // retry — and an anchor RETRY/DROP would be exactly that. The loop notice
    // is already on the message.
    if (complete && !pass.loopStopped) {
      const acted = await applyAnchor(pass.assistant);
      if (acted.retryText !== undefined) {
        // INTERCEPT_RETRY: REPLACE the answer, as "rerun" does. The failed
        // reply is never saved; the notice rides on the user turn it answered,
        // beside the person's words and not inside them.
        anchorRetried = true;
        const opener = plan.keep[plan.keep.length - 1] as Record<string, unknown>;
        const marked = { ...opener, anchorRetryNotice: acted.retryText } as unknown as SlimHistoryMessage;
        const nextKeep = [...plan.keep.slice(0, -1), marked];
        // SAME bubble id, and wipe it first. A watching tab paints only the
        // FIRST turn_plan's bubble, so a fresh id made the second answer stream
        // onto the end of the first (つよ, 2026-11-15: a RETRY looked like
        // "continue from here" until the final reload fixed it). The failed
        // reply is never saved, so reusing its id collides with nothing.
        const reuseId = String(pass.assistant.id || '') || deps.newId();
        deps.onRawText?.(`data: ${JSON.stringify({ type: 'anchor_reset', assistantId: reuseId })}\n\n`);
        plan = {
          ...plan,
          history: nextKeep,
          keep: nextKeep,
          base: assistantShell(reuseId, deps.nowMs()),
          seed: { continuedSeed: '', continuedThought: '', continuedBlocks: [] },
          continueFromMessageId: null,
          carryNotices: [],
          announcedUser: marked as unknown as Record<string, unknown>,
        };
        continue;
      }
      judged = acted.assistant;
    }
    // `[->name]`: decided HERE so the record is in the same single save as the
    // reply; the stocks are written only after that save succeeded (see
    // lib/beingRouteExec.ts for why in that order). Not on a handoff hop (the
    // turn is not over) and not on a reply the anchor emptied.
    let routePlan: { deliver: () => Promise<unknown> } | null = null;
    if (complete && deps.planRoutes && (log as Record<string, unknown>).beingRouteEnabled === true) {
      const text = String(judged.content ?? '');
      if (text.trim()) {
        try {
          const rp = await deps.planRoutes({ sender: being, text, lang: noticeJa ? 'ja' : 'en' });
          if (rp) {
            routePlan = rp;
            judged = { ...judged, routes: rp.records, ...(rp.notice ? { routeNotice: rp.notice } : {}) };
          }
        } catch (e) {
          console.warn('[route] planning failed; the reply is saved without routes:', e);
        }
      }
    }
    // `[->wakeup: …]`: applied HERE so its result is in the same single save
    // as the reply (the next turn reads it from there — slimHistory). Not on a
    // handoff hop: the turn is not over.
    if (complete && deps.selfWake) {
      const text = String(judged.content ?? '');
      if (text.trim()) {
        try {
          const notice = await deps.selfWake({ being, text, lang: noticeJa ? 'ja' : 'en' });
          if (notice) judged = { ...judged, wakeNotice: notice };
        } catch (e) {
          console.warn('[wake] the wake line could not be applied; the reply is saved without it:', e);
        }
      }
    }
    const finalAssistant = pass.handoff || resume ? judged : withUndelivered(judged);
    const result = await saveMessages(
      [...plan.keep, finalAssistant],
      resume ? undefined : publishableSave(finalAssistant, pass.handoff),
    );
    if (!result.ok) {
      return {
        ok: false, stage: 'save',
        reason: result.conflict
          ? `${SAVE_REFUSED_PREFIX}${rebaseRefusal ?? 'the conversation changed on disk while this turn ran'}`
          : `save failed: ${String(result.error || 'unknown')}`,
        // A handoff pass that cannot save has still spent the first pass's
        // answer, which IS on disk — so the batch stays consumed.
        consumedIds: saved ? consumedIds : [],
      };
    }
    saved = true;
    endedWith = finalAssistant;
    // ⚠ A reading-aloud step used to sit HERE, between the save and the
    // `[->name]` delivery below, and it was AWAITED (see the `speakReply` note
    // in the deps). Removed with the feature on 2026-12-14. Two consequences
    // worth knowing, because both were deliberate properties of the old code:
    //   · a turn no longer waits for audio, so an engine that never answers
    //     can no longer keep the lease and leave the reply unfinished;
    //   · `[->name]` now goes out as soon as the reply is saved, instead of
    //     after the last spoken phrase. The receiving being could in principle
    //     start answering a sentence a tab is still reading aloud — nobody in
    //     this house has the server voice to collide with any more, and tab
    //     playback never blocked this path even when the feature existed.
    if (routePlan) { try { await routePlan.deliver(); } catch { /* deliver never throws; belt and braces */ } }
    lastMessageId = String(pass.assistant.id);
    lastSavedAt = deps.nowMs();
    if (resume) {
      continuationDepth++;
      plan = {
        history: [...plan.keep, finalAssistant as unknown as SlimHistoryMessage],
        keep: plan.keep, base: finalAssistant, seed: continuationSeed(finalAssistant),
        continueFromMessageId: lastMessageId, continueEndToken: token,
        vessel: plan.vessel, carryNotices: [],
      };
      continue;
    }

    const handoff = pass.handoff;
    if (!handoff) break;

    // Chain guard: a fresh vessel can call change_model on its very first
    // turn, and two vessels that each prefer the other would ping-pong
    // forever, spending real money per hop. After the cap the switch simply
    // stops being followed — and because a queued turn always starts on the
    // saved default, nothing carries into the next turn either (the browser
    // keeps an override in React state here; a runner has no between-turn
    // state at all, which is the same end state by a shorter road).
    if (depth >= MAX_HANDOFF_CHAIN) {
      handoffNote = `handoff chain capped at ${MAX_HANDOFF_CHAIN}`;
      break;
    }
    depth += 1;

    // The next pass sees everything up to and including the message that
    // handed over, and writes a NEW assistant message after it.
    //
    // The browser needs a replace-or-append decision here (ChatArea:4284:
    // a continue's `history` already contains the target, so a blind append
    // puts one id in the array twice — MEASURED in 先輩_64). This composition
    // cannot produce that: `keep` is by construction everything in front of
    // the reply, so `[...keep, assistant]` contains each id exactly once for
    // all three shapes.
    const nextHistory = [...plan.keep, pass.assistant as unknown as SlimHistoryMessage];
    prevVessel = plan.vessel;
    plan = {
      history: nextHistory,
      keep: nextHistory,
      // A handoff changes the vessel, not the being: the name carries across.
      base: assistantShell(deps.newId(), deps.nowMs()),
      seed: { continuedSeed: '', continuedThought: '', continuedBlocks: [] },
      continueFromMessageId: null,
      vessel: {
        family: handoff.family,
        specificModel: handoff.specificModel,
        thinking: handoff.thinking,
        label: handoff.label,
      },
      handoffFrom: {
        family: handoff.fromFamily,
        specificModel: handoff.fromSpecificModel,
        label: handoff.fromLabel,
        note: handoff.note,
      },
      carryNotices: [],
    };
  }

  return {
    ok: true,
    messageId: lastMessageId,
    savedAt: lastSavedAt,
    describedAttachments: describedAttachments.length,
    handoffHops: depth,
    ...(handoffNote ? { handoffError: handoffNote } : {}),
    // Asked of the SAVED bytes, not of anything this function reported about
    // itself. `handoffNote` carries both endings a handoff can have that need
    // no token: the cap and a failed hop.
    ...(!audioSession && replyIsUnfinished({
      token: deps.endToken || '',
      reply: endedWith,
      handoffEnded: !!handoffNote,
    }) ? { unfinished: true as const } : {}),
    consumedIds,
  };
}
