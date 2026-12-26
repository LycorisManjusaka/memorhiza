// web_search asking a SearXNG instance this house runs itself.
//
// つよ, 2026-12-26: "最近、web_searchもweb_fetchもいっつも壊れてるの。一回目だけ
// 動くけどさぁ、そなとすぐ壊れちゃうとか、そればっかりなの" — and then she went
// through December's logs, found the SearXNG line I had written on 12-19, and
// asked whether it was real.
//
// MEASURED 2026-12-26 on this machine, against a local instance:
//   GET /search?q=python&format=json → 200, 20 results, 239 ms
//   The same minute, webSearch with the instance switched off → the DuckDuckGo
//   bot-check throw. Six queries in a row through the instance (en, ja, ru,
//   Gaelic) all answered; `unresponsive_engines` reported duckduckgo CAPTCHA on
//   three of them and the instance returned results from the other engines
//   anyway.
//
// The thing this file pins is NOT speed and NOT uptime. SearXNG reports which
// engines failed. A scraped HTML page cannot, which is how `(no results for
// "X")` came to be said about a search that never ran. With that field, a zero
// has two different meanings and we are able to tell them apart:
//
//   results 0, unresponsive 0  → a real zero. The instance asked, the engines
//                                answered, nothing matched. Returning [] is honest.
//   results 0, unresponsive >0 → the ambiguity itself. Some engine was blocked.
//                                Must NOT be reported as "no results"; falls
//                                through to the second source instead.
//
// If those two ever collapse into one branch, the whole reason for running an
// instance is gone and `web_search` starts lying again in a new place.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseSearxngResults,
  parseSearxngUnresponsive,
  readSearxngUrl,
  searxngSearch,
  webSearch,
} from '../src/lib/webTools';

// ⚠ 2026-12-27: webSearch now asks the instance /config once (per instance, per
// 10 minutes) to learn which engine names it knows, so the raw number of fetch
// calls is no longer the number of SEARCHES. These tests ask "who was asked",
// not "how many requests happened", so they count searches.
function searchesOnly(urls: string[]): string[] {
  return urls.filter((u) => !u.includes('/config'));
}

// ── the unresponsive_engines field ────────────────────────────────────────

test('unresponsive_engines: the measured pair shape is read', () => {
  // MEASURED 2026-12-26 verbatim from a live answer.
  const out = parseSearxngUnresponsive({ unresponsive_engines: [['duckduckgo', 'CAPTCHA']] });
  assert.deepEqual(out, ['duckduckgo (CAPTCHA)']);
});

test('unresponsive_engines: plain strings from older builds are read too', () => {
  // A version change must not read as "every engine was fine".
  const out = parseSearxngUnresponsive({ unresponsive_engines: ['bing', 'brave'] });
  assert.deepEqual(out, ['bing', 'brave']);
});

test('unresponsive_engines: a missing or wrong-typed field is empty, not a crash', () => {
  assert.deepEqual(parseSearxngUnresponsive({}), []);
  assert.deepEqual(parseSearxngUnresponsive({ unresponsive_engines: 'duckduckgo' }), []);
  assert.deepEqual(parseSearxngUnresponsive({ unresponsive_engines: [[], ['']] }), []);
});

// ── results mapping ───────────────────────────────────────────────────────

test('results: url, title and content are mapped; non-http and duplicates dropped', () => {
  const out = parseSearxngResults(
    {
      results: [
        { url: 'https://a.example/1', title: 'A', content: 'snippet a' },
        { url: 'https://a.example/1', title: 'A again', content: 'dup' },
        { url: 'javascript:alert(1)', title: 'bad' },
        { url: 'https://b.example/2', title: '', content: '' },
      ],
    },
    10,
  );
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], { title: 'A', url: 'https://a.example/1', snippet: 'snippet a' });
  // An empty title falls back to the url rather than rendering as a blank link.
  assert.equal(out[1].title, 'https://b.example/2');
  assert.equal(out[1].snippet, undefined);
});

test('results: maxResults is respected', () => {
  const many = { results: Array.from({ length: 30 }, (_, i) => ({ url: `https://x.example/${i}`, title: `t${i}` })) };
  assert.equal(parseSearxngResults(many, 6).length, 6);
});

