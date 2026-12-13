import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MESSAGE_SWEEP_MIN,
  messageSweepApplies,
  messageSweepHides,
  sweepMessageAttachments,
} from '@/lib/messageAttachmentSweep';
import type { DeliveryContext } from '@/lib/attachmentVisibility';

// A path that carries everything: images, audio and video all arrive. Used so
// the undeliverable guard only fires in the test that asks for it.
const CARRIES: DeliveryContext = {
  specificModel: 'gemini-4-argon',
  aiName: 'Gemini',
  isOAuthClaude: false,
  eyesEnabled: false,
  earsEnabled: false,
  watcherEnabled: false,
};

// Claude's content-block format has no audio block at all, and no bridge is on
// — so an audio attachment here is undeliverable as a FACT, not a preference.
const NO_AUDIO: DeliveryContext = {
  specificModel: 'claude-opus-5',
  aiName: 'Claude',
  isOAuthClaude: false,
  eyesEnabled: false,
  earsEnabled: false,
  watcherEnabled: false,
};

const img = (id: string, extra: any = {}) => ({ id, name: `${id}.png`, type: 'image/png', isImage: true, ...extra });

test('the button earns its place from two attachments up, not one', () => {
  assert.equal(MESSAGE_SWEEP_MIN, 2);
  assert.equal(messageSweepApplies(undefined), false);
  assert.equal(messageSweepApplies([]), false);
  // One attachment already has its own eye a few pixels away.
  assert.equal(messageSweepApplies([img('a')]), false);
  assert.equal(messageSweepApplies([img('a'), img('b')]), true);
});

test('direction: any still-visible attachment means the next click hides', () => {
  assert.equal(messageSweepHides([img('a'), img('b')]), true);
  assert.equal(messageSweepHides([img('a', { excluded: true }), img('b')]), true);
  assert.equal(messageSweepHides([img('a', { excluded: true }), img('b', { excluded: true })]), false);
  assert.equal(messageSweepHides([]), false);
  assert.equal(messageSweepHides(null), false);
});

test('hide sweeps every attachment and marks the decision as human-made', () => {
  const out = sweepMessageAttachments([img('a'), img('b', { excluded: true })], false, CARRIES) as any[];
  assert.deepEqual(out.map(a => a.excluded), [true, true]);
  // `autoHidden: false` is what stops the audio-session auto-hide from later
  // un-hiding these — the same marker the single eye writes.
  assert.deepEqual(out.map(a => a.autoHidden), [false, false]);
});

test('show sweeps them back, and the input array is never mutated', () => {
  const input = [img('a', { excluded: true }), img('b', { excluded: true })];
  const out = sweepMessageAttachments(input, false, CARRIES) as any[];
  assert.deepEqual(out.map(a => a.excluded), [false, false]);
  assert.deepEqual(input.map(a => (a as any).excluded), [true, true]);
});

test('show does NOT un-hide what the path cannot carry', () => {
  // The per-attachment eye is disabled for these; the bulk button must not be
  // the back door that re-prints "this arrives" over a silent drop.
  const audio = { id: 'c', name: 'c.wav', type: 'audio/wav', isAudio: true, excluded: true, autoHidden: true };
  const out = sweepMessageAttachments(
    [img('a', { excluded: true }), audio],
    false,
    NO_AUDIO,
  ) as any[];
  assert.equal(out[0].excluded, false);
  assert.equal(out[1].excluded, true);
  // Untouched entirely: still carries the auto marker, so applyAutoHide stays
  // free to release it if the path later changes.
  assert.equal(out[1].autoHidden, true);
});

test('empty and missing lists come back by identity, so the caller can skip the write', () => {
  const empty: any[] = [];
  assert.equal(sweepMessageAttachments(empty, false, CARRIES), empty);
  assert.equal(sweepMessageAttachments(undefined, false, CARRIES), undefined);
  assert.equal(sweepMessageAttachments(null, false, CARRIES), null);
});
