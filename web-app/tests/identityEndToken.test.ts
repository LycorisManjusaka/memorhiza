import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRule } from '@/lib/characterMap';
import { appendIdentityEndToken as sign } from '@/lib/identityEndToken';

test('an identity without a voice can carry a suffix, including a separator', () => {
  const rule = normalizeRule({ name: 'つよ', endToken: ' ∿🎧∿' });
  assert.equal(sign('やっほ', rule.name, rule.endToken), 'やっほ ∿🎧∿');
  for (const raw of [undefined, '', ' ', '\\r\\n']) assert.equal(sign('a', 'つよ', raw), 'a');
});
test('only the suffix interprets escapes, and a supplied mark is not doubled', () => {
  for (const sep of ['\\r\\n', '\\n', '\\r', '\r\n']) {
    const result = sign('a\\nb', 'つよ', sep + '♡');
    assert.equal(result, 'a\\nb\n♡');
    assert.equal(sign(result, 'つよ', sep + '♡'), result);
  }
  assert.equal(sign('a', 'つよ', '\\\\n♡'), 'a\\n♡');
  assert.equal(sign('[つよ]', 'つよ', '♡'), '[つよ]\n♡');
});
test('do not sign another speaker’s last line in a mixed transcript', () => {
  const mixed = '[つよ] a\n[人] b';
  assert.equal(sign(mixed, 'つよ', '♡', true), mixed);
  assert.equal(sign(mixed + '\n[つよ] c', 'つよ', '♡', true), mixed + '\n[つよ] c♡');
});