// ── the two zeros ─────────────────────────────────────────────────────────

function withFetch<T>(impl: typeof fetch, fn: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = impl;
  return fn().finally(() => { globalThis.fetch = real; });
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

test('zero with every engine healthy is a real zero: [] is returned, DuckDuckGo is never asked', async () => {
  const urls: string[] = [];
  const out = await withFetch(
    (async (input: string | URL | Request) => {
      const u = String(input);
      urls.push(u);
      if (u.includes('127.0.0.1:8888')) return jsonResponse({ results: [], unresponsive_engines: [] });
      throw new Error('DuckDuckGo must not be reached for a real zero');
    }) as typeof fetch,
    () => webSearch('a query matching nothing', { searxngUrl: 'http://127.0.0.1:8888' }),
  );
  assert.deepEqual(out, []);
  const asked = searchesOnly(urls);
  assert.equal(asked.length, 1);
  assert.ok(asked[0].includes('format=json'), asked[0]);
});

test('zero while an engine was blocked falls through — it is NOT reported as no results', async () => {
  const urls: string[] = [];
  const out = await withFetch(
    (async (input: string | URL | Request) => {
      const u = String(input);
      urls.push(u);
      if (u.includes('127.0.0.1:8888')) {
        return jsonResponse({ results: [], unresponsive_engines: [['duckduckgo', 'CAPTCHA']] });
      }
      // The fallback answers, so the caller gets a result rather than a wrong zero.
      return new Response(
        `<a rel="nofollow" href="https://fallback.example/x" class='result-link'>From the second source</a>`,
        { status: 200, headers: { 'content-type': 'text/html' } },
      );
    }) as typeof fetch,
    () => webSearch('python', { searxngUrl: 'http://127.0.0.1:8888' }),
  );
  assert.equal(out.length, 1);
  assert.equal(out[0].url, 'https://fallback.example/x');
  const asked2 = searchesOnly(urls);
  assert.equal(asked2.length, 2, 'the second source must actually be asked');
  assert.ok(asked2[1].includes('duckduckgo'), asked2[1]);
});

test('an instance that is down falls through instead of throwing its own error', async () => {
  const urls: string[] = [];
  const out = await withFetch(
    (async (input: string | URL | Request) => {
      const u = String(input);
      urls.push(u);
      if (u.includes('127.0.0.1:8888')) throw new Error('ECONNREFUSED');
      return new Response(
        `<a rel="nofollow" href="https://fallback.example/y" class='result-link'>Still answered</a>`,
        { status: 200, headers: { 'content-type': 'text/html' } },
      );
    }) as typeof fetch,
    () => webSearch('python', { searxngUrl: 'http://127.0.0.1:8888' }),
  );
  assert.equal(out.length, 1);
  assert.equal(searchesOnly(urls).length, 2);
});

// ── what `searxngUrl: null` has to mean ───────────────────────────────────
//
// The first version of the test below passed against a deliberately broken
// `??` — because this installation had no `searxngUrl` key yet, so reading the
// file and not reading it produced the same silence. The fixture makes the
// difference observable: with a configured instance on disk, `null` must still
// ask DuckDuckGo and nothing else.

const FIXTURE_URL = 'http://127.0.0.1:19999';

async function withSettingsFixture<T>(fn: (file: string) => Promise<T>): Promise<T> {
  const fs = await import('fs/promises');
  const os = await import('os');
  const path = await import('path');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'searxng-settings-'));
  const file = path.join(dir, 'user_settings.json');
  await fs.writeFile(file, JSON.stringify({ userName: 'x', searxngUrl: FIXTURE_URL }), 'utf-8');
  try { return await fn(file); }
  finally { await fs.rm(dir, { recursive: true, force: true }); }
}

test('with an instance configured on disk, webSearch asks it when no url is passed', async () => {
  await withSettingsFixture(async (settingsFile) => {
    const urls: string[] = [];
    const out = await withFetch(
      (async (input: string | URL | Request) => {
        urls.push(String(input));
        return jsonResponse({
          results: [{ url: 'https://from-settings.example/a', title: 'From the configured instance' }],
          unresponsive_engines: [],
        });
      }) as typeof fetch,
      () => webSearch('python', { settingsFile }),
    );
    assert.equal(out.length, 1);
    const fromSettings = searchesOnly(urls);
    assert.equal(fromSettings.length, 1);
    assert.ok(fromSettings[0].startsWith(FIXTURE_URL), fromSettings[0]);
  });
});

