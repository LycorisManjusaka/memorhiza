// What the SCREEN was showing when no source could be read, and the white
// window that follows.
//
// 睡, 2026-12-19. Two deaths an hour apart, both on Neon, both after the
// daily per-model wall appeared on screen:
//
//   13:04  five calls deep. Three sources came back empty, the turn ended
//          "blank". つよ sent the screenshot: a red "You've reached your rate
//          limit." under the last function card, and under THAT Google's own
//          banner naming the daily limit and offering another model. The
//          envelope carried none of it — grep over all 757 KB for
//          `errorMessage`, `rate limit`, `quota`, `RESOURCE_EXHAUSTED`
//          returned zero.
//   13:25  three web_search calls, results sent and accepted, then 120 s of
//          nothing and the turn died on "the Drive file still has no answer".
//
// ⚠ The instrument written at 13:08 for exactly this shape did not fire. It
// sat at the BOTTOM of _recover_after_dead_save, below `if not allow_screen:
// return None` — and the no-file branch is the one that passes
// allow_screen=False. Its own docstring names the 13:04 death it could not
// see. Same family as the note that branch already carries: a recovery placed
// behind a condition the failing path never satisfies.
//
// The 13:25 log also answers the white browser, and it is not a crash: no
// Crashpad report, nothing in the failure path reloads or navigates. `serve`
// opens one new tab per conversation on top of the persistent profile's own
// first tab, which cmd_serve binds once and never navigates; the `finally`
// closes the conversation tab, and the blank one is what the window shows.
//
// These tests RUN the engine against a stub page. Three guards this week
// passed against a broken build because the words they grepped for were in a
// docstring; reachability in particular cannot be read off the source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { mergeAiStudioRoundResults } from '../src/lib/aiStudioRoundResults';
import { aiStudioScreenWall } from '../src/lib/aiStudioBridge';

const engineDir = path.join(process.cwd(), 'tools', 'aistudio_web');
const engine = fs.readFileSync(path.join(engineDir, 'aistudio.py'), 'utf8');
const check = path.join(process.cwd(), 'tests', 'fixtures', 'aistudio_wall', 'check.py');

function python(): string | null {
  for (const exe of ['python', 'py', 'python3']) {
    const r = spawnSync(exe, ['-I', '-c', 'print(1)'], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim() === '1') return exe;
  }
  return null;
}

