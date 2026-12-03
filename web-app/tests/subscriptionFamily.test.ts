import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { splitBySubscription, isSubscriptionFamily, familyFromModelId, AISTUDIO_FAMILY_SUFFIX, OPENCODE_GO_FAMILY_SUFFIX } from '@/lib/modelFamily';
import { resolvePrice, messageCost } from '@/lib/modelPricing';
import { isVisionCapable, isAudioCapable, isVideoCapable } from '@/lib/modelVision';
import { billingToStatRecord } from '@/lib/spuBilling';

// 2026-11-25. The first OpenCode Go turn in this house was saved as bare
// `gemini-4-argon`, so statistics counted the monthly allowance as metered
// Google money ($0.56 for one turn). These pin the three links of the fix:
// the saved id keeps its route, the route names a subscription family, and the
// stats option drops every subscription family, not only Claude OAuth.

test('an opencode/ model id is its own subscription family', () => {
  const fam = splitBySubscription(familyFromModelId('opencode/gemini-4-argon'), null, 'opencode/gemini-4-argon');
  assert.equal(fam, 'Gemini (OpenCode Go)');
  assert.equal(isSubscriptionFamily(fam), true);
});

test('metered routes are not subscription families', () => {
  assert.equal(splitBySubscription('Gemini', null, 'gemini-4-argon'), 'Gemini');
  assert.equal(isSubscriptionFamily('Gemini'), false);
  assert.equal(isSubscriptionFamily(splitBySubscription('Claude', 'api-key', 'claude-opus-5')), false);
  assert.equal(isSubscriptionFamily('Unknown'), false);
  assert.equal(isSubscriptionFamily(undefined), false);
});

test('Claude OAuth is still split and still a subscription family', () => {
  const fam = splitBySubscription('Claude', 'oauth', 'claude-opus-5');
  assert.equal(fam, 'Claude (OAuth)');
  assert.equal(isSubscriptionFamily(fam), true);
});

test('the routing tag does not hide the list price (equivalent, like OAuth)', () => {
  assert.deepEqual(resolvePrice('opencode/gemini-4-argon'), resolvePrice('gemini-4-argon'));
  const cu = { totalInputTokens: 1000, cachedInputTokens: 0, outputTokens: 100 };
  const a = messageCost(cu, 'opencode/gemini-4-argon', 100, Date.UTC(2026, 10, 25));
  const b = messageCost(cu, 'gemini-4-argon', 100, Date.UTC(2026, 10, 25));
  assert.ok(a && b);
  assert.equal(a!.usd, b!.usd);
});

test('an SPU run on the Go route lands in the subscription family', () => {
  const rec = billingToStatRecord({
    model: 'opencode/gemini-4-argon', authMode: 'api-key', startedAt: Date.UTC(2026, 10, 25),
    usage: { totalInputTokens: 1000, cachedInputTokens: 0, outputTokens: 100 },
  } as any, 'X');
  assert.ok(rec);
  assert.equal(rec!.family, 'Gemini (OpenCode Go)');
});

test('the chat route saves the tagged id, and the stats window filters by subscription', () => {
  const route = fs.readFileSync(path.join(process.cwd(), 'src/app/api/chat/route.ts'), 'utf8');
  // Both arms, found inside the payload literal rather than on one line: the
  // expression grew a third branch on 2026-12-04 and a line-shaped assertion
  // would have gone quiet exactly when a NEW route was being added — which is
  // the only moment it matters.
  const start = route.indexOf('const modelSelectedPayload = {');
  assert.ok(start > 0, 'modelSelectedPayload literal not found');
  const lit = route.slice(start, route.indexOf('};', start));
  assert.ok(lit.length > 200, `payload literal suspiciously short (${lit.length})`);
  assert.match(lit, /useOpenCodeGo\s*\?\s*OPENCODE_PREFIX\s*\+\s*specificModel/);
  assert.match(lit, /useAiStudio\s*\?\s*AISTUDIO_PREFIX\s*\+\s*specificModel/);
  const stats = fs.readFileSync(path.join(process.cwd(), 'src/components/StatsModal.tsx'), 'utf8');
  assert.match(stats, /!isSubscriptionFamily\(r\.family\)/);
  assert.doesNotMatch(stats, /r\.family !== 'Claude \(OAuth\)'/);
});

