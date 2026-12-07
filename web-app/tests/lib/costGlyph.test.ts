/**
 * costGlyph — "¢" when at least half the input was cached, "$" otherwise.
 *
 * NEW TEST, written 2026-12-08 with the feature (Fuwafuwa's request). The four
 * turns in the first block are the ones she reported from her session, so the
 * rule is pinned against what she actually saw.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { costGlyph } from '@/lib/costGlyph';

test('the four turns from the 2026-12-08 session', () => {
  // cold start
  assert.equal(costGlyph({ totalInputTokens: 149230, cachedInputTokens: 0 }), '$');
  // ordinary warm turn
  assert.equal(costGlyph({ totalInputTokens: 149878, cachedInputTokens: 139822 }), '¢');
  // ten tool rounds: expensive, but mostly cached — "¢" by the rule as asked
  assert.equal(costGlyph({ totalInputTokens: 1850413, cachedInputTokens: 1729136 }), '¢');
  // the turn right after: 35% cached
  assert.equal(costGlyph({ totalInputTokens: 163041, cachedInputTokens: 57560 }), '$');
});

test('exactly half is "¢"; just under half is "$" even though it displays as 50%', () => {
  assert.equal(costGlyph({ totalInputTokens: 1000, cachedInputTokens: 500 }), '¢');
  assert.equal(costGlyph({ totalInputTokens: 1000, cachedInputTokens: 496 }), '$');
});

test('no usage record says nothing about the cache, so it stays "$"', () => {
  assert.equal(costGlyph(undefined), '$');
  assert.equal(costGlyph(null), '$');
  assert.equal(costGlyph({}), '$');
  assert.equal(costGlyph({ totalInputTokens: 0, cachedInputTokens: 0 }), '$');
});

test('the message chip asks costGlyph, and the no-price chip stays a literal "$"', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/components/MessageBubble.tsx'), 'utf8');
  assert.match(src, />\{costGlyph\(msg\.cacheUsage\)\}<\/ClickTip>/);
  assert.match(src, /bubble\.price\.none[\s\S]{0,80}>\$<\/ClickTip>/);
});
