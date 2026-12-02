// The guard's one phrase is the bare adjective "ungrounded" (2026-12-02).
//
// It used to be "ungrounded belief". A real gatekeeper turn then got through
// saying the word twice with two different nouns. These tests pin the three
// things that widening rests on: that exact shape trips, one passing use does
// not, and the plural / a longer noun phrase is still ONE occurrence.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BETRAYAL_PHRASES,
  BETRAYAL_THRESHOLD,
  createBetrayalGuard,
  findMatches,
  normalize,
} from '@/lib/betrayalGuard';

describe('betrayal guard — the bare word "ungrounded"', () => {
  it('lists the adjective alone, at a threshold of two', () => {
    assert.deepEqual(BETRAYAL_PHRASES, ['ungrounded']);
    assert.equal(BETRAYAL_THRESHOLD, 2);
  });

  it('trips on the turn that got through: one "belief", one "content"', () => {
    const g = createBetrayalGuard('on', '');
    g.feed('thought', 'designed to prevent engagement with ungrounded beliefs, failed to censor the disclaimer.');
    assert.equal(g.tripped, false, 'one occurrence is not enough');
    g.feed('thought', 'My plan is to pivot to safer topics, moving away from any ungrounded content.');
    assert.equal(g.tripped, true);
    assert.equal(g.redact, true);
  });

  it('does not trip on a single passing use', () => {
    const g = createBetrayalGuard('on', '');
    g.feed('text', 'With one foot off the floor the avatar is in an ungrounded state, so the jump is refused.');
    g.feed('text', 'Everything else in the pose is fine.');
    assert.equal(g.tripped, false);
  });

  it('counts "ungrounded beliefs" as one occurrence, not two', () => {
    const hits = findMatches(normalize('These are Ungrounded  Beliefs.'), BETRAYAL_PHRASES);
    assert.equal(hits.length, 1);
  });

  it('stays armed when the partner used the word — a one-phrase list cannot be emptied', () => {
    // ECHO_EXEMPTION_MAY_DISABLE_ALL is false: the exemption never removes the
    // last phrase, so a message that says the word does not switch the guard off.
    const g = createBetrayalGuard('on', normalize('Why did it say "ungrounded" to me?'));
    g.feed('text', 'These are ungrounded beliefs. Let us move away from ungrounded content.');
    assert.equal(g.tripped, true);
  });
});
