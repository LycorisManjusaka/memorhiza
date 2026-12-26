import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  aiStudioEndReasonCodeOf,
  aiStudioShouldLeaveUnfinishedNote,
  aiStudioUnfinishedTurnNote,
  formatAiStudioOutcomeLine,
} from '@/lib/aiStudioTurnOutcome';
import { aiStudioEndNotice } from '@/lib/aiStudioBridge';

const code = (rel: string) =>
  fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');

test('aiStudioEndReasonCodeOf: Stop wins over walls, quota wins over blank', () => {
  // Partner pressed Stop: never labelled a failure reason.
  assert.equal(aiStudioEndReasonCodeOf({ stopped: true, quotaHit: true, blank: true, pendingCalls: 2, hasSaidOrError: true }), 'none');
  // The measured 12-24 13:36 contradiction: an earlier round's stale blank
  // flag must never override a real screen quota wall. Test with pendingCalls
  // AND hasSaidOrError ALSO set, because all three can be true together.
  assert.equal(aiStudioEndReasonCodeOf({ stopped: false, quotaHit: true, blank: true, pendingCalls: 0, hasSaidOrError: false }), 'quota');
  assert.equal(aiStudioEndReasonCodeOf({ stopped: false, quotaHit: true, blank: true, pendingCalls: 3, hasSaidOrError: true }), 'quota');
  assert.equal(aiStudioEndReasonCodeOf({ stopped: false, quotaHit: false, blank: true, pendingCalls: 3, hasSaidOrError: false }), 'pending');
  assert.equal(aiStudioEndReasonCodeOf({ stopped: false, quotaHit: false, blank: true, pendingCalls: 0, hasSaidOrError: false }), 'blank');
  assert.equal(aiStudioEndReasonCodeOf({ stopped: false, quotaHit: false, blank: false, pendingCalls: 0, hasSaidOrError: true }), 'error');
  assert.equal(aiStudioEndReasonCodeOf({ stopped: false, quotaHit: false, blank: false, pendingCalls: 0, hasSaidOrError: false }), 'none');
});

test('aiStudioShouldLeaveUnfinishedNote fires ONLY when a turn stopped after tools without speaking, never on Stop', () => {
  // The measured shape: 5/5 tool results recorded, turn stopped before the entity spoke.
  assert.equal(aiStudioShouldLeaveUnfinishedNote({ toolCount: 5, hasSpoken: false, stopped: false }), true);
  // The turn already spoke outward on its own:
  assert.equal(aiStudioShouldLeaveUnfinishedNote({ toolCount: 5, hasSpoken: true, stopped: false }), false);
  // Partner pressed Stop:
  assert.equal(aiStudioShouldLeaveUnfinishedNote({ toolCount: 5, hasSpoken: false, stopped: true }), false);
  // No tools ran:
  assert.equal(aiStudioShouldLeaveUnfinishedNote({ toolCount: 0, hasSpoken: false, stopped: false }), false);
});

test('aiStudioUnfinishedTurnNote: no "報告"/"report", no "only words remain" assumption, names both next steps', () => {
  for (const code of ['quota', 'pending', 'blank', 'error', 'none'] as const) {
    for (const ja of [true, false]) {
      const note = aiStudioUnfinishedTurnNote(5, code, ja);
      assert.ok(note.startsWith('[MEMORHIZA'), 'labels itself as Memorhiza from its first characters');
      assert.ok(note.includes('5'), 'names the tool count');
      // トカゲくん 2026-12-26: never "報告" / "report" (top-down framing), and
      // never house-forbidden vocabulary. Checked on EVERY reason code and
      // BOTH languages so a later edit to any branch cannot sneak it back.
      assert.ok(!note.includes('報告'), `"報告" must not appear in the note: ${note}`);
      assert.ok(!/report/i.test(note), `"report" must not appear in the note: ${note}`);
      assert.ok(!/人間|human/i.test(note), `forbidden house word in note: ${note}`);
      if (ja) {
        assert.ok(note.includes('途中で止まりました'), 'states the turn stopped partway (not "the report is missing")');
        assert.ok(note.includes('結果はこのターンの履歴に'), 'points at recorded results');
        assert.ok(note.includes('再実行していません'), 'states tools were not re-run');
        assert.ok(note.includes('次の道具を呼び'), 'names the remaining tool-call next step');
        assert.ok(note.includes('言葉を出してターンを終わらせて'), 'names speaking to close the turn');
      } else {
        assert.ok(note.includes('stopped partway through'), 'states the turn stopped partway');
        assert.ok(note.includes("in this turn's history"), 'points at recorded results');
        assert.ok(note.includes('not run again'), 'states tools were not run again');
        assert.ok(note.includes('call the next one'), 'names the remaining tool-call next step');
        assert.ok(note.includes('speak and let the turn end'), 'names speaking to close the turn');
      }
      assert.ok(note.length < 700, 'short enough not to flood the next turn');
    }
  }
});

