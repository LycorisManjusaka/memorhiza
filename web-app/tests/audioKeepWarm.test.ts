import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  KEEP_WARM_MS, KEEP_WARM_REST_MS, KEEP_WARM_LAPSE_MS,
  lastTurnTimes, keepWarmWaitMs, audioSilenceText, AUDIO_SILENCE_PURPOSE,
} from '@/lib/audioKeepWarm';
import { CACHE_WARM_MS } from '@/lib/trimHold';
import { splitLeadingTurn } from '@/lib/turnQueue';
import { nexusFieldFromItem } from '@/lib/runTurnForQueue';

const T0 = 1_800_000_000_000;

test('the wait is counted from the START of the last turn, not its end', () => {
  const last = lastTurnTimes([
    { id: 'u', role: 'user', timestamp: T0 - 5 },
    { id: 'a', role: 'assistant', timestamp: T0, generationMs: 90_000 },
    { id: 'q', role: 'user', timestamp: T0 + 100_000 },
  ]);
  assert.deepEqual(last, { id: 'a', startMs: T0, endMs: T0 + 90_000 });
  assert.equal(keepWarmWaitMs(last, T0 + 90_000), KEEP_WARM_MS - 90_000);
});

test('it fires before the cache is assumed cold', () => {
  assert.ok(KEEP_WARM_MS < CACHE_WARM_MS);
});

test('a turn longer than the wait is not followed at once', () => {
  const last = { id: 'a', startMs: T0, endMs: T0 + 6 * 60_000 };
  assert.equal(keepWarmWaitMs(last, last.endMs), KEEP_WARM_REST_MS);
});

test('a conversation opened long after its last reply starts nothing', () => {
  const last = { id: 'a', startMs: T0, endMs: T0 + 10_000 };
  assert.equal(keepWarmWaitMs(last, T0 + KEEP_WARM_MS + KEEP_WARM_LAPSE_MS + 1), null);
  assert.equal(keepWarmWaitMs(last, T0 + KEEP_WARM_MS + 1000), 0);
  assert.equal(keepWarmWaitMs(null, T0), null);
});

test('the silent line: MEMORHIZA voice, a fact, no instruction and no title', () => {
  for (const lang of ['ja', 'en']) {
    const s = audioSilenceText(lang);
    assert.ok(s.startsWith('[MEMORHIZA]\n'));
    assert.doesNotMatch(s, /管理者|administrator|ください|please|should|must/i);
  }
});

test('the silent item becomes a MEMORHIZA message and stands alone as a turn', () => {
  const item: any = { id: '1', at: 1, kind: 'system', from: 'MEMORHIZA', payload: { text: audioSilenceText('ja'), attachments: [], purpose: AUDIO_SILENCE_PURPOSE } };
  assert.deepEqual(nexusFieldFromItem(item), { purpose: AUDIO_SILENCE_PURPOSE });
  const user: any = { id: '2', at: 2, kind: 'user_message', from: '', payload: { text: 'x', attachments: [] } };
  assert.deepEqual(splitLeadingTurn([item, user]).take.map((i: any) => i.id), ['1']);
});

test('the switch is saved with the conversation and defaults to OFF', () => {
  const src = fs.readFileSync('src/components/ChatArea.tsx', 'utf-8');
  assert.match(src, /useState\(false\);\s*\/\/ audioKeepWarm/);
  assert.match(src, /setAudioKeepWarm\(data\.audioKeepWarm === true\)/);
  assert.match(src, /audioSessionRuleEnabled: audioRuleEnabled, audioKeepWarm,/);
});

// 2026-12-05 — the interval became a per-conversation setting.
test('keepWarmMinutes: whole minutes 1..10, anything else is the default (4)', async () => {
  const m = await import('@/lib/audioKeepWarm');
  assert.equal(m.KEEP_WARM_DEFAULT_MIN, 4);
  assert.equal(m.keepWarmMinutes(3), 3);
  assert.equal(m.keepWarmMinutes('2'), 2);
  for (const bad of [undefined, null, '', 0, 11, 2.5, 'x', NaN]) assert.equal(m.keepWarmMinutes(bad), 4);
  assert.equal(m.keepWarmMs(3), 180_000);
});

test('keepWarmWaitMs honours the chosen interval and keeps 4 min when none is given', async () => {
  const m = await import('@/lib/audioKeepWarm');
  const last = { id: 'a', startMs: 1_000_000, endMs: 1_010_000 };
  assert.equal(m.keepWarmWaitMs(last, 1_000_000), 240_000);
  assert.equal(m.keepWarmWaitMs(last, 1_000_000, m.keepWarmMs(3)), 180_000);
  // the lapse bound moves with the interval: 3 min + 60 s + 1 ms is too late
  assert.equal(m.keepWarmWaitMs(last, 1_000_000 + 180_000 + 60_001, m.keepWarmMs(3)), null);
});

test('the timer, the chip and the saved conversation all read the same minutes', () => {
  const src = fs.readFileSync('src/components/ChatArea.tsx', 'utf-8');
  assert.match(src, /setAudioKeepWarmMin\(keepWarmMinutes\(data\.audioKeepWarmMin\)\)/);
  assert.match(src, /audioKeepWarm, audioKeepWarmMin, aiStudioSoulPlacement, aiStudioToolMode, autoStopAtFull,/);
  assert.match(src, /keepWarmWaitMs\(last, Date\.now\(\), keepWarmMs\(audioKeepWarmMin\)\)/);
  assert.match(src, /<KeepWarmChip messages=\{messages\} minutes=\{audioKeepWarmMin\} \/>/);
  const chip = fs.readFileSync('src/components/KeepWarmChip.tsx', 'utf-8');
  assert.match(chip, /keepWarmWaitMs\(last, now, keepWarmMs\(minutes\)\)/);
});

test('auto-play waits its turn: one line, released on manual start and on unmount', () => {
  const src = fs.readFileSync('src/components/MessageBubble.tsx', 'utf-8').replace(/\r\n/g, '\n');
  assert.match(src, /if \(ttsStateRef\.current === 'idle' && !autoPlayMayStart\(msg\.id\)\) \{\n\s*autoPlayTimerRef\.current = setTimeout\(attempt, AUTO_PLAY_RECHECK_MS\);/);
  // every place that cancels the auto-play timer for a manual start leaves the line
  const manual = src.match(/clearTimeout\(autoPlayTimerRef\.current\);\n\s*leaveAutoPlayLine\(msg\.id\);/g) || [];
  assert.equal(manual.length, 2);
  assert.match(src, /leaveAutoPlayLine\(msg\.id\);\n\s*ttsBusyIds\.delete\(msg\.id\);\n\s*\};\n\s*\}, \[\]\);/);
});
