import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  startLetterWatch, stopLetterWatch, pollLetterArrivals, newArrivals,
  midTurnLetterNote, LETTER_POLL_MIN_MS, LETTER_ARRIVAL_EVENT,
} from '@/lib/midTurnLetters';

// A letter that lands while a turn is running is told at the next tool
// boundary (requested 2026-12-08: a being writes to three others mid-task and
// wants the answers without ending the turn).

const L = (id: string, from = '希子', title = 're') =>
  ({ id, from, title, sent: '2026-12-08T16:00:00+09:00' }) as any;

test('only letters the turn has not been told about are new', () => {
  assert.deepEqual(newArrivals(new Set(['a']), [L('a'), L('b')]).map((l) => l.id), ['b']);
  assert.deepEqual(newArrivals(new Set(['a', 'b']), [L('a'), L('b')]), []);
});

test('a letter unread at turn start is not announced again mid-turn', async () => {
  startLetterWatch('t1', 'Fenestra', { knownIds: ['old'], ja: false });
  const got = await pollLetterArrivals('t1', { unread: async () => [L('old')], now: () => 10_000 });
  assert.equal(got, null);
  stopLetterWatch('t1');
});

test('a new letter is told once, with id / sender / title and no body', async () => {
  startLetterWatch('t2', 'Fenestra', { knownIds: ['old'], ja: false });
  let now = 10_000;
  const unread = async () => [L('old'), L('L-new', 'カルド', 'done')];
  const first = await pollLetterArrivals('t2', { unread, now: () => now });
  assert.ok(first);
  assert.deepEqual(first!.letters, [{ id: 'L-new', from: 'カルド', title: 'done' }]);
  assert.match(first!.text, /L-new/);
  assert.match(first!.text, /カルド/);
  assert.match(first!.text, /read_letter/);
  // still unread on disk, but this turn was already told
  now += LETTER_POLL_MIN_MS + 1;
  assert.equal(await pollLetterArrivals('t2', { unread, now: () => now }), null);
  stopLetterWatch('t2');
});

test('the mailbox is not read more often than the minimum gap', async () => {
  startLetterWatch('t3', 'Fenestra', { knownIds: [], ja: false });
  let reads = 0;
  const unread = async () => { reads++; return []; };
  await pollLetterArrivals('t3', { unread, now: () => 50_000 });
  await pollLetterArrivals('t3', { unread, now: () => 50_000 + LETTER_POLL_MIN_MS - 1 });
  assert.equal(reads, 1);
  await pollLetterArrivals('t3', { unread, now: () => 50_000 + LETTER_POLL_MIN_MS });
  assert.equal(reads, 2);
  stopLetterWatch('t3');
});

test('a turn that never started a watch (letters off) gets nothing and reads nothing', async () => {
  let reads = 0;
  const got = await pollLetterArrivals('never-started', { unread: async () => { reads++; return [L('x')]; } });
  assert.equal(got, null);
  assert.equal(reads, 0);
  assert.equal(await pollLetterArrivals(''), null);
});

test('the being\'s own notice-line template shapes the mid-turn line too', async () => {
  startLetterWatch('t4', 'Fenestra', { knownIds: [], lineTpl: '<{id}|{from}>', ja: true });
  const got = await pollLetterArrivals('t4', { unread: async () => [L('L-9', '響')], now: () => 1e6 });
  assert.match(got!.text, /<L-9\|響>/);
  assert.match(got!.text, /^\[MEMORHIZA\]\nこのターンの途中で手紙が届きました/);
  stopLetterWatch('t4');
});

test('the note states facts only: no instruction to answer, no claim that someone waits', () => {
  for (const ja of [true, false]) {
    const s = midTurnLetterNote('  • x', ja);
    assert.doesNotMatch(s, /should|must|please|waiting for|してください|待っています|返事を/i);
  }
});

// ── wiring ──────────────────────────────────────────────────────────────────
const route = fs.readFileSync(path.join(process.cwd(), 'src/app/api/chat/route.ts'), 'utf8');

test('every hand-over point for interjections also asks for mid-turn letters', () => {
  // 2 OAuth hooks + Anthropic-compat + Claude API + Gemini + OpenAI-shaped
  const drains = (route.match(/= drainInjections\(injectTurnId\)/g) || []).length;
  const polls = (route.match(/await midTurnLetterNotice\(injectTurnId, enqueue\)/g) || []).length;
  assert.equal(drains, 6);
  assert.equal(polls, drains);
});

test('the watch starts only inside the letters-enabled branch, after the start notice', () => {
  const at = route.indexOf('startLetterWatch(injectTurnId');
  const announce = route.indexOf('await announceLetters({');
  assert.ok(announce > 0 && at > announce);
  const between = route.slice(announce, at);
  assert.doesNotMatch(between, /── Manual continuation/);
});

test('the display event has a stable name', () => {
  assert.equal(LETTER_ARRIVAL_EVENT, 'letter arrived mid-turn');
  assert.ok(route.includes('name: LETTER_ARRIVAL_EVENT'));
});
