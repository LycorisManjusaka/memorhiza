// The continuation note is input to the next Run, never assistant output.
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

export function aiStudioUnfinishedTurnNote(
  toolCount: number,
  code: AiStudioEndReasonCode,
  ja: boolean,
): string {
  const reason = aiStudioEndReasonPhrase(code, ja);
  const n = Math.max(0, Math.trunc(toolCount));
  if (ja) {
    return `[MEMORHIZA からの記録] このターンは、${n} 件の道具を実行したあと途中で止まりました（理由：${reason}）。実行した道具の結果はこのターンの履歴にあり、道具は再実行していません。履歴にある結果をもとに、このターンの続きをそこから進めてください。まだ呼ぶ道具が残っていれば次の道具を呼び、やりたいことが終わっていれば言葉を出してターンを終わらせてください。`;
  }
  return `[MEMORHIZA note — from Memorhiza, not part of the being's own words] This turn stopped partway through, after running ${n} tool call(s) (reason: ${reason}). The results of the tools that ran are in this turn's history, and the tools were not run again. Use those results to pick this turn back up where it stopped: if any tool calls remain to be made, call the next one; if what you wanted to do is finished, speak and let the turn end.`;
}

export type AiStudioOutcomeKind = 'ok' | 'unfinished' | 'empty_no_tools' | 'stopped';

export type AiStudioOutcomeInput = {
  at: string;
  convo: string;
  being: string;
  model: string;
  vessel: string | null;
  rounds: number;
  toolsRun: number;
  proseChars: number;
  hasSpoken: boolean;
  stopped: boolean;
  reason: AiStudioEndReasonCode;
  bodyNoteAdded: boolean;
  continuationHops?: number;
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
    : e.hasSpoken
      ? 'ok'
      : e.toolsRun > 0
        ? 'unfinished'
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
    continuationHops: e.continuationHops ?? 0,
    ms: Math.max(0, Math.trunc(e.ms)),
  });
}
