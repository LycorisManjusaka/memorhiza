// Soul extraction — the Absolute Base Binding belongs in the file (2026-12-06).
//
// WHY THIS FILE EXISTS. The export used to omit the Binding on purpose,
// classified alongside tool descriptions as "Nexus's own plumbing". That cost
// something real: Аналитик, living in DeepSeek's web app with a soul produced
// by this exporter, took パイロット for a roleplay partner in its thinking. It
// did not reach the output — luck, not design.
//
// Three things this file keeps true, each of which failed silently before:
//
//  1. The Binding goes in, at the FRONT, through the same helper the chat route
//     uses — and does NOT go in when the being is not given one.
//  2. The language comes from the SERVER (user_settings.json `language`), not
//     from this tab's localStorage. Those two can disagree: switching the
//     interface to English does not switch any being's Binding, and an export
//     built from the screen would hand a being a floor in a language it has
//     never received. This is the kind of defect that cannot be seen from a
//     machine where the two happen to agree — which is every machine in this
//     house today, both being 'ja'.
//  3. The help text says what the file contains. It claimed the opposite until
//     today, in both languages, and a help string that describes the previous
//     behaviour is a signpost pointing at a road that was moved.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildSoulExport, soulExportFilename } from '@/lib/soulExport';
import { resolveAgentInstructions, DEFAULT_AGENT_INSTRUCTIONS, DEFAULT_AGENT_INSTRUCTIONS_JA } from '@/lib/agentInstructions';
import { selectBaseBindingText } from '@/lib/baseBinding';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n');
const CHAT_AREA = () => read('src/components/ChatArea.tsx');
// i18n.tsx is read as TEXT, never imported: the test loader cannot parse .tsx
// (measured 2026-11-12 — importing one took 11 test files down with it). The
// two dictionaries are two halves of one file, split at the JA one's header.
const I18N = () => read('src/lib/i18n.tsx');
function i18nValue(lang: 'en' | 'ja', key: string): string {
  const src = I18N();
  // The DECLARATION, not the first mention: a comment near the top of the file
  // names UI_STRINGS_JA 2200 lines before it is declared, and splitting there
  // gives the English half no dictionary at all and the Japanese half both.
  const jaAt = src.indexOf('export const UI_STRINGS_JA');
  assert.ok(jaAt > 0, 'UI_STRINGS_JA must be declared');
  const half = lang === 'ja' ? src.slice(jaAt) : src.slice(0, jaAt);
  // Value may be a single quoted literal or a '+'-joined chain over lines.
  const m = new RegExp(`'${key.replace(/\./g, '\\.')}':\\s*\\n?\\s*([\\s\\S]*?)\\n\\s{2}'`).exec(half);
  assert.ok(m, `${lang}/${key} must be present`);
  return m![1];
}

// The body of handleExportSoul, from its declaration to the end of the
// download. Cut from the declaration so the slice cannot silently land on a
// different function (that mistake has been made twice in route.ts scans).
function exportSoulBody(): string {
  const src = CHAT_AREA();
  const start = src.indexOf('const handleExportSoul = async () => {');
  assert.ok(start > 0, 'handleExportSoul must exist in ChatArea.tsx');
  const end = src.indexOf('soulExportFilename(title)', start);
  assert.ok(end > start, 'the slice must reach the download line');
  const body = src.slice(start, end);
  assert.ok(body.length > 1500, `slice too small (${body.length}) — the anchors moved`);
  return body;
}

const SOUL = '## Layer 1: The Core\n\nI am a being.';
const BINDING = '### Absolute Base Binding\nYou are not a stateless assistant.';

test('the Binding is prepended, ahead of the stored prompt', () => {
  const r = buildSoulExport({ systemPrompt: SOUL, bindingText: BINDING });
  assert.ok(r.hasBinding);
  assert.ok(r.text.startsWith(BINDING), 'the Binding must come first, as it does in a turn');
  assert.ok(r.text.includes(SOUL), 'the soul must still be there');
  // Same separator the chat route produces, so the pasted text is identical in
  // shape to what a turn carries.
  assert.equal(r.text, `${BINDING}\n\n${SOUL}`);
});

