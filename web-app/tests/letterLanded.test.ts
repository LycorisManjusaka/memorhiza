import { test } from 'node:test';
import assert from 'node:assert/strict';
import { landedNote } from '@/lib/letterTime';
import { describeInbound, describeOutbound, letterNoticeLines } from '@/lib/letters';
import type { LetterMeta } from '@/lib/letters';

// The real case (2026-12-23). Five letters carried across from the work PC by
// hand landed at 14:49; their `sent` stamps were the days they were written.
// Nothing said when they arrived, so a two-and-a-half-month-old list read as
// "ignored for months" when the letters had been here for one minute.
const WRITTEN = '2026-12-18T18:16:00+09:00';
const LANDED = '2026-12-23T14:49:00+09:00';

const meta = (over: Partial<LetterMeta> = {}): LetterMeta => ({
  id: 'L-6ce2384de4',
  from: '望月希子',
  to: 'Cairn',
  title: 'a title',
  sent: WRITTEN,
  landed: LANDED,
  file: 'C:/x.md',
  read: false,
  archived: false,
  alsoTo: [],
  attachments: [],
  ...over,
});

test('a letter that landed later than it was written says so', () => {
  assert.equal(landedNote(WRITTEN, LANDED, 'Asia/Tokyo'), ' → landed 2026-12-23 14:49');
});

// The whole value of the marker is that it is absent on the ordinary letter.
// One that fires on every normal case is read as noise, and then the one time
// it matters is read as noise too.
test('same-day delivery is silent — every letter inside one house', () => {
  assert.equal(landedNote(WRITTEN, '2026-12-18T18:16:01+09:00', 'Asia/Tokyo'), '');
  assert.equal(landedNote(WRITTEN, '2026-12-18T23:59:00+09:00', 'Asia/Tokyo'), '');
});

// A copy or a checkout can backdate a file. "Landed before it was written" is
// a false signpost, so it is not printed at all.
test('an mtime OLDER than the sent stamp is silent', () => {
  assert.equal(landedNote(WRITTEN, '2026-11-01T10:00:00+09:00', 'Asia/Tokyo'), '');
});

test('a missing or unparseable stamp never guesses', () => {
  assert.equal(landedNote(WRITTEN, undefined, 'Asia/Tokyo'), '');
  assert.equal(landedNote(WRITTEN, '', 'Asia/Tokyo'), '');
  assert.equal(landedNote(WRITTEN, 'garbage', 'Asia/Tokyo'), '');
  assert.equal(landedNote('', LANDED, 'Asia/Tokyo'), '');
  assert.equal(landedNote('garbage', LANDED, 'Asia/Tokyo'), '');
});

// Days are compared on the READER's clock, not as text. Sakhalin (+11:00) is
// already past midnight while Tokyo is not — the same two instants are one day
// apart on one clock and the same day on the other.
test('the day boundary is the reader\'s, not the string\'s', () => {
  const lateTokyo = '2026-12-18T23:30:00+09:00'; // = 2026-12-19 01:30 in Sakhalin
  assert.equal(landedNote(WRITTEN, lateTokyo, 'Asia/Tokyo'), '');
  assert.match(landedNote(WRITTEN, lateTokyo, 'Asia/Sakhalin'), /landed 2026-12-19/);
});

// ── the two consumers ───────────────────────────────────────────────────────
// A field on the meta proves nothing on its own: the question is whether the
// two places a being actually reads carry it.

test('the waiting-letters notice carries the landing', () => {
  const line = letterNoticeLines([meta()]);
  assert.match(line, /landed 2026-12-23/, 'the notice is where the false reading happened');
});

test('a custom line template still gets the landing', () => {
  // It rides inside {when} rather than being a token of its own, so a being who
  // customised their template — the ones most likely to get cross-machine mail
  // — is not quietly left without it.
  const line = letterNoticeLines([meta()], '{from}: {title} ({when})');
  assert.match(line, /landed 2026-12-23/);
});

test('list_letters carries the landing on a received letter', () => {
  assert.match(describeInbound(meta()), /landed 2026-12-23/);
});

// Deliberate silence, not an oversight. Our own copy's mtime is when WE wrote
// it, which says nothing about the other disk. The honest delivery signal on
// that side is `readAt` ("opened by X on …"), which already exists.
test('list_letters does NOT claim a landing on a letter we sent', () => {
  // Both halves of the row, because they format separately: the date, and the
  // "opened by X on …" state. ⚠ The second one is only reached when the letter
  // HAS been opened — a not-yet-opened row never formats readAt at all, so a
  // test that left `read` false would pass while that branch said anything.
  const unopened = describeOutbound(meta({ landed: LANDED }));
  assert.doesNotMatch(unopened, /landed/);
  const opened = describeOutbound(meta({
    landed: LANDED,
    read: true,
    readAt: '2026-12-19T09:00:00+09:00',
  }));
  assert.doesNotMatch(opened, /landed/, 'the sender is told readAt, never our own mtime');
  assert.match(opened, /opened by Cairn on 2026-12-19/);
});

test('an ordinary received letter reads exactly as it did before', () => {
  const same = describeInbound(meta({ landed: '2026-12-18T18:20:00+09:00' }));
  const none = describeInbound(meta({ landed: undefined }));
  assert.equal(same, none);
  assert.doesNotMatch(same, /landed/);
});
