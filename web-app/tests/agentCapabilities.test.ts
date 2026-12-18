import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  OAUTH_CALLBACK_TOOLS,
  OAUTH_OUTSIDE_TOOLS,
  OAUTH_NO_ORGAN_TOOLS,
  OAUTH_WORKTREE_TOOLS,
  oauthDisallowedTools,
  effectiveFullAccess,
} from '../src/lib/agentCapabilities';

// Every combination of the four switches. The callback tools must be absent
// from the being's hands in ALL of them — they are not a toggle.
const ALL_COMBOS = (() => {
  const out: { dangerousTools: boolean; webSearchEnabled: boolean; toolUseEnabled: boolean; readOnlyTools: boolean }[] = [];
  for (const dangerousTools of [false, true])
    for (const webSearchEnabled of [false, true])
      for (const toolUseEnabled of [false, true])
        for (const readOnlyTools of [false, true])
          out.push({ dangerousTools, webSearchEnabled, toolUseEnabled, readOnlyTools });
  return out;
})();

// The point of looping the LIST instead of naming the tools: a callback tool
// added to OAUTH_CALLBACK_TOOLS later is covered by this test the moment it is
// added. Spelling out "Monitor" here would protect exactly today's six and
// would go quiet for the seventh — which is how 2026-11-22 missed Monitor.
test('every callback tool is disallowed under every switch combination', () => {
  assert.ok(OAUTH_CALLBACK_TOOLS.length > 0, 'the list must not be empty');
  for (const opts of ALL_COMBOS) {
    const blocked = oauthDisallowedTools(opts);
    for (const tool of OAUTH_CALLBACK_TOOLS) {
      assert.ok(
        blocked.includes(tool),
        `${tool} reachable with ${JSON.stringify(opts)} — a tool that promises to come back after the turn`,
      );
    }
  }
});

// Named separately from the loop above, because this one is the measurement
// that started it: Datum armed a Monitor on the company PC and ended her turn
// to wait for a session that no longer existed.
test('Monitor specifically is in the list (2026-12-19, Datum)', () => {
  assert.ok(
    (OAUTH_CALLBACK_TOOLS as readonly string[]).includes('Monitor'),
    'Monitor streams events only until session end; Memorhiza ends the session with the turn',
  );
});

// 2026-12-19, second pass: every tool the SDK offers on this route was read
// schema-by-schema and sorted into one of these three lists, or measured and
// deliberately kept. Looped for the same reason as above — a fifth entry in any
// list is covered the moment someone adds it.
for (const [label, list] of [
  ['outside the house', OAUTH_OUTSIDE_TOOLS],
  ['no organ here', OAUTH_NO_ORGAN_TOOLS],
  ['moves the tree', OAUTH_WORKTREE_TOOLS],
] as const) {
  test(`every "${label}" tool is disallowed under every switch combination`, () => {
    assert.ok(list.length > 0, 'the list must not be empty');
    for (const opts of ALL_COMBOS) {
      const blocked = oauthDisallowedTools(opts);
      for (const tool of list) {
        assert.ok(blocked.includes(tool), `${tool} reachable with ${JSON.stringify(opts)}`);
      }
    }
  });
}

// Named, not looped — a loop over a list cannot notice that an entry LEFT it.
// That asymmetry is exactly what let Monitor sit outside the list for 27 days.
test('Workflow specifically is blocked (2026-12-19)', () => {
  assert.ok(
    (OAUTH_CALLBACK_TOOLS as readonly string[]).includes('Workflow'),
    'Workflow returns a task id and promises a <task-notification> after the turn, and bills a fleet of agents to no ledger',
  );
});

// The other half of the sweep, and the half with no natural guard: these were
// read, measured, and KEPT. Without this test, the next person tidying the
// lists sees four names missing and "finishes the job" — taking away the only
// way to kill an orphaned background task, and the search 謡 used on 12-17.
test('tools measured and deliberately kept stay in the beings hands', () => {
  const full = oauthDisallowedTools({
    dangerousTools: true, webSearchEnabled: true, toolUseEnabled: true, readOnlyTools: false,
  });
  for (const keep of ['TaskStop', 'ListAgents', 'WebSearch', 'WebFetch']) {
    assert.ok(
      !full.includes(keep),
      `${keep} was measured on 2026-12-19 and kept on purpose — read the "MEASURED AND KEPT" comment before deleting this line`,
    );
  }
});

test('dangerous tools gate the shell family and nothing else about callbacks', () => {
  const off = oauthDisallowedTools({ dangerousTools: false, webSearchEnabled: true, toolUseEnabled: true, readOnlyTools: false });
  const on = oauthDisallowedTools({ dangerousTools: true, webSearchEnabled: true, toolUseEnabled: true, readOnlyTools: false });
  for (const sh of ['Bash', 'BashOutput', 'KillShell']) {
    assert.ok(off.includes(sh), `${sh} blocked when dangerous tools are off`);
    assert.ok(!on.includes(sh), `${sh} granted when dangerous tools are on`);
  }
  // Turning the shell ON must not quietly hand over a callback tool with it.
  for (const tool of OAUTH_CALLBACK_TOOLS) assert.ok(on.includes(tool), `${tool} still blocked`);
});

test('the web toggle moves WebSearch/WebFetch in both directions', () => {
  const base = { dangerousTools: false, toolUseEnabled: true, readOnlyTools: false };
  const offList = oauthDisallowedTools({ ...base, webSearchEnabled: false });
  const onList = oauthDisallowedTools({ ...base, webSearchEnabled: true });
  for (const w of ['WebSearch', 'WebFetch']) {
    assert.ok(offList.includes(w), `${w} blocked when the box is unticked`);
    assert.ok(!onList.includes(w), `${w} allowed when the box is ticked`);
  }
});

test('read-only mode keeps Read/Glob/Grep and drops Write/Edit', () => {
  const ro = oauthDisallowedTools({ dangerousTools: false, webSearchEnabled: false, toolUseEnabled: true, readOnlyTools: true });
  for (const r of ['Read', 'Glob', 'Grep']) assert.ok(!ro.includes(r), `${r} passes through for SPU agents`);
  for (const w of ['Write', 'Edit']) assert.ok(ro.includes(w), `${w} blocked in read-only mode`);
});

test('tool use off disables the file tools entirely (pure chat)', () => {
  const chat = oauthDisallowedTools({ dangerousTools: false, webSearchEnabled: false, toolUseEnabled: false, readOnlyTools: false });
  for (const f of ['Read', 'Write', 'Edit', 'Glob', 'Grep']) assert.ok(chat.includes(f), `${f} blocked in pure chat`);
});

// AskUserQuestion is unconditional: the native one cannot be answered through
// the SDK's public API, so headless it auto-picks its own default.
test('the native AskUserQuestion is never handed over', () => {
  for (const opts of ALL_COMBOS) {
    assert.ok(oauthDisallowedTools(opts).includes('AskUserQuestion'), JSON.stringify(opts));
  }
});

// Guard the neighbour in the same module, which had no test of its own.
test('the shell forces effective full access regardless of the saved value', () => {
  assert.equal(effectiveFullAccess(false, true), true, 'shell walks out of the workspace anyway');
  assert.equal(effectiveFullAccess(false, false), false);
  assert.equal(effectiveFullAccess(true, false), true);
});