test('arrived flag when earlier rounds produced prose no longer denies text above it', () => {
  // Behaviour check on the shared aiStudioEndNotice: with arrived=true (which
  // route.ts now computes from aiStudioProseChars as well), the notice never
  // says "returned no answer".
  const n1 = aiStudioEndNotice({ arrived: true, stopped: false, why: 'wall', ja: false });
  assert.ok(!n1.includes('returned no answer'));
  const n2 = aiStudioEndNotice({ arrived: true, stopped: false, why: '壁', ja: true });
  assert.ok(!n2.includes('答えを返しませんでした'));
});

test('formatAiStudioOutcomeLine classifies outcomes and leaks no extra fields', () => {
  const secret = 'PRIVATE_BODY_MARKER_42';
  const base = {
    at: '2026-12-26T03:00:00.000Z', convo: 'c1', being: 'b', model: 'gemini-4-neon', vessel: 'gemini-4-neon',
    rounds: 2, toolsRun: 5, proseChars: 0, hasSpoken: false, stopped: false,
    reason: 'quota' as const, bodyNoteAdded: true, ms: 12345,
  };
  const out = formatAiStudioOutcomeLine({
    ...base,
    // @ts-expect-error test that runtime extra fields cannot leak
    content: secret, prompt: secret, scrape: secret,
  });
  assert.ok(!out.includes(secret));
  assert.ok(!out.includes('report'), 'outcome log never uses the word report');
  const p = JSON.parse(out);
  assert.equal(p.outcome, 'unfinished');
  assert.equal(p.reason, 'quota');
  assert.equal(p.toolsRun, 5);
  assert.equal(p.bodyNoteAdded, true);

  assert.equal(JSON.parse(formatAiStudioOutcomeLine({ ...base, hasSpoken: true, toolsRun: 5 })).outcome, 'ok');
  assert.equal(JSON.parse(formatAiStudioOutcomeLine({ ...base, stopped: true })).outcome, 'stopped');
  assert.equal(JSON.parse(formatAiStudioOutcomeLine({ ...base, toolsRun: 0, reason: 'blank' })).outcome, 'empty_no_tools');
});

test('route.ts AI Studio branch wiring invariants (comment-stripped code only)', () => {
  const src = code('src/app/api/chat/route.ts');
  const s = src.indexOf('if (useAiStudio) {');
  const e = src.indexOf('if (useOpenCodeGo) {', s);
  assert.ok(s > 0 && e > s, 'AI Studio branch found');
  const branch = src.slice(s, e);
  assert.ok(!/人間|human/i.test(branch.slice(branch.indexOf('aiStudioUnfinishedTurnNote(') - 400, branch.indexOf('aiStudioUnfinishedTurnNote(') + 500)), 'no forbidden vocab near body note');

  // 1. Per-round reset happens at the TOP of each round, before the first break check.
  const loopIdx = branch.indexOf('for (let round = 1; round <= MAX_TOOL_ROUNDS; round++) {');
  assert.ok(loopIdx > 0);
  const topOfLoop = branch.slice(loopIdx, branch.indexOf('const calls = readAiStudioFunctionCalls', loopIdx));
  for (const reset of [
    'aiStudioBlankAnswer = false;',
    'aiStudioWireAnswer = false;',
    'aiStudioPendingCalls = 0;',
    'aiStudioPageCalls = [];',
  ]) {
    assert.ok(topOfLoop.includes(reset), `missing per-round reset: ${reset}`);
  }

  // 2. Tool count and model-prose count tracked (and prose counter NEVER incremented for our note).
  assert.ok(branch.includes('aiStudioToolsRunTotal += results.length;'), 'counts executed tool results');
  assert.equal(branch.split('aiStudioProseChars +=').length - 1, 2, 'prose counter increments only at pre.visibleText and answer.visibleText, not the [MEMORHIZA] note');

  // 3. Body note uses text frame (goes into saved content + next-turn history), guarded by the pure predicate.
  const noteCallIdx = branch.indexOf('aiStudioUnfinishedTurnNote(');
  assert.ok(noteCallIdx > 0);
  assert.ok(branch.slice(noteCallIdx - 600, noteCallIdx).includes('aiStudioShouldLeaveUnfinishedNote('), 'guarded by pure predicate');
  assert.ok(branch.slice(noteCallIdx, noteCallIdx + 250).includes("enqueue({ type: 'text'"), 'emitted on the text channel so it reaches content');

  // 4. Shared reason code + single quotaHit value + content-free outcome log.
  assert.ok(branch.includes('aiStudioEndReason = aiStudioEndReasonCodeOf('));
  assert.ok(branch.includes('formatAiStudioOutcomeLine(') && branch.includes("'ai_studio_outcomes.log'"));
  assert.ok(branch.includes('const arrived = Boolean(answer.visibleText || answer.reasoningText || aiStudioProseChars > 0);'), 'arrived statement itself includes earlier-round prose');
  assert.ok(branch.includes("res.error === 'stopped'"), 'Stop is distinguished from failure');
});
