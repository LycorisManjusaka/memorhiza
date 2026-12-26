// WHICH ENGINES THE INSTANCE ACTUALLY ASKS.
//
// トカゲくん, 2026-12-27, after updating both houses: "やっぱりweb_searchは動い
// てない。そして動いてないことはほぼ安定してる" — every query in both houses
// returning `Error: fetch failed`, while the panel correctly showed the
// instance running.
//
// WHAT WAS MEASURED THAT DAY, against the live instance:
//   /config                      → of 56 engines in the `general` category,
//                                  upstream enables TWO for the open web:
//                                  `duckduckgo` and `google cse`.
//   /search?q=...                → 200, 0 results,
//                                  unresponsive: duckduckgo (timeout),
//                                                google cse (too many requests)
//   curl lite.duckduckgo.com     → exit 28, no TLS reply (so `fetch` THREW,
//   curl html.duckduckgo.com     → exit 28  and the throw's whole message was
//                                  "fetch failed")
//
// So the instance this house installed to get away from DuckDuckGo had been
// fetching through DuckDuckGo all along — and every result it ever returned
// said so, in a field called `engine`, in a body already being parsed.
//
// The three things pinned here are the three that were wrong:
//   1. the engines are NAMED on every query, not left to the instance;
//   2. a name the instance does not know is DROPPED, because an unknown name
//      is not an error — the request is served with the defaults instead;
//   3. the fallback failing at the network level must not erase what the
//      instance already said.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearSearxngEngineCache,
  describeFetchFailure,
  isFetchableHttpUrl,
  parseSearxngAnsweredBy,
  parseSearxngResults,
  searxngAvailableEngines,
  webSearch,
} from '../src/lib/webTools';
import {
  SEARXNG_GENERAL_ENGINES,
  searxngEnginesParam,
  searxngSettingsYaml,
} from '../src/lib/searxngInstance';

const INSTANCE = 'http://127.0.0.1:8888';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function withFetch<T>(impl: typeof fetch, fn: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = impl;
  clearSearxngEngineCache();
  try {
    return await fn();
  } finally {
    globalThis.fetch = real;
    clearSearxngEngineCache();
  }
}

/** A /config body shaped like the real one: a list of objects with `name`. */
function configWith(names: string[]): Response {
  return jsonResponse({ engines: names.map((name) => ({ name, categories: ['general'] })) });
}

// ── the list, and what is deliberately not in it ──────────────────────────

test('the engine list is not the upstream default pair', () => {
  // The whole defect in one assertion: if this list ever shrinks back to what
  // a default install enables, the instance is asking the wall again.
  assert.ok(SEARXNG_GENERAL_ENGINES.includes('google'));
  assert.ok(SEARXNG_GENERAL_ENGINES.includes('brave'));
  assert.ok(SEARXNG_GENERAL_ENGINES.length >= 4, 'one working engine is not redundancy');
  assert.ok(!SEARXNG_GENERAL_ENGINES.includes('google cse'), 'retired 2027-01-01');
});

test('mainland-China engines stay out: the one measured rule about destinations', () => {
  // MEASURED 2026-12-24: トカゲくん's company forbids traffic to mainland
  // China, and web_search leaves the machine toward whatever is in this list —
  // on the company PC too. 360search was measured WORKING (5 results); it is
  // out because of the rule, not because it failed. Anyone overruling this
  // should have to delete this test and say why in the same commit.
  for (const name of ['baidu', 'sogou', 'quark', '360search']) {
    assert.ok(!SEARXNG_GENERAL_ENGINES.includes(name), `${name} is a mainland-China service`);
  }
});

test('the settings file enables exactly the list, and nothing is hardcoded twice', () => {
  const yaml = searxngSettingsYaml(8888);
  assert.ok(yaml.includes('engines:'), 'without this block the instance asks the default pair');
  for (const name of SEARXNG_GENERAL_ENGINES) {
    assert.ok(yaml.includes(`  - name: ${name}`), `${name} missing from the settings file`);
  }
  // One source: the yaml is generated FROM the list, so a name cannot be in one
  // and absent from the other.
  const enabled = yaml.split('\n').filter((l) => l.startsWith('  - name: ')).length;
  assert.equal(enabled, SEARXNG_GENERAL_ENGINES.length);
});

