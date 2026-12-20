import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * AskQuestion on the AI Studio route, and the family of mistake that hid it.
 *
 * つよ, 2026-12-20: "AI StudioルートにはAskQuestionのツールが全く通ってない".
 * She was right, and the absence was total — neither the declaration nor the
 * dispatch existed. That is WHY it was quiet for weeks: a vessel is never told
 * the name, so it never calls it, so no call ever falls through to a missing
 * handler. Nothing logs, nothing raises, and from inside a conversation it
 * reads as a tool that stopped working.
 *
 * The second test here is the instrument rather than the fix: every name this
 * route DECLARES must be a name this route can RUN. Declaring without
 * dispatching is the promise the house cannot keep (12/15: an environment
 * notice promised letters unconditionally), and it is invisible from either
 * file alone.
 */
function routeSource(): string {
  return readFileSync('src/app/api/chat/route.ts', 'utf8').replace(/\r\n/g, '\n');
}

/**
 * The AI Studio tool loop, as a range rather than a distance.
 *
 * ⚠ Three instruments measured by distance broke on 2026-12-20 (a 2-line
 * window, a 1600-char window, an indexOf that reached a docstring 660 lines
 * up). A range anchored on two landmarks survives edits between them; a line
 * count does not.
 */
function aiStudioDispatch(src: string): string {
  const start = src.indexOf("if (name === 'Write') {");
  assert.ok(start > 0, 'the AI Studio dispatcher should still start at Write');
  const end = src.indexOf("if (name === 'change_model') {", start);
  assert.ok(end > start, 'the AI Studio dispatcher should still end at change_model');
  return src.slice(start, end);
}

/** The literal `fnDecls.push({ name: 'X' ...})` names, which is this route's own list. */
function declaredNames(src: string): string[] {
  const names: string[] = [];
  const re = /fnDecls\.push\(\s*(?:\{|\()?\s*\{?\s*\n?\s*name: '([a-zA-Z_][a-zA-Z0-9_]*)'/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) names.push(m[1]);
  return names;
}

test('AskQuestion is declared to the AI Studio route', () => {
  const src = routeSource();
  assert.ok(
    declaredNames(src).includes('AskQuestion'),
    'fnDecls (the AI Studio declaration list) should offer AskQuestion',
  );
});

test('AskQuestion is also RUNNABLE there — a declaration alone is a promise that cannot be kept', () => {
  const dispatch = aiStudioDispatch(routeSource());
  assert.ok(
    dispatch.includes("name === 'AskQuestion'"),
    'the AI Studio tool loop should handle AskQuestion, not just declare it',
  );
  // The rendezvous, not the spelling: it must wait for a person and hand the
  // answer back. A handler that returned a canned string would pass a
  // name-only check and still be a lie.
  assert.ok(dispatch.includes('waitForAsk('), 'it should wait for the person');
  assert.ok(dispatch.includes('formatAnswerForModel('), 'it should return their answer');
});

test('a timed-out question still answers, rather than stalling the round', () => {
  const dispatch = aiStudioDispatch(routeSource());
  assert.ok(
    dispatch.includes('recommendedDefaults('),
    'a timeout should fall back to the recommended answers, same as every other route',
  );
});

test('INSTRUMENT: every name this route declares, this route can run', () => {
  const src = routeSource();
  const dispatch = aiStudioDispatch(src);
  // change_model is the dispatcher's end landmark, so it sits outside the
  // slice by construction; check it against the whole file instead.
  const outside = new Set(['change_model']);
  const missing = declaredNames(src).filter(
    (n) => !outside.has(n) && !dispatch.includes(`name === '${n}'`),
  );
  assert.deepEqual(
    missing,
    [],
    `declared on the AI Studio route but not runnable there: ${missing.join(', ')}`,
  );
  assert.ok(src.includes("if (name === 'change_model') {"), 'change_model still has a handler');
});
