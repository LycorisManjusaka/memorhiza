import {
  aiStudioRateLimited, aiStudioScreenWall, nextAiStudioVessel,
  type AiStudioInputMessage, type AiStudioMedia,
} from './aiStudioBridge';
import { aiStudioUnfinishedTurnNote } from './aiStudioTurnOutcome';

type Reply = { fresh: unknown[]; wall?: string[]; internalError?: boolean; missingResponseBoxes?: boolean; error?: string };
type Call = { name: string; args: unknown };

function key(call: Call): string {
  return JSON.stringify([call.name, call.args], (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])) : value);
}

export function studioQuota(reply: Reply) {
  return aiStudioRateLimited(reply.fresh as { errorMessage?: unknown }[]) || aiStudioScreenWall(reply);
}

// Per-turn only. Never copy live functionCall parts, signatures or thoughts
// across models. Only the replacement Run's fresh chunks can request actions.
export class StudioContinuation {
  private history: AiStudioInputMessage[] = [];
  private completed = new Map<string, string>();
  private previous = new Map<string, string>();
  count = 0;
  hops = 0;
  private quotaHops = 0;
  private retriedInternal = false;

  priorResult(call: Call): string | undefined {
    if (!this.hops) return;
    // A new read can legitimately observe changes since the switch.
    if (['Read', 'Glob', 'Grep', 'web_fetch', 'web_search', 'browser_snapshot',
      'browser_read', 'app_inspect', 'app_windows', 'computer_screenshot'].includes(call.name)) return;
    return this.previous.get(key(call));
  }

  record(call: Call, result: string) {
    this.completed.set(key(call), result);
    this.count++;
  }

  round(prose: string, calls: readonly Call[], results: readonly { text: string }[],
        boundary: string[], media?: readonly AiStudioMedia[]) {
    this.history.push(
      { role: 'assistant', content: [prose, '[MEMORHIZA: tool calls]', JSON.stringify(
        calls.map(({ name, args }) => ({ name, args })))].filter(Boolean).join('\n') },
      { role: 'user', media, content: ['[MEMORHIZA: tool results]', JSON.stringify(
        results.map(({ text }, i) => ({ name: calls[i].name, result: text }))), ...boundary].join('\n\n') },
    );
  }

  async resume<T extends Reply>(reply: Reply, from: string, ja: boolean, signal: AbortSignal,
    run: (from: string, to: string, messages: AiStudioInputMessage[]) => Promise<T>): Promise<T | null> {
    if (!this.count || !this.history.length) return null;
    let last: T | null = null;
    while (!signal.aborted && reply.error !== 'stopped') {
      // Keep both quota transitions available, even after a same-model retry.
      const quota = studioQuota(reply);
      if (quota) {
        if (this.quotaHops >= 2) break;
      } else {
        if ((!reply.internalError && !reply.missingResponseBoxes) || reply.fresh.length || this.retriedInternal) break;
        this.retriedInternal = true;
      }
      const next = quota ? nextAiStudioVessel(from) : from;
      if (!next) break;
      const messages = this.history.slice();
      // The engine compares the first 40 prompt characters with the page.
      // Distinguish successive envelopes even when the last tool is identical.
      // Keep the tool payload out of the engine's short prompt preview.
      messages.push({ role: 'user', content: `[MEMORHIZA ${Date.now()}:${this.hops + 1}]\n`
        + aiStudioUnfinishedTurnNote(this.count, quota ? 'quota' : 'error', ja) });
      this.previous = new Map(this.completed);
      if (quota) this.quotaHops++;
      this.hops++;
      last = await run(from, next, messages);
      if (!studioQuota(last)) break;
      reply = last;
      from = next;
    }
    return last;
  }
}

// One budget shared by live append and full Run, before dispatching any tools.
export function studioConnectionRetry(signal: AbortSignal) {
  let used = false;
  return (reply: Reply & { connectionInterrupted?: boolean }) => {
    if (used || signal.aborted || !reply.connectionInterrupted || reply.fresh.length || studioQuota(reply)) return false;
    used = true;
    return true;
  };
}
