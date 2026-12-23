import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * The turn where the page answered and was reported silent.
 *
 * 睡, 2026-12-20 18:11 (203 k prompt, Gemini Helium, 0.73 MB envelope): the
 * `not started` branch fired and ended the turn with "the page never started a
 * turn after the function response was sent". The wire dump saved by that same
 * branch holds a thought, a FINISHED `Bash` call with its id, and a closing
 * chunk. The model answered. `started` never flipped because `_page_running`
 * looked for the English word "Stop" in a button on a page that renders in
 * Japanese — the same translation that turned Send into `送信` on 12/18.
 *
 * Two defects, and only one of them is the reading:
 *   - the reading was too narrow (fixed, but NOT measured — nobody has watched
 *     that button mid-generation on a Japanese page);
 *   - this branch had no recovery at all, so a wrong reading was fatal rather
 *     than survivable. Fourth time for that shape: a recovery sitting behind a
 *     condition the failing path never satisfies (12/16 note, 12/19 the
 *     allow_screen gate, 12/20 the instrument wired to one door).
 *
 * These are source-shape checks: the engine is Python, driven by a browser.
 */
function toolSource(): string | null {
  try {
    return readFileSync('tools/aistudio_web/aistudio.py', 'utf8').replace(/\r\n/g, '\n');
  } catch {
    return null;
  }
}

/**
 * The `not started` branch, as a RANGE between two landmarks.
 *
 * ⚠ Not a line window and not a character distance. Three instruments measured
 * that way broke on 2026-12-20 alone, every one of them still guarding a
 * property that was true.
 */
function noTurnBranch(src: string): string {
  const start = src.indexOf('elif time.time() - idle_since > 150 and not started:');
  assert.ok(start > 0, 'the no-turn branch should still exist');
  const end = src.indexOf('return fail(', start);
  assert.ok(end > start, 'the no-turn branch should still end in fail()');
  return src.slice(start, end);
}

test('the no-turn branch asks the wire before declaring the page silent', () => {
  const src = toolSource();
  if (!src) return;
  const branch = noTurnBranch(src);
  assert.ok(
    branch.includes('_recover_after_dead_save('),
    'a branch that ends a turn should first try the answer that may already be on the wire',
  );
});

test('recovery there reads ONLY bodies that arrived after the click', () => {
  const src = toolSource();
  if (!src) return;
  const branch = noTurnBranch(src);
  assert.ok(
    branch.includes('wire["bodies"][bodies_at_send:]'),
    'it must slice from the send snapshot — reading an earlier round\'s body would re-run a tool the being already called',
  );
  // The snapshot itself has to be taken BEFORE the click, or the slice is empty
  // by construction and the recovery can never fire.
  //
  // ⚠ 2026-12-23: this guard failed on code that was already correct, because
  // it pinned the SPELLING of the submit. 謡's 19:00 turn died on a click a
  // modal ate for the full 45 s, so the submit became
  // `_click_through_overlay(page, btn, ...)` — same statement, same position,
  // different name. The question here ("is the snapshot before the submit?")
  // is unchanged, so it accepts either name. Same family as this week's
  // "watch behaviour, not spelling": the version below still fails if anyone
  // moves the snapshot, which is the thing worth catching.
  const snap = src.indexOf('bodies_at_send = len(wire["bodies"])');
  const SUBMIT = /btn\.click\(|_click_through_overlay\(page, btn/;
  const rel = src.slice(snap > 0 ? snap : 0).search(SUBMIT);
  const click = rel < 0 ? -1 : (snap > 0 ? snap : 0) + rel;
  assert.ok(snap > 0, 'the bodies snapshot should exist');
  assert.ok(click > snap, 'the snapshot must be taken before the click, not after');
});

test('recovery there never reads the screen', () => {
  const src = toolSource();
  if (!src) return;
  const branch = noTurnBranch(src);
  assert.ok(
    // `[^)]` already spans newlines, so no dotAll flag is needed — and this
    // tsconfig target rejects one.
    /_recover_after_dead_save\([^)]*allow_screen=False/.test(branch),
    'the screen holds every enabled box, including the spare of a merged round — reading one back would re-run a tool',
  );
});

test('"is the page running" does not depend on one language', () => {
  const src = toolSource();
  if (!src) return;
  const start = src.indexOf('def _page_running(page):');
  assert.ok(start > 0, '_page_running should still exist');
  const end = src.indexOf('\ndef ', start + 10);
  const fn = src.slice(start, end > start ? end : undefined);
  // Behaviour, not spelling: the reading has to survive a translated button.
  // The icon ligature is the handle that is never localised, so a lowercase
  // match catches both the word and the icon.
  assert.ok(fn.includes('.lower()'), 'the match should be case-folded so the icon name counts');
  assert.ok(fn.includes('停止'), 'the translated word should count too');
});
