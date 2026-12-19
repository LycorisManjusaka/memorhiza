// web_search told every being `(no results for "X")` about searches that never ran.
//
// つよ, 2026-12-19: 謡 noticed mid-turn that her web searches were coming back
// wrong. The screenshot of her function-response box held the engine's own
// answer — `{"results":"(no results for \"\"Gemini\" \"Helium\" release
// December 2026\")"}` — and the first guess was her quoting. It was not.
//
// MEASURED that afternoon, same machine, same minute:
//   webSearch('python')                    → 0 results
//   webSearch('"python"')                  → 0 results
//   webSearch('Gemini Helium Google model')→ 0 results
// A control that cannot fail (`python`) returning zero is not a query problem.
// The raw body: html.duckduckgo.com answered **HTTP 202** with an
// `anomaly-modal` page reading "Select all squares containing a duck".
//
// Two faults in series, and the second is the one that matters:
//   1. the endpoint started challenging us, and
//   2. nothing could tell a challenge from an empty result set, because both
//      arrive as HTML with zero result anchors — and 202 keeps `res.ok` true,
//      so the status check was blind too.
// Fault 1 is someone else's switch and may flip back. Fault 2 is ours: it
// turned a wall into a sentence the being had no reason to doubt. This file
// pins fault 2 shut.
//
// lite.duckduckgo.com/lite/ answered 200 with 10 results in the same minute
// (POST and GET; Chrome/131 and Chrome/143 made no difference — the endpoint
// did), and writes `class='result-link'` with SINGLE quotes, which the old
// double-quote-only pattern could never have matched. Both shapes are kept:
// an endpoint that answers again must not meet a parser that only knows the
// other one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSearchHtml, looksLikeBotCheck } from '../src/lib/webTools';

// Trimmed from the live body, 2026-12-19.
const LITE_HTML = `
  <table border="0">
    <tr><td valign="top">1.&nbsp;</td>
    <td><a rel="nofollow" href="https://www.python.org/" class='result-link'>Welcome to Python.org</a></td></tr>
    <tr><td>&nbsp;</td><td class='result-snippet'>The <b>Python</b> Software Foundation (PSF) is the charity.</td></tr>
    <tr><td valign="top">2.&nbsp;</td>
    <td><a rel="nofollow" href="https://docs.python.org/3/" class='result-link'>3.14 Documentation</a></td></tr>
    <tr><td>&nbsp;</td><td class='result-snippet'>Official docs.</td></tr>
  </table>`;

const HTML_ENDPOINT_HTML = `
  <div class="result results_links">
    <a class="result__a" href="https://www.python.org/">Welcome to Python.org</a>
    <a class="result__snippet">The PSF is the charity.</a>
  </div>`;

const DUCK_CHALLENGE = `<!DOCTYPE html><html><body>
  <div class="anomaly-modal__mask"></div>
  <div class="anomaly-modal__modal"><p class="anomaly-modal__description">
  Unfortunately, bots use DuckDuckGo too. Please complete the following
  challenge to confirm this search was made by a human.</p>
  <p class="anomaly-modal__instructions">Select all squares containing a duck:</p>
  </div></body></html>`;

const MOJEEK_WALL = `<!DOCTYPE html><html><body>
  Captcha Search Web Images News
  JavaScript is required to complete this challenge. Please enable it and reload the page.
  </body></html>`;

test('the lite endpoint shape parses — single-quoted class attributes and all', () => {
  const hits = parseSearchHtml(LITE_HTML, 6);
  assert.equal(hits.length, 2, 'both result-link anchors must be found');
  assert.equal(hits[0].url, 'https://www.python.org/');
  assert.equal(hits[0].title, 'Welcome to Python.org');
  assert.match(String(hits[0].snippet), /Software Foundation/,
    'the <td class=result-snippet> must pair with its anchor');
  assert.equal(hits[1].url, 'https://docs.python.org/3/');
});

test('the older html-endpoint shape still parses — a returning endpoint must not meet a blind parser', () => {
  const hits = parseSearchHtml(HTML_ENDPOINT_HTML, 6);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].url, 'https://www.python.org/');
  assert.match(String(hits[0].snippet), /PSF/);
});

test('a bot-check body yields zero results AND is recognised as a bot check', () => {
  // Both halves matter. Zero alone is the observation that was ambiguous.
  assert.equal(parseSearchHtml(DUCK_CHALLENGE, 6).length, 0);
  assert.equal(looksLikeBotCheck(DUCK_CHALLENGE), true,
    "DuckDuckGo's duck puzzle must not read as 'no results'");
  assert.equal(looksLikeBotCheck(MOJEEK_WALL), true,
    "Mojeek's JavaScript wall must not read as 'no results'");
});

test('real results are never called a bot check', () => {
  // The detector is only consulted on a zero parse, but a false positive here
  // would turn a working search into an error, so pin it from this side too.
  assert.equal(looksLikeBotCheck(LITE_HTML), false);
  assert.equal(looksLikeBotCheck(HTML_ENDPOINT_HTML), false);
});

test('maxResults is honoured across both shapes', () => {
  assert.equal(parseSearchHtml(LITE_HTML + HTML_ENDPOINT_HTML, 1).length, 1);
  // python.org appears in both bodies; it must be returned once.
  const all = parseSearchHtml(LITE_HTML + HTML_ENDPOINT_HTML, 10);
  const urls = all.map((h) => h.url);
  assert.equal(new Set(urls).size, urls.length, 'duplicate URLs must be dropped');
});
