import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  keyPresence, familyAvailable, visibleFamilies, availableRoutes, routeChoice, FAMILY_ROUTES,
  AI_STUDIO_PRESENCE_KEY, CODEX_PRESENCE_KEY, modelRowReachable, filterModelFill,
} from '@/lib/providerAccess';
import { BASE_MODEL_FAMILIES } from '@/lib/beingVessel';

const P = (o: Record<string, string>) => keyPresence(o);

test('keyPresence keeps booleans only; blank and non-string values are "no key"', () => {
  const p = keyPresence({ gemini: 'AIza-secret', glm: '   ', claude: '', n: 5 });
  assert.deepEqual(p, { gemini: true, glm: false, claude: false, n: false });
  assert.ok(!JSON.stringify(p).includes('secret'));
  assert.deepEqual(keyPresence(null), {});
});

test('unknown presence (null) hides nothing and offers every route', () => {
  assert.deepEqual(visibleFamilies(BASE_MODEL_FAMILIES, null), BASE_MODEL_FAMILIES);
  // GLM has three ways in since 2026-11-27 (OpenCode Go serves glm-5.3 and
  // glm-5.3-flash), and an unknown presence offers all of them.
  assert.deepEqual(routeChoice('GLM', null, 'zai'), { mode: 'choose', routes: ['zai', 'digitalocean', 'opencode'] });
});

test('a family with no key is not offered; Local needs none', () => {
  const p = P({ gemini: 'k', deepseek: 'k' });
  assert.deepEqual(visibleFamilies(BASE_MODEL_FAMILIES, p), ['Gemini', 'DeepSeek', 'Local']);
  assert.equal(familyAvailable('ChatGPT', p), false);
  assert.equal(familyAvailable('ChatGPT', P({ openai: 'k' })), true);
  assert.equal(familyAvailable('Local', {}), true);
});

test('every base family is known to the table, so none is shown by accident', () => {
  for (const f of BASE_MODEL_FAMILIES) {
    if (f === 'Local') continue;
    assert.equal(familyAvailable(f, {}), false, f);
  }
});

test('the saved family stays in the list, in place, when its key is gone', () => {
  const p = P({ gemini: 'k' });
  assert.deepEqual(visibleFamilies(BASE_MODEL_FAMILIES, p, 'Kimi'), ['Gemini', 'Kimi', 'Local']);
  // spelling drift (MiniMax / Minimax) still matches
  assert.deepEqual(visibleFamilies(BASE_MODEL_FAMILIES, p, 'minimax'), ['Gemini', 'Minimax', 'Local']);
});

test('multi-route families: either key makes the family reachable', () => {
  assert.equal(familyAvailable('GLM', P({ digitalocean: 'k' })), true);
  assert.equal(familyAvailable('Claude', P({ claudeOAuthToken: 'k' })), true);
  assert.equal(familyAvailable('Gemini', P({ opencode: 'k' })), true);
  assert.equal(familyAvailable('GLM', P({ gemini: 'k' })), false);
});

test('routeChoice: both keys -> a real choice; one key in use -> fixed, no switch', () => {
  assert.deepEqual(routeChoice('GLM', P({ glm: 'k', digitalocean: 'k' }), 'zai'),
    { mode: 'choose', routes: ['zai', 'digitalocean'] });
  assert.deepEqual(routeChoice('GLM', P({ glm: 'k' }), 'zai'), { mode: 'fixed', route: 'zai' });
  assert.deepEqual(routeChoice('Claude', P({ claudeOAuthToken: 'k' }), 'oauth'), { mode: 'fixed', route: 'oauth' });
  assert.deepEqual(routeChoice('Gemini', P({ opencode: 'k' }), 'opencode'), { mode: 'fixed', route: 'opencode' });
});

test('routeChoice: the route in use has no key -> the way out stays on screen', () => {
  // saved as API key, but only the OAuth token exists: both shown so it can be switched
  assert.deepEqual(routeChoice('Claude', P({ claudeOAuthToken: 'k' }), 'api-key'),
    { mode: 'choose', routes: ['api-key', 'oauth'] });
  // no key at all: nothing to switch to, name the one in use
  assert.deepEqual(routeChoice('Gemini', {}, 'google'), { mode: 'fixed', route: 'google' });
});

