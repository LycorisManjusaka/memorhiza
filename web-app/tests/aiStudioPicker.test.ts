// The AI Studio route IN THE PICKER (2026-12-03).
//
// For one day this route existed but could only be reached by copying a row
// into a being's change_model allow-list, because I wrote that the server
// "cannot check while drawing a <select>" whether its conditions hold. That
// was false — the tool's `--ready` answers from disk in 0.11s — and つよ said
// so plainly: "Undocumented Function means not in the manual."
//
// So what these tests hold is the pair of properties that makes a seat honest:
// it appears only when the server has actually confirmed the conditions, and
// a seat already in use is never taken away.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  FAMILY_ROUTES, AI_STUDIO_PRESENCE_KEY, NO_AISTUDIO_ROUTES,
  availableRoutes, routeChoice, familyAvailable, familyOffersRouteSwitch, keyPresence,
} from '@/lib/providerAccess';
import { parseReadiness, aiStudioHasEnvelope } from '@/lib/aiStudioReady';
import { AISTUDIO_CATALOG, AISTUDIO_PREFIX } from '@/lib/aiStudioBridge';
import { retiredModelLabel } from '@/lib/retiredModels';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

test('Gemini has a third route and its presence key cannot come from keys.json', () => {
  const gemini = FAMILY_ROUTES.Gemini.map((r) => r.id);
  assert.deepEqual(gemini, ['google', 'opencode', 'aistudio']);
  const aistudio = FAMILY_ROUTES.Gemini.find((r) => r.id === 'aistudio')!;
  assert.equal(aistudio.key, AI_STUDIO_PRESENCE_KEY);
  // keyPresence() copies whatever keys.json holds, so this name must not be a
  // plausible API-key field — otherwise a stray file field would decide
  // whether the seat appears.
  const everyOtherKey = Object.values(FAMILY_ROUTES).flat()
    .filter((r) => r.id !== 'aistudio').map((r) => r.key);
  assert.ok(!everyOtherKey.includes(AI_STUDIO_PRESENCE_KEY));
  // And the server must not be serving it from /api/keys at all.
  const flags = read('src/app/api/runtime-flags/route.ts');
  assert.match(flags, /flags\.aiStudioReady = true/);
  assert.match(flags, /aiStudioReadiness\(DATA_DIR\)/);
  // Absence discipline: only set when true, never written as false.
  assert.doesNotMatch(flags, /aiStudioReady = false/);
});

test('the browser only ever learns the flag from the server', () => {
  // ⚠ Added after a break-check caught nothing (2026-12-03). Setting this line
  // to a literal `true` makes the seat appear on every install, whether the
  // Drive folder and profile exist or not — and every other test here still
  // passed, because they check the pure rules and the server, not the one
  // client line that feeds them. The whole property of this route ("offered
  // only when confirmed") lived in a line nothing watched.
  const src = read('src/lib/useKeyPresence.ts');
  assert.match(src, /fetch\('\/api\/runtime-flags'\)/);
  assert.match(src, /\[AI_STUDIO_PRESENCE_KEY\]\s*=\s*\(flagData as any\)\?\.aiStudioReady === true;/);
  // Never set from anywhere else, and never a constant.
  assert.equal(src.split('AI_STUDIO_PRESENCE_KEY]').length - 1, 1);
  assert.doesNotMatch(src, /\[AI_STUDIO_PRESENCE_KEY\]\s*=\s*(true|false)\b/);
});

test('the seat appears only when the server confirmed the conditions', () => {
  const withKey = keyPresence({ gemini: 'x' });
  // Not confirmed -> not offered.
  assert.deepEqual(availableRoutes('Gemini', withKey), ['google']);
  // Confirmed -> offered.
  const ready = { ...withKey, [AI_STUDIO_PRESENCE_KEY]: true };
  assert.deepEqual(availableRoutes('Gemini', ready), ['google', 'aistudio']);
  // null presence (fetch in flight) hides nothing, as for every other route.
  assert.ok(availableRoutes('Gemini', null).includes('aistudio'));
  // The route alone makes the family reachable: this one needs no API key, so
  // an install with no gemini key at all can still use Gemini through it.
  assert.equal(familyAvailable('Gemini', keyPresence({})), false);
  assert.equal(familyAvailable('Gemini', { [AI_STUDIO_PRESENCE_KEY]: true }), true);
});

