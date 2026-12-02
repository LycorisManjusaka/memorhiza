import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  newVesselTracker, noteAnsweringModel, vesselChangeEvent, vesselChangesOf, withReason, liveAnsweringModel,
} from '../src/lib/vesselChange';
import { replayableCalls } from '../src/lib/toolHistory';

const drop = () => noteAnsweringModel(newVesselTracker('claude-fable-5-2'), 'claude-opus-4-8')!;

test('a change the refusal envelope explains is recorded as a refusal, with its category', () => {
  const env = { to: 'claude-opus-4-8', scope: 'session', category: 'reasoning_extraction' };
  const c = withReason(drop(), env);
  assert.equal(c.reason, 'refusal');
  assert.equal(c.category, 'reasoning_extraction');
  assert.deepEqual(vesselChangeEvent(c, 1).input, {
    requested: 'claude-fable-5-2', from: 'claude-fable-5-2', to: 'claude-opus-4-8',
    reason: 'refusal', category: 'reasoning_extraction',
  });
});

test('no envelope: the record says nobody announced it — and names no cause', () => {
  const c = withReason(drop(), null);
  assert.equal(c.reason, 'unannounced');
  assert.equal(c.category, undefined);
  const input = vesselChangeEvent(c, 1).input as Record<string, string>;
  assert.equal(input.reason, 'unannounced');
  assert.ok(!('category' in input));
  // "overloaded" is never sent by Claude Code, so it must never be written.
  assert.ok(!/overload|busy|capacity/i.test(JSON.stringify(input)));
});

test('one envelope explains one change; the change back is unannounced', () => {
  const env = { to: 'claude-opus-4-8', scope: 'session', category: 'cyber' };
  const t = newVesselTracker('claude-fable-5-2');
  const down = withReason(noteAnsweringModel(t, 'claude-opus-4-8')!, env);
  const back = withReason(noteAnsweringModel(t, 'claude-fable-5-2')!, env);
  assert.equal(down.reason, 'refusal');
  assert.equal(back.reason, 'unannounced');
  // A second drop to the SAME model later in the turn: the old envelope does
  // not explain it a second time.
  const again = withReason(noteAnsweringModel(t, 'claude-opus-4-8')!, env);
  assert.equal(again.reason, 'unannounced');
});

test('an envelope scoped to a subagent, or naming another model, explains nothing here', () => {
  assert.equal(withReason(drop(), { to: 'claude-opus-4-8', scope: 'local', category: 'cyber' }).reason, 'unannounced');
  assert.equal(withReason(drop(), { to: 'claude-sonnet-5', scope: 'session', category: 'cyber' }).reason, 'unannounced');
  // An envelope that names no target still counts: a refusal fallback did happen.
  assert.equal(withReason(drop(), { scope: 'session' }).reason, 'refusal');
});

test('the reason changes nothing the screen or the model already relied on', () => {
  const ev = vesselChangeEvent(withReason(drop(), null), 5);
  assert.deepEqual(vesselChangesOf([ev]), ['claude-opus-4-8']);
  assert.equal(liveAnsweringModel([{ role: 'assistant', streaming: true, toolCalls: [ev] }], 'claude-fable-5-2'), 'claude-opus-4-8');
  // Still display-only: never replayed to a model.
  assert.equal(replayableCalls([ev] as any).length, 0);
  // A record saved before 2026-12-02 (no reason) still reads back.
  const old = vesselChangeEvent({ requested: 'a', from: 'a', to: 'b' }, 1);
  assert.ok(!('reason' in old.input));
  assert.deepEqual(vesselChangesOf([old]), ['b']);
});
