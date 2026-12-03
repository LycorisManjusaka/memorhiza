/**
 * The Preferences mirror — localStorage → user_settings.json.
 *
 * MEASURED 2026-11-12 (津代, on the 先輩_46 betrayal test): unticking
 * "Model-betrayal defence" did nothing. `user_settings.json` was 26 bytes from
 * 2026-05-29 with only `userName`, no client code wrote it, and the runner
 * reads it as `globalSettings` — so `g?.betrayalDefense !== false` was `true`
 * on every server-side turn.
 *
 * What these tests hold:
 *   1. an absent key stays absent (a browser with no opinion cannot overwrite
 *      another device's choice),
 *   2. BOTH booleans cross (ticking the box back on must be able to undo it),
 *   3. `language` NEVER crosses — the one key whose mirroring would switch the
 *      being-facing instruction strings house-wide (lib/noticeLanguage.ts).
 *      ⚠ This note used to say "85 strings"; measured 2026-12-03, only SEVEN
 *      differ between 'ja' and 'en'. Not mirrored is still right — it is set by
 *      hand, as it was on 2026-12-03 — but the inflated number is why nobody
 *      touched it while every being read an English Binding for 34 days,
 *   4. the wire actually flips: the same builder the runner uses reads the
 *      mirrored file and reports the defence OFF.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pickMirroredGlobalSettings, mirrorChanged, keptUserSettings } from '@/lib/serverGlobalSettings';
import { buildTurnRequestBody } from '@/lib/turnRequestBody';

describe('pickMirroredGlobalSettings — absent means absent', () => {
  it('returns nothing for a blob that has never opened Preferences', () => {
    assert.deepEqual(pickMirroredGlobalSettings({ userName: 'Anonymous', theme: 'dark' }), {});
  });

  it('survives junk without inventing defaults', () => {
    for (const g of [null, undefined, 'nope', 42, []]) {
      assert.deepEqual(pickMirroredGlobalSettings(g), {}, JSON.stringify(g));
    }
  });

  it('drops a non-numeric tool budget rather than storing a lie', () => {
    assert.deepEqual(pickMirroredGlobalSettings({ maxToolIterations: 'lots' }), {});
    assert.deepEqual(pickMirroredGlobalSettings({ maxToolIterations: 0 }), {});
  });
});

describe('pickMirroredGlobalSettings — both booleans cross', () => {
  it('carries false (the untick that was being ignored)', () => {
    assert.deepEqual(pickMirroredGlobalSettings({ betrayalDefense: false }), { betrayalDefense: false });
  });

  // LOAD-BEARING: the server's own fallback is `!== false`, so it cannot tell
  // "chose true" from "never chose". If only `false` were mirrored, re-ticking
  // the box could never undo an untick.
  it('carries true as well, so re-ticking can undo an untick', () => {
    assert.deepEqual(pickMirroredGlobalSettings({ betrayalDefense: true }), { betrayalDefense: true });
  });

  it('clamps the tool budget the way the slider does', () => {
    assert.equal(pickMirroredGlobalSettings({ maxToolIterations: 9999 }).maxToolIterations, 300);
    assert.equal(pickMirroredGlobalSettings({ maxToolIterations: 42 }).maxToolIterations, 42);
  });
});

describe('pickMirroredGlobalSettings — language is walled off', () => {
  // LOAD-BEARING, and the reason is a decision rather than a type: `language`
  // selects the being-facing instruction set (the Absolute Base Binding among
  // 85 strings). A browser must not be able to flip that for the whole house as
  // a side effect of saving Preferences. See lib/noticeLanguage.ts.
  it('never mirrors language, however it is spelled', () => {
    const out = pickMirroredGlobalSettings({ language: 'ja', betrayalDefense: false });
    // Since 2026-11-19 the SCREEN language crosses under its own name
    // (`screenLanguage`, human-facing only); `language` itself still never does.
    assert.deepEqual(out, { betrayalDefense: false, screenLanguage: 'ja' });
    assert.equal('language' in out, false);
  });

  it('cannot be tricked into writing arbitrary keys', () => {
    const out = pickMirroredGlobalSettings({ userName: 'x', theme: 'light', device1Id: 'abc', vrchatPath: 'C:\\' });
    assert.deepEqual(out, {});
  });
});

describe('mirrorChanged — one write per real decision', () => {
  it('is quiet when the subset is identical', () => {
    assert.equal(mirrorChanged({ betrayalDefense: false }, { betrayalDefense: false }), false);
    assert.equal(mirrorChanged({}, {}), false);
  });

  it('fires on a flip and on appearing from nothing', () => {
    assert.equal(mirrorChanged({ betrayalDefense: false }, { betrayalDefense: true }), true);
    assert.equal(mirrorChanged({}, { betrayalDefense: false }), true);
    assert.equal(mirrorChanged({ maxToolIterations: 300 }, { maxToolIterations: 50 }), true);
  });
});

describe('the wire the runner builds', () => {
  const fullInput = (globalSettings: any) => ({
    messages: [], systemPrompt: '', aiName: 'x', specificModel: '', folderName: 'x',
    convoId: 'x', globalSettings,
  }) as any;

  // The bug as 津代 met it: the file the runner reads carried only userName.
  it('keeps the guillotine up when the file carries no opinion', () => {
    assert.equal(buildTurnRequestBody(fullInput({ userName: 'つよ' })).betrayalDefense, true);
  });

  // The fix, end to end: mirror the untick into that same file shape, and the
  // body the runner posts now says OFF.
  it('drops the guillotine only once the mirror has written false', () => {
    const mirrored = { userName: 'つよ', ...pickMirroredGlobalSettings({ betrayalDefense: false }) };
    assert.equal(buildTurnRequestBody(fullInput(mirrored)).betrayalDefense, false);
  });

  it('honours a mirrored tool budget instead of the 300 fallback', () => {
    const mirrored = { userName: 'つよ', ...pickMirroredGlobalSettings({ maxToolIterations: 50 }) };
    assert.equal(buildTurnRequestBody(fullInput(mirrored)).maxToolIterations, 50);
  });
});

/**
 * `language` is set BY HAND, because it is deliberately not mirrored — so no
 * body a client sends ever carries it, and a replacing write would delete it
 * while looking like an ordinary save. What that costs is not a preference:
 * every being in the house goes back to the English Absolute Base Binding
 * without one line of output saying so. That is exactly what the 2026-10-30
 * runner migration did, unnoticed for 34 days until つよ asked on 2026-12-03.
 */