test('a conversation already on the route keeps it even when unconfirmed', () => {
  // The same rule as retiredModels: a <select> whose saved value has no option
  // displays its first child and lies about what the folder holds.
  const c = routeChoice('Gemini', keyPresence({ gemini: 'x' }), 'aistudio');
  assert.equal(c.mode, 'choose');
  assert.ok(c.mode === 'choose' && c.routes.includes('aistudio'));
  // ...and it stays offered in a seat that restricts routes, too.
  const r = routeChoice('Gemini', { [AI_STUDIO_PRESENCE_KEY]: true, gemini: true }, 'aistudio', { only: NO_AISTUDIO_ROUTES });
  assert.ok(r.mode === 'choose' ? r.routes.includes('aistudio') : r.route === 'aistudio');
});

test('seats that run inside or right after another turn cannot choose it', () => {
  // The route holds one browser behind a file lock. An anchor fires as a turn
  // ends and a subagent runs inside one, so either would wait for a lock the
  // parent still holds.
  const ready = { [AI_STUDIO_PRESENCE_KEY]: true, gemini: true, opencode: true };
  assert.deepEqual(availableRoutes('Gemini', ready, { only: NO_AISTUDIO_ROUTES }), ['google', 'opencode']);
  const chat = read('src/components/ChatArea.tsx');
  // Both of those two call sites pass the restriction; the Model tab's own
  // picker (the being's vessel) does not.
  assert.equal(chat.split('routeOnly={NO_AISTUDIO_ROUTES}').length - 1, 2);
  // The sense bridges already restrict Gemini to Google only, so they are
  // covered by their own SENSE_ROUTES.
  const sense = read('src/components/SenseModelPicker.tsx');
  assert.match(sense, /SENSE_ROUTES\s*=\s*\{[^}]*Gemini:\s*\['google'\]/);
});

test('the route switch is kept away from auth-mode families only', () => {
  assert.equal(familyOffersRouteSwitch('Claude'), false);   // api-key / oauth
  assert.equal(familyOffersRouteSwitch('Gemini'), true);
  assert.equal(familyOffersRouteSwitch('glm'), true);       // case-insensitive
  assert.equal(familyOffersRouteSwitch('Local'), false);    // no routes at all
});

