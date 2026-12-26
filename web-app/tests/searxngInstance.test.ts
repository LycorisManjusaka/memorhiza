// MEMORHIZA's search instance as a PART of Memorhiza, 2026-12-27.
//
// ふわふわ: "C:\dev\searxng\RUN_SEARXNG.bat を手動で起動させる負担は、新規
// ユーザーの誰にもかけたくないよ？ お願いだけれど、ちゃんと Memorhiza の一部に
// してくれないかしら？"
//
// What this file pins is not that search works — searxngSearch.test.ts does
// that. It pins the four things that are invisible until they are already
// wrong:
//
//   1. The tree is NEVER committed. SearXNG is AGPL-3.0-or-later and Memorhiza
//      is MPL-2.0. A size-based .gitignore rule could be "cleaned up" by
//      somebody who only sees 140 MB; the reason is licence.
//   2. tools/ stays out of the type check. MEASURED 2026-12-27: the moment the
//      tree was unpacked, `tsc --noEmit` reported 100+ errors from SearXNG's
//      own client TypeScript and this house's type check became unreadable.
//   3. An ABSENT setting and an EMPTY setting are different states. Absent must
//      mean "use the house's own instance" (so a fresh install searches with no
//      configuration), empty must mean "the resident turned it off".
//   4. webTools.ts must not reach child_process from a test.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  SEARXNG_FAILURE_TTL_MS,
  SEARXNG_PORT,
  defaultSearxngUrl,
  searxngInstalled,
  searxngPaths,
  searxngSettingsYaml,
  searxngShimFiles,
  shouldAttemptStart,
  describeSearxngState,
  searxngUnavailableNote,
} from '../src/lib/searxngInstance';
import { readSearxngSetting, webSearch } from '../src/lib/webTools';

const REPO = path.resolve(process.cwd(), '..');

// ── 1. the licence boundary ───────────────────────────────────────────────

test('the SearXNG tree is gitignored, and the rule says licence, not size', async () => {
  const ignore = await fs.readFile(path.join(REPO, '.gitignore'), 'utf-8');
  assert.ok(
    /^web-app\/tools\/searxng\/$/m.test(ignore),
    'web-app/tools/searxng/ must be ignored — AGPL-3.0 code must never be redistributed from this MPL-2.0 repository',
  );
  // The reason has to be readable where the rule is. A rule justified by size
  // invites somebody to narrow it to .venv/ and commit the 24 MB of source.
  const idx = ignore.indexOf('web-app/tools/searxng/');
  const preamble = ignore.slice(Math.max(0, idx - 900), idx);
  assert.match(preamble, /AGPL/, 'the comment above the rule must name the licence');
  assert.match(preamble, /MPL-2\.0/, 'and must name the licence it would conflict with');
});

test('nothing under tools/ is in the type check', async () => {
  const cfg = await fs.readFile(path.join(process.cwd(), 'tsconfig.json'), 'utf-8');
  // Comments are legal in tsconfig and this one has them, so the exclude list
  // is read as text rather than parsed.
  const exclude = cfg.slice(cfg.indexOf('"exclude"'));
  assert.match(exclude, /"tools"/, 'tools/ must be excluded — vendored trees bring their own TypeScript');
});

// ── 2. three settings states, told apart by PRESENCE ──────────────────────

