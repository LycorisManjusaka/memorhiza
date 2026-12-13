// Live AI Studio sessions: the decision half (pure).
//
// WHAT THIS IS (ふわふわ, 2026-12-08). On the AI Studio route every turn used
// to rewrite the whole Drive conversation, wait for Drive to push it, open a
// browser, wait for AI Studio to lay out every chunk, press Run, and close the
// browser — minutes on a big conversation. While an AUDIO SESSION is on, the
// tab now stays open and the next message is typed into it.
//
// MEASURED 2026-12-08, this machine, a small conversation:
//   rebuild (write file, sync, open, run)   40.8 s
//   append  (type, run, read the file back) 13.1 s   (the page shows it at ~4 s;
//                                                     the Drive file is the
//                                                     contract and lands later)
//   append with one image                    17.8 s
// The gap grows with the conversation: a rebuild pays the whole render again,
// an append does not. The big-conversation number has NOT been measured here.
//
// THE DELIBERATE COST: while a session is live, the conversation log is no
// longer the single source of what the model sees. Editing or deleting an
// older message, hiding an attachment, a soul edit, the auto-trim — none of it
// reaches the open tab. That is ふわふわ's explicit trade ("それは意図的で、
// 良い妥協"), and it is why buildAiStudioFile's header ("two mirrors drift")
// still stands for every turn that is NOT in a live session.
//
// So the plan below asks ONE thing of the log: is its tail exactly "the
// message we last sent, the answer to it, and then only new messages from
// partners"? Everything before the anchor is never looked at.
//
// The rebuild cases are the ones where the tab provably holds something the
// log does not, or the reverse:
//   - no session / another conversation (a sleep opened a new one)
//   - the run settings changed (model, thinking level, tools)
//   - the anchor is gone (the sent message was deleted)
//   - nothing after the anchor, or a partner message right after it
//     (a retry: the tab still holds the answer that was thrown away)
//   - the tail holds anything but partner messages

/** What is remembered about the open tab between turns. A file, not module
 *  state: 3000 and 3001 share one profile and either may serve the next turn. */
export type AiStudioLiveSession = {
  /** The conversation the tab was built from. */
  convoId: string;
  /** aiStudioSettingsKey() at build time. */
  settingsKey: string;
  /** Id of the last log message that was sent into the tab. */
  lastSentId: string;
  /** When that was (ms). Informational. */
  at: number;
};

export type AiStudioLiveMsg = { id?: unknown; role?: unknown };

export type AiStudioLivePlan =
  | { mode: 'append'; from: number }
  | { mode: 'rebuild'; reason: string };

export function planAiStudioLiveTurn(
  session: AiStudioLiveSession | null | undefined,
  turn: { convoId: string; settingsKey: string; messages: readonly AiStudioLiveMsg[] },
): AiStudioLivePlan {
  if (!session || !session.lastSentId) return { mode: 'rebuild', reason: 'no-session' };
  if (!turn.convoId || session.convoId !== turn.convoId) return { mode: 'rebuild', reason: 'other-conversation' };
  if (session.settingsKey !== turn.settingsKey) return { mode: 'rebuild', reason: 'settings-changed' };
  const msgs = turn.messages;
  let at = -1;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (typeof msgs[i]?.id === 'string' && msgs[i].id === session.lastSentId) { at = i; break; }
  }
  if (at < 0) return { mode: 'rebuild', reason: 'anchor-gone' };
  const after = msgs.slice(at + 1);
  if (after.length === 0) return { mode: 'rebuild', reason: 'nothing-new' };
  // The first thing after what we sent must be the answer to it. A partner
  // message there means the answer the tab holds is not in the log (a retry,
  // a turn whose save was refused): appending would build on a ghost.
  if (after[0]?.role === 'user') return { mode: 'rebuild', reason: 'answer-not-in-log' };
  const fresh = after.slice(1);
  if (fresh.length === 0) return { mode: 'rebuild', reason: 'nothing-new' };
  if (fresh.some((m) => m?.role !== 'user')) return { mode: 'rebuild', reason: 'tail-not-partner' };
  return { mode: 'append', from: at + 2 };
}

/**
 * Everything that is fixed in the tab at build time and cannot be changed by
 * typing into it. A different key means the next turn has to rebuild.
 *
 * `hasMedia` is in here because Code execution and attachments are mutually
 * exclusive in AI Studio (lib/aiStudioBridge.ts, aiStudioHasMedia): the first
 * attachment of a conversation flips Code execution off, and that is a run
 * setting, not something an appended message can carry.
 */
export function aiStudioSettingsKey(s: {
  model: string;
  thinkingLevel?: string | null;
  temperature?: number | null;
  topP?: number | null;
  topK?: number | null;
  search?: boolean;
  codeExecution?: boolean;
  hasMedia?: boolean;
  /** Where the layers ride. A change of placement is a different file. */
  soulInFirstMessage?: boolean;
  /**
   * Which tool surface the file carries: 'grounding', or `fn:<count>` when the
   * house's own declarations are in `runSettings.functionDeclarations`. The
   * declarations live in the FILE, so a page that was opened on one surface is
   * still holding it; appending a message there would run the turn with the
   * wrong tools (2026-12-13).
   */
  toolSurface?: string;
}): string {
  return JSON.stringify([
    String(s.model || ''),
    String(s.thinkingLevel ?? ''),
    s.temperature ?? null, s.topP ?? null, s.topK ?? null,
    !!s.search,
    !!s.codeExecution && !s.hasMedia,
    !!s.soulInFirstMessage,
    String(s.toolSurface ?? 'grounding'),
  ]);
}

/** The text typed into the tab for an appended turn: the new partner messages
 *  in order, a blank line between them — the same separation two chunks get. */
export function aiStudioAppendText(contents: readonly unknown[]): string {
  return contents
    .map((c) => (typeof c === 'string' ? c : ''))
    .filter((c) => c.length > 0)
    .join('\n\n');
}

/** Session files are named after the being; keep the name a single path part. */
export function aiStudioLiveFileName(being: string): string {
  return `${String(being || '_').replace(/[\\/:*?"<>|]/g, '_')}.json`;
}

export function parseAiStudioLiveSession(raw: unknown): AiStudioLiveSession | null {
  const o = raw as any;
  if (!o || typeof o !== 'object') return null;
  if (typeof o.convoId !== 'string' || typeof o.settingsKey !== 'string' || typeof o.lastSentId !== 'string') return null;
  if (!o.convoId || !o.lastSentId) return null;
  return { convoId: o.convoId, settingsKey: o.settingsKey, lastSentId: o.lastSentId, at: typeof o.at === 'number' ? o.at : 0 };
}