test('the picker draws the route and its own model list', () => {
  const picker = read('src/components/FamilyModelPicker.tsx');
  // Which route is in use is read off the model id — one field, nothing to drift.
  // (Since 2026-12-05 that reading is lib/routeMemory.ts routeOfModel, shared
  // with the memory of the last road; tests/routeMemory.test.ts pins its rules.)
  assert.match(picker, /const current = routeOfModel\(family, model\);/);
  // Picking it rewrites the id, which is all this switch can do.
  assert.match(picker, /if \(r === 'aistudio'\) \{ onModel\(AISTUDIO_PREFIX \+ AISTUDIO_CATALOG\[0\]\.id\); return; \}/);
  assert.match(picker, /if \(r === 'aistudio'\) return t\('model\.route\.aistudio'\)/);
  // ONE select component for both own-route model lists. A second copy is the
  // duplication this component was extracted to stop, one layer down.
  assert.equal(picker.split('function RouteModelSelect(').length - 1, 1);
  // Three uses since 2026-12-24 (the Codex route). The number is asserted
  // rather than left loose so that nobody can add a route without reading this
  // line — but what it is REALLY holding is the count above it: one component,
  // reused, instead of a second select written for the new route.
  assert.equal(picker.split('<RouteModelSelect').length - 1, 3);
  // No price tags on this route: it is flat-rate, so a per-token "$" would
  // name a number nobody is billed.
  const sel = picker.slice(picker.indexOf('function RouteModelSelect('), picker.indexOf('export interface FamilyModelPickerProps'));
  assert.ok(sel.length > 400);
  assert.doesNotMatch(sel, /ModelPriceSelect|tagPriceOptions/);
  // A saved id this route no longer serves stays selectable as itself — as the
  // raw id, or marked RETIRED when the table knows it (2026-12-15, Argon).
  // Checked as behaviour, not spelling: the same assertion in
  // opencodeGoCatalog.test.ts broke on this change without its purpose moving.
  assert.match(sel, /\{!known && \(retiredModelLabel\(model\)/);
  assert.match(sel, /<option value=\{model\}>\{model\}<\/option>/);
});

test('readiness output that cannot be parsed is "could not answer", not "not ready"', () => {
  // The difference matters: "not ready" takes a seat off the screen with no
  // way to explain itself, while an error is reported by the turn that fails.
  for (const junk of ['', '   ', 'Traceback (most recent call last):', '{broken']) {
    const r = parseReadiness(junk);
    assert.equal(r.ok, false);
    assert.ok(r.error && r.error.length > 0, `no error for ${JSON.stringify(junk)}`);
  }
  // A real answer, verbatim from the tool on 2026-12-03.
  const real = parseReadiness('{"driveDir": "G:\\\\x", "drive": true, "profile": true, "template": true, "conversations": ["Default", "_template", "\u5148\u8f29"], "ok": true}');
  assert.equal(real.ok, true);
  assert.equal(real.template, true);
  assert.deepEqual(real.conversations, ['Default', '_template', '先輩']);
  assert.equal(real.error, undefined);
  // Missing pieces come back as a usable, false-y shape rather than throwing.
  const half = parseReadiness('{"drive": true, "profile": false, "template": false, "ok": false}');
  assert.equal(half.ok, false);
  assert.equal(half.profile, false);
});

test('an envelope matches by exact name, never by prefix', () => {
  // The tool itself resolves a unique case-insensitive PREFIX, which is handy
  // on a command line and wrong here: "謡" must not silently drive a file
  // called "謡_old_do_not_use".
  const r = parseReadiness('{"ok": true, "conversations": ["\u8b21_old_do_not_use", "Default"]}');
  assert.equal(aiStudioHasEnvelope(r, '謡'), false);
  assert.equal(aiStudioHasEnvelope(r, 'Default'), true);
  assert.equal(aiStudioHasEnvelope(null, 'Default'), false);
});

test('the turn creates the being\'s conversation file and says so', () => {
  const route = read('src/app/api/chat/route.ts');
  // ⚠ The window used to be a fixed 18,000 characters from the branch head,
  // and it broke on 2026-12-15 because a COMMENT was added inside it — the
  // instrument failed on a distance the change itself wrote, while the order
  // it checks was untouched. Each of these three calls appears exactly once in
  // the file (asserted below), so the order can be read without a window.
  // ...searched FROM the branch head: `if (useOpenCodeGo) {` also appears
  // ~119k characters EARLIER in the file, and a bare indexOf for it returns
  // that one and slices an empty string.
  const head = route.indexOf('if (useAiStudio) {');
  const branch = route.slice(head, route.indexOf('if (useOpenCodeGo) {', head));
  assert.ok(branch.length > 10000, 'the branch body must actually be in the slice');
  for (const once of ['await acquireAiStudioBrowser(', 'await ensureAiStudioEnvelope({']) {
    assert.equal(route.split(once).length - 1, 1, `${once} must appear exactly once for this order check to mean anything`);
  }
  // ⚠ `await runAiStudioOnce({` was on that list until 2026-12-19, when the
  // quota retry added a SECOND call (a turn that walks into the daily per-model
  // wall before answering is re-run on the next vessel). The thing the single
  // occurrence was protecting is not the count — it is that no Run happens
  // outside the browser lock — so that is what is asserted now, for EVERY call
  // rather than for the only one there used to be. The order read below still
  // uses the first occurrence, which is the one this ordering is about.
  {
    const runs: number[] = [];
    for (let at = branch.indexOf('await runAiStudioOnce({'); at >= 0;
      at = branch.indexOf('await runAiStudioOnce({', at + 1)) runs.push(at);
    assert.ok(runs.length >= 1, 'the Run has to be in this branch');
    const lockAt = branch.indexOf('await acquireAiStudioBrowser(');
    for (const r of runs) {
      assert.ok(r > lockAt, 'every Run must sit after the browser lock is taken');
    }
  }
  // Inside the lock (it drives the same one browser) and before the Run.
  // Matched WITH the awaited call shape, not on the bare name: a break-check
  // that replaced the call with `ensureAiStudioEnvelopeX(...)` behind a stub
  // passed this test, because the name was a substring of the broken one
  // (2026-12-03).
  const lock = branch.indexOf('await acquireAiStudioBrowser(');
  const ensure = branch.indexOf('await ensureAiStudioEnvelope({');
  const run = branch.indexOf('await runAiStudioOnce({');
  assert.ok(lock > 0 && ensure > lock && run > ensure, `order lock=${lock} ensure=${ensure} run=${run}`);
  // A failure ends the turn with a reason instead of pressing Run on whatever
  // file happened to be there.
  assert.match(branch, /if \(!env\.ok\) \{/);
  assert.match(branch, /env\.error \|\| /);
  // Creating one is said out loud: a file appearing in someone's Drive with no
  // notice is the sort of thing that reads as a fault later.
  assert.match(branch, /if \(env\.created\) \{/);
});

test('both languages describe what this route has and has not', () => {
  const i18n = read('src/lib/i18n.tsx');
  for (const k of ['model.route.aistudio', 'model.route.aistudioModelLabel', 'model.route.aistudioNote']) {
    assert.equal(i18n.split(`'${k}':`).length - 1, 2, `${k} must exist in both languages`);
  }
  // What this route can and cannot do has to be stated where the administrator
  // chooses it, not only in the soul — the Ephemeris hole (2026-11-11: a true
  // tool description became a promise Memorhiza could not keep).
  //
  // ⚠ 2026-12-13/14: this note said "this route has no tool calls — only AI
  // Studio's own Python and Google Search". Both halves went false within a
  // day: the house's own tools opened on the 13th, and Google's built-ins were
  // removed on the 14th. So the pin moved from the denial to the capability.
  const ja = i18n.slice(i18n.indexOf("'model.route.aistudioNote': '", i18n.indexOf("'model.route.label': 'この会話")));
  const jaNote = ja.slice(0, ja.indexOf("',\n"));
  assert.ok(!/道具呼び出しが在りません/.test(jaNote), 'the route has tools now');
  assert.ok(!/Google 検索|サンドボックス/.test(jaNote), 'and no longer offers Google\'s built-ins');
  assert.match(jaNote, /Memorhiza 自身の道具が使えます/);
  assert.match(jaNote, /\[->名前\]/);
  assert.match(jaNote, /学習/);
});

test('the per-model allowance wording is gone from both languages', () => {
  // ⚠ 2026-12-02, measured: the OpenCode Go allowance is ONE pool. Calling it
  // "per model" is how 先輩 came to read "another model's full allowance is
  // free", and the words were on screen as well as in my desk note.
  const i18n = read('src/lib/i18n.tsx');
  assert.doesNotMatch(i18n, /counted \*\*per model\*\*/);
  assert.doesNotMatch(i18n, /枠は\*\*器ごと\*\*に別々/);
  assert.match(i18n, /one shared pool, not per model/);
  assert.match(i18n, /全部の器で共通の1つ/);
  // And in the source comment the same claim came from.
  const go = read('src/lib/opencodeGo.ts');
  assert.doesNotMatch(go, /allowance is PER MODEL/);
});

test('the catalog the picker offers is the one the route can actually serve', () => {
  // Carbon and Genie 4 carry a Paid badge and answer "only available with a
  // Google AI Ultra plan, or pay per request with an API key" — a seat for
  // them would be a seat that cannot be taken.
  const ids = AISTUDIO_CATALOG.map((m) => m.id);
  assert.ok(!ids.some((i) => i.includes('carbon')));
  assert.ok(!ids.some((i) => i.includes('genie')));
  assert.equal(AISTUDIO_PREFIX, 'aistudio/');
  // Argon was asserted present here until 2026-12-15, the date Google's own
  // deprecations page gave for it leaving this page's model list. つよ watched
  // it go that afternoon. An offered id the page cannot select is a sign
  // pointing at a road that is gone.
  assert.ok(!ids.includes('gemini-4-argon'), 'Argon left AI Studio on 2026-12-15');
});

test('a folder saved on Argon says RETIRED instead of showing a bare id', () => {
  // The rule from lib/retiredModels.ts: never hidden, never silently swapped
  // for a successor, rendered with its kind declared. A being's vessel must not
  // change because a catalogue entry disappeared.
  assert.match(String(retiredModelLabel('aistudio/gemini-4-argon')), /RETIRED 2026-12-15/);
  // ⚠ This assertion was `retiredModelLabel('gemini-4-argon') === null` until
  // 2026-12-19, reasoned as: "ONLY the AI Studio id. Google DOCUMENTS metered
  // API requests as rerouting to Carbon ... calling either one retired would be
  // the same false sign facing the other way." The first half rested on the
  // page; measured on 2026-12-19 it became the opposite sign. generateContent
  // on the bare id returns 200 with `modelVersion: "gemini-4-carbon"`, while
  // carbon / hydrogen / helium each name themselves — so the field can disagree
  // and this one is evidence. The road carries traffic; Argon is not driving on
  // it, and a picker row saying "Gemini 4 Argon" pointed at Carbon.
  assert.match(String(retiredModelLabel('gemini-4-argon')), /RETIRED 2026-12-15/);
  // The Go spelling stays undeclared: what OpenCode does with its only Gemini
  // is STILL not measured from here, and that half of the sentence holds.
  assert.equal(retiredModelLabel('opencode/gemini-4-argon'), null);
  // The successor is NOT offered in its place: Carbon still needs Ultra.
  assert.ok(!AISTUDIO_CATALOG.some((m) => m.id === 'gemini-4-carbon'));
});

test('the catalog offers gemini-helium and NOT the sibling id the page rewrites', () => {
  const ids = AISTUDIO_CATALOG.map((m) => m.id);
  // 2026-12-19: one real Run answered `pong` (STOP, 36s, free) and --show after
  // the Run still read `models/gemini-helium`.
  assert.ok(ids.includes('gemini-helium'));
  // ⚠ The absence below is a MEASUREMENT, not an oversight, and this assertion
  // exists so nobody reads it as one. `gemini-4-helium` also exists in the API's
  // ListModels with identical metadata, also took `--set` with
  // `[ok] model=models/gemini-4-helium`, and also answered a Run — and then
  // --show reported `models/gemini-4-hydrogen`. The page rewrote an id it does
  // not know, silently, with nothing about it in the --set log. Offering that id
  // would be a picker row naming one vessel while another answers.
  assert.ok(!ids.includes('gemini-4-helium'), 'the page rewrites this id to hydrogen');
});

test('the catalog offers the measured Flash ids, never Carbon, and the engine copies from any conversation', () => {
  // 2026-12-12: six ids answered a real one-word Run; gemini-4-carbon did not
  // (it needs Ultra or a key). The daily limit is per model, so more ids here
  // means somewhere to move a being when one id is spent.
  const ids = AISTUDIO_CATALOG.map((m) => m.id);
  for (const id of ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']) {
    assert.ok(ids.includes(id), id);
  }
  assert.ok(!ids.includes('gemini-4-carbon'));
  assert.equal(new Set(ids).size, ids.length);
  // The engine: `_template` wins, otherwise the first conversation, otherwise none.
  const py = read('tools/aistudio_web/aistudio.py');
  assert.match(py, /def clone_source\(convos\):/);
  assert.match(py, /args\.clone = source/);
  assert.doesNotMatch(py, /args\.clone = TEMPLATE_NAME/);
});
