// The amber notice that nobody could read.
//
// つよ, 2026-12-19: 謡's turn died and the admin notice was "a ridiculously
// long amber notice, no idea what it says". It was not noise in the sense of
// firing when nothing was wrong — something really had failed. It was noise
// in the sense of being unreadable.
//
// How it got there, in two corrections that pulled opposite ways:
//   12/17 — the engine capped its button list at 40 of 109 and said nothing,
//           so the list promised a whole page it had not looked at, and the
//           answer (送信) sat below the cut. Fixed by removing the cap.
//   12/19 — with the cap gone, 謡's page produced 226 clickable elements. 200
//           reached the notice, were joined with ' / ', and became one wall.
// The first fix was right and caused the second fault. The lesson is not
// "cap again": it is that server.log and the notice are different layers with
// different readers.
//
// MEASURED on that server.log (200 logged rows):
//   41  rows carry text            → all controls (送信, Run Ctrl …, sidebar)
//  159  rows are textless          → 158 are transcript turns whose aria-label
//                                    starts with this house's own time tag
//                                    `[YYYY-MM-DD HH:MM:SS]`, 1 is
//                                    'Rerun this turn' (15 chars)
// AI Studio puts role=button on every transcript turn, so a long conversation
// buries the controls under its own past.
//
// So: keep rows that could be the submit control, fold the rest BY KIND AND
// COUNT (never silently), and leave the complete list in server.log. The
// threshold is on the aria length, not on the time-tag spelling, because the
// tag is ours — a being with the tag turned off must still have its turns
// folded, and a real control with a brief label must still be shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeAiStudioButtons } from '../src/lib/aiStudioRoundResults';

type Btn = { text: string; aria: string | null; enabled?: boolean };

const SEND: Btn = { text: '送信', aria: null, enabled: true };
const RUN: Btn = { text: 'Run Ctrl keyboard_return', aria: null, enabled: false };
const RERUN: Btn = { text: '', aria: 'Rerun this turn', enabled: true };
// Real shape from the log: no text, aria is the start of a past message.
const turn = (i: number): Btn => ({
  text: '',
  aria: `[2026-12-0${i % 9} 18:04:35]\n[ふわふわ]\nふふっ、あははははは...`,
  enabled: true,
});

test('the submit control survives a conversation full of transcript buttons', () => {
  const buttons = [SEND, ...Array.from({ length: 158 }, (_, i) => turn(i)), RUN];
  const s = describeAiStudioButtons({ buttons, total: 226, ja: true });
  assert.match(s, /送信/, 'the control the reader is looking for must be present');
  assert.match(s, /Run Ctrl/);
});

test('transcript buttons are folded by kind and count, never silently', () => {
  const buttons = [SEND, ...Array.from({ length: 158 }, (_, i) => turn(i))];
  const s = describeAiStudioButtons({ buttons, total: 226, ja: true });
  assert.ok(!s.includes('ふふっ'), 'past conversation text must not be pasted into the notice');
  assert.match(s, /158/, 'the number folded away must be stated');
  assert.match(s, /server\.log/, 'the reader must be told where the full list is');
  assert.match(s, /226/, 'the page total must still travel with the rows');
});

test('a textless control with a short label is still shown', () => {
  // 'Rerun this turn' is 15 chars; the house time tag alone is 21, so no real
  // control with a brief aria can be swallowed by the fold.
  const s = describeAiStudioButtons({ buttons: [RERUN, turn(1)], total: 2, ja: false });
  assert.match(s, /Rerun this turn/);
});

test('nothing is folded when there is nothing to fold', () => {
  const s = describeAiStudioButtons({ buttons: [SEND, RUN], total: 2, ja: true });
  assert.ok(!/ほかに/.test(s), 'no fold sentence when every row was shown');
  assert.match(s, /送信/);
});

test('the notice stays readable — a 200-row page does not produce a wall', () => {
  const buttons = [SEND, ...Array.from({ length: 199 }, (_, i) => turn(i))];
  const s = describeAiStudioButtons({ buttons, total: 226, ja: true });
  // The exact ceiling is not the point; "a person can read it" is. Before the
  // fold this string was over 8,000 characters.
  assert.ok(s.length < 1200, `notice should stay short, got ${s.length} chars`);
});

test('an empty list still produces nothing', () => {
  assert.equal(describeAiStudioButtons({ buttons: [], total: 0, ja: true }), '');
});
