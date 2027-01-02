import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  planAiStudioLiveTurn, aiStudioSettingsKey, aiStudioAppendText,
  aiStudioLiveFileName, parseAiStudioLiveSession, type AiStudioLiveSession,
} from '@/lib/aiStudioLive';
import {
  readAiStudioLiveSession, writeAiStudioLiveSession, dropAiStudioLiveSession,
  aiStudioServer, appendAiStudioLive,
} from '@/lib/aiStudioRun';

// 2026-12-08, ふわふわ: while an audio session is on, the AI Studio tab stays
// open and the next message is typed into it instead of rebuilding the whole
// conversation. The log stops being the single source of what the model sees
// for as long as the tab lives — her explicit trade.
//
// What must NOT happen is the cheap failure of that trade: appending onto a tab
// that holds something the log does not (a discarded answer), or sending a
// message twice. These pin the decision, not the browser.

const read = (p: string) => readFileSync(p, 'utf8');
const KEY = aiStudioSettingsKey({ model: 'gemini-4-argon', thinkingLevel: 'high' });
const S: AiStudioLiveSession = { convoId: 'c1', settingsKey: KEY, lastSentId: 'u2', at: 1 };
const log = (...pairs: [string, string][]) => pairs.map(([id, role]) => ({ id, role }));

test('the ordinary next turn appends: sent message, its answer, then only new partner messages', () => {
  const p = planAiStudioLiveTurn(S, {
    convoId: 'c1', settingsKey: KEY,
    messages: log(['u1', 'user'], ['a1', 'assistant'], ['u2', 'user'], ['a2', 'assistant'], ['u3', 'user']),
  });
  assert.deepEqual(p, { mode: 'append', from: 4 });
  // Several partner messages at once (a stock item plus a wake notice) all go.
  const q = planAiStudioLiveTurn(S, {
    convoId: 'c1', settingsKey: KEY,
    messages: log(['u2', 'user'], ['a2', 'assistant'], ['u3', 'user'], ['u4', 'user']),
  });
  assert.deepEqual(q, { mode: 'append', from: 2 });
});

test('nothing before the anchor is looked at — edits, deletions and trimming up there do not end the session', () => {
  const p = planAiStudioLiveTurn(S, {
    convoId: 'c1', settingsKey: KEY,
    // u1/a1 deleted, an unrelated message inserted: still an append
    messages: log(['zz', 'assistant'], ['u2', 'user'], ['a2', 'assistant'], ['u3', 'user']),
  });
  assert.equal(p.mode, 'append');
});

test('a retry rebuilds: the tab still holds the answer the log threw away', () => {
  // "やり直し": the answer after u2 was removed and u2 is last again.
  const again = planAiStudioLiveTurn(S, { convoId: 'c1', settingsKey: KEY, messages: log(['u1', 'user'], ['a1', 'assistant'], ['u2', 'user']) });
  assert.deepEqual(again, { mode: 'rebuild', reason: 'nothing-new' });
  // The answer never reached the log (a refused save) and a new message came.
  const ghost = planAiStudioLiveTurn(S, { convoId: 'c1', settingsKey: KEY, messages: log(['u2', 'user'], ['u3', 'user']) });
  assert.deepEqual(ghost, { mode: 'rebuild', reason: 'answer-not-in-log' });
});

