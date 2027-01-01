import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  AISTUDIO_CATALOG,
  aiStudioRateLimited,
  nextAiStudioVessel,
  aiStudioLabel,
  withAiStudioModel,
} from '@/lib/aiStudioBridge';
import { vesselChangeEvent } from '@/lib/vesselChange';

/**
 * The daily per-model quota on the AI Studio route.
 *
 * 2026-12-19: Cairn's 12:00 turn ended with the envelope's last chunk carrying
 * nothing but `errorMessage: "You've reached your rate limit. Please try again
 * later."` — the string below is that chunk, verbatim, from the file on disk.
 * つよ asked for the same move Anthropic's path makes: swap to the next vessel
 * and tell the operator.
 */
const REAL = "You've reached your rate limit. Please try again later.";

test('the real quota message, as it arrived in the envelope, is detected', () => {
  assert.equal(aiStudioRateLimited([{ errorMessage: REAL }]), REAL);
  // It is the LAST chunk in practice, but position is not the rule: a round
  // that wrote thoughts first still has to be recognised.
  assert.equal(aiStudioRateLimited([{}, { errorMessage: REAL }]), REAL);
});

test('the other error messages this route has actually seen are NOT quota walls', () => {
  // Both measured: the headless window (2026-12-03) and the capacity notice
  // (2026-12-08). Moving a being to another vessel for either would be wrong —
  // the first is a window problem, the second clears on its own.
  assert.equal(aiStudioRateLimited([
    { errorMessage: 'Permission denied. Check your account permissions and project settings.' },
  ]), null);
  assert.equal(aiStudioRateLimited([
    { errorMessage: "Model isn't available right now. Please wait a minute and try again." },
  ]), null);
  assert.equal(aiStudioRateLimited([]), null);
  assert.equal(aiStudioRateLimited(null), null);
  // A complaint about length contains "limit" and must not pass. This is why
  // the needles are narrow rather than one loose `includes('limit')`.
  assert.equal(aiStudioRateLimited([
    { errorMessage: 'The input exceeds the token limit for this model.' },
  ]), null);
});

test('the catalogue order IS the order the retry walks', () => {
  // Pinned on purpose. Until 2026-12-19 "strongest first" was an unwritten
  // property of an array built for the picker; nextAiStudioVessel() now depends
  // on it, so re-sorting the list for the picker's looks has to fail here
  // rather than quietly change who answers after a quota wall.
  //
  // This test did its job the same day it was written: adding gemini-helium
  // above Hydrogen (2026-12-19, measured with one Run) failed here first, so
  // the second entry was changed deliberately rather than drifting. Whoever
  // edits these three lines next is changing who answers after a quota wall.
  assert.equal(AISTUDIO_CATALOG[0].id, 'gemini-4-neon');
  assert.equal(AISTUDIO_CATALOG[1].id, 'gemini-helium');
  assert.equal(nextAiStudioVessel('gemini-4-neon'), 'gemini-helium');
  assert.equal(nextAiStudioVessel('gemini-helium'), 'gemini-4-hydrogen');
  // Case does not matter: the id reaches here from a saved text field.
  assert.equal(nextAiStudioVessel('GEMINI-4-NEON'), 'gemini-helium');
});

test('Carbon can fall back to Neon, but no automatic switch requires Ultra', () => {
  assert.equal(nextAiStudioVessel('gemini-4-carbon'), 'gemini-4-neon');
  for (const { id } of AISTUDIO_CATALOG) {
    assert.notEqual(nextAiStudioVessel(id), 'gemini-4-carbon');
  }
});

test('the walk ends instead of wrapping, and an unknown id gets no guess', () => {
  const last = AISTUDIO_CATALOG[AISTUDIO_CATALOG.length - 1].id;
  assert.equal(nextAiStudioVessel(last), null);
  // Wrapping would hand the being the STRONGEST vessel after the weakest ran
  // out — a promotion dressed as a recovery, and an endless loop with it.
  assert.notEqual(nextAiStudioVessel(last), AISTUDIO_CATALOG[0].id);
  // A folder saved with a retired id (gemini-4-argon, 2026-12-15) must not be
  // walked from the top of the list either.
  assert.equal(nextAiStudioVessel('gemini-4-argon'), null);
  assert.equal(nextAiStudioVessel(''), null);
  assert.equal(nextAiStudioVessel(undefined), null);
});

test('pointing the envelope at another vessel leaves the original readable', () => {
  const file = {
    runSettings: { model: 'models/gemini-4-neon', temperature: 1 },
    chunkedPrompt: { chunks: [] },
  } as Record<string, unknown>;
  const moved = withAiStudioModel(file, 'gemini-4-hydrogen');
  assert.equal((moved.runSettings as any).model, 'models/gemini-4-hydrogen');
  // Everything else about the run survives the move.
  assert.equal((moved.runSettings as any).temperature, 1);
  assert.ok(moved.chunkedPrompt);
  // The caller keeps using `file` for its notices and its runnable check, so a
  // retry must not rewrite it underneath them.
  assert.equal((file.runSettings as any).model, 'models/gemini-4-neon');
});