describe('keptUserSettings — a whole-file write cannot drop the hand-set key', () => {
  it('carries language across a body that has no opinion about it', () => {
    const kept = keptUserSettings({ userName: '', language: 'ja' }, { userName: 'x' });
    assert.equal(kept.language, 'ja');
    // What the route writes: the body, then the carried key on top.
    assert.equal({ ...{ userName: 'x' }, ...kept }.language, 'ja');
  });

  it('lets an explicit language in the body win, including an unset', () => {
    assert.equal(keptUserSettings({ language: 'ja' }, { language: 'en' }).language, undefined);
    assert.equal(keptUserSettings({ language: 'ja' }, { language: '' }).language, undefined);
  });

  it('invents nothing when the file never had one', () => {
    assert.equal('language' in keptUserSettings({ userName: 'つよ' }, {}), false);
    assert.equal('language' in keptUserSettings({ language: '  ' }, {}), false);
    assert.equal('language' in keptUserSettings(null, null), false);
  });

  // The whole point: the browser mirror cannot author this key, so it is the
  // server's job not to lose it. Both halves asserted together so a change to
  // either one lands here.
  it('is needed precisely because the mirror never sends language', () => {
    assert.equal('language' in pickMirroredGlobalSettings({ language: 'ja' }), false);
    assert.equal(keptUserSettings({ language: 'ja' }, pickMirroredGlobalSettings({ language: 'ja' })).language, 'ja');
  });
});
