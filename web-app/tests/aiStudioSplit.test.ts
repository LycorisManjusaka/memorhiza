import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  adoptLegacyAiStudioState, aiStudioEngineDir, aiStudioEngineScript, aiStudioLegacyDir,
  aiStudioProfileDir, aiStudioPython, aiStudioSpawnEnv, aiStudioStateDir, AISTUDIO_STATE_ENTRIES,
} from '@/lib/aiStudioRun';
import { aiStudioSetupRunning } from '@/lib/aiStudioSetup';

// 2026-12-05. The AI Studio route stopped being a hand-built tool folder in
// local_data and became part of Memorhiza: the ENGINE ships with the source,
// the STATE (a Google login, a venv, two id caches) stays in local_data.
// These pin the line between the two, because the whole point is that an
// update may replace one and must never touch the other.

const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

// i18n.tsx cannot be imported here (the test loader does not read .tsx), so
// the two tables are read as source: each key appears once per language,
// English first.
function i18nValues(key: string): { en: string; ja: string } {
  const lines = read('src/lib/i18n.tsx').split('\n').filter((l) => l.trimStart().startsWith(`'${key}':`));
  assert.equal(lines.length, 2, `${key} should be defined once per language`);
  return { en: lines[0], ja: lines[1] };
}

test('the engine is in the repository, the state is in local_data, and they are different folders', () => {
  assert.ok(existsSync(aiStudioEngineScript()), 'tools/aistudio_web/aistudio.py ships with the source');
  assert.ok(existsSync(path.join(aiStudioEngineDir(), 'requirements.txt')));
  const data = path.join('X:', 'data');
  assert.equal(aiStudioStateDir(data), path.join(data, 'aistudio_web'));
  assert.equal(aiStudioProfileDir(data), path.join(data, 'aistudio_web', 'profile'));
  assert.equal(aiStudioPython(data), path.join(data, 'aistudio_web', 'venv', 'Scripts', 'python.exe'));
  assert.equal(aiStudioLegacyDir(data), path.join(data, 'common_workspace', 'aistudio_web'));
  assert.ok(!aiStudioStateDir(data).startsWith(aiStudioEngineDir()));
});

test('the engine carries nothing that belongs to one machine or one person', () => {
  const src = read(aiStudioEngineScript());
  // The hardcoded Drive path named one machine's drive letter and one
  // account's folder; the borrow-login default named one being and one
  // install's absolute path. Both were true where they were written.
  assert.ok(!/DEFAULT_DRIVE_DIR/.test(src), 'no fallback Drive path');
  assert.ok(!/[A-Z]:\\\\?dev\\/i.test(src), 'no absolute path of the install it was written on');
  assert.ok(!/@gmail\.com|@googlemail\.com/i.test(src), 'no account');
  assert.ok(!/args\.being or "/.test(src), 'no default being for --borrow-login');
  for (const f of ['README.md', 'requirements.txt']) {
    const t = read(path.join(aiStudioEngineDir(), f));
    assert.ok(!/@gmail\.com|[A-Z]:\\dev\\/i.test(t), `${f} is clean`);
  }
});

test('the engine keeps every piece of state under the state folder, and learns it from the caller', () => {
  const src = read(aiStudioEngineScript());
  assert.match(src, /PROFILE = os\.path\.join\(STATE, "profile"\)/);
  assert.match(src, /ID_CACHE = os\.path\.join\(STATE, "ids\.json"\)/);
  assert.match(src, /ATTACH_CACHE = os\.path\.join\(STATE, "attach_ids\.json"\)/);
  assert.match(src, /AISTUDIO_STATE_DIR/);
  // What Memorhiza hands it: without this the engine falls back to its own
  // folder and starts a fresh, signed-out profile inside the repository.
  const env = aiStudioSpawnEnv(path.join('X:', 'data'));
  assert.equal(env.AISTUDIO_STATE_DIR, path.join('X:', 'data', 'aistudio_web'));
  // Every place Memorhiza starts the engine passes that environment.
  for (const f of ['src/lib/aiStudioRun.ts', 'src/lib/aiStudioReady.ts']) {
    const code = read(f).split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n');
    const spawns = code.match(/spawn\(aiStudioPython\([^)]*\),[\s\S]*?\{[^}]*\}\)/g) || [];
    assert.ok(spawns.length >= 1, `${f}: found the engine spawn`);
    for (const s of spawns) assert.match(s, /env: aiStudioSpawnEnv\(/, `${f}: ${s.slice(0, 50)}… passes the state dir`);
  }
});

