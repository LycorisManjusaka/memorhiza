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

  // _button_state, added 2026-12-20 after the fourth death on this path.
  // ⚠ Asserted here and not only computed in the fixture: a probe whose
  // result nobody reads is the convenient zero again.
  assert.equal(res.state_enabled, true);
  assert.equal(res.state_disabled, true,
    'a disabled control is the signal that the click was consumed');
  assert.equal(res.state_gone, true);
  assert.equal(res.state_none, true, 'a missing handle must not raise');
  assert.equal(res.state_survives_a_dead_handle, true,
    'a probe on an already-failed page must never replace the real error');
  assert.equal(res.states_are_distinct, true,
    'four situations, four answers — a word covering two cannot disagree');

  // _wire_suffix, added 2026-12-20 16:15 after the third byte-identical death.
  // Zero requests and some requests point at opposite halves of the system,
  // so this is the split that decides where the next person looks.
  assert.equal(res.wire_silent_without_snapshot, true,
    'a death before the click has nothing to compare and must stay quiet');
  assert.equal(res.wire_zero_speaks, true);
  assert.equal(res.wire_zero_rules_out_the_far_side, true,
    'zero means nothing was ever asked — say so, or it reads as a model fault');
  assert.equal(res.wire_nonzero_counts, true);
  assert.equal(res.wire_answers_are_distinct, true,
    'one sentence for both answers would be an instrument that cannot disagree');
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
    // 2026-12-20 16:15: and whether the Send reached the network at all.
    assert.ok(near.includes('_wire_suffix('),
      `the ${name} exit must say whether the page sent anything`);
  }

  // The snapshot has to be taken BEFORE the click, or the difference counts
  // this round's own request and always reads as "the page sent".
  // ⚠ 2026-12-23: accepts either name for the submit. 謡's 19:00 turn died on
  // a click a modal held for 45 s, so the submit became
  // `_click_through_overlay(page, btn, ...)`; the statement and its position
  // did not move, only the word did. Pinning the word made this guard fail
  // against correct code — it was measuring the spelling, not the order.
  const click = loop.search(/btn\.click\(|_click_through_overlay\(page, btn/);
  const snap = loop.indexOf('wire_at_send = wire["n"]');
  assert.ok(snap > 0 && click > 0, 'sanity: both still exist');
  assert.ok(snap < click,
    'the wire count must be snapshotted before the click, not after');
});

// ── 2026-12-20 15:42, fourth death on this path ───────────────────────────
// The round died again, and this time nothing in the report could separate
// the two accidents it might be: the click bounced (box still full, control
// still enabled) or the click was consumed and the page simply never started
// (box empty, control disabled). The screenshot showed the second — but a
// screenshot is read by hand, two minutes late, and only when someone goes
// looking.
//
// Both readings are one cheap query each, on a path that has already waited
// 120 s and is about to give up. So: ask, and put the answer in the sentence.
test('the no-turn exit reads the control and the boxes before reporting', () => {
  const code = codeOnly(engine);
  const loop = code.slice(code.indexOf('for b, r in zip(usable, results):'));
  const at = loop.indexOf('never started a turn after the function');
  assert.ok(at > 0, 'sanity: the no-turn exit still exists');
  // Range, not distance: from the branch that saves the picture down to the
  // return. A fixed character window is a ruler that rots the next time a
  // comment is added — measured three times on 2026-12-20.
  const branch = loop.lastIndexOf('fnreply_no_turn', at);
  assert.ok(branch > 0 && branch < at, 'sanity: the branch starts above');
  const near = loop.slice(branch, at + 600);
  assert.ok(near.includes('_button_state('),
    'the no-turn exit must say what the clicked control looks like now');
  assert.ok(near.includes('_describe_fn_boxes('),
    'and whether the boxes still hold the text — empty vs full is the fork');
  assert.ok(near.includes('page_boxes='),
    'the box reading must travel to the reader, not only to the log');
});

test('the button list is withheld only when the clicked control is named', () => {
  const code = codeOnly(engine);
  const loop = code.slice(code.indexOf('for b, r in zip(usable, results):'));
  const at = loop.indexOf('never started a turn after the function');
  const branch = loop.lastIndexOf('fnreply_no_turn', at);
  const near = loop.slice(branch, at + 600);
  // The fold is conditional on knowing WHAT was clicked. An unconditional
  // fold would delete the evidence for the 12/18 death this list exists for.
  assert.ok(/btn_text|btn_aria/.test(near),
    'the fold must depend on whether the control could be named');
  assert.ok(near.includes('buttons_folded='),
    'and the reader must be told the list was withheld, not absent');
  // server.log still gets every row: the grep layer is not the read layer.
  assert.ok(near.includes('_describe_buttons('),
    'the full list must still be collected for the log');
});

test('append checks the exact prompt before Run; only fill may retry', (t) => {
  const exe = python();
  if (!exe) return t.skip('Python unavailable');
  const r = spawnSync(exe, ['-I', '-B', '-c', String.raw`
import sys
sys.path.insert(0,sys.argv.pop())
import aistudio as a
class Box:
    def __init__(self, values):
        self.values=iter(values)
        self.calls=[]
    def fill(self,text,timeout):
        self.calls.append(timeout)
        raise TimeoutError("call log: PRIVATE")
    def input_value(self,timeout):
        return next(self.values)
for values, count, ok in [(["a\nb"],1,True),(["","a\nb"],2,True),(["",""],2,False),(["other"],1,False)]:
    box=Box(values)
    try:
        a._fill_append(box,"a\r\nb",45000)
        assert ok
    except RuntimeError as e:
        assert not ok and "PRIVATE" not in str(e)
    assert box.calls==[45000,90000][:count]
a._stop_asked=lambda: True
box=Box([])
try:
    a._fill_append(box,"hello",45000)
    assert False
except RuntimeError:
    assert not box.calls
`, engineDir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stdout.includes('PRIVATE'));
  const body = codeOnly(engine).split('def cmd_append(args):')[1];
  assert.match(body, /load_wait_for\(args, p\)[\s\S]*?_fill_append\(box, text, act_limit\(args\)\)[\s\S]*?keyboard.press\("Control\+Enter"\)/);
});
