import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearInjections, pushInjection, stageInjectionDelivery, takeUndelivered } from '@/lib/injectMessage';

test('acknowledging steering keeps the text that arrived while it was in flight', () => {
  const id = 'steer-accepted';
  pushInjection(id, 'first');
  const staged = stageInjectionDelivery(id)!;
  assert.deepEqual(staged.drained.texts, ['first']);
  pushInjection(id, 'second');
  assert.equal(staged.acknowledge(), true);
  assert.equal(staged.acknowledge(), false);
  assert.deepEqual(takeUndelivered(id).texts, ['second']);
});

test('failed steering leaves the original undelivered report and quiet flags intact', () => {
  const id = 'steer-failed';
  pushInjection(id, 'visible');
  pushInjection(id, 'resends itself', undefined, { quiet: true });
  const staged = stageInjectionDelivery(id)!;
  assert.equal(staged.drained.texts.length, 2);
  clearInjections(id);
  assert.equal(staged.acknowledge(), false);
  assert.deepEqual(takeUndelivered(id).texts, ['visible']);
});
