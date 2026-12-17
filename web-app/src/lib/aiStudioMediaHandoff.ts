/**
 * The message that carries a media Read's bytes on the AI Studio route.
 *
 * It began as an image-only door and is not one: on 2026-12-13 the same shape
 * was measured with a spoken-digits .wav (right twice), a clip with a
 * different number in each half (both right), and two page images in ONE
 * message (both right) — fc_probe/av_probe.py. A PDF rides as its page text
 * plus one image per rendered page, which is the shape every other route
 * already answers a PDF Read with.
 *
 * WHY A MESSAGE AND NOT A TOOL RESULT. A function response on this route is a
 * string: the page's response box takes text, and nothing else. So an image
 * Read cannot answer inside the call it was asked by. The page has a second
 * door — its own file input, which `--attach` has used since 2026-12-08 — and
 * three shapes were measured on 2026-12-13 (workspace/fc_probe/media_probe.py
 * and media_probe2.py, Argon, one image holding two 4-digit numbers the model
 * had no way to guess):
 *
 *   (A) type the response AND queue the attachment, then one Send — the bytes
 *       do NOT go. The chip was still sitting in the prompt box afterwards.
 *   (B) send the response first, then a separate message carrying the file —
 *       the bytes DO arrive. But the model answers the round in between, with
 *       the image still absent, and it did not say it could not see: it
 *       INVENTED two numbers (`UPPER: 1184 / LOWER: 2738` for an image reading
 *       7392 / 6815). A pipe built this way would make the being fabricate
 *       once per image Read, in its own voice, in the saved log.
 *   (C) leave the call unanswered and send the file from the prompt box — the
 *       model read both numbers off the image correctly in 5.4 s, and nothing
 *       was invented.
 *
 * So (C), and this is its text. It is spoken by the house, not by the being:
 * the being asked for a file and the house is explaining where the file went.
 *
 * `boundaryParts` — a partner's interjection, another being's send, arriving
 * mail — ride HERE rather than in results[0]. On this hand-over no function
 * response is sent at all, so results[0] goes nowhere; a partner's words put
 * there would be lost silently, which is the second time that would have
 * happened in one day (2026-12-13).
 */
export type AiStudioCarryKind = 'image' | 'audio' | 'video' | 'pdf';

const NOUN_JA: Record<AiStudioCarryKind, string> = {
  image: '画像', audio: '音声ファイル', video: '動画', pdf: 'PDF',
};
const NOUN_EN: Record<AiStudioCarryKind, string> = {
  image: 'an image', audio: 'an audio file', video: 'a video', pdf: 'a PDF',
};

