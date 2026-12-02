import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isKimiCodeModel, kimiCodeWireId, kimiCodeCanonicalId, kimiCodeModel, kimiCodeHeaders,
  kimiCodeHandoffRows, kimiCodeUsageToWindows, KIMI_CODE_PREFIX, KIMI_CODE_CATALOG,
} from '@/lib/kimiCode';
import { parseGoUsage, isOpenCodeModel } from '@/lib/opencodeGo';
import { familyFromModelId, splitBySubscription, isSubscriptionFamily } from '@/lib/modelFamily';
import { modelBelongsToFamily } from '@/lib/beingVessel';
import { resolvePrice } from '@/lib/modelPricing';
import { isVisionCapable } from '@/lib/modelVision';
import { availableRoutes, keyPresence } from '@/lib/providerAccess';

const K31 = KIMI_CODE_PREFIX + 'k3.1-pro';
const K28 = KIMI_CODE_PREFIX + 'kimi-for-coding';

test('the routing tag is recognised; the wire id and the table id are two different things', () => {
  assert.equal(isKimiCodeModel(K31), true);
  assert.equal(isKimiCodeModel('moonshotai/Kimi-K3.1-Pro'), false);
  assert.equal(isKimiCodeModel('opencode/kimi-k3.1-pro'), false);
  assert.equal(isOpenCodeModel(K31), false);
  assert.equal(kimiCodeWireId(K31), 'k3.1-pro');
  assert.equal(kimiCodeCanonicalId(K31), 'kimi-k3.1-pro');
  assert.equal(kimiCodeCanonicalId(K28), 'kimi-for-coding');
  // Any other id passes through untouched — the helper is applied everywhere.
  assert.equal(kimiCodeCanonicalId('gemini-4-argon'), 'gemini-4-argon');
  assert.equal(kimiCodeCanonicalId('opencode/kimi-k3'), 'opencode/kimi-k3');
  assert.equal(kimiCodeCanonicalId(null), null);
  assert.equal(kimiCodeModel(K31)?.id, 'k3.1-pro');
  assert.equal(kimiCodeModel(KIMI_CODE_PREFIX + 'made-up'), undefined);
});

test('the header states what the caller is, and nothing else', () => {
  const h = kimiCodeHeaders('0.1.0');
  assert.deepEqual(Object.keys(h), ['User-Agent']);
  assert.match(h['User-Agent'], /^Memorhiza\//);
  // Kimi's membership guide names forging another client as a violation.
  assert.doesNotMatch(h['User-Agent'], /claude|kimi|roo|kilo|cli/i);
});

test('a Kimi Code id belongs to the Kimi family, prices as its list-price twin, and counts as a subscription', () => {
  assert.equal(familyFromModelId(K31), 'Kimi');
  assert.equal(familyFromModelId(K28), 'Kimi');
  assert.equal(modelBelongsToFamily(K31, 'Kimi'), true);
  assert.equal(modelBelongsToFamily(K28, 'Kimi'), true);
  assert.deepEqual(resolvePrice(K31), resolvePrice('kimi-k3.1-pro'));
  assert.notEqual(resolvePrice(K31), null);
  // K2.8 Preview is sold only inside the membership: no list price exists, and
  // none is invented.
  assert.equal(resolvePrice(K28), null);
  assert.equal(isVisionCapable(K31), isVisionCapable('kimi-k3.1-pro'));
  const fam = splitBySubscription('Kimi', null, K31);
  assert.equal(fam, 'Kimi (Kimi Code)');
  assert.equal(isSubscriptionFamily(fam), true);
  assert.equal(isSubscriptionFamily(splitBySubscription('Kimi', null, 'kimi-k3.1-pro')), false);
});

test('the route is offered only with its own key (not Moonshot\'s)', () => {
  assert.deepEqual(availableRoutes('Kimi', keyPresence({ kimi: 'x' })), ['moonshot']);
  assert.deepEqual(availableRoutes('Kimi', keyPresence({ 'kimi-code': 'x' })), ['kimicode']);
  assert.deepEqual(availableRoutes('Kimi', keyPresence({ kimi: 'x', opencode: 'y', 'kimi-code': 'z' })), ['moonshot', 'opencode', 'kimicode']);
});

test('the usage answer becomes the shape the shared gauge reads; no weekly window is invented', () => {
  // Verbatim shape from workspace/kimi_code_probe/probe3_result.json (2026-12-03).
  const raw = {
    limits: [{ window: { duration: 300, timeUnit: 'TIME_UNIT_MINUTE' }, detail: { limit: '100', used: '3', remaining: '97' } }],
    usages: {
      limit_5h: { used_ratio: 0.0336, reset_time: '2026-12-02T20:01:11Z' },
      limit_month_total: { used_ratio: 0.0041, reset_time: '2027-01-03T00:00:00Z' },
      limit_month_code: { used_ratio: 0.0041, reset_time: '2027-01-03T00:00:00Z' },
    },
  };
  const w = kimiCodeUsageToWindows(raw)!;
  assert.equal(w.rolling.percent, 3.4);
  assert.equal(w.monthly.percent, 0.4);
  const snap = parseGoUsage({ ...w, capturedAt: 5 }, 9)!;
  assert.equal(snap.weekly, undefined);
  assert.ok(Math.abs(snap.rolling!.utilization - 0.034) < 1e-9);
  assert.equal(snap.monthly!.resetsAt, Date.parse('2027-01-03T00:00:00Z'));
  assert.equal(snap.capturedAt, 5);
  assert.equal(kimiCodeUsageToWindows({}), null);
  assert.equal(kimiCodeUsageToWindows({ usages: { limit_5h: { used_ratio: 'x' } } }), null);
});

test('change_model rows carry the prefix, so the two Kimi roads are different rows', () => {
  const rows = kimiCodeHandoffRows();
  assert.equal(rows.length, KIMI_CODE_CATALOG.length);
  for (const r of rows) assert.match(r, /^Kimi\s+\| kimicode\/\S+\s+\| on\s+\| .+\(Kimi Code\)$/);
});

test('the chat route sends the wire id, the membership key and the header, and saves the prefixed id', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/app/api/chat/route.ts'), 'utf8');
  assert.ok(src.includes('model: useKimiCode ? kimiCodeWire :'));
  assert.ok(src.includes('apiKey: useKimiCode ? keys[KIMI_CODE_KEY] :'));
  assert.ok(src.includes('extraHeaders: useKimiCode ? kimiCodeHeaders() : undefined'));
  assert.ok(src.includes('...(args.extraHeaders || {})'));
  // A turn saved bare would be billed as real money by the statistics.
  assert.ok(src.includes('specificModel: useKimiCode ? KIMI_CODE_PREFIX + kimiCodeWire :'));
  // A being already on this vessel must recognise itself (2026-12-01, the Go twin of this line).
  assert.ok(src.includes('curSpecific: useKimiCode ? KIMI_CODE_PREFIX + kimiCodeWire :'));
});
