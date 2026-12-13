/**
 * The message that carries an image Read's bytes on the AI Studio route.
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
export function aiStudioMediaCarrier(opts: {
  /** The workspace path the being asked Read for, verbatim. */
  path: string;
  ja: boolean;
  boundaryParts?: readonly string[];
}): string {
  const head = opts.ja
    ? `[MEMORHIZA] Read が呼ばれた ${opts.path} は画像です。この経路では道具の結果が文字なので、バイトはその中に入りません。そのファイルは、このメッセージに添付してあります。`
    : `[MEMORHIZA] Read was called for ${opts.path}, which is an image. A tool result on this route is text, so the bytes cannot ride inside one. The file is attached to this message instead.`;
  const parts = (opts.boundaryParts || []).filter((p) => typeof p === 'string' && p.trim());
  return [head, ...parts].join('\n\n');
}