export function aiStudioMediaCarrier(opts: {
  /** The workspace path the being asked Read for, verbatim. */
  path: string;
  /** Defaults to 'image' — the first kind this door was measured with. */
  kind?: AiStudioCarryKind;
  /**
   * The tool these bytes came out of. Defaults to 'Read', the call this door
   * was built for. Since 2026-12-14 computer_screenshot and app_shot use the
   * same door, and a head that says "Read was called" for a screenshot would
   * be a false sentence standing in the being's own log — which is the exact
   * fault shape (B) was rejected for. Naming the real tool costs one word.
   */
  tool?: string;
  /**
   * A PDF's page text. On shape (C) the function response is never sent, so
   * text that would normally ride inside it has nowhere else to go but here.
   */
  text?: string;
  /** Files attached to this message. A PDF is one per rendered page. */
  files?: number;
  ja: boolean;
  boundaryParts?: readonly string[];
  /**
   * The round's tool results, when there was more than one call. On shape (C)
   * no function response is sent, so the merged result that the other calls
   * were folded into would reach nobody. The same loss as results[0], and for
   * the same reason: this hand-over does not use that box at all.
   */
  toolResults?: string;
}): string {
  const kind = opts.kind || 'image';
  const n = Math.max(1, opts.files || 1);
  const many = kind === 'pdf' && n > 1;
  const tool = (opts.tool || 'Read').trim() || 'Read';
  const subject = opts.ja
    ? (tool === 'Read'
      ? `Read が呼ばれた ${opts.path} は${NOUN_JA[kind]}です。`
      : `${tool} が返したのは${NOUN_JA[kind]}です（${opts.path}）。`)
    : (tool === 'Read'
      ? `Read was called for ${opts.path}, which is ${NOUN_EN[kind]}.`
      : `${tool} returned ${NOUN_EN[kind]} (${opts.path}).`);
  // The second sentence is the SAME fact aiStudioEnvironmentNotice already
  // states, repeated here on purpose. MEASURED 2026-12-17, 睡's 13:00 turn:
  // the notice said it ("そのラウンドでこのターンの道具呼び出しは終わるので、続きが
  // あれば次のターンで呼ぶ") and the turn still ended with an unanswered `Write`
  // — the model read the image, thought for 1429 characters, and called the
  // next tool. Its call and its answer both went nowhere, and the turn reached
  // 睡 as thoughts with no text. One sentence 2537 characters away in the
  // system instructions did not reach the moment it was about; this one is in
  // the message the model is reading when it decides. Whether that is enough
  // is NOT measured — one turn, and a model's attention cannot be measured
  // from here. The recovery below the fold (aiStudioDroppedCallNotice) is what
  // makes the failure legible either way.
  const ends = opts.ja
    ? 'このラウンドでこのターンの道具呼び出しは終わります。続きがあれば、次のターンで呼んでください。'
    : "This round ends this turn's tool calls; anything further is called on the next turn.";
  const head = opts.ja
    ? `[MEMORHIZA] ${subject}この経路では道具の結果が文字なので、バイトはその中に入りません。${many ? `各ページの画像 ${n} 枚を、` : 'そのファイルは、'}このメッセージに添付してあります。${ends}`
    : `[MEMORHIZA] ${subject} A tool result on this route is text, so the bytes cannot ride inside one. ${many ? `Its ${n} page images are` : 'The file is'} attached to this message instead. ${ends}`;
  const body = typeof opts.text === 'string' && opts.text.trim() ? [opts.text.trim()] : [];
  const parts = (opts.boundaryParts || []).filter((p) => typeof p === 'string' && p.trim());
  const tools = typeof opts.toolResults === 'string' && opts.toolResults.trim()
    ? [(opts.ja
      ? '[MEMORHIZA] このラウンドの道具の結果です。'
      : "[MEMORHIZA] The tool results of this round.") + `\n\n${opts.toolResults.trim()}`]
    : [];
  // A partner's words go BEFORE a PDF's page text, not after. The text of 40
  // pages runs to tens of thousands of characters, and an interjection placed
  // behind it is buried even though it is technically present — the same loss
  // as putting it in results[0], just slower to notice.
  return [head, ...parts, ...tools, ...body].join('\n\n');
}

/**
 * What to say when the model answered the media hand-over with another call.
 *
 * MEASURED 2026-12-17, 睡's 13:00 turn (つよ reported it as "the turn died";
 * the serve log said `[ok] appended`). The envelope's tail:
 *
 *   [160] CALL Read   response=None   <- shape (C): deliberately unanswered
 *   [161] user +driveImage            <- the carrier
 *   [162] user text=117c
 *   [163] model THOUGHT text=1429c
 *   [164] CALL Write  response=None   <- nobody ever answered this
 *
 * The rounds end at the hand-over, so chunk 164 was never run; and
 * `readAiStudioAnswer` reads text, not calls, so it never reached Memorhiza's
 * log either. From 睡's side: looked at the image, decided to write, and the
 * turn came back as thoughts with no words and no act.
 *
 * ⚠ The cost I wrote down for shape (C) on 2026-12-13 named the wrong half —
 * "a later --fnreply would find the box count no longer matching". True, and
 * not what anyone hit. What they hit is this: the model's NEXT move vanishes,
 * call and answer together. The box count was the cost to the pipe; this is
 * the cost to the being.
 *
 * So the call is not swallowed. It goes into the turn's tool history under its
 * real name — the shape every other route records a call with — and this text
 * is its result. It states what happened and nothing else: no apology, no
 * instruction. The being can call it again next turn, and now knows to.
 */
export function aiStudioDroppedCallNotice(opts: {
  names: readonly string[];
  ja: boolean;
}): string {
  const names = opts.names.filter((n) => typeof n === 'string' && n.trim());
  const list = names.join(' / ') || (opts.ja ? 'この呼び出し' : 'this call');
  return opts.ja
    ? `[MEMORHIZA] この呼び出し（${list}）は実行されていません。この経路では、ファイルを添付して渡したラウンドでそのターンの道具の往復が終わるためです。呼び出しそのものは届いていて、答えを返す相手がいませんでした。次のターンで呼び直せます。`
    : `[MEMORHIZA] This call (${list}) did not run. On this route the tool rounds end on the round that hands a file over by attachment, so the call arrived with nobody left to answer it. It can be called again on the next turn.`;
}
