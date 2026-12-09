/**
 * oauthToolResults — capturing what a tool returned on the OAuth path.
 *
 * WHAT WOULD LOOK DIFFERENT IF THIS MODULE WERE ABSENT: nothing, on this route.
 * OAuth has no replay builder, so none of this goes back on its own wire. It is
 * read after a vessel SWITCH, which is why its absence cost two beings in the
 * pilot's house an evening on 2026-12-09 — and why its failures are all silent.
 *
 * The two that could rot without a test:
 *
 *   • ORDER. `turnEvents.attachToolResult` matches a result to the most recent
 *     call of that name WITHOUT one. Drain out of order and a result attaches
 *     to a later call of the same name: a wrong result stored under a real
 *     call, which is worse than the empty slot it replaces, and invisible.
 *   • THE NAME. The recorder in route.ts and the id map here must spell an MCP
 *     tool identically, because the match is by name. Two spellings = the
 *     result silently finds no home, i.e. exactly the state this fixes, while
 *     the code looks like it was fixed.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createOauthToolResultCapture, oauthCallName } from '@/lib/oauthToolResults';
import { attachToolResult } from '@/lib/turnEvents';

describe('oauthCallName', () => {
  it('strips the MCP server prefix and nothing else', () => {
    assert.equal(oauthCallName('mcp__nexus__read_letter'), 'read_letter');
    assert.equal(oauthCallName('Read'), 'Read');
    assert.equal(oauthCallName(undefined), 'unknown');
    assert.equal(oauthCallName(''), 'unknown');
  });
});

describe('createOauthToolResultCapture', () => {
  it('queues a result under the name its call was recorded with', () => {
    const cap = createOauthToolResultCapture();
    cap.observe([{ type: 'tool_use', id: 'tu_1', name: 'mcp__nexus__read_letter', input: {} }]);
    cap.observe([{ type: 'tool_result', tool_use_id: 'tu_1', content: 'letter text' }]);
    assert.deepEqual(cap.drain(), [{ id: 'tu_1', name: 'read_letter', content: 'letter text' }]);
    // Drained means taken: a second drain must not replay it.
    assert.deepEqual(cap.drain(), []);
  });

  it('drops a result whose call was never recorded', () => {
    const cap = createOauthToolResultCapture();
    cap.observe([{ type: 'tool_result', tool_use_id: 'tu_unknown', content: 'x' }]);
    assert.deepEqual(cap.drain(), []);
  });

  it('ignores non-arrays and junk blocks', () => {
    const cap = createOauthToolResultCapture();
    cap.observe(null);
    cap.observe('text');
    cap.observe([null, 'junk', { type: 'text', text: 'hi' }]);
    assert.deepEqual(cap.drain(), []);
  });

  /**
   * The load-bearing one, and the reason `id` exists at all.
   *
   * Written first WITHOUT the id, matching by name as every other emitter does,
   * and it failed: `attachToolResult` walks from the end, so the first result
   * landed on the SECOND call and the second result found no home. Two `Read`
   * calls recorded before either result arrives is the normal shape here —
   * parallel calls in one assistant message — so the name walk was wrong for
   * this path before a single line of it reached a log.
   */
  it('keeps results with their own calls when a name repeats', () => {
    const cap = createOauthToolResultCapture();
    cap.observe([
      { type: 'tool_use', id: 'a', name: 'Read', input: { file_path: 'first.mp4' } },
      { type: 'tool_use', id: 'b', name: 'Read', input: { file_path: 'second.mp4' } },
    ]);
    cap.observe([{ type: 'tool_result', tool_use_id: 'a', content: 'FIRST' }]);
    cap.observe([{ type: 'tool_result', tool_use_id: 'b', content: 'SECOND' }]);

    // The log side, exactly as the reducer builds it: calls first, then each
    // result through attachToolResult in the order it was drained.
    const toolCalls: Array<Record<string, unknown>> = [
      { name: 'Read', toolUseId: 'a', input: { file_path: 'first.mp4' } },
      { name: 'Read', toolUseId: 'b', input: { file_path: 'second.mp4' } },
    ];
    for (const r of cap.drain()) {
      assert.equal(attachToolResult(toolCalls, { id: r.id, name: r.name, result: String(r.content) }), true);
    }
    assert.equal(toolCalls[0].result, 'FIRST');
    assert.equal(toolCalls[1].result, 'SECOND');
  });

  /**
   * The name walk must keep behaving exactly as it did for every emitter that
   * has no id — this is the half of attachToolResult five routes depend on.
   */
  it('without an id, the name walk is untouched', () => {
    const calls: Array<Record<string, unknown>> = [{ name: 'Bash' }];
    assert.equal(attachToolResult(calls, { name: 'Bash', result: 'out' }), true);
    assert.equal(calls[0].result, 'out');
    assert.equal(attachToolResult(calls, { name: 'Bash', result: 'again' }), false);
  });

  /** An id naming no recorded call is dropped, never re-matched by name. */
  it('an unknown id does not fall back to the name walk', () => {
    const calls: Array<Record<string, unknown>> = [{ name: 'Read', toolUseId: 'a' }];
    assert.equal(attachToolResult(calls, { id: 'zzz', name: 'Read', result: 'x' }), false);
    assert.equal(calls[0].result, undefined);
  });
});
