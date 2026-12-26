import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  codexGaugeWindow,
  codexGaugeWindows,
  codexOffersSignIn,
  parseCodexLoginStart,
  parseCodexRateLimits,
} from '@/lib/codexAppServer';

// ── 2026-12-25: Codex Stage 2b (signing in) and Stage 5 (the allowances) ────
//
// The defects these hold down are measured ones, not imagined:
//
//   1. THE APP-SERVER ITSELF HOLDS 127.0.0.1:1455. Measured by starting a
//      login and reading netstat: the listener's owning pid WAS the child's
//      pid, and it vanished on login/cancel. So stopping the resident server
//      while somebody is on the OpenAI page kills the callback, and the
//      browser lands on a dead port with no error on this side.
//
//   2. `authUrl` becomes an `href`. A local program is not an adversary, but a
//      non-https url in an href is a different kind of thing than a sign-in
//      page, and the check is one line.
//
//   3. usedPercent is 0–100 ON THE WIRE and the gauge's `viewWindow`
//      multiplies by 100. Getting that wrong is a 100× error that still draws
//      a plausible-looking bar.
//
//   4. The weekly pace needs the window's START. For Claude and OpenCode that
//      is reconstructed by subtracting seven days — a guess. Codex STATES the
//      length (windowDurationMins), so nothing is assumed here, and a
//      regression to the guess would be invisible on a week-long window and
//      wrong on any other.
//
//   5. Offering sign-in for the wrong reason is a signpost at a road that is
//      not there. Only 'signed-out' gets the button.

const SRC = path.resolve(process.cwd(), 'src');
const read = (p: string) => fs.readFileSync(path.join(SRC, p), 'utf8');
/** Source with comments stripped — a grep must not match its own explanation. */
const code = (p: string) =>
  read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/* ── Stage 2b: the sign-in link ─────────────────────────────────────────── */

test('parseCodexLoginStart takes the measured shape', () => {
  const got = parseCodexLoginStart({
    type: 'chatgpt',
    loginId: 'abc-123',
    authUrl: 'https://auth.openai.com/oauth/authorize?state=x&redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback',
  });
  assert.ok(got);
  assert.equal(got.loginId, 'abc-123');
  assert.match(got.authUrl, /^https:\/\/auth\.openai\.com\/oauth\/authorize/);
});

test('parseCodexLoginStart refuses a url that is not https — it becomes an href', () => {
  for (const bad of [
    'javascript:alert(1)',
    'data:text/html,<script>1</script>',
    'http://auth.openai.com/oauth/authorize',
    'not a url at all',
  ]) {
    assert.equal(
      parseCodexLoginStart({ loginId: 'x', authUrl: bad }),
      null,
      `accepted ${bad} — this string is rendered as a link`,
    );
  }
});

test('parseCodexLoginStart needs both halves: a link with no id cannot be cancelled', () => {
  assert.equal(parseCodexLoginStart({ authUrl: 'https://auth.openai.com/x' }), null);
  assert.equal(parseCodexLoginStart({ loginId: 'x' }), null);
  assert.equal(parseCodexLoginStart(null), null);
});

test('the sign-in button is offered for signed-out and for nothing else', () => {
  assert.equal(codexOffersSignIn('signed-out'), true);
  for (const why of ['loading', 'not-installed', 'failed', 'empty-list', null] as const) {
    assert.equal(codexOffersSignIn(why), false, `offered sign-in for ${String(why)}`);
  }
});

test('stopCodexAppServer refuses while a login is pending — the child owns :1455', () => {
  const src = code('lib/codexAppServerClient.ts');
  // The guard itself, by behaviour rather than by spelling: an early return of
  // false, gated on pendingLoginId, before anything is killed.
  const stopAt = src.indexOf('export function stopCodexAppServer');
  assert.ok(stopAt > 0, 'stopCodexAppServer is gone');
  const body = src.slice(stopAt, stopAt + 900);
  assert.ok(
    /pendingLoginId/.test(body),
    'stopCodexAppServer no longer looks at pendingLoginId — stopping mid-login kills the 1455 callback',
  );
  const guardAt = body.indexOf('pendingLoginId');
  const killAt = body.indexOf('.kill(');
  assert.ok(
    killAt === -1 || guardAt < killAt,
    'the pending-login check must come BEFORE the kill, or it does not guard anything',
  );
  assert.ok(/return false/.test(body), 'a refusal that is not reported cannot be explained');
});

test('a finished login clears the flag whether it succeeded or failed', () => {
  const src = code('lib/codexAppServerClient.ts');
  const at = src.indexOf("'account/login/completed'");
  assert.ok(at > 0, 'the completed notification is no longer handled');
  const after = src.slice(at, at + 260);
  assert.ok(
    /pendingLoginId = null/.test(after),
    'the flag is not cleared on completion — a failed sign-in would pin the child process alive',
  );
  assert.ok(
    !/success/.test(after),
    'clearing only on success means a cancelled sign-in keeps the server unkillable',
  );
});

test('the login route does not open a browser and does not log the id', () => {
  const src = code('app/api/codex/login/route.ts');
  for (const forbidden of ['spawn(', 'exec(', 'cmd /c start', 'console.log']) {
    assert.ok(
      !src.includes(forbidden),
      `${forbidden} in the login route — the window would land on whichever desktop Node sits on, and local_data syncs to Drive`,
    );
  }
});

