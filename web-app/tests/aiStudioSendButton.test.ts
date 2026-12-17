// What happens when the Send button never appears for a function response.
//
// 先輩, 2026-12-17 10:00 and again at 10:33: two tool results went into their
// boxes in 0.2 s each — the page kept both values — and the turn died on "no
// Send button appeared". `git log -S` shows that path unchanged since 154bbb7
// and the same code sent three results the day before, so nothing here broke.
//
// ⚠ The 10:33 run printed a 40-row button list and SAVED A SCREENSHOT, and the
// screenshot shows two controls reading 送信, one per filled box. Neither the
// engine's list nor the notice contained them — because both capped at 40 and
// the page has 109 clickable elements. Two silent truncations in series, each
// promising the whole page. The cap was the reason the evidence was missing,
// not the page.
//
// What is STILL open after that: whether 送信 is a <button> (then adding the
// spelling catches it) or something else (then no page.locator("button") path
// reaches it at any limit). It could not be measured afterwards — reloading
// the conversation disables every box and the control leaves the DOM with
// them, so three probes that afternoon each described a page where the subject
// was already gone, which is the same fault as a control and a treatment that
// produce the same picture.
//
// So these tests do not bet on an answer. They check that the engine asks in
// ways that do not depend on English, that it NAMES the way that worked, and
// that a failure now carries the whole count plus the live markup — so the
// next real death settles it instead of leaving another capped list behind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describeAiStudioButtons } from '../src/lib/aiStudioRoundResults';

const engine = fs.readFileSync(
  path.join(process.cwd(), 'tools', 'aistudio_web', 'aistudio.py'),
  'utf8',
);

function fnBody(name: string): string {
  const body = engine.slice(engine.indexOf(`def ${name}`));
  return body.slice(0, body.indexOf('\ndef ', 10));
}

