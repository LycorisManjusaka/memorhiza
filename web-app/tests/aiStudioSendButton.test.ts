// What happens when the Send button never appears for a function response.
//
// 先輩, 2026-12-17 10:00: two tool results went into their boxes in 0.2 s each
// — the page kept both values, they were still in the DOM hours later at 37557
// and 36 characters — and then `_fn_send_button` was asked twice, at 2.0 s and
// at 4.5 s, and the turn died on "no Send button appeared". `git log -S` shows
// that path unchanged since 154bbb7, and the same code had sent three results
// the day before, so nothing here broke.
//
// Two answers are still open and they look different:
//   late    -> the button arrives with the label "Send", just past 4.5 s
//   renamed -> it never comes under that name (AI Studio's UI is PARTLY
//              translated on this account; 59992ab already had to stop
//              matching a translated aria-label for the more-actions menu)
//
// This does not bet on either. It checks that the engine POLLS rather than
// taking two snapshots, and that when it still fails it writes down the labels
// that WERE on the page — so the next death answers the question instead of
// leaving one sentence behind, the way 2026-12-16's two numbers did.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describeAiStudioButtons } from '../src/lib/aiStudioRoundResults';

const engine = fs.readFileSync(
  path.join(process.cwd(), 'tools', 'aistudio_web', 'aistudio.py'),
  'utf8',
);

test('the engine waits for Send by polling, not by two fixed looks', () => {
  // The behaviour, not the spelling: a helper that loops until a deadline.
  const m = engine.match(/def _wait_fn_send_button\(page, seconds=([\d.]+)\)/);
  assert.ok(m, '_wait_fn_send_button must exist');
  assert.ok(Number(m![1]) >= 10, 'the deadline must outlast the old 4.5 s');

  const body = engine.slice(engine.indexOf('def _wait_fn_send_button'));
  const fn = body.slice(0, body.indexOf('\ndef ', 10));
  assert.ok(/while True:/.test(fn), 'it must loop');
  assert.ok(/time\.sleep/.test(fn), 'it must sleep between looks');
  assert.ok(/_fn_send_button\(page\)/.test(fn), 'it must ask the same question');
  // It returns how long it waited — a failure that cannot say "how long" is
  // the shape that left 2026-12-16 unanswerable.
  assert.ok(/return None, round\(/.test(fn), 'it must report the wait on failure');
});

test('a Send that never appears leaves the page labels behind', () => {
  const call = engine.slice(engine.indexOf('btn, waited = _wait_fn_send_button'));
  const upto = call.slice(0, call.indexOf('t_send'));
  assert.ok(/_describe_buttons\(page\)/.test(upto), 'it must dump the buttons');
  assert.ok(/debug_shot\(page/.test(upto), 'it must leave a picture');
  assert.ok(/buttons=/.test(upto), 'the buttons must reach the result file');
  assert.ok(/waited \{waited\}s/.test(upto), 'the error must say how long it waited');
});

test('the notice shows a translated label under whatever name it has', () => {
  // The whole point: if Send became 送信, the person reading the notice sees
  // it without opening a browser.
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

test('no buttons means no paragraph', () => {
  // A heading with nothing under it reads as "we looked and the page was
  // empty", which is a different claim from "we did not get that far".
  assert.equal(describeAiStudioButtons({ buttons: [], ja: true }), '');
  assert.equal(describeAiStudioButtons({ buttons: [], ja: false }), '');
});