/* ── Stage 5: the two allowances ────────────────────────────────────────── */

const WIRE = {
  rateLimits: {
    primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: 1798045483 },
    secondary: { usedPercent: 8, windowDurationMins: 10080, resetsAt: 1798575478 },
    planType: 'plus',
  },
};

test('codexGaugeWindow converts the wire scale and the wire unit', () => {
  const five = codexGaugeWindow(parseCodexRateLimits(WIRE).primary);
  assert.ok(five);
  // 0–100 on the wire, 0–1 for the gauge. A 100× error still draws a bar.
  assert.equal(five.utilization, 0.42);
  // Seconds on the wire, milliseconds for the gauge.
  assert.equal(five.resetsAt, 1798045483 * 1000);
});

test('the window START comes from the stated length, not from subtracting a week', () => {
  const week = codexGaugeWindow(parseCodexRateLimits(WIRE).secondary);
  assert.ok(week?.startsAt);
  assert.equal(week.resetsAt! - week.startsAt!, 10080 * 60_000);
  // And a window that is NOT a week must not be read as one. This is the half
  // a seven-day guess gets wrong while looking right on the weekly row.
  const fiveHour = codexGaugeWindow(parseCodexRateLimits(WIRE).primary);
  assert.equal(fiveHour!.resetsAt! - fiveHour!.startsAt!, 300 * 60_000);
});

test('codexGaugeWindow invents nothing when the server was silent', () => {
  assert.equal(codexGaugeWindow(null), undefined);
  assert.equal(codexGaugeWindow(undefined), undefined);
  const noReset = codexGaugeWindow({ usedPercent: 10, windowDurationMins: 300, resetsAt: null });
  assert.equal(noReset!.resetsAt, null);
  assert.equal(noReset!.startsAt, null, 'a start computed from a null reset would be a made-up time');
  const noLength = codexGaugeWindow({ usedPercent: 10, windowDurationMins: 0, resetsAt: 1798045483 });
  assert.equal(noLength!.startsAt, null, 'no stated length means no start — not a guessed one');
});

test('utilization is clamped, because a bar is drawn from it', () => {
  assert.equal(codexGaugeWindow({ usedPercent: 140, windowDurationMins: 300, resetsAt: null })!.utilization, 1);
  assert.equal(codexGaugeWindow({ usedPercent: -5, windowDurationMins: 300, resetsAt: null })!.utilization, 0);
});

test('a weekly-only primary slot does not manufacture a five-hour window', () => {
  const weekly = { usedPercent: 2, windowDurationMins: 10080, resetsAt: 1798575478 };
  const windows = codexGaugeWindows(parseCodexRateLimits({
    rateLimits: { primary: weekly, secondary: null, planType: 'pro' },
  }));
  assert.equal(windows.fiveHour, undefined);
  assert.equal(windows.week?.utilization, 0.02);
  assert.equal(windows.week?.resetsAt, weekly.resetsAt * 1000);
});

test('Codex gauge names both windows by duration regardless of slot order', () => {
  const conventional = codexGaugeWindows(parseCodexRateLimits(WIRE));
  const reversed = codexGaugeWindows(parseCodexRateLimits({
    rateLimits: { primary: WIRE.rateLimits.secondary, secondary: WIRE.rateLimits.primary },
  }));
  assert.deepEqual(reversed, conventional);
  assert.equal(conventional.fiveHour?.utilization, 0.42);
  assert.equal(conventional.week?.utilization, 0.08);
  assert.deepEqual(codexGaugeWindows(parseCodexRateLimits({
    rateLimits: { primary: { usedPercent: 2, windowDurationMins: 0 } },
  })), { fiveHour: undefined, week: undefined });
});

test('the chat screen has a Codex branch in the gauge and asks on a schedule', () => {
  const src = code('components/ChatArea.tsx');
  assert.ok(
    /isCodexRoute\) return renderCodexGauge/.test(src),
    'the gauge has no Codex branch — the route shows the Claude meter or nothing',
  );
  assert.ok(
    /codexGaugeWindows\(/.test(src),
    'the gauge reads CodexWindow directly — that is the 100× scale error',
  );
  // The schedule: 15s while a turn runs, 5 min at rest. A gauge that only read
  // on mount would show the allowance as it stood before the turn.
  const at = src.indexOf('renderCodexGauge');
  const before = src.slice(Math.max(0, at - 1400), at);
  assert.ok(/loading \? 15000 : 300000/.test(before), 'the Codex gauge stopped refreshing on a schedule');
});

test('the picker asks why the list is empty ONCE and reads the answer twice', () => {
  const src = code('components/FamilyModelPicker.tsx');
  const calls = src.match(/codexEmptyReason\(/g) ?? [];
  assert.equal(
    calls.length,
    1,
    'codexEmptyReason is called more than once — the sentence and the button could then disagree about why',
  );
  assert.ok(
    /codexOffersSignIn\(codexEmptyWhy\)/.test(src),
    'the sign-in gate is not reading the same answer the sentence read',
  );
});