test('readSearxngSetting: absent / url / empty are three different answers', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'searxng-setting-'));
  try {
    const write = async (obj: unknown) => {
      const f = path.join(dir, 'user_settings.json');
      await fs.writeFile(f, JSON.stringify(obj), 'utf-8');
      return f;
    };

    // Absent: a fresh install. This is the whole point — searching must work
    // with no configuration at all.
    assert.deepEqual(await readSearxngSetting(await write({ userName: 'x' })), { mode: 'auto' });

    // Explicit url: somebody else's instance. We use it and never start one.
    assert.deepEqual(
      await readSearxngSetting(await write({ searxngUrl: 'http://127.0.0.1:9999' })),
      { mode: 'url', url: 'http://127.0.0.1:9999' },
    );

    // Explicit empty: deliberately off.
    assert.deepEqual(await readSearxngSetting(await write({ searxngUrl: '' })), { mode: 'off' });
    assert.deepEqual(await readSearxngSetting(await write({ searxngUrl: '   ' })), { mode: 'off' });

    // A typo reads as 'auto', not as 'off': at least it searches.
    assert.deepEqual(await readSearxngSetting(await write({ searxngUrl: '127.0.0.1:8888' })), { mode: 'auto' });
    assert.deepEqual(await readSearxngSetting(await write({ searxngUrl: 8888 })), { mode: 'auto' });

    // No settings file at all is the freshest install there is.
    assert.deepEqual(await readSearxngSetting(path.join(dir, 'nope.json')), { mode: 'auto' });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

// ── 3. who gets started, and who does not ─────────────────────────────────

async function withSettings<T>(obj: unknown, fn: (file: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'searxng-auto-'));
  try {
    const f = path.join(dir, 'user_settings.json');
    await fs.writeFile(f, JSON.stringify(obj), 'utf-8');
    return await fn(f);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('no setting: the house instance is STARTED and then asked', async () => {
  let started = 0;
  const asked: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (u: string | URL) => {
    asked.push(String(u));
    return new Response(JSON.stringify({ results: [{ title: 't', url: 'https://e.test/', content: 's' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  try {
    const out = await withSettings({ userName: 'x' }, (settingsFile) =>
      webSearch('python', {
        settingsFile,
        ensureRunning: async () => { started += 1; return 'http://127.0.0.1:8888'; },
      }),
    );
    assert.equal(started, 1, 'the first search must start the instance — ふわふわ, 2026-12-27');
    assert.equal(out.length, 1);
    assert.ok(asked.some((u) => u.startsWith('http://127.0.0.1:8888')), 'and then ask it');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('an explicit url is used WITHOUT starting anything', async () => {
  let started = 0;
  const asked: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (u: string | URL) => {
    asked.push(String(u));
    return new Response(JSON.stringify({ results: [{ title: 't', url: 'https://e.test/', content: 's' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  try {
    await withSettings({ searxngUrl: 'http://127.0.0.1:9999' }, (settingsFile) =>
      webSearch('python', {
        settingsFile,
        ensureRunning: async () => { started += 1; return 'http://127.0.0.1:8888'; },
      }),
    );
    assert.equal(started, 0, 'a configured instance belongs to somebody else — we do not spawn it');
    assert.ok(asked.some((u) => u.startsWith('http://127.0.0.1:9999')));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('an empty setting means off: nothing is started and no instance is asked', async () => {
  let started = 0;
  const asked: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (u: string | URL) => {
    asked.push(String(u));
    // Whatever is reached here must be DuckDuckGo, so answer like it.
    return new Response(`<a rel="nofollow" href="https://e.test/" class='result-link'>t</a>`, { status: 200 });
  }) as typeof fetch;
  try {
    await withSettings({ searxngUrl: '' }, (settingsFile) =>
      webSearch('python', {
        settingsFile,
        ensureRunning: async () => { started += 1; return 'http://127.0.0.1:8888'; },
      }),
    ).catch(() => { /* the fallback may throw; what is pinned is who was asked */ });
    assert.equal(started, 0, 'turning it off must not start it');
    assert.ok(
      !asked.some((u) => u.includes('127.0.0.1')),
      'and must not reach any local instance',
    );
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('a failure to start falls through instead of killing the search', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(`<a rel="nofollow" href="https://e.test/" class='result-link'>fallback</a>`, { status: 200 })) as typeof fetch;
  try {
    const out = await withSettings({ userName: 'x' }, (settingsFile) =>
      webSearch('python', {
        settingsFile,
        ensureRunning: async () => { throw new Error('port busy'); },
      }),
    );
    assert.equal(out.length, 1, 'an instance that cannot start must not make search impossible');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('webTools does not import the runner statically — a test must not be able to spawn', async () => {
  const src = await fs.readFile(path.join(process.cwd(), 'src', 'lib', 'webTools.ts'), 'utf-8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(
    !/^\s*import\s[^\n]*searxngRunner/m.test(code),
    'searxngRunner must only be reached through a dynamic import, or every test of this file gains the ability to start a process',
  );
  assert.match(code, /await import\(['"]\.\/searxngRunner['"]\)/, 'and it must still actually be reached');
});

// ── 4. the settings file Memorhiza writes ─────────────────────────────────

test('the written settings carry the three lines that are silent when wrong', () => {
  const yml = searxngSettingsYaml(8888);
  // MEASURED 2026-12-26: without json in formats, /search?format=json is 403.
  assert.match(yml, /formats:\s*\n\s*- html\s*\n\s*- json/, 'json format — without it the API answers 403');
  // Without a secret_key Flask refuses to start.
  assert.match(yml, /secret_key:/, 'secret_key — Flask refuses to start without one');
  // Without contact_url, wikipedia/wikidata/openstreetmap refuse to register.
  assert.match(yml, /contact_url:/, 'contact_url — three engines refuse to register without it');
  // Loopback only, never a public instance.
  assert.match(yml, /bind_address:\s*"127\.0\.0\.1"/);
  assert.match(yml, /public_instance:\s*false/);
  assert.match(yml, /port:\s*8888/);
  assert.match(searxngSettingsYaml(9001), /port:\s*9001/, 'the port must come from the argument');
});

test('the three venv shims exist and each names the failure it answers', () => {
  const shims = searxngShimFiles();
  assert.deepEqual(Object.keys(shims).sort(), ['pwd.py', 'sitecustomize.py', 'tomllib.py']);

  // pwd.py: must NOT be an empty module, and must not be a module of Nones
  // either. An empty one answers "pwd exists" and then dies with
  // AttributeError, which reads worse than the ImportError it replaced.
  //
  // ⚠ The first version of this check looked for the strings `getpwuid` and
  // `NotImplementedError` anywhere in the file. MEASURED 2026-12-27 by breaking
  // it: `getpwuid = None` left both strings present (NotImplementedError is
  // inside _unavailable, which the other two names still use) and the test
  // stayed green. It was watching for two spellings, not for the binding.
  assert.match(shims['pwd.py'], /def _unavailable\(/);
  assert.match(shims['pwd.py'], /raise NotImplementedError\(/, 'it must fail loudly if it is ever really used');
  for (const fn of ['getpwuid', 'getpwnam', 'getpwall']) {
    assert.match(
      shims['pwd.py'],
      new RegExp(`^${fn} = _unavailable\\(`, 'm'),
      `${fn} must be bound to the loud stub, not merely mentioned`,
    );
  }
  assert.match(shims['pwd.py'], /pwd\.\{name\}\(\)|pwd\.\{name\}/, 'the error must name which call failed');

  // tomllib: tomli is the same parser, not an approximation — say so.
  assert.match(shims['tomllib.py'], /from tomli import/);

  // sitecustomize: typing.NotRequired for 3.10, grafted rather than patched
  // into SearXNG's own source.
  assert.match(shims['sitecustomize.py'], /NotRequired/);
  assert.match(shims['sitecustomize.py'], /typing_extensions/);
  assert.match(
    shims['sitecustomize.py'],
    /if not hasattr\(typing, _name\)/,
    'it must never shadow a name the stdlib already has',
  );
});

// ── 5. paths and the start decision ───────────────────────────────────────

test('paths land inside tools/searxng, next to the other engines', () => {
  const p = searxngPaths(path.join('C:', 'dev', 'memorhiza', 'web-app'));
  assert.ok(p.root.endsWith(path.join('tools', 'searxng')), 'ふわふわ asked for tools/searxng by name');
  assert.ok(p.python.endsWith(path.join('.venv', 'Scripts', 'python.exe')));
  assert.ok(p.marker.endsWith(path.join('searx', 'webapp.py')));
  assert.ok(p.sitePackages.endsWith(path.join('.venv', 'Lib', 'site-packages')));
  assert.equal(defaultSearxngUrl(), `http://127.0.0.1:${SEARXNG_PORT}`);
});

test('installed means BOTH the tree and the venv', () => {
  const p = searxngPaths('C:\\app');
  assert.equal(searxngInstalled(p, () => true), true);
  assert.equal(searxngInstalled(p, (f) => f === p.marker), false, 'a tree with no venv cannot run');
  assert.equal(searxngInstalled(p, (f) => f === p.python), false, 'a venv with no tree has nothing to run');
});

test('a failure is believed for a while, then retried — never forever', () => {
  const now = 1_000_000;
  assert.equal(shouldAttemptStart(undefined, now), true, 'nothing known yet');
  assert.equal(shouldAttemptStart({ state: 'idle' }, now), true);
  assert.equal(shouldAttemptStart({ state: 'ready' }, now), false);
  assert.equal(shouldAttemptStart({ state: 'starting' }, now), false, 'one start, not five');

  const failed = { state: 'failed' as const, retryAfter: now + SEARXNG_FAILURE_TTL_MS };
  assert.equal(shouldAttemptStart(failed, now), false);
  assert.equal(shouldAttemptStart(failed, now + SEARXNG_FAILURE_TTL_MS), true,
    'somebody who installs Python after one failed start must not have to restart Memorhiza');
});

// ── the sentence the being actually reads ─────────────────────────────────

test('when the instance ran it but found nothing, the fallback does not speak for the turn', async () => {
  // ⚠ MEASURED 2026-12-27 with the query 魅魔ものがたり: the instance answered
  // 0 results with `duckduckgo: CAPTCHA` among the engines it had asked, we
  // fell through, and what came back was "the search engine answered with a
  // bot-check page instead of results — the search did not run". That sentence
  // was true of the fallback and FALSE about the turn: an instance had just run
  // the query through a dozen other engines.
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (u: string | URL) => {
    if (String(u).includes('127.0.0.1')) {
      return new Response(
        JSON.stringify({ results: [], unresponsive_engines: [['duckduckgo', 'CAPTCHA']] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response('Unfortunately, bots use DuckDuckGo too. Select all squares containing a duck', {
      status: 202,
    });
  }) as typeof fetch;
  try {
    await assert.rejects(
      () => withSettings({ userName: 'x' }, (settingsFile) =>
        webSearch('a query nothing matches', {
          settingsFile,
          ensureRunning: async () => 'http://127.0.0.1:8888',
        }),
      ),
      (e: Error) =>
        /own search instance did run it/.test(e.message)
        && /duckduckgo \(CAPTCHA\)/.test(e.message)
        && !/the search did not run/.test(e.message),
      'the error must say the instance ran the query, and must not claim no search happened',
    );
  } finally {
    globalThis.fetch = realFetch;
  }
});

// ── What a person, and a being, can read about the instance ────────────────
//
// Added 2026-12-27 after two installations on one machine reported opposite
// things about the same commit and NEITHER could say why: the reason lived in
// a field in a server process and was written nowhere. These pin the two places
// it now reaches — the panel (a kind, so the words stay in i18n) and the
// sentence a being hands a person when the fallback fails with nothing under it.

test('describeSearxngState: "another installation owns it" is its own kind', () => {
  assert.equal(describeSearxngState(undefined, false).kind, 'not-installed');
  assert.equal(describeSearxngState({ state: 'ready' }, false).kind, 'not-installed',
    'a running belief about a tree that is not there is still not-installed');

  const ours = describeSearxngState({ state: 'ready', owned: true, pid: 4242 }, true);
  assert.equal(ours.kind, 'ready-owned');
  assert.equal(ours.pid, 4242);

  const shared = describeSearxngState({ state: 'ready', owned: false, pid: 4242 }, true);
  assert.equal(shared.kind, 'ready-shared',
    'this is the fact that explains what happens when the owner shuts down');
  assert.equal(shared.pid, undefined, 'a pid we do not own is not ours to print');

  assert.equal(describeSearxngState({ state: 'idle' }, true).kind, 'idle');
  assert.equal(describeSearxngState({ state: 'starting' }, true).kind, 'starting');
  const bad = describeSearxngState({ state: 'failed', error: 'port 8888 is busy' }, true);
  assert.equal(bad.kind, 'failed');
  assert.equal(bad.error, 'port 8888 is busy', 'the instance\'s own words, not a paraphrase');
});

test('searxngUnavailableNote names the actual reason, including the one nobody expected', () => {
  assert.match(searxngUnavailableNote({ state: 'idle' }, false), /not installed on this machine/);
  assert.match(searxngUnavailableNote({ state: 'failed', error: 'exited (code 1)' }, true),
    /could not start: exited \(code 1\)/);
  // ⚠ The state pilot's house was actually in: installed, no failure recorded,
  // and no url. Naming the state is honest; guessing what it means is not.
  assert.match(searxngUnavailableNote({ state: 'ready' }, true), /gave no url while its state was "ready"/);
});

test('the bot-check sentence carries the reason there was no instance under it', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(
    'Unfortunately, bots use DuckDuckGo too. Select all squares containing a duck',
    { status: 202 },
  )) as typeof fetch;
  try {
    await assert.rejects(
      () => withSettings({ userName: 'x' }, (settingsFile) =>
        webSearch('anything', {
          settingsFile,
          ensureRunning: async () => '',
          instanceNote: () => 'the instance is not installed on this machine',
        }),
      ),
      (e: Error) =>
        /the search did not run/.test(e.message)
        && /not installed on this machine/.test(e.message),
      'a being asked why must be able to answer',
    );

    // And nothing is appended when there is nothing to say.
    await assert.rejects(
      () => withSettings({ userName: 'x' }, (settingsFile) =>
        webSearch('anything', { settingsFile, ensureRunning: async () => '' }),
      ),
      (e: Error) => /the search did not run, so this is NOT "no results"$/.test(e.message),
      'no note, no trailing clause',
    );
  } finally {
    globalThis.fetch = realFetch;
  }
});