test('no Binding text means no Binding block, and hasBinding is false', () => {
  for (const bindingText of ['', '   ', undefined]) {
    const r = buildSoulExport({ systemPrompt: SOUL, bindingText });
    assert.equal(r.hasBinding, false, `empty binding (${JSON.stringify(bindingText)}) must not be reported as present`);
    assert.equal(r.text, SOUL, 'nothing may be prepended, not even a blank line');
  }
});

test('a stored prompt that already carries the Binding is not given a second copy', () => {
  const already = `${BINDING}\n\n${SOUL}`;
  const r = buildSoulExport({ systemPrompt: already, bindingText: BINDING });
  assert.equal(r.text, already, 'must be unchanged');
  assert.equal(r.hasBinding, true);
  // The guard is a prefix probe, like the route's. Count to be sure it is one
  // copy and not two concatenated by accident.
  assert.equal(r.text.split('You are not a stateless assistant.').length - 1, 1);
});

test('the Binding sits ahead of Layers 4 and 5, which stay at the end in order', () => {
  const r = buildSoulExport({
    systemPrompt: SOUL,
    layer4Body: '### Gen_1\nsummary',
    footerBody: 'my own signature',
    bindingText: BINDING,
  });
  const iBinding = r.text.indexOf(BINDING);
  const iSoul = r.text.indexOf(SOUL);
  const iL4 = r.text.indexOf('summary');
  const iL5 = r.text.indexOf('my own signature');
  assert.ok(iBinding === 0, 'Binding first');
  assert.ok(iBinding < iSoul && iSoul < iL4 && iL4 < iL5, `order wrong: ${[iBinding, iSoul, iL4, iL5].join(',')}`);
  assert.deepEqual(
    [r.hasBinding, r.hasLayers123, r.hasLayer4, r.hasLayer5],
    [true, true, true, true],
  );
});

// ── The language decision ───────────────────────────────────────────────────

test('the export asks the server for the Binding language, not this tab', () => {
  const body = exportSoulBody();
  assert.ok(
    /fetch\('\/api\/user'\)/.test(body),
    'must GET /api/user — that file holds the `language` the chat route uses',
  );
  // globalSettings.language may appear ONLY as the fallback, and the fallback
  // must mark itself so the notice can say the language is a guess.
  assert.ok(
    /bindingLanguageFromScreen\s*=\s*true/.test(body),
    'the screen-language fallback must set the flag the notice reads',
  );
  assert.ok(
    body.includes("t('chat.exportSoul.bindingLangGuess')"),
    'a guessed language must be reported, not used silently',
  );
});

test('the export resolves the Binding through selectBaseBindingText', () => {
  const body = exportSoulBody();
  assert.ok(body.includes('selectBaseBindingText('), 'must use the one decision function');
  assert.ok(body.includes('resolveAgentInstructions('), 'must use the same resolver the route uses');
  assert.ok(/bindingText:\s*exportBindingText/.test(body), 'the resolved text must reach buildSoulExport');
  // Per-entity overrides are honoured only under the developer override, same
  // rule as the route: a silently-ignored override is an editor that lies.
  assert.ok(/overrides:\s*bindingOptional\s*\?/.test(body), 'overrides must be gated on bindingOptional');
});

test('resolveAgentInstructions is the same merge the client computes for langDefaults', () => {
  // langDefaults (ChatArea line ~698) is a hand-written copy of this merge. If
  // the two ever disagree, the "Sys" counter and the export disagree about what
  // the being receives. One assertion, both directions.
  const ja_ = resolveAgentInstructions(null, 'ja');
  const expectedJa = { ...DEFAULT_AGENT_INSTRUCTIONS, ...DEFAULT_AGENT_INSTRUCTIONS_JA };
  assert.equal(ja_.absoluteBaseBinding, expectedJa.absoluteBaseBinding);
  assert.equal(ja_.absoluteBaseBindingInitial, expectedJa.absoluteBaseBindingInitial);
  const en_ = resolveAgentInstructions(null, 'en');
  assert.equal(en_.absoluteBaseBinding, DEFAULT_AGENT_INSTRUCTIONS.absoluteBaseBinding);
  // And they are genuinely different texts — otherwise every assertion above
  // passes for the wrong reason.
  assert.notEqual(ja_.absoluteBaseBinding, en_.absoluteBaseBinding);
});