test('every other mismatch rebuilds, each with its own reason', () => {
  const msgs = log(['u2', 'user'], ['a2', 'assistant'], ['u3', 'user']);
  const r = (s: AiStudioLiveSession | null, t: Partial<{ convoId: string; settingsKey: string; messages: any[] }>) =>
    planAiStudioLiveTurn(s, { convoId: 'c1', settingsKey: KEY, messages: msgs, ...t });
  assert.deepEqual(r(null, {}), { mode: 'rebuild', reason: 'no-session' });
  // A sleep opened the next conversation.
  assert.deepEqual(r(S, { convoId: 'c2' }), { mode: 'rebuild', reason: 'other-conversation' });
  assert.deepEqual(r(S, { settingsKey: aiStudioSettingsKey({ model: 'gemini-4-argon', thinkingLevel: 'low' }) }), { mode: 'rebuild', reason: 'settings-changed' });
  assert.deepEqual(r(S, { messages: log(['a2', 'assistant'], ['u3', 'user']) }), { mode: 'rebuild', reason: 'anchor-gone' });
  assert.deepEqual(r(S, { messages: log(['u2', 'user'], ['a2', 'assistant']) }), { mode: 'rebuild', reason: 'nothing-new' });
  assert.deepEqual(r(S, { messages: log(['u2', 'user'], ['a2', 'assistant'], ['u3', 'user'], ['a3', 'assistant']) }), { mode: 'rebuild', reason: 'tail-not-partner' });
  // Messages without ids can never anchor.
  assert.equal(planAiStudioLiveTurn(S, { convoId: 'c1', settingsKey: KEY, messages: [{ role: 'user' }, { role: 'assistant' }, { role: 'user' }] }).mode, 'rebuild');
});

test('the settings key moves with what the open tab cannot change by typing', () => {
  const base = { model: 'gemini-4-argon', thinkingLevel: 'high' };
  const k = aiStudioSettingsKey(base);
  assert.notEqual(k, aiStudioSettingsKey({ ...base, model: 'gemini-4-hydrogen' }));
  assert.notEqual(k, aiStudioSettingsKey({ ...base, thinkingLevel: 'low' }));
  assert.notEqual(k, aiStudioSettingsKey({ ...base, soulInFirstMessage: true }));
  assert.notEqual(k, aiStudioSettingsKey({ ...base, toolSurface: 'fn:7' }));
  // ⚠ 2026-12-14: `search`, `codeExecution` and `hasMedia` left this key with
  // Google's built-ins. The rebuild that used to fire on a conversation's first
  // attachment (code execution and attachments were exclusive) is gone with
  // them: `enableCodeExecution` is a constant false now, so an attachment no
  // longer changes the file.
  assert.equal(k, aiStudioSettingsKey({ ...base, search: true, codeExecution: true, hasMedia: true } as any));
});

test('appended text is the new messages in order, blank line between, empties dropped', () => {
  assert.equal(aiStudioAppendText(['[つよ]\nやっほ', '', undefined, '[MEMORHIZA]\n定刻']), '[つよ]\nやっほ\n\n[MEMORHIZA]\n定刻');
  assert.equal(aiStudioAppendText([]), '');
});

test('session records round-trip on disk, and a broken one reads as none', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'aistudio-live-'));
  try {
    assert.equal(await readAiStudioLiveSession(dir, '先輩'), null);
    await writeAiStudioLiveSession(dir, '先輩', S);
    assert.deepEqual(await readAiStudioLiveSession(dir, '先輩'), S);
    await dropAiStudioLiveSession(dir, '先輩');
    assert.equal(await readAiStudioLiveSession(dir, '先輩'), null);
    await dropAiStudioLiveSession(dir, '先輩');   // twice is fine
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.equal(parseAiStudioLiveSession({ convoId: 'c', settingsKey: 'k' }), null);
  assert.equal(parseAiStudioLiveSession({ convoId: '', settingsKey: 'k', lastSentId: 'x' }), null);
  assert.equal(parseAiStudioLiveSession('nope'), null);
  // One path part, whatever the being is called.
  assert.equal(path.basename(aiStudioLiveFileName('a/b:c')), aiStudioLiveFileName('a/b:c'));
});

