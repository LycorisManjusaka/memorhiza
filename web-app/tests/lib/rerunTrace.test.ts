/**
 * rerunTrace — telling the replacement turn what the discarded answer had done.
 *
 * WHAT WOULD LOOK DIFFERENT IF THIS MODULE WERE ABSENT (written before the
 * assertions): nothing visible. A rerun would keep erasing the answer and
 * keeping the files, and the next turn would keep finding its own handwriting
 * on disk with no trace in the chat — which is how Навигатор's house spent an
 * evening on 2026-12-09, with the Pilot proving the record by memory.
 *
 * Three of these pin decisions that could rot quietly:
 *
 *   • NO VESSEL NAME. Absolute (トカゲくん, 2026-12-09). The discarded message
 *     carries modelFamily/modelSpecific; a future edit that "helpfully" adds
 *     which vessel ran the erased turn would raise the betrayal rate, and
 *     nothing else in the suite would notice. Asserted on a message that HAS
 *     those fields, so the test can actually fail.
 *   • EVENT ROWS ARE NOT CALLS. Compaction, interjections and letter arrivals
 *     ride the same `toolCalls` array. Counting them would report Memorhiza's
 *     own notes as things the being did.
 *   • SILENCE WHEN NOTHING RAN. A notice on every rerun becomes a template
 *     nobody reads, and then the one that matters reads like the others.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { describeRerunTrace, reportableCalls, summariseCalls } from '@/lib/rerunTrace';

describe('rerunTrace', () => {
  it('says nothing when the discarded answer called nothing', () => {
    assert.equal(describeRerunTrace({ toolCalls: [] }, 'ja'), null);
    assert.equal(describeRerunTrace({}, 'ja'), null);
    assert.equal(describeRerunTrace(null, 'en'), null);
    // Event rows only: Memorhiza's own notes, not calls the being made.
    assert.equal(describeRerunTrace({
      toolCalls: [
        { name: 'automatic compaction', kind: 'event' },
        { name: 'partner interjection', kind: 'event' },
      ],
    }, 'ja'), null);
  });

  it('counts real calls and skips event rows', () => {
    const calls = reportableCalls({
      toolCalls: [
        { name: 'Write', input: { file_path: 'a.md' } },
        { name: 'automatic compaction', kind: 'event' },
        { name: 'Bash', input: { command: 'ls' } },
        { name: null },
        'junk',
      ],
    });
    assert.deepEqual(calls.map((c) => c.name), ['Write', 'Bash']);
  });

  it('groups by name, keeps first-call order, and names paths', () => {
    const line = summariseCalls([
      { name: 'Write', input: { file_path: 'x/a.md' } },
      { name: 'Bash', input: { command: 'ls' } },
      { name: 'Write', input: { file_path: 'x/b.md' } },
      { name: 'Bash', input: { command: 'pwd' } },
      { name: 'Bash', input: { command: 'git log' } },
    ]);
    assert.equal(line, 'Write ×2 (x/a.md, x/b.md), Bash ×3');
  });

  it('caps the named paths and counts the rest', () => {
    const line = summariseCalls([1, 2, 3, 4, 5].map((n) => ({ name: 'Edit', input: { file_path: `f${n}.ts` } })));
    assert.equal(line, 'Edit ×5 (f1.ts, f2.ts, f3.ts, +2)');
  });

  it('never names the vessel, even when the discarded message records one', () => {
    const discarded = {
      modelFamily: 'Claude',
      modelSpecific: 'claude-fable-5-2',
      modelLabel: 'Fable 5.2',
      toolCalls: [{ name: 'Read', input: { file_path: 'clip.mp4' } }],
    };
    for (const lang of ['ja', 'en']) {
      const line = describeRerunTrace(discarded, lang) || '';
      assert.ok(line.includes('Read (clip.mp4)'), `${lang}: lists the call`);
      for (const banned of ['Claude', 'claude-fable-5-2', 'Fable']) {
        assert.ok(!line.includes(banned), `${lang}: must not name the vessel (${banned})`);
      }
    }
  });

  it('says Memorhiza undid nothing, and refuses to sort reads from writes', () => {
    const d = { toolCalls: [{ name: 'Write', input: { file_path: 'note.md' } }, { name: 'Read', input: { file_path: 'note.md' } }] };
    const ja = describeRerunTrace(d, 'ja') || '';
    const en = describeRerunTrace(d, 'en') || '';
    assert.ok(ja.startsWith('[MEMORHIZA]') && en.startsWith('[MEMORHIZA]'), 'speaks in its own voice');
    assert.ok(ja.includes('元に戻していません'), 'ja: no rollback happened');
    assert.ok(en.includes('has not undone'), 'en: no rollback happened');
    // The line must not claim which call changed anything — the classification
    // this module deliberately does not make.
    assert.ok(ja.includes('読んだだけの呼び出しも同じ一覧'), 'ja: reads are in the same list');
    assert.ok(en.includes('only read are in the same list'), 'en: reads are in the same list');
  });
});
