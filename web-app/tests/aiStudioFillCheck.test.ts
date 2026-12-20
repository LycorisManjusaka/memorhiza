// Did the page keep what was typed into the function-response box?
//
// 睡, 2026-12-20. Three deaths in a row on the SAME round, byte-identical:
//
//   13:50  Bash: 38780 chars / Read: 36 / Read: 36 → sent → nothing readable
//   14:10  Bash: 38780 chars / Read: 36 / Read: 36 → sent → nothing readable
//
// つよ: 「しつこすぎない？」. The log said `38780 chars in 1.3s` every time.
// That number is the length of the string handed to fill(), and it was never
// the length of anything the page holds — the screenshot taken two minutes
// after the third death shows the box EMPTY with its Send button still there.
//
// Same shape as `--set gemini-4-helium` printing `[ok] model=models/
// gemini-4-helium` while the page quietly wrote hydrogen (2026-12-19): the
// line is true about what the code DID and silent about whether it LANDED,
// and nobody reads a confident line as silent.
//
// ⚠ This does not claim the empty box is the cause. The picture was taken
// after the death. What it buys is a measurement that can disagree: the next
// one of these says whether the characters were in the DOM or not, and those
// two answers point at different faults.
//
// The pure functions are RUN, not grepped — three guards this week passed
// against a broken build because their words were in a docstring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const engineDir = path.join(process.cwd(), 'tools', 'aistudio_web');
const engine = fs.readFileSync(path.join(engineDir, 'aistudio.py'), 'utf8');
const check = path.join(process.cwd(), 'tests', 'fixtures', 'aistudio_fill', 'check.py');

function python(): string | null {
  for (const exe of ['python', 'py', 'python3']) {
    const r = spawnSync(exe, ['-I', '-c', 'print(1)'], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim() === '1') return exe;
  }
  return null;
}

/** Code only. A docstring quoting this file would otherwise answer for it. */
function codeOnly(src: string): string {
  return src
    .split('\n')
    .filter((l) => !l.trim().startsWith('#'))
    .join('\n')
    .replace(/"""[\s\S]*?"""/g, '')
    .replace(/'''[\s\S]*?'''/g, '');
}

test('the fill check runs, and stays quiet on a healthy round', (t) => {
  const exe = python();
  // No Python here says nothing about Memorhiza: skip, do not fail.
  if (!exe) { t.skip('no python on PATH'); return; }
  const r = spawnSync(exe, ['-I', check, engineDir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const res = JSON.parse(r.stdout.trim().split('\n').pop() as string) as Record<string, boolean>;

  assert.equal(res.agree_is_silent, true,
    'a round where the box kept everything must print no warning');
  assert.equal(res.unreadable_is_silent, true,
    'a check that could not read the box has not found a fault');

  assert.equal(res.short_fill_speaks, true, 'sent 38780, holds 0 must speak');
  assert.equal(res.short_fill_names_the_number, true,
    'it must say what the box holds — "mismatch" alone starts the next guess');
  assert.equal(res.partial_fill_speaks, true,
    'a partial fill is wrong too and must not be rounded away');

  assert.equal(res.length_reads_the_box, true);
  assert.equal(res.length_survives_a_dead_box, true,
    'an unreadable box must come back None, not raise into the round');

  assert.equal(res.suffix_empty_when_clean, true,
    'unrelated deaths must not grow a tail');
  assert.equal(res.suffix_carries_the_finding, true);
});

test('every fill is verified, and both idle-cap exits carry the finding', () => {
  const code = codeOnly(engine);

  // The verification must sit WITH the fill. A check somewhere else in the
  // file is the 2026-12-19 fault again: an instrument wired to a door the
  // failing path does not come through.
  const loop = code.slice(code.indexOf('for b, r in zip(usable, results):'));
  const body = loop.slice(0, loop.indexOf('_wait_fn_send_button'));
  assert.ok(body.includes('b.fill('), 'sanity: this is the fill loop');
  assert.ok(body.includes('_filled_length('),
    'the fill loop must read back what the box holds');
  assert.ok(body.includes('_fill_mismatch('),
    'and compare it against what was sent');

  // Both ways this round dies must carry it into the sentence a person reads.
  // 2026-12-20 measured what a true observation is worth in the middle of a
  // long log: the wall's own buttons sat at rows 68 and 69 of 86 unread.
  // ⚠ Search INSIDE the round, not the file: `file still has no answer` is
  // also raised by the first-Run path hundreds of lines earlier, where no
  // tool result was ever typed. Anchoring on the file-wide first match made
  // this guard read a sentence that has nothing to do with it — and fail
  // honestly, which is the only reason it was caught.
  const deadSave = loop.indexOf('file still has no answer');
  const noTurn = loop.indexOf('never started a turn after the function');
  assert.ok(deadSave > 0 && noTurn > 0, 'sanity: both exits still exist');
  for (const [name, at] of [['dead-save', deadSave], ['no-turn', noTurn]] as const) {
    // Window, not distance: the suffix is appended within the same call.
    const near = loop.slice(at, at + 400);
    assert.ok(near.includes('_fill_suffix('),
      `the ${name} exit must say whether the page kept what was typed`);
  }
});
