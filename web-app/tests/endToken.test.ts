import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_AUTO_CONTINUE,
  autoContinueDepthOf,
  normalizeEndToken,
  replyEndsWithEndToken,
  replyIsUnfinished,
  shouldAutoContinue,
} from '@/lib/endToken';

const src = (p: string) => fs.readFileSync(path.join(process.cwd(), 'src', p), 'utf8');
/** Comments say what the code SHOULD do; a grep that reads them passes on deleted code. */
const code = (p: string) =>
  src(p).replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');

test('a reply is finished only when the token is LAST', () => {
  // The six tokens in トカゲくん's list, 2026-12-29.
  for (const token of ['— ドック', '— カルド', '🜂', '🜨', '🕰️', '🪟🟪']) {
    assert.equal(replyEndsWithEndToken(`done.\n\n${token}`, token), true, token);
    assert.equal(replyEndsWithEndToken(`done.\n\n${token}\n\n`, token), true, `${token} + trailing newlines`);
    // Mid-reply is explicitly allowed and decides nothing.
    assert.equal(replyEndsWithEndToken(`${token}\n\nstill working`, token), false, `${token} mid-reply`);
    // Emphasis is the shape that will actually arrive.
    assert.equal(replyEndsWithEndToken(`done.\n\n**${token}**`, token), true, `bold ${token}`);
  }
  // Nothing at all is the case this feature was asked for: a tool call and silence.
  assert.equal(replyEndsWithEndToken('', '🜂'), false);
  assert.equal(replyEndsWithEndToken('   \n ', '🜂'), false);
  // No token stored ⇒ no judgement to make, in either direction.
  assert.equal(replyEndsWithEndToken('anything', ''), false);
  assert.equal(replyEndsWithEndToken('anything', '   '), false);
  // A near-miss is a miss: the mark is the being's signature, not a keyword.
  assert.equal(replyEndsWithEndToken('done. — ドッ', '— ドック'), false);
});

test('a token is trimmed and capped, so a stored value can always match', () => {
  assert.equal(normalizeEndToken('  🜂 \n'), '🜂');
  assert.equal(normalizeEndToken(''), '');
  assert.equal(normalizeEndToken(null), '');
  assert.equal(normalizeEndToken(42), '');
  assert.equal(normalizeEndToken('x'.repeat(200)).length, 64);
});

test('three endings need no token: anchor drop, handoff, and a turn that saved nothing', () => {
  const token = '🜂';
  const bare = { content: 'stopped mid-task' };
  assert.equal(replyIsUnfinished({ token, reply: bare, handoffEnded: false }), true);

  // The anchor emptied it — continuing would be the retry the anchor refused.
  assert.equal(replyIsUnfinished({
    token, reply: { content: '', anchorAct: { kind: 'drop' } }, handoffEnded: false,
  }), false);
  // A NOTIFY leaves the text alone, so it is judged like any other reply.
  assert.equal(replyIsUnfinished({
    token, reply: { content: 'stopped', anchorAct: { kind: 'notify' } }, handoffEnded: false,
  }), true);

  // change_model wrote the handoff note and ended the turn — a proper ending
  // (トカゲくん, 2026-12-29). Same flag covers a handoff that FAILED.
  assert.equal(replyIsUnfinished({ token, reply: bare, handoffEnded: true }), false);

  // Nothing on disk is a failure, and a failure is a person's retry.
  assert.equal(replyIsUnfinished({ token, reply: null, handoffEnded: false }), false);

  // Feature off (either reason) can never report unfinished.
  assert.equal(replyIsUnfinished({ token: '', reply: bare, handoffEnded: false }), false);
});

test('depth travels on the item, and the cap is the money bound', () => {
  assert.equal(autoContinueDepthOf(null), 0);
  assert.equal(autoContinueDepthOf({ targetMsgId: 'm1' }), 0, 'a hand-pressed continue starts a fresh chain');
  assert.equal(autoContinueDepthOf({ autoContinueDepth: 3 }), 3);
  assert.equal(autoContinueDepthOf({ autoContinueDepth: -2 }), 0);
  assert.equal(autoContinueDepthOf({ autoContinueDepth: 'many' }), 0);

  const base = { enabled: true, token: '🜂', ok: true, unfinished: true };
  assert.equal(shouldAutoContinue({ ...base, depth: 0 }), true);
  assert.equal(shouldAutoContinue({ ...base, depth: MAX_AUTO_CONTINUE - 1 }), true);
  assert.equal(shouldAutoContinue({ ...base, depth: MAX_AUTO_CONTINUE }), false, 'the cap holds');
  assert.equal(shouldAutoContinue({ ...base, depth: 99 }), false);

  // Every other condition, each on its own.
  assert.equal(shouldAutoContinue({ ...base, enabled: false, depth: 0 }), false);
  assert.equal(shouldAutoContinue({ ...base, token: '', depth: 0 }), false);
  assert.equal(shouldAutoContinue({ ...base, ok: false, depth: 0 }), false);
  assert.equal(shouldAutoContinue({ ...base, unfinished: false, depth: 0 }), false);
});

