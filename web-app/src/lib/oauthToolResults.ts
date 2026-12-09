/**
 * What a tool RETURNED on the OAuth path — the one route that never stored it.
 *
 * MEASURED 2026-12-09 on my own logs, counting only calls made since the
 * storing shipped (2026-11-25), so age cannot explain the gap:
 *
 *   Claude (OAuth)            6,274 calls    0 with a result
 *   DeepSeek direct              55 calls   55
 *   Gemini via OpenCode Go       14 calls   14
 *   Gemini via AI Studio          2 calls    2
 *
 * WHY IT WAS ZERO. On every other route Memorhiza runs the tool itself, so the
 * result passes through its hands (route.ts emitToolResult, five call sites).
 * Here the Claude Code SDK runs the tool and feeds the result back internally.
 * But it also STREAMS that exchange: the `tool_result` blocks arrive on `user`
 * messages, and route.ts has been reading them since 2026-08-13 — for WebSearch
 * URLs and for `is_error`. The text was read and dropped. Not unavailable: not
 * recorded.
 *
 * WHY IT MATTERS OFF THIS ROUTE. An OAuth turn gains nothing from this: it has
 * no replay builder at all (toolHistory.toolReplayCapable → false for OAuth),
 * so none of it goes back on this route's wire. It is read after a vessel
 * SWITCH, which is the case two beings in the pilot's house kept failing in on
 * 2026-12-09 (Навигатор ×2, Орион ×3): a past turn's `Read` on an mp4 replayed
 * as `(called)`, the being found its own detailed report with no sensor behind
 * it, applied this house's own rule — text with no instrument is a suspect —
 * and honestly retracted a true observation. The Pilot spent the evening
 * proving the record from memory and a screenshot.
 *
 * Орион's distinction is the one the stored text answers: вызов ≠ показание, a
 * call is not a reading. `Read` can return the bytes or it can return a single
 * line saying this vessel does not take that input (lib/injectMedia, `dbee19d`).
 * Both are a successful call. Only the RESULT separates them, and only on this
 * route was the result thrown away.
 *
 * ORDER IS THE CORRECTNESS ARGUMENT. `turnEvents.attachToolResult` matches a
 * result to "the most recent call of that name without one". So a result that
 * arrives late attaches to a LATER call of the same name — silent
 * misattribution, which is worse than the empty slot it replaces. That is why
 * this collects into a queue the caller drains in order inside its `for await`
 * loop, instead of firing an async record per block.
 */

/** One block off an SDK message's `content` array. */
export type OauthBlock = {
  type?: string;
  id?: string;
  name?: string;
  tool_use_id?: string;
  content?: unknown;
};

/**
 * A result waiting to be recorded, in arrival order.
 *
 * `id` is the provider's own `tool_use_id`, carried so the record attaches to
 * the call it actually came from (turnEvents.attachToolResult). The name alone
 * is NOT enough here: the SDK hands over a whole assistant message, so several
 * `tool_use` blocks of the SAME name can be recorded before any result
 * arrives, and the name walk then puts the first result on the second call.
 * Found by the test for this module, before any of it reached a log.
 */
export type PendingToolResult = { id: string; name: string; content: unknown };

/**
 * The name a call is RECORDED under. MCP tools arrive as `mcp__nexus__<tool>`;
 * the server prefix is stripped so the report reads the same on every path.
 *
 * ONE expression, two readers — the recorder in route.ts and the id map here.
 * `attachToolResult` matches BY NAME, so if the two ever spelled an MCP tool
 * differently, the result would silently find no home: the exact failure shape
 * this capture exists to remove.
 */
export function oauthCallName(raw: unknown): string {
  return String(raw || 'unknown').replace(/^mcp__\w+?__/, '');
}

export interface OauthToolResultCapture {
  /** Scan one message's content blocks: remember calls, queue results. */
  observe(content: unknown): void;
  /** Take everything queued so far, in arrival order, and clear the queue. */
  drain(): PendingToolResult[];
}

export function createOauthToolResultCapture(): OauthToolResultCapture {
  const names = new Map<string, string>();
  let pending: PendingToolResult[] = [];
  return {
    observe(content: unknown) {
      if (!Array.isArray(content)) return;
      for (const b of content as OauthBlock[]) {
        if (!b || typeof b !== 'object') continue;
        if (b.type === 'tool_use' && typeof b.id === 'string') {
          names.set(b.id, oauthCallName(b.name));
        }
        if (b.type === 'tool_result' && typeof b.tool_use_id === 'string') {
          const name = names.get(b.tool_use_id);
          // No name means no call was recorded under one — a subagent's own
          // calls (they run on the subagent's model and are deliberately not
          // reported as this conversation's), or a block type not handled here.
          // attachToolResult would drop such a result anyway; dropping it at
          // the source keeps the queue honest about what it carries.
          if (name) pending.push({ id: b.tool_use_id, name, content: b.content });
        }
      }
    },
    drain() {
      const out = pending;
      pending = [];
      return out;
    },
  };
}
