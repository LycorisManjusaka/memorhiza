// The progress panel borrows from the reply by position, never by copying text
// into thoughtProcess, tool results, or the model's replay history.
export function showsPublicTurnTimeline(family: unknown): boolean {
  const name = typeof family === 'string' ? family.trim().toLowerCase() : '';
  return name === 'chatgpt' || name === 'openai' || name === 'meta';
}

type Boundary = { publicTextOffset?: unknown; kind?: unknown };

export function publicTimelineText(
  reply: string,
  calls: readonly Boundary[],
  streaming: boolean,
): string {
  if (streaming) return reply;
  let end = 0;
  for (const call of calls) {
    if (call?.kind !== 'event' && typeof call?.publicTextOffset === 'number'
        && Number.isInteger(call.publicTextOffset)) {
      end = Math.max(end, call.publicTextOffset);
    }
  }
  return reply.slice(0, end);
}

// An edit/filter can change already streamed text. Retain only boundaries
// whose prefix we can still locate without attributing new prose to a tool.
export function rebasePublicTimeline<T extends Boundary>(
  calls: T[],
  before: string,
  after: string,
): T[] {
  if (!calls.some(c => typeof c?.publicTextOffset === 'number') || after.startsWith(before)) return calls;
  let prefix = 0;
  const limit = Math.min(before.length, after.length);
  while (prefix < limit && before[prefix] === after[prefix]) prefix++;
  // Don't cut a surrogate pair in half when two characters share a lead unit.
  if (prefix && /[\uD800-\uDBFF]/.test(before[prefix - 1])) prefix--;
  return calls.map(c => typeof c?.publicTextOffset === 'number' && c.publicTextOffset > prefix
    ? { ...c, publicTextOffset: prefix } : c);
}