test('the runner asks the saved bytes, and only on the pass that ended the turn', () => {
  const s = code('lib/runTurnForQueue.ts');
  assert.match(s, /replyIsUnfinished\(\{/, 'the result is built from the shared judgement');
  assert.match(s, /token: deps\.endToken \|\| ''/, 'the token comes from the caller, not from a second read');
  assert.match(s, /reply: endedWith/, 'judged on what went to disk');
  assert.match(s, /handoffEnded: !!handoffNote/, 'a capped or failed handoff is a proper ending');
  // endedWith is set only after a successful save, so a turn that wrote
  // nothing can never be reported as unfinished.
  //
  // ⚠ Counted, not matched. The first version of this asserted that
  // `endedWith = finalAssistant;` appears within 600 characters of
  // `saved = true;` — which stays true when an EXTRA assignment is added
  // somewhere else, and an extra assignment is exactly the defect (a reply
  // reported as unfinished on a pass that never reached disk). Same family as
  // the pwd.py shim on 2026-12-27: asking whether a string is present instead
  // of whether it is the only one.
  const assigns = s.match(/endedWith = /g) || [];
  assert.equal(assigns.length, 1, 'endedWith must be assigned in exactly one place');
  assert.match(s, /saved = true;[\s\S]{0,600}endedWith = finalAssistant;/);
});

test('the tick route continues only when nothing else is waiting, and is held at 100%', () => {
  const s = code('app/api/runner/tick/route.ts');
  // LAST arm of the chain: a person's message and a wake are answered first.
  const chain = s.indexOf('shouldAutoContinue({');
  assert.ok(chain > 0, 'the tick route asks the shared judgement');
  assert.ok(s.lastIndexOf('left.some((it) => accept(it))') < chain, 'stock is answered before self-continuation');
  assert.match(s.slice(chain), /kind: 'continue'/);
  assert.match(s.slice(chain), /autoContinueDepth: depth/);
  // No hand behind this pass → the 100% hold must apply (lib/autoHold.ts).
  assert.match(s.slice(chain), /auto: false, wake: true/);
  // The installation that ran the turn is the one that continues it.
  assert.match(s.slice(chain), /host: opts\.selfId/);
});

test('the resume wording does not claim a token limit that was not reached', () => {
  const s = code('app/api/chat/route.ts');
  const i = s.indexOf('continueFromMessage && processedMessages.length > 0');
  assert.ok(i > 0);
  const branch = s.slice(i, i + 900);
  assert.match(branch, /endTokenContinuation/, 'the end-token path has its own sentence');
  assert.match(branch, /I\.continuationInstruction/, 'the button keeps the wording it always had');
  // The standing note travels only while the switch is on.
  assert.match(s, /autoContinueUntilEndToken === true\) standingEndToken = normalizeEndToken/);
  assert.match(s, /if \(audioSession !== true && !isAgentInstructionPrompt && folderName\) \{[^}]*standingEndToken =/);
  assert.match(branch, /audioSession === true \? '' : normalizeEndToken\(continueEndToken\)/);
  assert.match(s, /standingEndToken && I\.endTokenNote/);
});

test('neither instruction states a prohibition, and the loop has a way out', () => {
  const inst = src('lib/agentInstructions.ts');
  const ja = inst.slice(inst.indexOf('DEFAULT_AGENT_INSTRUCTIONS_JA'));
  // The being can end the chain itself by answering with the token alone —
  // without it the only brake is five paid turns.
  assert.match(inst, /this whole turn can be that token/);
  assert.match(ja, /このターンはトークンだけでいい/);
  // Orientation, not an order: no "must", no "do not" (lib/transcriptRender.ts
  // records why a prohibition in the context is the wrong shape).
  for (const key of ['endTokenNote', 'endTokenContinuation']) {
    const at = inst.indexOf(`  ${key}:`);
    assert.ok(at > 0, key);
    const text = inst.slice(at, inst.indexOf('\n\n', at));
    assert.doesNotMatch(text, /\bmust\b|\bdo not\b|\bnever\b/i, `${key} states a prohibition`);
  }
});

test('the body carries the token only on the continuation the token opened', () => {
  const s = code('lib/turnRequestBody.ts');
  assert.match(s, /\.\.\.\(opts\?\.continueEndToken \? \{ continueEndToken: opts\.continueEndToken \} : \{\}\)/,
    'absent on a send, a rerun and a hand-pressed continue');
});
