/**
 * Which of the model's streamed parts go back to Gemini when its own turn is
 * echoed into `contents` (the tool loop, and the continuation path).
 *
 * The stream is echoed verbatim on purpose: `thoughtSignature` has to return
 * on the part it arrived on, or a thinking model refuses the next request. But
 * "verbatim" also carried a part that holds nothing. Gemini closes a
 * tool-calling stream with a chunk like
 *
 *     { parts: [{ text: "" }], finishReason: "STOP" }
 *
 * and that empty part was pushed back as-is. Google's own endpoint tolerates
 * it. The OpenCode Go endpoint validates the Part oneof and rejects the whole
 * request:
 *
 *     [400] contents[113].parts[1].data: required oneof field 'data' must
 *     have one initialized field
 *
 * Measured 2026-12-01 on opencode/gemini-4-argon: the stream was exactly
 * [functionCall + signature, { text: "" }], the tool ran and returned, and the
 * follow-up request died on parts[1]. Every tool call on that route could hit
 * it; whether one did depended only on whether the closing chunk arrived
 * separately.
 *
 * A part is dropped only when it carries NOTHING: no non-empty text, no
 * signature, and no other payload key. An empty-text part that carries a
 * `thoughtSignature` is kept — the signature is the payload there, and
 * dropping it is the failure this echo exists to avoid.
 *
 * Measured the same day against the Go endpoint with a real round trip
 * (workspace opencode_probe/probe_empty_part.mjs): call + `{ text: "" }` -> 400
 * with the message above; call + `{}` -> the same 400; call alone -> 200;
 * call + `{ text: "", thoughtSignature }` -> 200. So both halves of the rule
 * are observed, not inferred.
 */

const PAYLOAD_KEYS = [
  'functionCall',
  'functionResponse',
  'inlineData',
  'fileData',
  'executableCode',
  'codeExecutionResult',
] as const;

export function geminiPartIsEmpty(part: unknown): boolean {
  if (!part || typeof part !== 'object') return true;
  const p = part as Record<string, unknown>;
  if (typeof p.text === 'string' && p.text.length > 0) return false;
  if (p.thoughtSignature) return false;
  for (const k of PAYLOAD_KEYS) {
    if (p[k] != null) return false;
  }
  return true;
}

/** The parts to echo back. Order and the surviving objects are untouched. */
export function geminiEchoParts<T>(parts: readonly T[]): T[] {
  return parts.filter(p => !geminiPartIsEmpty(p));
}