// ── the intersection ──────────────────────────────────────────────────────

test('names this instance does not know are dropped, not sent', () => {
  // MEASURED 2026-12-27: `engines=startpage` (a name this build does not have)
  // was not refused — the request came back having asked duckduckgo and google
  // cse, i.e. the defaults. Sending a stale list therefore does not degrade a
  // little, it degrades all the way back to the pair we are escaping.
  const asked = searxngEnginesParam(['brave', 'yahoo', 'wikipedia']);
  assert.deepEqual(asked, ['brave', 'yahoo']);
  assert.ok(!asked.includes('google'), 'google is not in this instance');
});

test('when /config could not be asked, the full list is sent anyway', () => {
  // Sending nothing is the one outcome that is certainly wrong.
  assert.deepEqual(searxngEnginesParam(null), [...SEARXNG_GENERAL_ENGINES]);
});

test('the engine names are read out of /config', async () => {
  const names = await withFetch(
    (async () => configWith(['brave', 'google'])) as typeof fetch,
    () => searxngAvailableEngines(INSTANCE),
  );
  assert.deepEqual(names, ['brave', 'google']);
});

test('a /config that fails reads as null, not as an empty instance', async () => {
  // null and [] mean opposite things here: null is "could not ask" (send the
  // full list), [] would be "this instance has no engines" (send nothing).
  const names = await withFetch(
    (async () => jsonResponse({ error: 'nope' }, 500)) as typeof fetch,
    () => searxngAvailableEngines(INSTANCE),
  );
  assert.equal(names, null);
});

// ── the query itself ──────────────────────────────────────────────────────

test('every query names the engines', async () => {
  const urls: string[] = [];
  await withFetch(
    (async (input: string | URL | Request) => {
      const u = String(input);
      urls.push(u);
      if (u.includes('/config')) return configWith(['google', 'brave', 'yahoo']);
      return jsonResponse({
        results: [{ url: 'https://example.com/a', title: 'A', engine: 'brave' }],
        unresponsive_engines: [],
      });
    }) as typeof fetch,
    () => webSearch('python', { searxngUrl: INSTANCE }),
  );
  const search = urls.find((u) => u.includes('/search'));
  assert.ok(search, 'no search was made');
  const engines = new URL(search).searchParams.get('engines');
  assert.equal(engines, 'google,brave,yahoo', 'the request must name the engines it wants');
});

test('answeredBy reads the engine field — the field that would have caught this', () => {
  const data = {
    results: [
      { url: 'https://a.example/1', title: '1', engine: 'brave' },
      { url: 'https://b.example/2', title: '2', engine: 'duckduckgo' },
      { url: 'https://c.example/3', title: '3', engine: 'brave' },
    ],
  };
  assert.deepEqual(parseSearxngAnsweredBy(data), ['brave', 'duckduckgo']);
});

test('answeredBy is read from the whole result list, not the trimmed one', () => {
  // Whether DuckDuckGo answered is a fact about the search, not about the
  // first six rows a caller happened to ask for.
  const data = {
    results: [
      ...Array.from({ length: 6 }, (_, i) => ({ url: `https://a.example/${i}`, title: 'x', engine: 'brave' })),
      { url: 'https://z.example/last', title: 'z', engine: 'duckduckgo' },
    ],
  };
  assert.equal(parseSearxngResults(data, 6).length, 6);
  assert.deepEqual(parseSearxngAnsweredBy(data), ['brave', 'duckduckgo']);
});

// ── results that cannot be opened ─────────────────────────────────────────