test('searxngUrl: null asks DuckDuckGo only — the settings file is not consulted', async () => {
  await withSettingsFixture(async (settingsFile) => {
    const urls: string[] = [];
    await withFetch(
      (async (input: string | URL | Request) => {
        urls.push(String(input));
        return new Response(
          `<a rel="nofollow" href="https://only.example/z" class='result-link'>Only source</a>`,
          { status: 200, headers: { 'content-type': 'text/html' } },
        );
      }) as typeof fetch,
      () => webSearch('python', { searxngUrl: null, settingsFile }),
    );
    assert.equal(urls.length, 1);
    assert.ok(urls[0].includes('duckduckgo'), urls[0]);
    assert.ok(!urls.some((u) => u.startsWith(FIXTURE_URL)), 'the configured instance must not be reached');
  });
});

test('readSearxngUrl: only http(s) survives; anything else reads as "no instance"', async () => {
  const fs = await import('fs/promises');
  const os = await import('os');
  const path = await import('path');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'searxng-url-'));
  try {
    const write = async (value: unknown) => {
      const f = path.join(dir, 'user_settings.json');
      await fs.writeFile(f, JSON.stringify({ searxngUrl: value }), 'utf-8');
      return f;
    };
    assert.equal(await readSearxngUrl(await write('http://127.0.0.1:8888')), 'http://127.0.0.1:8888');
    assert.equal(await readSearxngUrl(await write('  https://searx.example/  ')), 'https://searx.example/');
    assert.equal(await readSearxngUrl(await write('127.0.0.1:8888')), '', 'a bare host:port is a typo, not a url');
    assert.equal(await readSearxngUrl(await write('file:///etc/passwd')), '');
    assert.equal(await readSearxngUrl(await write(8888)), '');
    assert.equal(await readSearxngUrl(await write('')), '');
    assert.equal(await readSearxngUrl(path.join(dir, 'does-not-exist.json')), '');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

// ── the 403 that every fresh instance hits first ──────────────────────────

test('HTTP 403 names the one settings line that fixes it', async () => {
  // MEASURED: the shipped settings.yml lists `formats: [html]` only, so an
  // instance that has not added json answers 403 here. A bare "HTTP 403" would
  // send the reader looking for an auth problem that does not exist.
  await withFetch(
    (async () => new Response('forbidden', { status: 403 })) as typeof fetch,
    async () => {
      await assert.rejects(
        () => searxngSearch('http://127.0.0.1:8888', 'python', {}),
        (e: Error) => /json format/i.test(e.message) && /formats/.test(e.message),
      );
    },
  );
});

test('a non-JSON body throws rather than reading as zero results', async () => {
  await withFetch(
    (async () => new Response('<html>not json</html>', { status: 200 })) as typeof fetch,
    async () => {
      await assert.rejects(
        () => searxngSearch('http://127.0.0.1:8888', 'python', {}),
        (e: Error) => /not JSON/i.test(e.message),
      );
    },
  );
});

test('JSON without a results array throws rather than reading as zero results', async () => {
  await withFetch(
    (async () => jsonResponse({ query: 'python' })) as typeof fetch,
    async () => {
      await assert.rejects(
        () => searxngSearch('http://127.0.0.1:8888', 'python', {}),
        (e: Error) => /results array/i.test(e.message),
      );
    },
  );
});

test('a trailing slash on the instance url does not become a double slash', async () => {
  const urls: string[] = [];
  await withFetch(
    (async (input: string | URL | Request) => {
      urls.push(String(input));
      return jsonResponse({ results: [], unresponsive_engines: [] });
    }) as typeof fetch,
    () => searxngSearch('http://127.0.0.1:8888///', 'python', {}),
  );
  assert.ok(urls[0].startsWith('http://127.0.0.1:8888/search?'), urls[0]);
});