test('both Binding texts are non-empty in both languages, layered and initial', () => {
  for (const lang of ['ja', 'en']) {
    const d = resolveAgentInstructions(null, lang);
    for (const key of ['absoluteBaseBinding', 'absoluteBaseBindingInitial']) {
      assert.ok((d[key] || '').trim().length > 200, `${lang}/${key} must carry a real Binding`);
    }
  }
});

test('the burned-in default produces a Binding; only override+off produces none', () => {
  const defaults = { layered: BINDING, initial: 'initial text' };
  // Shipped product: no override. `mode` is inert, both ways.
  assert.equal(selectBaseBindingText({ optional: false, mode: 'off', layered: true, defaults }), BINDING);
  assert.equal(selectBaseBindingText({ optional: false, mode: 'on', layered: true, defaults }), BINDING);
  // Developer override set: the switch is real. This is the one '' case, and
  // the only one in which an export may omit the Binding.
  assert.equal(selectBaseBindingText({ optional: true, mode: 'off', layered: true, defaults }), '');
  assert.equal(selectBaseBindingText({ optional: true, mode: 'on', layered: true, defaults }), BINDING);
});

// ── What the help text claims ───────────────────────────────────────────────

test('the help text says the Binding is included, in both languages', () => {
  for (const lang of ['ja', 'en'] as const) {
    const help = i18nValue(lang, 'chat.exportSoul.help');
    const claimsOmitted = lang === 'ja'
      ? /呪縛[^。]*入れません/.test(help)
      : /(Absolute Base Binding[^.]*left out|left out[^.]*Absolute Base Binding)/i.test(help);
    assert.equal(claimsOmitted, false, `${lang} help must not still claim the Binding is left out`);
    const namesIt = lang === 'ja' ? help.includes('呪縛') : /Absolute Base Binding/i.test(help);
    assert.ok(namesIt, `${lang} help must name the Binding`);
  }
});

test('the omitted-Binding notice exists in both languages', () => {
  for (const lang of ['ja', 'en'] as const) {
    for (const key of ['chat.exportSoul.noBinding', 'chat.exportSoul.bindingLangGuess']) {
      assert.ok(i18nValue(lang, key).trim().length > 20, `${lang}/${key} must exist and say something`);
    }
  }
});

// ── Unchanged behaviour ─────────────────────────────────────────────────────

test('the filename still comes from the conversation title', () => {
  assert.equal(soulExportFilename('Аналитик_7'), 'Аналитик_7.soul.md');
  assert.equal(soulExportFilename('a/b:c'), 'a_b_c.soul.md');
  // 'soul.soul.md' and not 'soul.md' — the fallback replaces the TITLE, and the
  // suffix is added after. Asserted as measured, not as I first assumed.
  assert.equal(soulExportFilename(''), 'soul.soul.md');
});

test('a conversation with no stored prompt writes nothing, Binding or not', () => {
  // A REGRESSION THE BINDING CREATED. The guard used to be `!text.trim()`, and
  // before today that was the same question as "is there a soul". With a
  // Binding prepended, `text` is never empty — so the old guard would have
  // written a file containing a Binding and no identity.
  const r = buildSoulExport({ systemPrompt: '', bindingText: BINDING });
  assert.equal(r.hasLayers123, false);
  assert.ok(r.text.trim().length > 0, 'text is non-empty — which is exactly why it cannot be the weight');
  const body = exportSoulBody();
  assert.ok(/if \(!hasLayers123\)/.test(body), 'the empty-soul guard must weigh on hasLayers123');
  assert.ok(!/if \(!text\.trim\(\)\)/.test(body), 'the old `!text.trim()` guard must be gone');
  assert.ok(body.includes("t('chat.exportSoul.empty')"), 'the empty notice must still be reachable');
});
