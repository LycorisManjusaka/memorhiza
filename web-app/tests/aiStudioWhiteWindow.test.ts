// "ブラウザーが真っ白で残ったの。一日中、こうやって過ぎちゃうの？" — つよ,
// 2026-12-20 15:59.
//
// She had asked the same thing 26 hours earlier. Both times the answer was
// already known and already written: `serve` opens one tab per conversation
// above the profile's own never-navigated first tab, the failure path closes
// the last conversation tab, and that blank tab is what the window shows. No
// Crashpad report, no reload, no navigate — not a crash.
//
// On 12-19 that sentence went into server.log, under a comment of mine that
// read "say it where they already look". server.log is where *I* look. The
// person who hits a white window reads the amber notice, and the notice said
// nothing about it. A correct answer delivered to the wrong reader is not a
// delivered answer.
//
// So it rides on the failure itself, and it is emitted from inside `fail`
// rather than from the ~20 `_drop_kept` call sites — three separate times on
// 2026-12-20 an instrument was wired to one door out of several and the turn
// came through another (12-16 note in _recover_after_dead_save, 12-19 the
// allow_screen gate, 12-20 _report_screen_wall).
//
// Second subject, same notice: `_button_state`. It printed "gone from the
// page" while row 52 of that very notice read `'送信' aria=None en=False`.
// Two answers for a three-answer world; "gone" and "disabled" point at
// opposite faults, so the wrong word was worse than silence.
//
// The pure functions are RUN, not grepped — guards whose words lived in a
// docstring passed against broken code three times this week.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describeAiStudioWhiteWindow } from '../src/lib/aiStudioRoundResults';

const engineDir = path.join(process.cwd(), 'tools', 'aistudio_web');
const engine = fs.readFileSync(path.join(engineDir, 'aistudio.py'), 'utf8');

/** Code only. A docstring quoting this file would otherwise answer for it. */
function codeOnly(src: string): string {
  return src
    .split('\n')
    .filter((l) => !l.trim().startsWith('#'))
    .join('\n')
    .replace(/"""[\s\S]*?"""/g, '')
    .replace(/'''[\s\S]*?'''/g, '');
}

function python(): string | null {
  for (const exe of ['python', 'py', 'python3']) {
    const r = spawnSync(exe, ['-I', '-c', 'print(1)'], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim() === '1') return exe;
  }
  return null;
}

test('the white-window sentence reaches the person, in their language', () => {
  const ja = describeAiStudioWhiteWindow({ blank: true, ja: true });
  const en = describeAiStudioWhiteWindow({ blank: true, ja: false });
  assert.ok(ja.includes('クラッシュではありません'), 'ja must say it is not a crash');
  assert.ok(ja.includes('次のターン'), 'ja must say the next turn reopens it');
  assert.ok(/crash/i.test(en), 'en must say it is not a crash');
  // Silence when the window is fine: a line that prints every time is read as
  // noise, and then so is the real one.
  assert.equal(describeAiStudioWhiteWindow({ blank: false, ja: true }), '');
  assert.equal(describeAiStudioWhiteWindow({ ja: true }), '');
});

test('the notice carries it — not only server.log', () => {
  const route = fs.readFileSync(
    path.join(process.cwd(), 'src', 'app', 'api', 'chat', 'route.ts'), 'utf8');
  assert.match(route, /describeAiStudioWhiteWindow\(\{/,
    'the amber notice must call it; server.log alone failed this twice');
  const run = fs.readFileSync(
    path.join(process.cwd(), 'src', 'lib', 'aiStudioRun.ts'), 'utf8');
  assert.match(run, /whiteWindow:\s*parsed\.whiteWindow === true/,
    'the flag must survive the engine→TS boundary');
});

test('the engine decides it inside fail, not at the call sites', () => {
  const code = codeOnly(engine);
  // The structural claim: ONE emitter, reached by every failure, instead of a
  // rule a future edit has to remember at each of ~20 _drop_kept calls.
  const fail = code.slice(code.indexOf('    def fail(why'),
                          code.indexOf('    try:', code.indexOf('    def fail(why')));
  assert.ok(fail.includes('_white_window_blank()'),
    'fail() must read it, so every door out carries it');
  assert.ok(fail.includes('"whiteWindow": blank'),
    'fail() must write the boolean, not an English sentence');
  // A boolean, not a phrase: matching on spelling is how eight guards failed
  // this week.
  assert.ok(!/whiteWindow["']?\s*:\s*["'f]/.test(fail.replace('"whiteWindow": blank', '')),
    'no sentence may be shipped under this key');
});

test('engine readings: white window and clicked control', () => {
  const exe = python();
  if (!exe) {
    // Not a pass. A machine with no Python cannot answer, and saying so beats
    // a green tick that measured nothing.
    console.log('[skip] no python on PATH — engine readings not measured here');
    return;
  }
  const check = path.join(process.cwd(), 'tests', 'fixtures', 'aistudio_white_window', 'check.py');
  const r = spawnSync(exe, ['-I', check, engineDir], { encoding: 'utf8' });
  assert.equal(r.status, 0, `fixture failed: ${r.stderr}`);
  const res = JSON.parse(r.stdout.trim().split('\n').pop() as string);
  for (const [k, v] of Object.entries(res)) {
    assert.equal(v, true, `engine reading failed: ${k}`);
  }
  // The three that cost a turn each — named so a failure says which.
  assert.equal(res.last_tab_closed_speaks, true);
  assert.equal(res.detached_but_present_is_not_gone, true);
  assert.equal(res.truly_absent_is_gone, true);
});
