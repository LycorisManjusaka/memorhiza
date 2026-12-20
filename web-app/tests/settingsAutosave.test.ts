import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Preferences has no Save button since 2026-12-20 (ふわふわ's decision: "delete
// both 変更を保存 and キャンセル, make everything apply immediately"), and the
// price of that is a new way to lose data that nobody would see.
//
// These read the source rather than render the modal: the thing being protected
// is a RULE about which code path may trigger a write, and that rule lives in
// the wiring, not in any value a render would produce. A behavioural test would
// need a DOM, a fetch stub and a fake timer to assert something the compiler
// cannot state — and it would pass just as happily if a future edit site
// bypassed the guard, because the guard's whole job is about a path not taken.

const SRC = fs.readFileSync(
  path.resolve(process.cwd(), 'src', 'components', 'SettingsModal.tsx'),
  'utf8',
);
const code = SRC
  .split(/\r?\n/)
  .filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l))
  .join('\n');

test('the loaders cannot arm the autosave', () => {
  // ⚠ THE ONE THAT MATTERS. If loading counted as editing, a /api/keys fetch
  //   that answered `{}` — offline, 500, a restart mid-request — would be
  //   posted straight back, and every API key in the house would be gone with
  //   no error anywhere. Both loaders therefore use the Raw setters.
  assert.match(code, /setKeysRaw\(data\)/, 'the keys loader must not go through the arming wrapper');
  assert.match(
    code,
    /if \(withPaths\) setEnginePathsRaw\(/,
    'the engine-path loader must not go through the arming wrapper',
  );

  // And the wrappers are what arms it, so an ordinary edit still saves.
  assert.match(code, /const setKeys\s*=[\s\S]{0,160}touched\.current = true/);
  assert.match(code, /const setEnginePaths\s*=[\s\S]{0,160}touched\.current = true/);
});

test('nothing is written before a person has edited something', () => {
  const persist = code.slice(code.indexOf('const persist'));
  assert.match(
    persist.slice(0, 400),
    /if \(!touched\.current\) return/,
    'persist() must refuse to write on an untouched form',
  );
});

test('persist is identity-stable, so the unmount flush fires once', () => {
  // ⚠ The flush is an effect whose CLEANUP writes. If persist's identity moved
  //   per render, that cleanup would run on every render and post the keys file
  //   dozens of times while someone types a long API key. It therefore takes no
  //   per-render dependency — mirrorDeviceSettings is a plain function and is
  //   reached through a ref.
  const persist = code.slice(code.indexOf('const persist'));
  const deps = persist.match(/\}, \[([^\]]*)\]\);/);
  assert.ok(deps, 'persist is no longer a useCallback');
  assert.equal(deps![1].trim(), '', `persist gained a dependency: ${deps![1]}`);
  assert.match(persist.slice(0, 900), /mirrorRef\.current\(\)/);
});

test('the Save and Cancel buttons are gone, and so are their strings', () => {
  assert.doesNotMatch(code, /settings\.saveChanges/);
  assert.doesNotMatch(code, /settings\.cancel/);
  // Replaced, not merely deleted: a footer that says nothing leaves the reader
  // with the same question the buttons used to answer badly.
  assert.match(code, /settings\.autoSaved/);
  assert.match(code, /settings\.close/);

  const i18n = fs.readFileSync(path.resolve(process.cwd(), 'src', 'lib', 'i18n.tsx'), 'utf8');
  for (const k of ['settings.close', 'settings.autoSaved']) {
    const hits = i18n.split(`'${k}'`).length - 1;
    assert.equal(hits, 2, `${k} must exist in both ja and en (found ${hits})`);
  }
});
