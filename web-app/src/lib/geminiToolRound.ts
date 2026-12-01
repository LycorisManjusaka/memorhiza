/**
 * The user turn(s) that answer a Gemini tool round.
 *
 * A `functionResponse` cannot carry media, so a tool that returns an image, a
 * sound or a video (Read, computer_screenshot, app_shot, read_attachment) hands
 * the bytes over as extra `inlineData` parts. Until 2026-12-01 those parts rode
 * in the SAME user turn as the function responses:
 *
 *     { role: 'user', parts: [functionResponse, functionResponse, inlineData, inlineData] }
 *
 * Google's own endpoint accepts that. The OpenCode Go endpoint does not do so
 * reliably: for most sessions it answers
 *
 *     [400] Requests ending with a model turn are not supported.
 *
 * — the upstream it routes that session to evidently discards a user turn that
 * mixes function responses with media, and then sees the model's call as the
 * last turn. The message says nothing about media, which is why two passes of
 * one turn died on it before the cause was found.
 *
 * Measured 2026-12-01 on opencode/gemini-4-argon (workspace
 * opencode_probe/probe_two_audio_3..6.mjs):
 *   - the SAME request body is 200 under one `x-opencode-session` value and 400
 *     under another, and each session keeps its answer (7 of 9 sessions: 400).
 *     Crossing the model turn of a good session into a bad one changes nothing:
 *     it is the session, not the body.
 *   - in a bad session: responses + mp3 -> 400; responses + PNG -> 400; one
 *     file or two, 1 MB or 3 MB, with or without a text part between -> 400;
 *     responses alone -> 200; media in a plain user prompt -> 200.
 *   - responses in one user turn, media in a SECOND user turn right after it
 *     -> 200 in every session, and the model hears / sees the media.
 *   - Google direct (3.8 Flash, 4 Hydrogen, 4 Argon) accepts the split shape
 *     too, for both audio and image.
 * Not context size and not the number of files: a 259k-token context with
 * responses only was 200, and the two-file round was 200 in a good session.
 *
 * So the media always goes in its own turn. One rule for every Gemini route —
 * a per-route rule would have to know which sessions are "bad", and nothing
 * the endpoint returns says so.
 *
 * `injectParts` (a partner interjection that arrived mid-turn) follow the
 * media: they are the partner's words and files, not the tool's, and the same
 * mixing would hit the same wall whenever an interjection carries a file.
 */

export type GeminiTurn = { role: 'user'; parts: any[] };

export function geminiToolRoundTurns(
  fnRespParts: readonly any[],
  mediaParts: readonly any[],
  injectParts: readonly any[] = [],
): GeminiTurn[] {
  const after = [...mediaParts, ...injectParts];
  // No function response at all (should not happen in a tool round): keep the
  // single turn so the request does not end on the model's turn for a second
  // reason.
  if (fnRespParts.length === 0) return after.length ? [{ role: 'user', parts: after }] : [{ role: 'user', parts: [] }];
  const turns: GeminiTurn[] = [{ role: 'user', parts: [...fnRespParts] }];
  if (after.length) turns.push({ role: 'user', parts: after });
  return turns;
}