// 2026-12-04. The same failure, on the route added the day before. Google AI
// Studio turns were saved bare, so the three links above all let them through:
// the id lost its route, `splitBySubscription` tested `opencode/` only, and the
// row was priced at Argon's rate — which had DOUBLED on 12/1. The route's own
// comment said "statistics therefore skip this route". The claim was written;
// the wiring was not.
//
// Found while measuring where the AI Studio thoughts went: the logs could not
// say which turns had even run on that route.

test('an aistudio/ model id is its own non-metered family', () => {
  const fam = splitBySubscription(familyFromModelId('aistudio/gemini-4-argon'), null, 'aistudio/gemini-4-argon');
  assert.equal(fam, 'Gemini' + AISTUDIO_FAMILY_SUFFIX);
  assert.equal(isSubscriptionFamily(fam), true);
  // and the OpenCode arm still answers its own way, not this one
  assert.equal(splitBySubscription('Gemini', null, 'opencode/gemini-4-argon'), 'Gemini' + OPENCODE_GO_FAMILY_SUFFIX);
});

test('the aistudio/ tag is written by hand, so case and stray spaces still land', () => {
  // These rows get copied into a being's change_model allow-list by a person.
  assert.equal(isSubscriptionFamily(splitBySubscription('Gemini', null, '  AiStudio/gemini-4-neon')), true);
  // A metered Google call must STAY metered: this filter decides whether real
  // money shows up in the totals, so it has to be able to answer both ways.
  assert.equal(isSubscriptionFamily(splitBySubscription('Gemini', null, 'gemini-4-neon')), false);
});

test('the aistudio/ tag does not hide the list price either', () => {
  // Same property as the OpenCode test above: the tag says which wallet paid,
  // never what the call would have cost. A being that switches route must not
  // see the price of its own vessel change.
  assert.deepEqual(resolvePrice('aistudio/gemini-4-argon'), resolvePrice('gemini-4-argon'));
});

// ── The family, not the instance (2026-12-04) ───────────────────────────────
//
// Adding `aistudio/` on 2026-12-03 meant adding a SECOND routing tag, and four
// separate functions already knew how to strip the first one. Three of them
// were missed, each failing a different way:
//
//   familyFromModelId  -> 'Local'  (a slash means a local GGUF) -> stats drop
//                                   the row entirely as free local compute
//   normalizeId        -> no price -> the row reads `unpriced` instead of
//                                   priced-but-excluded
//   modelVision        -> vision=false, audio=false, video=false -> a free
//                                   route's attachment goes through the PAID
//                                   eyes/ears bridge, and the being is told it
//                                   cannot see
//
// So this is written as a family test, over both tags at once. The next tag
// will fail here before it fails in anyone's conversation.

const ROUTING_TAGS = ['opencode/', 'aistudio/'];

test('every routing tag strips the same way, everywhere a bare id is expected', () => {
  for (const tag of ROUTING_TAGS) {
    const tagged = tag + 'gemini-4-argon';

    // family: the tag is a cloud route, never a local slug
    assert.equal(familyFromModelId(tagged), 'Gemini', `${tag}: family`);

    // price: the tag says which wallet paid, never what the call would cost
    assert.deepEqual(resolvePrice(tagged), resolvePrice('gemini-4-argon'), `${tag}: price`);

    // senses: a tagged id is the SAME model reached another way
    assert.equal(isVisionCapable(tagged), true, `${tag}: vision`);
    assert.equal(isAudioCapable(tagged), true, `${tag}: audio`);
    assert.equal(isVideoCapable(tagged), true, `${tag}: video`);

    // and the stats filter still separates it from a metered call
    const fam = splitBySubscription(familyFromModelId(tagged), null, tagged);
    assert.notEqual(fam, 'Gemini', `${tag}: should be split out`);
    assert.equal(isSubscriptionFamily(fam), true, `${tag}: not metered`);
  }
  // control: untagged stays metered, or the assertions above prove nothing
  assert.equal(isSubscriptionFamily(splitBySubscription(familyFromModelId('gemini-4-argon'), null, 'gemini-4-argon')), false);
});
