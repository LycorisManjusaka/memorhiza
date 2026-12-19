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
    'the raise must name what was seen AND say the location is unmeasured');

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

test('the screen report decides nothing', () => {
  // Matching a phrase against the whole page is what killed Cairn's own 12:00
  // turn (`button:has-text('Send')` matched 32 repair notes in the
  // transcript). This being's transcript is now full of the words `rate
  // limit`. So the report may inform a human and must not move a vessel.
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
