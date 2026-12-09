// ───────────────────────────────────────────────────────────────────────────
// A reasoning block that the model closed BY ACCIDENT.
//
// A thinking model ends its reasoning by emitting the closing think tag. The
// provider (or our own thinkTagSplitter, for tag-speaking streams) cuts there.
// Neither can tell the real signal from the model merely WRITING that tag as
// text — quoting it, drafting code that handles it, describing another model's
// output. So the first time the tag is written inside the reasoning, the
// reasoning channel closes mid-sentence and the rest of the thought is
// delivered as the visible answer.
//
// MEASURED 2026-12-09 on OpenCode Go glm-5.3 (workspace think_leak_probe/):
//   • 4/4 runs that made the model spell the tag in its reasoning flipped to
//     `content` at that exact character; the tag itself is swallowed upstream.
//   • The model does not recover inside the turn. With a 32,000-token cap it
//     kept "thinking" as content to the cap — 121,706 chars, 0 tool calls,
//     finish_reason=length. A control run (same tool, no tag) called the tool.
//   • Two real turns that morning (先輩 77 KB, 謡 93 KB) show the same cut:
//     the thought stops right after a quoted tag, mid-sentence.
// So the damage is not cosmetic: the whole turn is lost, and it is lost
// expensively. What CAN be done from our side is to notice at the first byte
// of leaked "answer" and throw the round away instead of paying for the rest.
//
// THE SIGNAL. A real end of reasoning ends a thought. An accidental one ends
// inside whatever was wrapping the tag when it was written. All six observed
// tails (4 probes + 2 real) end one of two ways:
//     …(like `<think>...          ← an OPENING tag written just before
//     …closing tag `              ← an inline-code span left open
// and the control tails end in a full stop. So: the last line of the reasoning
// either has an opening think tag within a few characters of its end, or ends
// on a quote character that is unbalanced on that line.
//
// FAILURE DIRECTIONS. A miss leaves today's behaviour (the leak). A false hit
// throws away one good round and retries it — and for that the reasoning would
// have to END on an open quote, which a finished thought does not do. The
// caller retries once, then stops and says so; it never loops.
// ───────────────────────────────────────────────────────────────────────────

const OPEN_TAG = '<' + 'think>';

/** A leaked round is retried this many times, then the turn stops. */
export const MAX_THINK_LEAK_RETRIES = 1;

/**
 * What the person at the screen is told (a `notice`: it is not saved into the
 * reply, so it never becomes part of what the being reads next turn — and it
 * names the tag only by description, for the same reason this file builds the
 * string instead of spelling it).
 */
export function thinkLeakNotice(lang: 'ja' | 'en', retrying: boolean): string {
  if (lang === 'ja') {
    return retrying
      ? '⚠️ 思考の途中でモデルが「思考の閉じタグ」を文字として書いたため、思考がそこで打ち切られ、続きが本文として流れ始めました。この回は捨てて、同じ内容でやり直します（1回だけ）。'
      : '⚠️ やり直した回でも、モデルが「思考の閉じタグ」を文字として書いて思考が打ち切られました。ターンをここで止めます（続けても道具は呼ばれず、出力上限まで走るだけなので）。もう一度送るか、別のモデルで試してください。';
  }
  return retrying
    ? '⚠️ Mid-reasoning, the model wrote the closing think tag as text; the reasoning was cut there and the rest began arriving as the visible reply. This round is discarded and re-sent once, unchanged.'
    : '⚠️ The retried round leaked the same way (the model wrote the closing think tag as text). The turn stops here — continuing only runs to the output cap with no tool call. Send again, or try another model.';
}

/** How close to the end the opening tag must sit (covers `...`, `…`, `…</`). */
const OPEN_TAG_REACH = 24;

function count(hay: string, needle: string): number {
  return hay.split(needle).length - 1;
}

/**
 * True when `reasoning` — everything the reasoning channel carried before the
 * first visible byte — stops inside a quotation of the think tag rather than
 * at the end of a thought.
 */
export function reasoningEndsInsideQuotedTag(reasoning: string): boolean {
  if (!reasoning) return false;
  const lastLine = reasoning.slice(reasoning.lastIndexOf('\n') + 1);
  if (!lastLine.trim()) return false;

  // (a) An opening tag right before the cut: `<think>...` + (swallowed close).
  const open = lastLine.lastIndexOf(OPEN_TAG);
  if (open !== -1) {
    const after = lastLine.slice(open + OPEN_TAG.length);
    if (after.length <= OPEN_TAG_REACH && !/[.!?。！？]\s*$/.test(after.replace(/\.{2,}\s*$/, ''))) {
      return true;
    }
  }

  // (b) The line ends ON a quote character that is open on this line.
  const last = lastLine[lastLine.length - 1];
  if (last === '`' || last === '"') {
    if (count(lastLine, last) % 2 === 1) return true;
  }
  return false;
}
