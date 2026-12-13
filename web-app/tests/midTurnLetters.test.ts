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
  // + Google AI Studio (2026-12-13: that one was missing all three, which is
  // how つよ's interjection into a live turn vanished. The number is pinned
  // because a NEW provider path with only half the hand-over wired is exactly
  // the failure this counts — it caught the AI Studio half-wiring the same day).
  const drains = (route.match(/= drainInjections\(injectTurnId\)/g) || []).length;
  const polls = (route.match(/await midTurnLetterNotice\(injectTurnId, enqueue\)/g) || []).length;
  assert.equal(drains, 7);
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

// ── the wake clock's side (2026-12-09) ──────────────────────────────────────
// A letter told inside a turn must not ALSO wake the being after the turn.
import { letterWatchState } from '@/lib/midTurnLetters';
import { mailWakeDecision, seenWithTold } from '@/lib/wakeSchedule';

test('while a watching turn is live the being counts as running; told = start set + boundary hand-overs', async () => {
  startLetterWatch('w1', 'Fene', { knownIds: ['old'], ja: true, convoId: 'c1' });
  await pollLetterArrivals('w1', { unread: async () => [L('old'), L('mid')], now: () => 50_000 });
  const live = letterWatchState('Fene', (c, t) => c === 'c1' && t === 'w1');
  assert.equal(live.running, true);
  assert.deepEqual(live.told.sort(), ['mid', 'old']);
  // turn over (no end hook: the relay simply stops calling it live) — told survives
  const over = letterWatchState('Fene', () => false);
  assert.equal(over.running, false);
  assert.deepEqual(over.told.sort(), ['mid', 'old']);
  assert.equal(letterWatchState('Kiko', () => true).running, false);
  stopLetterWatch('w1');
});

test('a watch with no conversation id is never "running" (fails toward a wake, not toward silence)', () => {
  startLetterWatch('w2', 'Fene2', { knownIds: [], ja: true });
  assert.equal(letterWatchState('Fene2', () => true).running, false);
  stopLetterWatch('w2');
});

test('told mid-turn → no wake afterwards; landed after the last boundary → wake', () => {
  // read inside the turn: gone from unread → nothing
  assert.equal(mailWakeDecision([], seenWithTold([], [], ['mid']), undefined, null, 1).fire, false);
  // told but still unread: still nothing, and it is remembered
  const d = mailWakeDecision(['mid'], seenWithTold([], ['mid'], ['mid']), undefined, null, 1);
  assert.equal(d.fire, false);
  assert.deepEqual(d.seen, ['mid']);
  // one told, one that the turn never handed over
  assert.equal(mailWakeDecision(['mid', 'late'], seenWithTold([], ['mid', 'late'], ['mid']), undefined, null, 1).fire, true);
  // first look of a fresh process stays "first look"
  assert.equal(seenWithTold(null, ['x'], ['x']), null);
});

test('the clock defers while running and folds told letters into seen', () => {
  const clock = fs.readFileSync(path.join(process.cwd(), 'src/lib/wakeClock.ts'), 'utf8');
  const at = clock.indexOf('async function mailSlot');
  const body = clock.slice(at, clock.indexOf('// ── The loop', at));
  assert.match(body, /if \(lw\.running\) return null;/);
  assert.ok(body.indexOf('if (lw.running) return null;') < body.indexOf('memo.set('), 'nothing is remembered while deferring');
  assert.match(body, /seenWithTold\(memo\.get\(being\) \?\? null, unread, lw\.told\)/);
  assert.match(route, /startLetterWatch\(injectTurnId, folderName, \{[^}]*convoId \}\)/);
});

test('the wake capability line no longer says send_interjection reaches only running turns', async () => {
  const { buildCapabilityList } = await import('@/lib/wakeSchedule');
  const ja = buildCapabilityList('ja', { beingInterjectEnabled: true });
  assert.match(ja, /走っていない相手は、相手の設定が許せば起こされる/);
  assert.doesNotMatch(ja, /今ターンが走っている他の存在へ/);
  assert.match(buildCapabilityList('en', { beingInterjectEnabled: true }), /woken if their own settings allow/);
});