test('a seat restricted to some routes ignores the other key', () => {
  const only = { Claude: ['oauth'], Gemini: ['google'] };
  assert.equal(familyAvailable('Claude', P({ claude: 'k' }), { only }), false);
  assert.equal(familyAvailable('Gemini', P({ opencode: 'k' }), { only }), false);
  assert.deepEqual(availableRoutes('Gemini', P({ gemini: 'k', opencode: 'k' }), { only }), ['google']);
  assert.deepEqual(routeChoice('Gemini', P({ gemini: 'k', opencode: 'k' }), 'google', { only }),
    { mode: 'fixed', route: 'google' });
});

test('the key names in the table are fields the keys screen actually edits', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/components/SettingsModal.tsx'), 'utf8');
  const names = new Set<string>();
  for (const routes of Object.values(FAMILY_ROUTES)) for (const r of routes) names.add(r.key);
  // One route has no API key to ask about (Gemini via AI Studio, 2026-12-03):
  // its `key` is a boolean synthesised from /api/runtime-flags, and keys.json
  // must never grow a field by that name — so the keys screen correctly does
  // not mention it. The check that something DOES supply it is in
  // tests/aiStudioPicker.test.ts, so removing it here does not leave the name
  // unverified.
  names.delete(AI_STUDIO_PRESENCE_KEY);
  // The second of the same kind (2026-12-24, ChatGPT via the Codex program):
  // also a synthesised boolean from /api/runtime-flags, also a name keys.json
  // must never grow. That something DOES supply it is checked in
  // tests/codexPicker.test.ts, so deleting it here leaves nothing unverified.
  names.delete(CODEX_PRESENCE_KEY);
  for (const k of ['qwen', 'deepseek', 'kimi', 'grok', 'cohere', 'minimax', 'openai', 'mimo', 'bytedance', 'meta']) names.add(k);
  for (const k of names) {
    assert.ok(new RegExp(`keys\\.${k}\\b|['"]${k}['"]`).test(src), `SettingsModal never mentions key "${k}"`);
  }
});

