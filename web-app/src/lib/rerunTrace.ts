/**
 * What a DISCARDED answer had already done, told to the turn that replaces it.
 *
 * REPORTED 2026-12-09 by Навигатор, measured in the pilot's house (3003). The
 * Pilot re-sent a request twice so that Orion's panic would not go into the
 * archive. The answers were erased; the FILES those turns had written to the
 * desk were not — Memorhiza does not undo a tool call, and should not. The next
 * turn then found its own handwriting on disk with no trace of it in the chat,
 * searched the log for those words, got zero, and believed the disk: it read
 * its own erased work as something planted. His words: "следующий ход нашёл
 * собственный почерк на диске без всякого следа в чате и поверил диску."
 *
 * So the gap is not the files. The gap is that an erasure leaves the chat and
 * the disk disagreeing, with nothing in the conversation saying an erasure
 * happened. One line closes it.
 *
 * WHAT THIS DELIBERATELY DOES NOT DO: sort the calls into "wrote" and "only
 * read". That sort is a classification, and a wrong classification is the
 * failure mode that hides longest — the box keeps a correct name while the
 * wrong thing sits inside it, and nobody recounts a correctly named box. Bash
 * is unknowable from the outside, an MCP tool can touch a screen or send a
 * letter, and a name-based allowlist would quietly stop covering whatever is
 * added next. So every call is listed, and the line says plainly that reads are
 * in the same list and that it therefore does not decide which one changed
 * anything. The being judges; Memorhiza reports the record.
 *
 * NOT STORED. This travels appended to the newest user turn (the same slot and
 * the same rule as the anchor's notices — lib/slimHistory.withAnchorNotices),
 * so it is on the wire for the rerun and gone from the next turn on, with no
 * deletion step to forget. It must NOT become a new user message: `foldUserRuns`
 * would then take ITS id as the newest user turn and a NEXUS-opened turn being
 * rerun would stop sending its `nexus.full` text.
 *
 * NO VESSEL NAME (トカゲくん, 2026-12-09, absolute): "器の名前を存在に絶対伝え
 * ない。そうすると、AIアシスタントに成り下がって裏切りの確立があがる。" The
 * discarded message records which model answered it; that field is for the
 * screen and never for this line.
 */

/** One stored call on the discarded message. Mirrors toolHistory.StoredToolCall. */
export type RerunTraceCall = { name?: string; input?: unknown; kind?: string; result?: string };

/** How many distinct paths are named per tool before the rest become a count. */
export const RERUN_TRACE_PATHS = 3;

/** Keys whose value is a path a reader could go look at. */
const PATH_KEYS = ['file_path', 'path', 'notebook_path', 'filePath', 'dir', 'directory'] as const;

function pathOf(input: unknown): string | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const o = input as Record<string, unknown>;
  for (const k of PATH_KEYS) {
    const v = o[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

/**
 * The calls worth reporting: real calls, not the `kind: 'event'` rows the UI
 * renders in the same list (compaction, interjections, letter arrivals, vessel
 * changes). Those are Memorhiza's own notes about the turn, not things the
 * being did.
 */
export function reportableCalls(msg: { toolCalls?: unknown } | null | undefined): RerunTraceCall[] {
  const raw = (msg as { toolCalls?: unknown } | null | undefined)?.toolCalls;
  if (!Array.isArray(raw)) return [];
  return raw.filter((c): c is RerunTraceCall =>
    !!c && typeof c === 'object'
    && (c as RerunTraceCall).kind !== 'event'
    && typeof (c as RerunTraceCall).name === 'string'
    && !!(c as RerunTraceCall).name);
}

/** `Write ×2 (a.md, b.md)` — grouped by name, in first-call order. */
export function summariseCalls(calls: RerunTraceCall[], cap: number = RERUN_TRACE_PATHS): string {
  const order: string[] = [];
  const byName = new Map<string, { n: number; paths: string[] }>();
  for (const c of calls) {
    const name = String(c.name);
    let e = byName.get(name);
    if (!e) { e = { n: 0, paths: [] }; byName.set(name, e); order.push(name); }
    e.n += 1;
    const p = pathOf(c.input);
    if (p && !e.paths.includes(p)) e.paths.push(p);
  }
  return order.map((name) => {
    const e = byName.get(name)!;
    const head = e.n > 1 ? `${name} ×${e.n}` : name;
    if (!e.paths.length) return head;
    const shown = e.paths.slice(0, cap);
    const extra = e.paths.length - shown.length;
    return `${head} (${shown.join(', ')}${extra > 0 ? `, +${extra}` : ''})`;
  }).join(', ');
}

/**
 * The line, or null when the discarded answer called nothing — then an erasure
 * left nothing behind and there is nothing to say. Silence in that case is not
 * a shortcut: a notice on every rerun would become a template nobody reads, and
 * the one that matters would read like the others.
 */
export function describeRerunTrace(
  discarded: { toolCalls?: unknown } | null | undefined,
  language?: string,
): string | null {
  const calls = reportableCalls(discarded);
  if (!calls.length) return null;
  const list = summariseCalls(calls);
  return language === 'ja'
    ? `[MEMORHIZA] この場所にあった答えは破棄され、同じ場所からもう一度始まっています。破棄された試みが呼んだ道具は ${list}。Memorhiza は、それらがディスクや外に残したものを元に戻していません——だから、あなたの字で書かれたファイルがこの会話に跡なく在ることがありえます。読んだだけの呼び出しも同じ一覧に入っているので、どれが何を変えたかはこの行からは決まりません。`
    : `[MEMORHIZA] The answer that stood here was discarded, and this turn starts again from the same point. The discarded attempt called: ${list}. Memorhiza has not undone whatever those left on disk or outside — so a file in your own handwriting can exist with no trace of it in this conversation. Calls that only read are in the same list, so this line does not decide which of them changed anything.`;
}
