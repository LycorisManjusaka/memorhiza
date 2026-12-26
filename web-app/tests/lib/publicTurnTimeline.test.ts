import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finalizeTurnMessage } from '@/lib/finalizeTurnMessage';
import { publicTimelineText, rebasePublicTimeline, showsPublicTurnTimeline } from '@/lib/publicTurnTimeline';
import { applyTurnEvent } from '@/lib/turnEventReducer';
import { deps, freshAcc, freshFlags, recordingSink } from '../_helpers/turnHarness';

test('public reply is mirrored live but only words before the last tool survive in the progress panel', () => {
  for (const [family, route] of [
    ['ChatGPT', 'gpt-sol'],
    ['ChatGPT', 'codex/gpt-sol'],
    ['ChatGPT', 'opencode/go/gpt-sol'],
    ['Meta', 'muse-spark'],
    ['Meta', 'opencode/go/muse-spark'],
  ]) {
    const acc = freshAcc();
    const flags = freshFlags();
    const { sink } = recordingSink();
    const send = (data: Record<string, unknown>) => applyTurnEvent(data, acc, flags, sink, deps);
    const visible = () => publicTimelineText(acc.currentText, acc.toolCalls, true);
    send({ type: 'model_selected', family, specificModel: route });
    send({ type: 'text', content: '最初に読む。' });
    assert.equal(visible(), '最初に読む。');
    send({ type: 'tool_call', call: { name: 'Read' } });
    send({ type: 'text', content: '次に探す。' });
    send({ type: 'tool_call', call: { name: 'Grep' } });
    send({ type: 'text', content: '最後の' });
    assert.equal(visible(), '最初に読む。次に探す。最後の');
    send({ type: 'text', content: '返事。' });
    send({ type: 'tool_call', call: { name: 'partner interjection', kind: 'event' } });

    const saved = JSON.parse(JSON.stringify(finalizeTurnMessage({}, acc, {
      nowMs: 10, genStartTime: 0, tokenModel: family, autoPlay: false,
    })));
    assert.deepEqual(saved.toolCalls.map((c: { publicTextOffset: number }) => c.publicTextOffset), [6, 11, 17]);
    assert.equal(visible(), '最初に読む。次に探す。最後の返事。');
    assert.equal(saved.content, visible());
    assert.equal(saved.streaming, false);
    assert.equal(publicTimelineText(saved.content, saved.toolCalls, saved.streaming), '最初に読む。次に探す。');
    assert.equal(acc.currentThought, '');
    assert.equal(saved.thoughtProcess, undefined);
    assert.equal(saved.thinkingTokens, 0);
  }
});

test('no tool, or an old unpositioned tool, never duplicates a completed reply', () => {
  assert.equal(publicTimelineText('reply', [], true), 'reply');
  assert.equal(publicTimelineText('reply', [], false), '');
  assert.equal(publicTimelineText('reply', [{ kind: 'event', publicTextOffset: 5 }, {}], false), '');
  for (const family of ['Claude', 'Gemini', 'DeepSeek', 'Kimi', 'Local', '']) {
    assert.equal(showsPublicTurnTimeline(family), false);
  }
});

test('an edited, filtered or redacted reply cannot surface new text at a stale boundary', () => {
  const calls = [{ publicTextOffset: 6, result: 'unchanged' }];
  assert.equal(rebasePublicTimeline(calls, 'before', 'beforeafter'), calls);
  const changed = rebasePublicTimeline(calls, 'before', 'bewritten');
  assert.equal(publicTimelineText('bewritten', changed, false), 'be');
  assert.equal(changed[0].result, 'unchanged');
  assert.equal(publicTimelineText('replacement', rebasePublicTimeline(calls, 'before', ''), false), '');
});