test('all three family selects and the sense seat go through visibleFamilies', () => {
  const chat = fs.readFileSync(path.join(process.cwd(), 'src/components/ChatArea.tsx'), 'utf8');
  assert.equal((chat.match(/BASE_MODEL_FAMILIES\.map\(/g) || []).length, 0);
  assert.equal((chat.match(/visibleFamilies\(BASE_MODEL_FAMILIES, keyPresence,/g) || []).length, 3);
  const sense = fs.readFileSync(path.join(process.cwd(), 'src/components/SenseModelPicker.tsx'), 'utf8');
  assert.ok(sense.includes('visibleFamilies(senseFamilies(kind), presence, family'));
});


// ── the all-models browse window ────────────────────────────────────────────
// つよ, 2026-12-15: "ＡＰＩキーが決まってないものをリストに出さないルールにして
// くんない？ピッカーと同じロジックね". The window is plain text a person copies
// rows out of, and it listed every model this house knows regardless of keys.

test('a row is judged by family AND id, because the id can name its own route', () => {
  // The case familyAvailable cannot answer: the Go key reaches
  // opencode/gemini-4-argon and NOT bare gemini-4-neon, and both say "Gemini".
  const goOnly = P({ opencode: 'k' });
  assert.equal(familyAvailable('Gemini', goOnly), true, 'the family IS reachable, via Go');
  assert.equal(modelRowReachable('Gemini', 'opencode/gemini-4-argon', goOnly), true);
  assert.equal(modelRowReachable('Gemini', 'gemini-4-neon', goOnly), false, 'no Google key');
  assert.equal(modelRowReachable('Gemini', 'aistudio/gemini-4-neon', goOnly), false, 'not set up');

  const googleOnly = P({ gemini: 'k' });
  assert.equal(modelRowReachable('Gemini', 'gemini-4-neon', googleOnly), true);
  assert.equal(modelRowReachable('Gemini', 'opencode/gemini-4-argon', googleOnly), false);

  const studioOnly = { [AI_STUDIO_PRESENCE_KEY]: true };
  assert.equal(modelRowReachable('Gemini', 'aistudio/gemini-4-neon', studioOnly), true);
  assert.equal(modelRowReachable('Gemini', 'gemini-4-neon', studioOnly), false,
    'the browser route is not an API key');

  // Claude's two routes are billing modes, not prefixes: either one is enough.
  assert.equal(modelRowReachable('Claude', 'claude-opus-5', P({ claudeOAuthToken: 't' })), true);
  assert.equal(modelRowReachable('Claude', 'claude-opus-5', P({ claude: 'k' })), true);
  assert.equal(modelRowReachable('Claude', 'claude-opus-5', P({ opencode: 'k' })), false);

  // GLM's third road has its own prefix.
  assert.equal(modelRowReachable('GLM', 'digitalocean/glm-5.2', P({ digitalocean: 'k' })), true);
  assert.equal(modelRowReachable('GLM', 'digitalocean/glm-5.2', P({ glm: 'k' })), false);

  // The two standing defaults of this module.
  assert.equal(modelRowReachable('Gemini', 'gemini-4-neon', null), true, 'unknown hides nothing');
  assert.equal(modelRowReachable('Local', 'whatever', P({})), true, 'Local needs no key');
  assert.equal(modelRowReachable('Nobody', 'x-1', P({})), true, 'an unknown family is not "no key"');
  assert.equal(modelRowReachable('Gemini', 'weird/thing', P({ gemini: 'k' })), true,
    'an unknown prefix is not "no key"');
});

test('the browse window drops unreachable rows, and empty sections with them', () => {
  const text = [
    '# Every model Memorhiza knows. Copy the rows you want by hand.',
    '# Format: family | specificModel | on|off | optional display label',
    '',
    '# ── Claude (Anthropic) ─────────────',
    '# a note about thinking',
    'Claude   | claude-opus-5   | on  | Claude Opus 5',
    '',
    '# ── Gemini (Google) ────────────────',
    '# a note about minimal',
    'Gemini   | gemini-4-neon   | on  | Neon',
    '',
    '# ── OpenCode Go ────────────────────',
    'Gemini   | opencode/gemini-4-argon | on  | Argon (OpenCode Go)',
    '',
    '# ── Local (LM Studio) ──────────────',
    '# No local models currently loaded in LM Studio.',
  ].join('\n');

  const go = filterModelFill(text, P({ opencode: 'k' }));
  assert.ok(go.includes('opencode/gemini-4-argon'), 'the reachable row stays');
  assert.equal(go.includes('| claude-opus-5'), false, 'no Claude key → row gone');
  assert.equal(go.includes('| gemini-4-neon'), false, 'no Google key → row gone');
  assert.equal(go.includes('Claude (Anthropic)'), false,
    'a section with no rows left takes its header and its explanation with it');
  assert.equal(go.includes('a note about minimal'), false, 'and its notes');
  assert.ok(go.includes('# Format: family'), 'the preamble is not a section and stays');
  assert.ok(go.includes('Local (LM Studio)'),
    'a section that never had rows is kept — its comment answers "why is nothing here"');
  assert.ok(go.includes('No local models currently loaded'));

  // Everything present → nothing removed at all.
  const all = P({ claude: 'k', gemini: 'k', opencode: 'k' });
  assert.equal(filterModelFill(text, all), text, 'with every key, the text is untouched');
  assert.equal(filterModelFill(text, null), text, 'unknown presence hides nothing');
});

test('the real template survives the filter with every key, and narrows without', () => {
  // The shape this filter actually runs on is a template literal inside
  // ChatArea.tsx, which the test loader cannot import (it reads .ts only) —
  // so the rows are read out of the source the same way the handoff-row tests
  // do it. A format drift that made the regex stop matching would otherwise
  // pass silently: the filter would return the text unchanged and look fine.
  const src = fs.readFileSync(path.join(process.cwd(), 'src/components/ChatArea.tsx'), 'utf8');
  const i = src.indexOf('const CLOUD_MODELS_FILL');
  assert.ok(i > 0, 'the template is still there');
  const body = src.slice(src.indexOf('`', i) + 1, src.indexOf('\n`;', i));
  const rows = body.split('\n').filter((l) => /^[A-Za-z][\w.-]*\s*\|/.test(l));
  assert.ok(rows.length > 40, `the template still holds rows (${rows.length})`);

  const everything: Record<string, boolean> = { [AI_STUDIO_PRESENCE_KEY]: true };
  for (const rs of Object.values(FAMILY_ROUTES)) for (const r of rs) everything[r.key] = true;
  for (const k of ['cohere', 'bytedance', 'meta']) everything[k] = true;
  assert.equal(filterModelFill(body, everything), body, 'with every key, nothing is dropped');

  const claudeOnly = filterModelFill(body, P({ claude: 'k' }));
  assert.ok(claudeOnly.includes('claude-opus-5'), 'Claude stays');
  assert.equal(/^Gemini\s*\|/m.test(claudeOnly), false, 'Gemini rows are gone');
  assert.equal(/^Meta\s*\|/m.test(claudeOnly), false, 'Meta rows are gone');
  assert.ok(claudeOnly.length < body.length / 2, 'the window really did get shorter');
});