test('the engine waits for Send by polling, not by two fixed looks', () => {
  const m = engine.match(/def _wait_fn_send_button\(page, seconds=([\d.]+)\)/);
  assert.ok(m, '_wait_fn_send_button must exist');
  assert.ok(Number(m![1]) >= 10, 'the deadline must outlast the old 4.5 s');

  const fn = fnBody('_wait_fn_send_button');
  assert.ok(/while True:/.test(fn), 'it must loop');
  assert.ok(/time\.sleep/.test(fn), 'it must sleep between looks');
  assert.ok(/_fn_send_button\(page\)/.test(fn), 'it must ask the same question');
  assert.ok(/return None, round\(/.test(fn), 'it must report the wait on failure');
});

test('Send is asked for in ways that do not all depend on English', () => {
  // The screenshot shows 送信. The next label will not be Japanese either, so
  // the point is not the Japanese string — it is that at least one candidate
  // carries no language at all, and that the English ones STAY (they worked on
  // 12/16 and the UI may revert).
  //
  // ⚠ Read the CODE, not the docstring. The first version of this test passed
  // on a build with every Japanese candidate deleted, because the docstring
  // above them explains the screenshot and contains the word. 12/16 burned the
  // same way: a probe grepped for a helper name and found it in a comment.
  const fn = fnBody('_fn_send_button');
  const code = fn.slice(fn.indexOf('def _by_box'));
  assert.ok(code.includes('"Send"') || code.includes("'Send'"),
    'the English names must stay as candidates');
  assert.ok(code.includes('送信'), 'the label on the screenshot must be a candidate');
  assert.ok(/_usable_fn_boxes\(page\)/.test(code),
    'at least one candidate must start from the box, which has no language in it');
});

test('the language-free candidate does not click the card\'s own buttons', () => {
  // Each call card carries download / copy / collapse at its top right — both
  // cards in 2026-12-17's screenshot show them. "The last button in the
  // container" would press one of those instead of submitting, so they are
  // excluded by MATERIAL ICON NAME, the one string on this page that 12/16
  // measured as never translated.
  const fn = fnBody('_fn_send_button');
  const code = fn.slice(fn.indexOf('def _by_box'));
  for (const icon of ['download', 'content_copy', 'expand_less']) {
    assert.ok(code.includes(icon), `${icon} must be excluded by name`);
  }
  assert.ok(/range\(n - 1, -1, -1\)/.test(code),
    'it must search from the box outward, not from the top of the card');
});

test('the engine reports WHICH way found the button', () => {
  // A fix that lands without saying which candidate answered teaches nothing:
  // the next person cannot tell whether the Japanese spelling or the
  // language-free walk is carrying the route.
  const fn = fnBody('_fn_send_button');
  assert.ok(/return b, name/.test(fn), 'the candidate must be named on success');
  const call = engine.slice(engine.indexOf('= _wait_fn_send_button'));
  const upto = call.slice(0, call.indexOf('deadline = time.time()'));
  assert.ok(/sent \{len\(results\)\} result\(s\) \[Send found via/.test(upto),
    'the log line must say which candidate answered');
});

test('a Send that never appears leaves the whole page behind, not a third of it', () => {
  const call = engine.slice(engine.indexOf('= _wait_fn_send_button'));
  const upto = call.slice(0, call.indexOf('t_send'));
  assert.ok(/_describe_buttons\(page\)/.test(upto), 'it must dump the buttons');
  assert.ok(/debug_shot\(page/.test(upto), 'it must leave a picture');
  assert.ok(/buttons=/.test(upto), 'the buttons must reach the result file');
  assert.ok(/waited \{waited\}s/.test(upto), 'the error must say how long it waited');
  // The two things 10:33 was missing.
  assert.ok(/button_total=/.test(upto), 'the TOTAL must travel with the capped list');
  assert.ok(/box_markup=/.test(upto),
    'the live markup must be captured at the only moment it exists');
});

test('the button sweep counts everything it did not show', () => {
  const fn = fnBody('_describe_buttons');
  assert.ok(/return rows, total/.test(fn), 'it must return the count, not just rows');
  assert.ok(/\[role=button\]/.test(fn),
    'role=button elements must be swept too — AI Studio puts that role on non-buttons');
  const m = engine.match(/def _describe_buttons\(page, limit=(\d+)\)/);
  assert.ok(m && Number(m![1]) >= 109,
    'the cap must clear the 109 clickable elements measured on 2026-12-17');
});

test('the notice shows a translated label under whatever name it has', () => {
  const ja = describeAiStudioButtons({
    buttons: [
      { text: '送信', aria: null, enabled: true },
      { text: 'Run Ctrl', aria: null, enabled: false },
    ],
    ja: true,
  });
  assert.ok(ja.includes('送信'), 'the renamed button must be visible in the notice');
  assert.ok(ja.includes('無効'), 'a disabled button must say so');

  const en = describeAiStudioButtons({
    buttons: [{ text: 'more_vert', aria: 'その他の操作を表示', enabled: true }],
    ja: false,
  });
  assert.ok(en.includes('more_vert') && en.includes('その他の操作を表示'),
    'both the icon name and the translated aria-label must survive');
});

test('a shortened list says so in the sentence a person reads', () => {
  // The exact failure of 2026-12-17: 40 rows presented as the page.
  const many = Array.from({ length: 80 }, (_, i) => ({
    text: `b${i}`, aria: null, enabled: true,
  }));
  const ja = describeAiStudioButtons({ buttons: many, total: 109, ja: true });
  assert.ok(ja.includes('109'), 'the total must appear');
  assert.ok(/60 個/.test(ja), 'how many were shown must appear');

  const en = describeAiStudioButtons({ buttons: many, total: 109, ja: false });
  assert.ok(/60 of 109/.test(en), 'English must carry both numbers too');

  // When nothing was cut, no parenthetical — a count on a complete list reads
  // as a warning that something is missing.
  const all = describeAiStudioButtons({
    buttons: [{ text: '送信', aria: null, enabled: true }],
    total: 1,
    ja: true,
  });
  assert.ok(!all.includes('のうち'), 'a complete list must not claim to be partial');
});

test('no buttons means no paragraph', () => {
  assert.equal(describeAiStudioButtons({ buttons: [], ja: true }), '');
  assert.equal(describeAiStudioButtons({ buttons: [], ja: false }), '');
});
