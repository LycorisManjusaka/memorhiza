// How an AI Studio turn ENDED when its last report did not arrive — pure layer.
//
// Background (measured 2026-12-26 on another house's logs and screenshots,
// read with the owner's consent):
//
// A turn on this route can run tools to completion (5 of 5 results recorded in
// `toolCalls`) and then finish with `content: ''`. What happens:
//
//   1. After tools ran, handing the results back to AI Studio can hit the
//      model's daily quota on the page. Our rule never re-runs tools (a `Write`
//      would be written twice), so the turn stops there. That decision is
//      deliberate and stays.
//   2. The reason was put ONLY in `notices` (the amber diagnostics strip),
//      which by design (`MessageBubble.tsx`, `slimHistory.ts`) stays out of
//      the reply text AND out of the next turn's history. So:
//        - an empty bubble looked to a reader like "nothing came back", and
//        - on the NEXT turn the model saw its own tool calls and results with
//          no explanation of why no report followed them.
//
// つよ / トカゲくん's decision (2026-12-26): ship 案A first — do NOT re-run
// tools and do NOT switch vessels to redo the turn; leave an explicit written
// statement that the tools ran, their results are in history, and only the
// final report is missing, so a reader or the next turn can continue from the
// recorded results. If 案A is not enough, 案B (writing only the report from the
// recorded history on another vessel, without tool re-execution) comes after.
//
// To make "did 案A hold?" answerable without reading message bodies, one
// content-free line per turn goes to `local_data/ai_studio_outcomes.log`.
// (`local_data` syncs to Drive, so NO prompts, NO replies, NO tool outputs, NO
// account names — timings, counts, and a short reason code only.)

export type AiStudioEndReasonCode = 'quota' | 'pending' | 'blank' | 'error' | 'none';

/**
 * Which reason code this turn ended with — pure so behaviour is testable
 * without reading `route.ts` text. Priority: partner's Stop first (never
 * labelled a failure), then quota wall, then pending function-response boxes,
 * then an empty page ending, then error.
 */
export function aiStudioEndReasonCodeOf(opts: {
  stopped: boolean;
  quotaHit: boolean;
  blank: boolean;
  pendingCalls: number;
  hasSaidOrError: boolean;
}): AiStudioEndReasonCode {
  if (opts.stopped) return 'none';
  if (opts.quotaHit) return 'quota';
  if (opts.blank && opts.pendingCalls > 0) return 'pending';
  if (opts.blank) return 'blank';
  if (opts.hasSaidOrError) return 'error';
  return 'none';
}

/**
 * Whether to append 案A's body note to this turn's message text.
 * True ONLY when tools actually ran, no final report arrived, and the partner
 * did not press Stop. Never fires on a real report, never re-runs tools.
 */
export function aiStudioShouldLeaveMissingReportNote(opts: {
  toolCount: number;
  hasFinalReport: boolean;
  stopped: boolean;
}): boolean {
  return opts.toolCount > 0 && !opts.hasFinalReport && !opts.stopped;
}

/**
 * Short clause giving the reason, WITHOUT terminal punctuation (the caller's
 * sentence supplies `ため` / `, so ...` or `.`). Never carries screen scrapings,
 * command text or paths (those stay in the amber `notices`).
 */
export function aiStudioEndReasonPhrase(code: AiStudioEndReasonCode, ja: boolean): string {
  switch (code) {
    case 'quota':
      return ja
        ? 'AI Studio でこの器の1日分の利用枠に達した'
        : 'this model\'s daily quota on AI Studio was reached';
    case 'pending':
      return ja
        ? '向こう側の保存が止まり、道具の結果をページへ返しきれなかった'
        : 'the save on AI Studio stopped before the tool results could be handed back';
    case 'blank':
      return ja
        ? 'AI Studio のページが空のまま応答を終えた'
        : "AI Studio's page ended its response empty";
    case 'error':
      return ja
        ? 'AI Studio 側からエラーで応答が返らなかった'
        : 'AI Studio returned an error instead of an answer';
    default:
      return ja
        ? 'AI Studio からの応答がここで終わった'
        : "AI Studio's response ended here";
  }
}

/**
 * The body statement left on a turn whose final report never got written after
 * tools ran (案A).
 *
 * Self-labelled as Memorhiza's record in the first words so neither a reader
 * nor the next turn mistakes it for something the entity itself composed. Put
 * in `content` ONLY when `answer.visibleText` is empty (never appended onto a
 * real report that already arrived), and never on a turn the partner stopped.
 */
export function aiStudioMissingReportNote(
  toolCount: number,
  code: AiStudioEndReasonCode,
  ja: boolean,
): string {
  const reason = aiStudioEndReasonPhrase(code, ja);
  const n = Math.max(0, Math.trunc(toolCount));
  if (ja) {
    return `[MEMORHIZA からの記録] このターンで実行した道具 ${n} 件はすべて実行済みで、その結果はこのターンの履歴に残っています。理由は、${reason}ことです。道具は再実行していませんので、履歴にある結果を使って、続きの報告だけを書いてください。`;
  }
  return `[MEMORHIZA record — system note, not report text] The ${n} tool call(s) in this turn already ran and their results are in this turn's recorded history, but the final report has not been written yet because ${reason}. No tool was re-run here. Write the final report from the recorded results without calling those tools again.`;
}

export type AiStudioOutcomeKind = 'ok' | 'missing_report' | 'empty_no_tools' | 'stopped';

export type AiStudioOutcomeInput = {
  at: string;
  convo: string;
  being: string;
  model: string;
  vessel: string | null;
  rounds: number;
  toolsRun: number;
  proseChars: number;
  hasFinalReport: boolean;
  stopped: boolean;
  reason: AiStudioEndReasonCode;
  bodyNoteAdded: boolean;
  ms: number;
};

/**
 * One JSON line for `ai_studio_outcomes.log`. Fields are PICKED explicitly
 * (never spread from `e`) so extra properties on a caller object cannot write
 * message bodies or prompts into a Drive-synced log.
 */
export function formatAiStudioOutcomeLine(e: AiStudioOutcomeInput): string {
  const outcome: AiStudioOutcomeKind = e.stopped
    ? 'stopped'
    : e.hasFinalReport
      ? 'ok'
      : e.toolsRun > 0
        ? 'missing_report'
        : 'empty_no_tools';
  return JSON.stringify({
    at: String(e.at).slice(0, 30),
    convo: String(e.convo || '').slice(0, 40),
    being: String(e.being || '').slice(0, 40),
    model: String(e.model || '').slice(0, 60),
    vessel: e.vessel == null ? null : String(e.vessel).slice(0, 40),
    outcome,
    reason: e.reason,
    rounds: Math.max(0, Math.trunc(e.rounds)),
    toolsRun: Math.max(0, Math.trunc(e.toolsRun)),
    proseChars: Math.max(0, Math.trunc(e.proseChars)),
    stopped: Boolean(e.stopped),
    bodyNoteAdded: Boolean(e.bodyNoteAdded),
    ms: Math.max(0, Math.trunc(e.ms)),
  });
}
