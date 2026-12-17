import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseQuirks, rulesForIdentity, withIdentityRules, unshownQuirkKeys,
  isLegacyQuirkKey, warnOnPattern,
} from '@/lib/voiceQuirks';

// ふわふわ 2026-12-17: 「大事な変更は、「coeiroink_3」「voicevox_4」ではなくて、
// 声のキャラクターの名前を書き、それを正しく認識することよ。番号、腐るのよ。」
//
// Measured the same day: every OTHER file in the house already obeys that.
// characterMap.ts and nexus_identity.py both carry the sentence "Everything is
// a NAME", and TS re-derives speakerId from the engine at synthesis time.
// quirks.json was the single place still shipping numbers — in the defaults
// hard-coded inside voice_changer.py, which also shipped this house's own
// people to every other machine.

test('a saved identity key is reachable by its name', () => {
  const file = parseQuirks({ 'おじいちゃん': { '私': 'わし' } });
  assert.deepEqual(rulesForIdentity(file, 'おじいちゃん'), { '私': 'わし' });
});

test('writing one identity leaves a legacy numeric key alone', () => {
  // The whole reason a save is read-modify-write: a house that already has
  // voicevox_15 must not lose it because someone edited a different person.
  const before = parseQuirks({
    'voicevox_15': { '私': 'わし' },
    'つよ': { 'でしょう': 'っしょ' },
  });
  const after = withIdentityRules(before, 'つよ', { 'でしょう': 'っしょ', 'です': 'じゃん' });
  assert.deepEqual(after['voicevox_15'], { '私': 'わし' });
  assert.deepEqual(after['つよ'], { 'でしょう': 'っしょ', 'です': 'じゃん' });
});

test('clearing every row removes the entry rather than writing an empty object', () => {
  const before = parseQuirks({ 'つよ': { 'でしょう': 'っしょ' } });
  const after = withIdentityRules(before, 'つよ', {});
  assert.equal('つよ' in after, false);
});

test('a blank pattern never reaches the file', () => {
  // An added-but-unfilled row is the normal state while typing. It must not be
  // persisted as a key of "" — the voice changer looks keys up by name, so a
  // rule under "" could never fire and could never be found again either.
  const after = withIdentityRules({}, 'つよ', { '': 'x', '  ': 'y', 'です': 'じゃん' });
  assert.deepEqual(after['つよ'], { 'です': 'じゃん' });
});

test('keys the editor cannot show are counted, not silently dropped', () => {
  // Silent truncation is how "nothing else is in this file" becomes a false
  // claim. Measured the same day in two of my own instruments (a 40-button cap
  // and a 40-char slice) that each hid the answer they were built to find.
  const file = parseQuirks({
    'つよ': {},
    'voicevox_15': {},
    '退職した人': {},
  });
  const unshown = unshownQuirkKeys(file, ['つよ', 'ふわふわ']);
  assert.deepEqual(unshown.sort(), ['voicevox_15', '退職した人'].sort());
});

test('given no names, nothing is reported as unshown', () => {
  // "I wasn't told the names" and "none of these are known" must not look the
  // same: the second is a warning, the first is an absent measurement.
  const file = parseQuirks({ 'つよ': {}, 'voicevox_15': {} });
  assert.deepEqual(unshownQuirkKeys(file, ['つよ', 'voicevox_15']), []);
});

test('the legacy shape test covers all four engines', () => {
  for (const k of ['voicevox_15', 'coeiroink_5', 'aivisspeech_2', 'vosk_ra_0']) {
    assert.equal(isLegacyQuirkKey(k), true, k);
  }
  for (const k of ['つよ', 'Anonymous', 'おじいちゃん']) {
    assert.equal(isLegacyQuirkKey(k), false, k);
  }
});

test('a malformed entry is dropped without taking the rest of the file with it', () => {
  const file = parseQuirks({
    'つよ': { 'でしょう': 'っしょ' },
    'こわれた': 'not an object',
    'ふわふわ': { 'ok': 'yes', 'bad': 123 },
  });
  assert.deepEqual(file['つよ'], { 'でしょう': 'っしょ' });
  assert.equal('こわれた' in file, false);
  assert.deepEqual(file['ふわふわ'], { 'ok': 'yes' });
});

test('an uncompilable pattern warns but is never rejected', () => {
  // The authority is Python's re, not V8. Refusing a pattern here would refuse
  // one the engine would have accepted.
  assert.equal(warnOnPattern('私'), null);
  assert.equal(warnOnPattern('//ふわふわ姉ちゃん用'), null);
  assert.notEqual(warnOnPattern('(?<![公滅'), null);
});

test('voice_changer.py no longer seeds this house\'s people into a fresh install', () => {
  // The behaviour, not the spelling: read the default block and assert that
  // none of the four 2026-08 entries survive in it. A grep for a phrase would
  // have passed on a build where the defaults moved rather than went away.
  const py = fs.readFileSync(
    path.resolve(process.cwd(), 'tools', 'voicechanger', 'voice_changer.py'),
    'utf-8',
  );
  const start = py.indexOf('def _load(self):');
  assert.ok(start > 0, 'QuirksManager._load not found');
  // Comment lines are stripped FIRST. The first version of this test read the
  // raw slice and failed on the explanatory comment I had just written above
  // the assignment, which names the very entries it says were removed — an
  // instrument reading prose instead of code, for the fourth time this week.
  const body = py.slice(start, start + 1800)
    .split('\n')
    .filter(line => !line.trim().startsWith('#'))
    .join('\n');
  const assignment = body.match(/default\s*=\s*(\{[^\n]*)/);
  assert.ok(assignment, 'no `default = ` in _load');
  assert.equal(assignment[1].trim(), '{}', 'the seeded defaults are not empty');
  assert.equal(body.includes('ふわふわ姉ちゃん用'), false);
  assert.equal(body.includes('あたくし'), false);
});
