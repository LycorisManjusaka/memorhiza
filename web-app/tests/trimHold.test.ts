import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { trimHold, lastReplyEndMs, CACHE_WARM_MS } from '@/lib/trimHold';

// ふわふわ 2026-11-25: do not trim while the prompt cache can still hit; trim
// once five minutes have passed. OAuth is exempt. Every reply renews the timer.

const T0 = 1_800_000_000_000;
const base = { nowMs: T0, lastReplyEnd: T0 - 60_000, oauth: false, logTotal: 85_000, cap: 80_000 };

test('one minute after the reply: held, until five minutes after the reply', () => {
  const r = trimHold(base);
  assert.deepEqual(r, { hold: true, untilMs: T0 - 60_000 + CACHE_WARM_MS });
});

test('five minutes after the reply: not held', () => {
  assert.deepEqual(trimHold({ ...base, lastReplyEnd: T0 - CACHE_WARM_MS }), { hold: false });
});

test('OAuth is never held', () => {
  assert.deepEqual(trimHold({ ...base, oauth: true }), { hold: false });
});

test('no reply in the conversation: not held', () => {
  assert.deepEqual(trimHold({ ...base, lastReplyEnd: null }), { hold: false });
});

// トカゲくん 2026-11-30: the 1.5× ceiling is gone. While the cache can hit,
// the log is never trimmed, however far past the cap it has grown — the
// ceiling's own firing was the cache miss this file exists to avoid. Length is
// managed by hand now.
test('no ceiling: held however far past the cap the log is', () => {
  for (const logTotal of [80_001, 120_000, 120_001, 1_000_000, 50_000_000]) {
    assert.equal(trimHold({ ...base, logTotal }).hold, true, `logTotal ${logTotal}`);
  }
});

test('the size of the log cannot end the hold on its own', () => {
  // Same warm moment, two wildly different lengths, one answer.
  assert.deepEqual(trimHold({ ...base, logTotal: 80_001 }), trimHold({ ...base, logTotal: 9_000_000 }));
});

test('a cap of 0 is held too, and trims in full once cold', () => {
  assert.equal(trimHold({ ...base, cap: 0, logTotal: 10 }).hold, true);
  assert.equal(trimHold({ ...base, cap: 0, logTotal: 10, lastReplyEnd: T0 - CACHE_WARM_MS }).hold, false);
});

test('a reply stamped in the future cannot hold longer than five minutes from now', () => {
  const r = trimHold({ ...base, lastReplyEnd: T0 + 3_600_000 });
  assert.deepEqual(r, { hold: true, untilMs: T0 + CACHE_WARM_MS });
});

test('the window starts at the END of the last reply, and a newer reply renews it', () => {
  const msgs: any[] = [
    { role: 'user', timestamp: T0 - 600_000 },
    { role: 'assistant', timestamp: T0 - 590_000, generationMs: 30_000 },
    { role: 'user', timestamp: T0 - 100_000 },
  ];
  assert.equal(lastReplyEndMs(msgs), T0 - 560_000);
  assert.equal(trimHold({ ...base, lastReplyEnd: lastReplyEndMs(msgs) }).hold, false);
  msgs.push({ role: 'assistant', timestamp: T0 - 90_000, generationMs: 80_000 });
  assert.equal(lastReplyEndMs(msgs), T0 - 10_000);
  assert.equal(trimHold({ ...base, lastReplyEnd: lastReplyEndMs(msgs) }).hold, true);
});

test('messages without a usable timestamp are skipped', () => {
  assert.equal(lastReplyEndMs([{ role: 'assistant' }, { role: 'user', timestamp: 5 }]), null);
  assert.equal(lastReplyEndMs([{ role: 'assistant', timestamp: 7 }, { role: 'assistant', timestamp: 'x' }]), 7);
});

test('ChatArea asks the hold before trimming', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/components/ChatArea.tsx'), 'utf8');
  const trim = src.indexOf('[auto-trim] removing');
  const ask = src.indexOf('trimHold({');
  assert.ok(ask > 0 && ask < trim, 'trimHold must be consulted before the removal');
});