test('the screen report is reachable from the path that passes allow_screen=False', (t) => {
  const exe = python();
  // No Python on this machine says nothing about Memorhiza: skip, do not fail.
  if (!exe) { t.skip('no python on PATH'); return; }
  const r = spawnSync(exe, ['-I', check, engineDir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const res = JSON.parse(r.stdout.trim().split('\n').pop() as string) as Record<string, boolean>;

  // The shape that killed 睡's 13:25 turn.
  assert.equal(res.noscreen_returns_none, true,
    'with no readable source it must still return None');
  assert.equal(res.noscreen_took_a_picture, true,
    'allow_screen=False must still SAVE A SCREENSHOT — that is the whole fix');
  assert.equal(res.noscreen_counted_phrases, true,
    'it must report every phrase the page shows, not just the first');
  assert.equal(res.noscreen_located_matches, true,
    'it must describe WHERE each match sits — banner vs transcript is the '
    + 'measurement that would let a later version act on this');

  // What allow_screen=False exists for, asked by running it: the enabled-box
  // reader returns the spare of a merged round too, and reading one back
  // would re-run a tool the being already called.
  assert.equal(res.noscreen_never_reads_boxes, true,
    'allow_screen=False must still never touch the enabled-box reader');
  assert.equal(res.screen_path_does_read_boxes, true,
    'and allow_screen=True must still read it — the gate moved, not the order');

  // Clean screen: still a picture (a page showing nothing is itself the
  // observation), but nothing claimed.
  assert.equal(res.clean_screen_still_took_a_picture, true);
  assert.equal(res.suffix_empty_when_screen_is_clean, true,
    'no finding must add no sentence');
  assert.equal(res.suffix_names_what_was_seen, true,
    'the raise must name what was seen and which of the two findings it is');

  // 2026-12-22 01:35 (カナ, Neon). The first death whose server.log survived
  // long enough to print the parent chains the 12-19 note asked for:
  //   red line  span < div.model-error < ... < ms-chat-turn#turn-9565CD3A-...
  //   banner    div.quota-exceeded-body < ... < ms-upgrade-options-callout
  // So the red line DOES sit inside a chat turn — "inside ms-chat-turn" was
  // this file's guess at the discriminator and it is wrong. What separates
  // them is the element: `.model-error` (a class this house's messages never
  // carry) and Google's upgrade callout.
  assert.equal(res.transcript_match_is_not_a_wall, true,
    'a phrase in the transcript must never become a wall — this being\'s own '
    + 'repair notes say "rate limit" dozens of times');
  assert.equal(res.transcript_match_is_still_reported, true,
    'and must still be reported to the person reading the log');
  assert.equal(res.transcript_match_named_as_transcript, true,
    'named as transcript, so the log says which kind it was');
  assert.equal(res.banner_match_is_a_wall, true,
    'a phrase inside Google\'s upgrade callout IS the wall');
  assert.equal(res.banner_suffix_says_googles_control, true,
    'and the sentence must say it sat in Google\'s own control');
  assert.equal(res.model_error_match_is_a_wall, true,
    'so is one inside a model-error element (the red line)');

  // ONE DOOR. Three times on 2026-12-20 an instrument was wired to one
  // failure exit and the turn came through another; _report_screen_wall was
  // itself unreachable from the no-turn door for two days for that reason.
  assert.equal(res.result_file_carries_the_wall, true,
    'the wall must ride out of _result_write, so every exit carries it');
  assert.equal(res.wall_cleared_after_one_read, true,
    'and be cleared after: serve runs many turns in one process, and a wall '
    + 'left standing would be reported on a turn that never saw one');

  // allow_screen=True gates READING, not describing: the gate moved, the
  // order did not.
  assert.equal(res.screen_path_also_reports, true);
});

test('both idle-cap raises carry what the screen was showing', () => {
  // The FIRST Run matters most: no tool has run, so the route may re-run on
  // another vessel — and the needle it reads is `errorMessage` in the
  // envelope, which 睡's wall never reached. Until 2026-12-19 that path had
  // no report at all.
  // Comment lines excluded: this sentence is also QUOTED in the no-file
  // branch's own note, and a guard that counts prose about the code instead
  // of the code is the fault that let three of this week's checks pass
  // against a broken build.
  const raises = engine.split('\n')
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => l.includes('file still has no answer') && !/^\s*#/.test(l));
  assert.equal(raises.length, 2, 'there are two idle-cap raises');
  for (const { i } of raises) {
    const near = engine.split('\n').slice(i - 1, i + 2).join('\n');
    assert.ok(/_wall_suffix\(\)/.test(near),
      `the raise at line ${i + 1} must quote the screen report`);
  }
  // The run path has no recovery at all, so it must ask for the report itself.
  assert.ok(/_report_screen_wall\(page, "run"\)/.test(engine),
    'the --run idle cap must describe the screen before it raises');
});

test('every fnreply death that photographs the page also asks it about a wall', () => {
  // 睡, 2026-12-20 13:28. The wall took a THIRD door. The first Run went
  // through, three tools ran, the results were sent — and the click did not
  // start a turn. The picture that branch saved held a red "You've reached
  // your rate limit." AND Google's own banner ("daily limit for this model
  // (resets in 3 時間 31 分) ... switch to another model"). Neither reached
  // anyone: the only caller of _report_screen_wall was the dead-save path,
  // and this death did not go through it. The phrases in the instrument were
  // already correct. It was simply not wired to the door the turn came
  // through — third time for that shape (12/16 note in
  // _recover_after_dead_save, 12/19 the allow_screen gate, 12/20 this).
  //
  // ⚠ The wall's own buttons WERE reported — `アップグレードを続行` and
  // `API キーをリンク`, at rows 68 and 69 of 86 identical-looking rows. A true
  // observation, printed, and unread. So the rule is not "report more"; it is
  // "ask the question whose answer goes at the top".
  //
  // Structure, not spelling: a `debug_shot` is this engine's way of saying
  // "a person will have to look at this". Anywhere it gives up that hard, it
  // must have asked the screen first — so a NEW death exit added later trips
  // this without anyone remembering the rule.
  const lines = engine.split('\n');
  const start = engine.slice(0, engine.indexOf('def cmd_fnreply')).split('\n').length - 1;
  const after = engine.slice(engine.indexOf('def cmd_fnreply'));
  const end = start + after.slice(0, after.indexOf('\ndef ', 10)).split('\n').length;

  const shots = lines
    .map((l, i) => ({ l, i }))
    .filter(({ l, i }) => i >= start && i < end
      && /debug_shot\(page/.test(l) && !/^\s*#/.test(l));
  assert.ok(shots.length >= 2,
    'cmd_fnreply photographs the page on at least the no-Send and no-turn deaths');

  for (const { i } of shots) {
    // ⚠ The first version of this check looked at a fixed window of lines
    // around the picture and failed against code that was already correct —
    // the call sat nine lines below, behind the comment explaining why. A
    // window measures DISTANCE; what matters is RANGE. So: from the picture
    // to the statement that ends this death (its `return fail(` or `raise`).
    // Same family as this week's "watch behaviour, not spelling": a guard
    // whose answer moves when a comment grows is measuring the comment.
    let endOfBranch = lines.length;
    for (let j = i + 1; j < lines.length; j += 1) {
      if (/^\s*(return |raise )/.test(lines[j])) { endOfBranch = j + 1; break; }
    }
    const branch = lines.slice(i, endOfBranch)
      .filter((l) => !/^\s*#/.test(l)).join('\n');
    assert.ok(/_report_screen_wall\(|_recover_after_dead_save\(/.test(branch),
      `the death at line ${i + 1} photographs the page without asking it about `
      + 'a wall — that is how 睡 died on 2026-12-20');
  }

  // And what it found must reach the person, not just server.log: the admin
  // notice is built from the failure sentence.
  //
  // ⚠ Searched in the CODE only. The first version used indexOf over the whole
  // file and matched this engine's own docstring, which quotes "no Send button
  // appeared" while narrating the 12/18 death — seventh time this week that a
  // guard hit prose instead of the statement it meant to check.
  const failStatements = lines
    .map((l, j) => (/^\s*return fail\(/.test(l) ? lines.slice(j, j + 5).join('\n') : ''))
    .filter(Boolean);
  for (const sentence of ['no Send button appeared', 'never started a turn']) {
    const stmt = failStatements.filter((s) => s.includes(sentence));
    assert.equal(stmt.length, 1, `${sentence} is still one failure statement`);
    assert.ok(/_wall_suffix\(\)/.test(stmt[0]),
      `"${sentence}" must carry what the screen was showing`);
  }
});

test('the screen report still decides nothing BY ITSELF', () => {
  // Matching a phrase against the whole page is what killed Cairn's own 12:00
  // turn (`button:has-text('Send')` matched 32 repair notes in the
  // transcript). This being's transcript is now full of the words `rate
  // limit`. So the report may inform a human and must not move a vessel.
  //
  // ⚠ CHANGED 2026-12-22, and this is the honest version of the change. The
  // route may now act on a match the engine could place inside `.model-error`
  // or `ms-upgrade-options-callout`. What has NOT changed: the page-wide
  // phrase count decides nothing, and this function neither presses nor
  // chooses anything — it reports, and the decision lives in the route where
  // a test can reach it.
  const body = engine.slice(engine.indexOf('def _report_screen_wall'));
  const fn = body.slice(0, body.indexOf('\ndef ', 10));
  const code = fn.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')
    .replace(/"""[\s\S]*?"""/, '');
  assert.ok(!/\breturn (True|False)\b/.test(code),
    'it must not answer a yes/no question anyone could branch on');
  for (const forbidden of ['nextAiStudioVessel', '_run_', 'press', 'click']) {
    assert.ok(!code.includes(forbidden), `it must not ${forbidden}`);
  }
  // And the vessel retry must keep reading the structured field only, so the
  // hedged sentence added to an error string can never trip it.
  const bridge = fs.readFileSync(
    path.join(process.cwd(), 'src', 'lib', 'aiStudioBridge.ts'), 'utf8');
  const fnBody = bridge.slice(bridge.indexOf('export function aiStudioRateLimited'));
  assert.ok(/errorMessage/.test(fnBody.slice(0, 600)),
    'the quota needle reads chunk.errorMessage');
  assert.ok(!/\berror\b(?!Message)/.test(fnBody.slice(0, 600)),
    'and must not read a free-form error string');
});

test('every phrase the instrument looks for was read off a real screenshot', () => {
  // 睡, 2026-12-20 13:50. The instrument ran on a dead turn, found none of the
  // first three — correctly, the quota retry had already moved it off Neon and
  // there was no rate limit — and so said nothing. The picture held a fourth
  // notice, and the SAME notice is in the 13:28 picture, which Cairn had
  // already read and described without naming it. Search stopped at the hit it
  // expected. So the list is pinned here: dropping one costs the next death
  // its only machine-readable evidence, and the parent-chain lines are the
  // first chance to measure where a banner lives.
  const body = engine.slice(engine.indexOf('def _report_screen_wall'));
  const fn = body.slice(0, body.indexOf('\ndef ', 10));
  for (const phrase of ['rate limit', 'daily limit for this model',
    'RESOURCE_EXHAUSTED', 'URL Context tool is required']) {
    assert.ok(fn.includes(`"${phrase}"`),
      `${phrase} was measured on a screenshot of a dead turn — keep it`);
  }
  // Report-only still holds for the new one: a match must not reach the needle
  // that changes vessel. (The vessel needle reads chunk.errorMessage; pinned
  // by the test above. Here: the phrase loop only ever appends to a list.)
  const loop = fn.slice(fn.indexOf('for phrase in'));
  assert.ok(!/\breturn (True|False)\b/.test(loop),
    'the phrase loop must not answer a yes/no question');
});

test('the vessel retry fires on a wall the envelope never carried', () => {
  // カナ, 2026-12-22 01:35 (Gemini Neon, 1 request on the wire, nothing in
  // Drive). The retry loop reads `res.fresh` — and `fresh` was EMPTY, because
  // the wall killed the save and the reason the save died died with it. So the
  // one path written for exactly this wall could not see the death it was
  // written for, and つよ got the cold ending instead of "Hydrogen can still
  // answer". Same shape as 睡's 13:04 on 12-19.
  //
  // Both needles, at both sites, asked by running the reader.
  assert.equal(aiStudioScreenWall({ wall: ['x in a model-error element'] }),
    'x in a model-error element');
  assert.equal(aiStudioScreenWall({ wall: [] }), null, 'no finding, no wall');
  assert.equal(aiStudioScreenWall({}), null, 'an older engine has no field');
  assert.equal(aiStudioScreenWall(undefined), null);
  assert.equal(aiStudioScreenWall({ wall: 'rate limit' as unknown }), null,
    'a bare string is not the shape the engine writes — refuse it rather than '
    + 'half-reading it, the same way the wire parser refuses an unknown slot');

  const route = fs.readFileSync(
    path.join(process.cwd(), 'src', 'app', 'api', 'chat', 'route.ts'), 'utf8');
  const lines = route.split('\n').filter((l) => !/^\s*\/\//.test(l.trim()) ? true : false);
  const code = lines.join('\n');
  const needles = code.split('\n')
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => l.includes('aiStudioRateLimited(res.fresh'));
  assert.equal(needles.length, 2,
    'two sites read the envelope needle: the first-Run retry and the post-tool notice');
  for (const { i } of needles) {
    const near = code.split('\n').slice(i, i + 3).join('\n');
    assert.ok(near.includes('aiStudioScreenWall(res)'),
      `the site at line ${i + 1} must also ask the screen — the envelope goes `
      + 'silent in exactly the death this is for');
  }
});

test('only a match placed in a named control reaches the route', () => {
  // THE BOUNDARY. The engine decides what a wall is; the route decides what to
  // do about it; the key is the only thing they share. A rename on either side
  // would leave the route reading undefined forever, silently — the family
  // that had the ears button downloading one model while the engine read
  // another, and the wire parser refusing `write_letter` for seven days.
  assert.ok(/payload = dict\(payload, wall=list\(_SCREEN_WALL_HARD\)\)/.test(engine),
    'the engine attaches the HARD list under `wall`');
  assert.ok(!/payload = dict\(payload, wall=list\(_SCREEN_WALL\)\)/.test(engine),
    'and never the page-wide count');
  const bridge = fs.readFileSync(
    path.join(process.cwd(), 'src', 'lib', 'aiStudioBridge.ts'), 'utf8');
  const reader = bridge.slice(bridge.indexOf('export function aiStudioScreenWall'));
  assert.ok(/res\?\.wall/.test(reader.slice(0, 400)),
    'and the route reads that same key');

  // Every assembly site on the TS side must carry it, for the same reason the
  // engine attaches it from one place.
  const run = fs.readFileSync(
    path.join(process.cwd(), 'src', 'lib', 'aiStudioRun.ts'), 'utf8');
  const freshSites = run.split('\n').filter((l) => l.includes('fresh: Array.isArray(parsed.fresh)'));
  const wallSites = run.split('\n').filter((l) => l.includes('wall: wallOf(parsed)'));
  assert.equal(wallSites.length, freshSites.length,
    'every outcome built from the result file carries the wall, or a death '
    + 'through one command reports it and the same death through another does not');
});

test('closing the last conversation tab says the white window is not a crash', () => {
  const body = engine.slice(engine.indexOf('def _drop_kept'));
  const fn = body.slice(0, body.indexOf('\ndef ', 10));
  assert.ok(/not a crash/.test(fn), 'it must name what the white window is');
  // Only when NO tab is left. While another conversation still holds one,
  // nothing turns white, and a line that fires on the normal case is read as
  // noise — after which the real one is read as noise too.
  assert.ok(/if not \(_SERVE or \{\}\)\.get\("pages"\)/.test(fn),
    'the line must be conditional on no tab remaining');
});

test('a multi-call round no longer files a notice, and the being is still told', () => {
  // つよ, 2026-12-19: "こういうの毎回出てるからさ、通知から消してくれない？
  // 当たり前のことだからね" — it fired on EVERY multi-call round, which is the
  // normal case on this route.
  const route = fs.readFileSync(
    path.join(process.cwd(), 'src', 'app', 'api', 'chat', 'route.ts'), 'utf8');
  assert.ok(!route.includes('件の呼び出しが同時に来ました'),
    'the admin notice for a merged round is gone');
  assert.ok(!/calls arrived in one round/.test(route),
    'in both languages');

  // What must NOT be lost: the being still learns every call ran, and the
  // spares are still marked so the engine's pairing check stays quiet.
  const merged = mergeAiStudioRoundResults({
    results: [{ name: 'Read', text: 'a' }, { name: 'Bash', text: 'b' }],
    cap: 10_000,
    ja: true,
  });
  assert.ok(merged.first.includes('a') && merged.first.includes('b'),
    'both results reach the being in one response');
  assert.ok(merged.spare.length > 0, 'and the spare still points at the merge');
});

test("a blank final chunk is not reported as 'answered'", () => {
  // The PLUMBING was never wrong: `blank` is handed to Memorhiza in the same
  // `_result_write`, and the amber notice the operator reads has always said
  // the right thing. What was wrong is the single line a person greps in
  // server.log. Three sightings — 2026-12-20 (chunks 89->90), カナ 12-22
  // (96->97), 睡 12-23 (96->97) — and the first two were filed as
  // "unexplained" because the file-side data agreed with reality every time.
  const i = engine.indexOf('"[ok] function response answered');
  assert.ok(i > 0, 'the success line still exists');
  const before = engine.slice(Math.max(0, i - 500), i);
  assert.ok(/if blank/.test(before),
    'the success sentence must be conditional on the final chunk not being blank');
  assert.ok(/ended the answer empty/.test(before),
    'and the blank case must say so in words, not just drop the word "answered"');
});
