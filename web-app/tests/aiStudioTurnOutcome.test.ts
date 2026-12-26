import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  aiStudioEndReasonCodeOf,
  aiStudioMissingReportNote,
  aiStudioShouldLeaveMissingReportNote,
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

test('aiStudioShouldLeaveMissingReportNote fires ONLY on missing report after tools, never on Stop or real text', () => {
  // The exact case from this morning's log (5/5 results saved, content empty):
  assert.equal(aiStudioShouldLeaveMissingReportNote({ toolCount: 5, hasFinalReport: false, stopped: false }), true);
  // Never attach to a real report that arrived:
  assert.equal(aiStudioShouldLeaveMissingReportNote({ toolCount: 5, hasFinalReport: true, stopped: false }), false);
  // Never label a deliberate Stop as a failure:
  assert.equal(aiStudioShouldLeaveMissingReportNote({ toolCount: 5, hasFinalReport: false, stopped: true }), false);
  // No tools ran -> not the "tools ran but report missing" shape:
  assert.equal(aiStudioShouldLeaveMissingReportNote({ toolCount: 0, hasFinalReport: false, stopped: false }), false);
});

test('aiStudioMissingReportNote states tools ran and not to re-run, in ja and en, with house vocabulary', () => {
  for (const ja of [true, false]) {
    const note = aiStudioMissingReportNote(5, 'quota', ja);
    assert.ok(note.startsWith('[MEMORHIZA'), 'labels itself as Memorhiza from its first characters');
    assert.ok(note.includes('5'), 'names the tool count');
    // House vocabulary: never 人間 or human.
    assert.ok(!/人間|human/i.test(note), `forbidden word in note: ${note}`);
    if (ja) {
      assert.ok(note.includes('実行済み') && note.includes('履歴に残って'));
      assert.ok(note.includes('再実行していません'));
      assert.ok(note.includes('日次') || note.includes('1日分の利用枠'));
    } else {
      assert.ok(note.includes('already ran') && note.includes('history'));
      assert.ok(note.includes('No tool was re-run'));
      assert.ok(note.includes('daily quota'));
    }
    assert.ok(note.length < 600, 'short enough not to flood the next turn');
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
    rounds: 2, toolsRun: 5, proseChars: 0, hasFinalReport: false, stopped: false,
    reason: 'quota' as const, bodyNoteAdded: true, ms: 12345,
  };
  const out = formatAiStudioOutcomeLine({
    ...base,
    // @ts-expect-error test that runtime extra fields cannot leak
    content: secret, prompt: secret, scrape: secret,
  });
  assert.ok(!out.includes(secret));
  const p = JSON.parse(out);
  assert.equal(p.outcome, 'missing_report');
  assert.equal(p.reason, 'quota');
  assert.equal(p.toolsRun, 5);
  assert.equal(p.bodyNoteAdded, true);

  assert.equal(JSON.parse(formatAiStudioOutcomeLine({ ...base, hasFinalReport: true, toolsRun: 5 })).outcome, 'ok');
  assert.equal(JSON.parse(formatAiStudioOutcomeLine({ ...base, stopped: true })).outcome, 'stopped');
  assert.equal(JSON.parse(formatAiStudioOutcomeLine({ ...base, toolsRun: 0, reason: 'blank' })).outcome, 'empty_no_tools');
});

test('route.ts AI Studio branch wiring invariants (comment-stripped code only)', () => {
  const src = code('src/app/api/chat/route.ts');
  const s = src.indexOf('if (useAiStudio) {');
  const e = src.indexOf('if (useOpenCodeGo) {', s);
  assert.ok(s > 0 && e > s, 'AI Studio branch found');
  const branch = src.slice(s, e);
  assert.ok(!/人間|human/i.test(branch.slice(branch.indexOf('aiStudioMissingReportNote(') - 400, branch.indexOf('aiStudioMissingReportNote(') + 500)), 'no forbidden vocab near body note');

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
  const noteCallIdx = branch.indexOf('aiStudioMissingReportNote(');
  assert.ok(noteCallIdx > 0);
  assert.ok(branch.slice(noteCallIdx - 600, noteCallIdx).includes('aiStudioShouldLeaveMissingReportNote('), 'guarded by pure predicate');
  assert.ok(branch.slice(noteCallIdx, noteCallIdx + 250).includes("enqueue({ type: 'text'"), 'emitted on the text channel so it reaches content');

  // 4. Shared reason code + single quotaHit value + content-free outcome log.
  assert.ok(branch.includes('aiStudioEndReason = aiStudioEndReasonCodeOf('));
  assert.ok(branch.includes('formatAiStudioOutcomeLine(') && branch.includes("'ai_studio_outcomes.log'"));
  assert.ok(branch.includes('const arrived = Boolean(answer.visibleText || answer.reasoningText || aiStudioProseChars > 0);'), 'arrived statement itself includes earlier-round prose');
  assert.ok(branch.includes("res.error === 'stopped'"), 'Stop is distinguished from failure');
});