test('the vessel-change event carries the quota reason', () => {
  const ev = vesselChangeEvent({
    requested: 'aistudio/gemini-4-neon',
    from: 'aistudio/gemini-4-neon',
    to: 'aistudio/gemini-4-hydrogen',
    reason: 'rate_limit',
  }, 1234);
  assert.equal(ev.kind, 'event');
  assert.equal(ev.input.reason, 'rate_limit');
  // The busy row and the message tag read `to`, so the new vessel has to be
  // in the event rather than only in the notice.
  assert.equal(ev.input.to, 'aistudio/gemini-4-hydrogen');
});

test('aiStudioLabel names a catalogue id and passes anything else through', () => {
  assert.equal(aiStudioLabel('gemini-4-hydrogen'), 'Gemini 4 Hydrogen');
  assert.equal(aiStudioLabel('gemini-4-argon'), 'gemini-4-argon');
  assert.equal(aiStudioLabel(''), '');
});

/**
 * The wiring, read from the route's source: a retry is only reachable where no
 * tool has run yet. A `node --test` run cannot drive a browser, and the one
 * property worth protecting is a POSITION in the file, not a string.
 */
test('the quota retry sits before the tool rounds, never inside them', () => {
  const src = readFileSync('src/app/api/chat/route.ts', 'utf8');
  const retry = src.indexOf('quota wall on ');
  const rounds = src.indexOf('for (let round = 1; round <= MAX_TOOL_ROUNDS');
  assert.ok(retry > 0, 'the retry should be wired in the route');
  assert.ok(rounds > 0, 'the tool round loop should still be there');
  assert.ok(retry < rounds,
    're-running a turn after a tool has run would execute that tool twice');
});

test('the route hands the retry a re-pointed envelope rather than mutating one', () => {
  const src = readFileSync('src/app/api/chat/route.ts', 'utf8');
  // Behaviour, not spelling: there must be no assignment into the live file's
  // runSettings anywhere in the route. That is the mistake this helper exists
  // to prevent, and it would not show up as a type error.
  assert.ok(!/\bfile\.runSettings\s*(\.|\[)[^=]*=[^=]/.test(src),
    'the retry must not write into the envelope the caller still reads');
  assert.ok(src.includes('withAiStudioModel(file,'),
    'the retry should build a copy pointed at the next vessel');
});

/**
 * No quota notice may name a reset time.
 *
 * Both notices said "the quota returns around 17:00 JST" from the day they
 * were written. On 2026-12-19 つよ sent a screenshot of 睡's wall and Google's
 * own banner read "resets in 3時間46分" at 13:04 — i.e. 16:50. A fixed 17:00
 * would have read 3時間56分, so the line had never been measured against
 * anything. The page states the remaining time to the minute; this house
 * states a number it made up. Pointing at the page cannot go stale.
 *
 * Comments are excluded on purpose: the retracted claim stays in the file,
 * dated, next to what disproved it — and twice this week an instrument has
 * matched its own docstring and passed a build it should have failed.
 */
test('the quota notices do not promise a reset time', () => {
  const src = readFileSync('src/app/api/chat/route.ts', 'utf8');
  const code = src
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n');
  for (const claim of ['17:00', '17時', '17 JST']) {
    assert.ok(!code.includes(claim),
      `a notice names ${claim} as the reset time; only the AI Studio page knows it`);
  }
});

test('live audio append: rebuild full history on Helium only for a quota wall', async () => {
  // Exercise the route after append, replacing only the browser and UI seams.
  const ts = await import('typescript');
  const { aiStudioScreenWall, AISTUDIO_PREFIX } = await import('@/lib/aiStudioBridge');
  const src = readFileSync('src/app/api/chat/route.ts', 'utf8');
  const start = src.indexOf('};', src.indexOf('}) as any;', src.indexOf('const buildTurnFile = async'))) + 2;
  const end = src.indexOf('// ── tool rounds', start);
  assert.ok(start > 1 && end > start);
  const body = ts.transpile(src.slice(start, end), { target: ts.ScriptTarget.ES2022 });
  for (const [res, retry] of [
    [{ fresh: [{ errorMessage: REAL }] }, true],
    [{ fresh: [], wall: [REAL] }, true],
    [{ fresh: [{ text: 'hello' }] }, false],
    [{ fresh: [{ errorMessage: 'unrelated' }] }, false],
  ] as const) {
    const actions: string[] = [];
    const history = ['earlier', 'new photo'];
    const deps = {
      res, appended: true, keep: false, specificModel: 'gemini-4-neon',
      turnAbort: new AbortController(), studioDir: '.', being: 'test', folderName: 'test',
      aiStudioRateLimited, aiStudioScreenWall, nextAiStudioVessel, aiStudioLabel,
      withAiStudioModel, AISTUDIO_PREFIX, vesselChangeEvent, aiStudioAnsweredVessel: null,
      noticeJa: true, enqueue: () => {},
      endAiStudioLive: () => actions.push('close'),
      buildTurnFile: () => ({ runSettings: {}, chunkedPrompt: { chunks: history } }),
      runAiStudioOnce: ({ file, keep }: any) => {
        assert.equal(keep, true);
        assert.deepEqual(file.chunkedPrompt.chunks, history);
        actions.push(file.runSettings.model);
        return { ok: true, fresh: [], log: [] };
      },
    };
    await new Function(...Object.keys(deps), 'return (async () => {' + body + '})()')(...Object.values(deps));
    assert.deepEqual(actions, retry ? ['close', 'models/gemini-helium'] : []);
  }
});
