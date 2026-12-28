import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectCodexForTurn } from '@/lib/codexAutoSelect';
import { parseCodexAccount, parseCodexModels, parseCodexRateLimits, type CodexStatus } from '@/lib/codexAppServer';

const manual = 'codex/gpt-6-luna';
const now = () => 1800000000000;
function status(usedPercent: number, planType = 'prolite', secondary = false) {
  const week = { usedPercent, windowDurationMins: 10080, resetsAt: now()/1000 + 302400 };
  return {
    available: true, error: null, exe: null, exeReason: null, cliVersion: null, experimental: false, strays: [],
    account: parseCodexAccount({ account: { type: 'chatgpt', planType } }),
    models: parseCodexModels({ data: ['6.9-astra','6.10-astra','7-sol','6.10-sol','6-sol','8-sol-preview','9-astra'].map(v =>
      ({ id: 'gpt-' + v, hidden: v === '9-astra' })) }),
    rateLimits: parseCodexRateLimits({ rateLimits: {
      primary: secondary ? { ...week, usedPercent: 100-usedPercent, windowDurationMins: 300 } : week,
      secondary: secondary ? week : null, planType,
    } }),
  } satisfies CodexStatus;
}
test('fresh each turn, weekly only, numeric version, ties use Astra', async () => {
  let used = 49;
  const run = () => selectCodexForTurn(manual, true, async () => status(used, 'plus', true), now);
  assert.equal(await run(), 'codex/gpt-6.10-astra');
  used = 51;
  assert.equal(await run(), 'codex/gpt-7-sol');
  assert.equal(await selectCodexForTurn(manual, true, async () => status(50), now), 'codex/gpt-6.10-astra');
});
test('off or other route never probes; free, expired, absent or failed data keep manual choice', async () => {
  let calls = 0;
  const read = async () => { calls++; return status(1); };
  assert.equal(await selectCodexForTurn(manual, false, read, now), manual);
  assert.equal(await selectCodexForTurn('gpt-6-sol', true, read, now), 'gpt-6-sol');
  assert.equal(calls, 0);
  for (const s of [status(1,'free'), {...status(1), models: []}, {...status(1), rateLimits: null}]) {
    assert.equal(await selectCodexForTurn(manual, true, async () => s, now), manual);
  }
  assert.equal(await selectCodexForTurn(manual, true, read, () => now()+302400000), manual);
  assert.equal(await selectCodexForTurn(manual, true, async () => { throw Error(); }, now), manual);
});
