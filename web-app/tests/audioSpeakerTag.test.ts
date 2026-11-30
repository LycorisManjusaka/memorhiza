import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { withSpeakerTag, hasSpeakerTag, nameWorthTagging } from '@/lib/audioSpeakerTag';

// トカゲくん 2026-11-30: an audio-session message that is TYPED carries no
// "[Name]" tag, so it used to arrive with no speaker and every reader fell back
// to "Anonymous". Tag it when it isn't tagged already — the same rule as the
// non-audio send.

test('typed text gets the sender tag, in the non-audio form', () => {
  assert.equal(withSpeakerTag('確認した、ありがとう', 'トカゲくん'), '[トカゲくん]\n確認した、ありがとう');
});

test('a transcript is left exactly as it is', () => {
  const transcript = '[ふわふわ] こんにちは\n[睡] やっほ';
  assert.equal(withSpeakerTag(transcript, 'トカゲくん'), transcript);
});

test('text already tagged by the non-audio form is not double-tagged', () => {
  assert.equal(withSpeakerTag('[トカゲくん]\nやあ', 'トカゲくん'), '[トカゲくん]\nやあ');
});

test('a [MEMORHIZA] line is a tag too', () => {
  const line = '[MEMORHIZA]\nオーディオセッション：…';
  assert.equal(withSpeakerTag(line, 'トカゲくん'), line);
});

test('the three no-person names skip the tag, exactly and not case-folded', () => {
  for (const n of ['', '   ', 'User', 'Anonymous']) {
    assert.equal(withSpeakerTag('やあ', n), 'やあ', `name ${JSON.stringify(n)}`);
    assert.equal(nameWorthTagging(n), false);
  }
  // Someone really registered in lower case is a person, and gets a tag.
  assert.equal(withSpeakerTag('やあ', 'user'), '[user]\nやあ');
  assert.equal(nameWorthTagging('user'), true);
});

test('a leading [->Name] is an address, not a speaker, so the text is tagged', () => {
  assert.equal(hasSpeakerTag('[->謡]\n見て'), false);
  assert.equal(withSpeakerTag('[->謡]\n見て', 'トカゲくん'), '[トカゲくん]\n[->謡]\n見て');
});

test('a bracket that is not at the start does not count as a tag', () => {
  assert.equal(hasSpeakerTag('これは [テスト] です'), false);
  assert.equal(withSpeakerTag('これは [テスト] です', 'トカゲくん'), '[トカゲくん]\nこれは [テスト] です');
});

test('an unclosed bracket is not a tag', () => {
  assert.equal(hasSpeakerTag('[これは\n閉じていない'), false);
});

test('the name is trimmed into the tag', () => {
  assert.equal(withSpeakerTag('やあ', '  つよ  '), '[つよ]\nやあ');
});

// ── The senders ─────────────────────────────────────────────────────────────
// Four places send audio-session text. All four must go through the rule, or
// the one that doesn't is the one that arrives as Anonymous.

test('InputArea tags audio-session sends and still tags non-audio ones', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/components/InputArea.tsx'), 'utf8');
  assert.match(src, /if \(vrchatMode\) \{\s*\n\s*finalText = withSpeakerTag\(text, trimmedName\);/);
  assert.match(src, /\} else if \(nameWorthTagging\(trimmedName\)\) \{/);
  // The identity lives in this component; ChatArea's auto-senders read it here.
  assert.match(src, /getUserName: \(\) => userName/);
});

test("ChatArea's three auto-senders tag their text", () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/components/ChatArea.tsx'), 'utf8');
  // keep-warm (words waiting), photo-as-interjection, photo-as-message.
  assert.equal((src.match(/withSpeakerTag\(/g) || []).length, 3);
  assert.match(src, /handleSendRef\.current\?\.\(withSpeakerTag\(words, who\), \[\], \{ from: who \}\)/);
});