test('with no held browser an append sends nothing and asks for a rebuild', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'aistudio-live-'));
  try {
    assert.equal(await aiStudioServer(dir), null);
    const r = await appendAiStudioLive({ dataDir: dir, conversationName: 'x', text: 'hi', attach: [] });
    assert.equal(r.ok, false);
    assert.equal(r.needRebuild, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the route only keeps a tab for an audio session, and forgets it on anything but a clean turn', () => {
  const src = read(path.join(process.cwd(), 'src', 'app', 'api', 'chat', 'route.ts'));
  assert.match(src, /const liveWanted = !continueFromMessage && audioSession === true && !!convoId && !!being;/);
  // Off (or not an audio session) closes whatever is held for this being.
  assert.match(src, /else if \(!liveWanted\) \{[\s\S]{0,400}?await endAiStudioLive\(studioDir, being\);/);
  // A refused append falls through to the rebuild; it is never resent blind.
  assert.match(src, /if \(r\.needRebuild\) \{[\s\S]{0,300}?\} else \{\s*res = r;/);
  // Recorded only when the turn provably left a good tab behind. `tabKept`
  // rather than `res.kept` since 2026-12-13: a tool round replaces `res` with
  // the reply outcome, and a FAILED round has already closed the tab.
  // `!aiStudioBlankAnswer` since 2026-12-13 16:09: a tool round can end with
  // the page waiting on a call the Drive file never saved, and that page's Run
  // button is disabled — appending to it would type into a page that cannot
  // send. Measured once; closing costs one rebuild and loses no result.
  // `!aiStudioWireAnswer` since 2026-12-14 (Навигатор): when the save dies on a
  // round that ended in prose, the answer is recovered off the wire — the words
  // are safe, but the FILE may never receive that chunk, and the next turn
  // counts chunks to know what is new.
  //
  // Checked as a LIST of disqualifiers instead of one spelled-out line: the
  // previous version pinned the exact source text, so adding a guard broke a
  // test whose purpose ("only a provably good tab is recorded") had not
  // changed at all.
  const keepIdx = src.indexOf('await writeAiStudioLiveSession(');
  assert.ok(keepIdx > 0, 'the tab is recorded somewhere');
  const cond = src.slice(src.lastIndexOf('if (', keepIdx), keepIdx);
  for (const needed of ['res.ok', 'appended || tabKept', 'aligned',
                        '!aiStudioBlankAnswer', '!aiStudioWireAnswer', '!aiStudioAnsweredVessel', 'lastId']) {
    assert.ok(cond.includes(needed), `the tab must not be recorded without ${needed}`);
  }
  // The audio session is the only reason announced to the conversation; the
  // tool rounds keep the tab for the length of one turn and say nothing.
  const announce = src.indexOf('Audio session is on, so the Google AI Studio browser');
  assert.ok(announce > keepIdx && announce < src.indexOf('await endAiStudioLive(', keepIdx));
  assert.ok(src.slice(keepIdx, announce).includes('if (!appended)'));
  assert.match(src, /\} else \{\s*await endAiStudioLive\(studioDir, being\);\s*\}/);
});

test('every engine command goes through runEngine — a second launch on a held profile fails', () => {
  const src = read(path.join(process.cwd(), 'src', 'lib', 'aiStudioRun.ts'));
  // spawnTool is called from runEngine only (twice: no server / server gone
  // before it took the request).
  const calls = src.match(/\bspawnTool\(/g) || [];
  assert.equal(calls.length, 3, 'one definition + two calls inside runEngine');
  assert.match(src, /await runEngine\(opts\.dataDir, \[\s*'--ensure'/);
  assert.match(src, /await runEngine\(opts\.dataDir, \[\s*'--run'/);
  // A server that dies holding the request is not retried in a fresh process.
  assert.match(src, /throw new Error\('the AI Studio browser process ended in the middle of this turn'\)/);
  // Log-in and clear need the profile, so they end the held browser first.
  const setup = read(path.join(process.cwd(), 'src', 'lib', 'aiStudioSetup.ts'));
  assert.equal((setup.match(/await stopAiStudioServer\(dataDir\)/g) || []).length, 2);
});

test('the engine drops a kept tab whenever its state is not proven', () => {
  const py = read(path.join(process.cwd(), 'tools', 'aistudio_web', 'aistudio.py'));
  // --run --keep that did not finish cleanly
  assert.match(py, /if keep and not kept_ok:[\s\S]{0,300}?_drop_kept\(keep\)/);
  // --append that failed for any reason after it started touching the page
  assert.match(py, /finally:\s*\n\s*if not ok:[\s\S]{0,200}?_drop_kept\(name\)/);
  // and it presses until the page proves the turn started
  assert.match(py, /Press until the page PROVES the turn started/);
  // login / reset cannot run inside the server
  assert.match(py, /if a\.serve or a\.login or a\.borrow_login or a\.reset_profile:/);
});