test('an older install is MOVED over once, entry by entry, and never overwritten', async () => {
  const data = mkdtempSync(path.join(os.tmpdir(), 'aistudio-split-'));
  try {
    const legacy = aiStudioLegacyDir(data);
    const state = aiStudioStateDir(data);
    mkdirSync(path.join(legacy, 'profile'), { recursive: true });
    writeFileSync(path.join(legacy, 'profile', 'Cookies'), 'login');
    mkdirSync(path.join(legacy, 'venv'), { recursive: true });
    writeFileSync(path.join(legacy, 'ids.json'), '{"old":1}');
    writeFileSync(path.join(legacy, 'aistudio.py'), '# the old engine stays behind');
    // The new place already has its own ids.json: that one must win.
    mkdirSync(state, { recursive: true });
    writeFileSync(path.join(state, 'ids.json'), '{"new":1}');

    const first = await adoptLegacyAiStudioState(data);
    assert.deepEqual(first.moved.sort(), ['profile', 'venv']);
    assert.equal(readFileSync(path.join(state, 'profile', 'Cookies'), 'utf8'), 'login');
    assert.ok(!existsSync(path.join(legacy, 'profile')), 'moved, not copied: one login, one place');
    assert.equal(readFileSync(path.join(state, 'ids.json'), 'utf8'), '{"new":1}', 'existing state is never overwritten');
    assert.ok(existsSync(path.join(legacy, 'aistudio.py')), 'only the state entries move');

    const second = await adoptLegacyAiStudioState(data);
    assert.deepEqual(second, { moved: [], failed: [] }, 'running it again does nothing');
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
  // No legacy folder at all (a fresh install) is simply nothing to do.
  const fresh = mkdtempSync(path.join(os.tmpdir(), 'aistudio-fresh-'));
  try {
    assert.deepEqual(await adoptLegacyAiStudioState(fresh), { moved: [], failed: [] });
    assert.ok(!existsSync(aiStudioStateDir(fresh)), 'and it does not create an empty state folder');
  } finally {
    rmSync(fresh, { recursive: true, force: true });
  }
  assert.deepEqual([...AISTUDIO_STATE_ENTRIES], ['profile', 'venv', 'ids.json', 'attach_ids.json']);
});

test('a second press cannot start a second job while one is running', () => {
  for (const p of ['venv', 'packages', 'browser', 'login'] as const) assert.equal(aiStudioSetupRunning(p), true, p);
  for (const p of ['idle', 'done', 'error'] as const) assert.equal(aiStudioSetupRunning(p), false, p);
});

test('the panel says what happens to what is sent, in both languages', () => {
  // 津代, 2026-12-05: "write that a free account is used as training data, a
  // paid one is not, and that grounding is kept 30 days for another purpose.
  // Nobody should be fooled here."
  //
  // ⚠ 2026-12-14: her first two still hold and are still pinned. The third was
  // dropped WITH ITS SUBJECT — Grounding with Google Search is no longer on
  // this route at all (トカゲくん, ナビゲーター, 先輩, unanimous), and a panel
  // warning about a retention that can no longer happen reads as a warning
  // about one that can. The replacement fact is that logs are kept for a
  // limited period for abuse/safety/legal purposes, training excluded.
  const { ja, en } = i18nValues('settings.aistudio.dataHelp');
  assert.match(ja, /学習/); assert.match(ja, /人が読む/); assert.match(ja, /請求先アカウント/);
  assert.match(en, /training/); assert.match(en, /human reviewers/); assert.match(en, /Cloud Billing account/);
  assert.ok(!/Grounding|30日|30 days/.test(ja + en), 'the retention clause left with its subject');
  assert.match(ja, /一定期間ログは残ります/);
  assert.match(en, /kept either way for a limited period/);
  // The picker note used to state, as a fact about every install, that "this
  // machine has a billing account". It was a fact about one machine.
  const notes = i18nValues('model.route.aistudioNote');
  for (const lang of ['ja', 'en'] as const) {
    const note = notes[lang];
    assert.ok(!/この機械は課金アカウントに紐づいている|because this machine has an active Cloud Billing account/.test(note), `${lang}: no claim about this machine`);
  }
});
