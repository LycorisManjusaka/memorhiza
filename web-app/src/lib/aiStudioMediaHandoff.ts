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
  const head = opts.ja
    ? `[MEMORHIZA] ${subject}この経路では道具の結果が文字なので、バイトはその中に入りません。${many ? `各ページの画像 ${n} 枚を、` : 'そのファイルは、'}このメッセージに添付してあります。`
    : `[MEMORHIZA] ${subject} A tool result on this route is text, so the bytes cannot ride inside one. ${many ? `Its ${n} page images are` : 'The file is'} attached to this message instead.`;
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