test('a url with no host is dropped: measured, and it was handed to a being', () => {
  // MEASURED 2026-12-27, query "what is the tallest mountain in Africa": one
  // engine answered `http:///go/v1/ARUE3psG...` — three slashes, no host — and
  // the prefix test that used to guard this passed it through as a Wikipedia
  // article a being could open. It cannot be opened.
  //
  // ⚠ The first fix read `!!new URL(url).hostname` and this test refused to go
  // green: MEASURED, the parser REPAIRS that url into hostname "go" + pathname
  // "/v1/ARUE". "It parsed" is not "it has a host".
  assert.equal(isFetchableHttpUrl('http:///go/v1/ARUE3psG7pDbay'), false);
  assert.equal(isFetchableHttpUrl('http:////x'), false);
  assert.equal(isFetchableHttpUrl('https://example.com/x'), true);
  assert.equal(isFetchableHttpUrl('https://ja.wikipedia.org/wiki/%E6%97%A5'), true);
  assert.equal(isFetchableHttpUrl('ftp://example.com/x'), false);
  const out = parseSearxngResults(
    {
      results: [
        { url: 'http:///go/v1/ARUE3psG', title: 'List of highest major summits of Africa - Wikipedia' },
        { url: 'https://real.example/x', title: 'Real' },
      ],
    },
    6,
  );
  assert.deepEqual(out.map((r) => r.url), ['https://real.example/x']);
});

// ── the failure sentence ──────────────────────────────────────────────────

test('describeFetchFailure says what the layer below said', () => {
  const e = Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new Error('connect ETIMEDOUT 1.2.3.4:443'), { code: 'UND_ERR_CONNECT_TIMEOUT' }),
  });
  const s = describeFetchFailure(e);
  assert.ok(s.includes('fetch failed'), s);
  assert.ok(s.includes('UND_ERR_CONNECT_TIMEOUT'), s);
  assert.ok(s.includes('ETIMEDOUT'), s);
});

test('describeFetchFailure with no cause is the message, not an empty parenthesis', () => {
  assert.equal(describeFetchFailure(new Error('search HTTP 500')), 'search HTTP 500');
  assert.equal(describeFetchFailure(undefined), 'fetch failed');
});

test('a fallback that cannot be reached does not erase what the instance said', async () => {
  // The shape of the bug, exactly: instance answers 0 with an engine blocked →
  // we fall through → the fallback's fetch THROWS (not a status, not a page) →
  // and before this, every clause that knew about the instance was skipped,
  // because they all lived after the response.
  const err = await withFetch(
    (async (input: string | URL | Request) => {
      const u = String(input);
      if (u.includes('/config')) return configWith(['brave']);
      if (u.includes('127.0.0.1:8888')) {
        return jsonResponse({ results: [], unresponsive_engines: [['duckduckgo', 'timeout']] });
      }
      throw Object.assign(new TypeError('fetch failed'), {
        cause: Object.assign(new Error('connect ETIMEDOUT'), { code: 'UND_ERR_CONNECT_TIMEOUT' }),
      });
    }) as typeof fetch,
    async () => {
      try {
        await webSearch('python', { searxngUrl: INSTANCE });
        return null;
      } catch (e) {
        return (e as Error).message;
      }
    },
  );
  assert.ok(err, 'it must still refuse to call this "no results"');
  assert.ok(err.includes('duckduckgo (timeout)'), err);
  assert.ok(err.includes('UND_ERR_CONNECT_TIMEOUT'), err);
  assert.ok(/own search instance ran this query/.test(err), err);
});

test('with no instance at all, the sentence still says why and refuses "no results"', async () => {
  const err = await withFetch(
    (async () => {
      throw Object.assign(new TypeError('fetch failed'), {
        cause: Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }),
      });
    }) as typeof fetch,
    async () => {
      try {
        await webSearch('python', { searxngUrl: null });
        return null;
      } catch (e) {
        return (e as Error).message;
      }
    },
  );
  assert.ok(err, 'a search that could not run must not return []');
  assert.ok(err.includes('ENOTFOUND'), err);
  assert.ok(err.includes('NOT "no results"'), err);
});
