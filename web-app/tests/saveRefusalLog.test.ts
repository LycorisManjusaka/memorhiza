import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { formatSaveRefusal, classifyRefusal } from '@/lib/saveRefusalLog';

// A refused save is how a finished turn disappears: the model answered, the
// bytes never landed, and the only trace was a console.warn in the launcher
// window. 謡 asked on 2026-12-04 whether a refusal ate her 11:01:42 retry and
// the answer had to be "the record is gone". These tests hold the line that
// makes that answer possible next time.

test('the pair gets a verdict, and an absent verdict is not a third diagnosis', () => {
  // from X, by X -> one writer saved twice. from X, by Y -> a different writer
  // holds the disk; that is the shape that loses work (カルド 2026-12-01).
  // MEASURED 2026-10-28 in fsStorage: with `by` alone, two refusals could not
  // be classified at all, which is why both ids exist.
  assert.equal(classifyRefusal('tab_a', 'tab_a'), 'raced-self');
  assert.equal(classifyRefusal('tab_a', 'tab_b'), 'other-writer');
  assert.equal(classifyRefusal('runner_1', 'tab_b'), 'other-writer');
  // No writer recorded for the disk version: the pair cannot answer. Saying
  // "raced-self" or "other-writer" here would be inventing the answer.
  assert.equal(classifyRefusal('tab_a', null), 'unknown-by');
  assert.equal(classifyRefusal('tab_a', ''), 'unknown-by');
  assert.equal(classifyRefusal('tab_a', '   '), 'unknown-by');
  assert.equal(classifyRefusal(null, 'tab_b'), 'unknown-from');
});

test('a missing field reads as "-" so the columns never shift', () => {
  // The file is read by a human scanning for a lost turn. A dropped field that
  // silently shortens the line turns `by=` into whatever came after it.
  const line = formatSaveRefusal({
    at: Date.parse('2026-12-04T02:01:42.000Z'),
    convoId: 'abc-123',
  });
  assert.match(line, /^2026-12-04T02:01:42\.000Z /);
  for (const k of ['convo=', 'being=', 'base=', 'disk=', 'from=', 'by=', 'msgs=']) {
    assert.ok(line.includes(k), `${k} must be present even when empty`);
  }
  assert.ok(line.includes('being=-') && line.includes('disk=-'), 'absent fields read as -');
  assert.ok(line.endsWith('unknown-by'), 'the verdict is last');
  assert.equal(line.split('\n').length, 1, 'one refusal is one line');
});

test('a value containing whitespace cannot break the line into two', () => {
  // being/clientId reach this from disk and from a client, so neither is known
  // to be a single token. A newline in one would forge a second refusal entry.
  const line = formatSaveRefusal({
    at: Date.parse('2026-12-04T02:01:42.000Z'),
    convoId: 'abc',
    being: 'two words',
    from: 'tab\nx',
    by: 'tab x',
  });
  assert.equal(line.split('\n').length, 1, 'no embedded newline survives');
  assert.ok(line.includes('being=two_words'), 'whitespace is folded, not dropped');
  assert.ok(line.includes('from=tab_x'));
});

test('the line carries no message text', () => {
  // Deliberate: people read this file to find a lost turn, not to read it. A
  // diagnostic that accumulates conversation text would be a second copy of
  // the house's private text somewhere nobody audits.
  const src = readFileSync('src/lib/saveRefusalLog.ts', 'utf8');
  const code = src.slice(src.indexOf('export type SaveRefusal'));
  for (const field of ['content', 'messages', 'text', 'title', 'thoughtProcess']) {
    assert.ok(
      !new RegExp(`r\\.${field}\\b`).test(code),
      `the formatter must not read r.${field}`,
    );
  }
});

test('the refusal path writes the file, and cannot fail the refusal', () => {
  const src = readFileSync('src/lib/fsStorage.ts', 'utf8').replace(/\r\n/g, '\n');
  const i = src.indexOf('refused stale write');
  assert.ok(i > 0, 'the refusal site exists');
  // Everything between the warning and the returned conflict is this record.
  const site = src.slice(i, src.indexOf('return {', i));
  assert.ok(site.includes('formatSaveRefusal('), 'the refusal must be recorded on disk');
  assert.ok(site.includes("'save_refusals.log'"), 'and in a file whose name says what it is');
  assert.ok(/try\s*\{[\s\S]*appendFile[\s\S]*\}\s*catch\s*\{\s*\}/.test(site),
    'best-effort: a diagnostic must never turn a clean refusal into an error');
  // Both ids, or the verdict in the line is unknown-* for every entry.
  assert.ok(site.includes('from: refusedFrom'), 'who is being refused');
  assert.ok(site.includes('by: writtenBy'), 'who holds the disk');
});

// ── The second line: what the RETRY decided (2026-12-15) ───────────────────
//
// MEASURED while reading this very log for a refusal reported from パイロット's
// house: 3,564 lines, and `was edited` appears in exactly 0 of them. The
// refusal is recorded; the verdict that decides whether the turn SURVIVES is
// taken later (planRebase, in runTurnForQueue) and reached the screen only —
// "1 came back — another screen saved first / refused: message <id> was
// edited". Read once, by whoever was standing there. The question "which
// message, and who edited it" gets asked days afterwards.

test('the verdict line is greppable next to the refusal it belongs to', async () => {
  const { formatRebaseVerdict } = await import('@/lib/saveRefusalLog');
  const line = formatRebaseVerdict({
    at: Date.UTC(2026, 11, 15, 7, 17, 24),
    convoId: 'c1', being: 'Навигатор',
    outcome: 'refused',
    why: 'the conversation changed on disk while this turn ran (message 3b1f6f6f-0ccf was edited)',
  });
  // Same leading columns as the refusal line, so one `grep convo=c1` returns
  // the pair and `sort` keeps them in order.
  assert.match(line, /^2026-12-15T07:17:24\.000Z convo=c1 being=Навигатор /);
  assert.match(line, /rebase=refused/);
  // The id has to survive the whitespace squeeze — it is the whole point of
  // keeping the reason rather than a bare "refused".
  assert.match(line, /3b1f6f6f-0ccf_was_edited/);
  assert.ok(!/\t/.test(line) && line.split('\n').length === 1, 'one tab-free line');
});

test('a verdict with no reason still names its outcome', async () => {
  const { formatRebaseVerdict } = await import('@/lib/saveRefusalLog');
  for (const outcome of ['retried', 'merged', 'refused'] as const) {
    const line = formatRebaseVerdict({ at: 0, convoId: 'c', outcome });
    assert.match(line, new RegExp(`rebase=${outcome} why=-$`));
  }
});

test('the runner writes the verdict, and reads the prefix from one place', () => {
  // The route RECOGNISES the sentence runTurnForQueue prints. A second copy of
  // that literal in the reader would be two strings nobody keeps in step — and
  // the reader would go quiet, not loud, when they drifted.
  const rebase = readFileSync('src/lib/saveRebase.ts', 'utf8');
  assert.match(rebase, /export const SAVE_REFUSED_PREFIX = 'refused: ';/);
  const turn = readFileSync('src/lib/runTurnForQueue.ts', 'utf8');
  assert.ok(!/`refused: \$\{/.test(turn), 'the literal came back into runTurnForQueue');
  assert.ok(turn.split('SAVE_REFUSED_PREFIX').length - 1 >= 3, 'both reports use the constant');
  const tick = readFileSync('src/app/api/runner/tick/route.ts', 'utf8');
  assert.match(tick, /appendRebaseVerdict\(/);
  assert.match(tick, /SAVE_REFUSED_PREFIX/);
});
