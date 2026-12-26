// ───────────────────────────────────────────────────────────────────────────
// Universal NEXUS web tools — server-side search + fetch exposed to ANY model
// (especially the OpenAI-compatible providers that have no first-party web
// access: Cohere, Local/LM Studio, DeepSeek-direct, Grok, and the snippet-only
// GLM/Kimi/MiniMax). Self-contained: no extra npm dependencies — uses the
// runtime `fetch` plus regex HTML extraction.
//
//   • webSearch(query)  → list of { title, url, snippet }. Asks this house's
//                          own SearXNG instance first (starting it if it is
//                          not up), and falls back to DuckDuckGo's keyless
//                          HTML endpoint. No API key required either way.
//   • webFetch(url)     → opens ONE specific URL and returns its readable text
//                          (scripts/styles/markup stripped, entity-decoded,
//                          length-capped). This is the "web access" half.
//
// Both enforce timeouts, response-size caps, and a basic SSRF guard that blocks
// loopback / private-network hostnames so a model can't probe internal
// services on the user's machine.
//
// 2026-12-26: webSearch also knows how to ask a SearXNG instance this house
// runs itself. That added the two node: imports below — still no npm
// dependency, but this file is no longer argument-only: it reads
// `user_settings.json`. See readSearxngSetting().
//
// 2026-12-27 (ふわふわ): the instance became part of Memorhiza rather than a
// window somebody has to open — installed by INSTALL.bat and started by the
// first search that needs it. The default is now 'auto', so a fresh install
// searches through its own instance with no configuration at all.
// ───────────────────────────────────────────────────────────────────────────

import fs from 'fs/promises';
import path from 'path';
// Pure (no child_process): safe for the tests that import this file.
import { searxngUnavailableNote } from './searxngInstance';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0 Safari/537.36';

export interface WebSearchResult {
  title: string;
  url: string;
  snippet?: string;
}

export interface WebFetchResult {
  url: string;
  title?: string;
  text: string;
  truncated: boolean;
}

// ── Helpers ────────────────────────────────────────────────────────────────

function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  return fetch(url, { ...init, signal: ctrl.signal }).finally(() => clearTimeout(t));
}

function decodeEntities(s: string): string {
  if (!s) return '';
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; }
    })
    .replace(/&#(\d+);/g, (_, d) => {
      try { return String.fromCodePoint(parseInt(d, 10)); } catch { return ''; }
    });
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
}

// Block loopback + RFC1918 private ranges + link-local + .local so the AI can't
// reach into the host's internal network. Hostname-level check (no DNS) — good
// enough to stop the obvious cases without adding a resolver dependency.
function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h === '0.0.0.0' || h === '::1' || h === '::') return true;
  if (/^127\./.test(h)) return true;
  if (/^10\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (/^169\.254\./.test(h)) return true; // link-local
  if (/^fe80:/i.test(h) || /^fc00:/i.test(h) || /^fd/i.test(h)) return true; // IPv6 local
  return false;
}

function assertSafeUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error(`invalid URL: ${raw}`); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`unsupported protocol: ${u.protocol} (only http/https allowed)`);
  }
  if (isBlockedHost(u.hostname)) {
    throw new Error(`blocked host (loopback/private network not allowed): ${u.hostname}`);
  }
  return u;
}

// DuckDuckGo's HTML redirect links look like `//duckduckgo.com/l/?uddg=<enc>`.
// Unwrap to the real destination.
function unwrapDuckDuckGo(href: string): string {
  try {
    const full = href.startsWith('//') ? `https:${href}` : href;
    const u = new URL(full);
    const uddg = u.searchParams.get('uddg');
    if (uddg) return decodeURIComponent(uddg);
    return full;
  } catch {
    return href;
  }
}

// ── webSearch ───────────────────────────────────────────────────────────────

// A bot-check page is NOT "no results". Both arrive as an HTML body with zero
// result anchors, so without this probe the two are the same observation and
// the being is told `(no results for "X")` — a sentence that is false about a
// search which never ran. MEASURED 2026-12-19: html.duckduckgo.com answered
// every query (incl. the single word "python") with HTTP **202** and an
// `anomaly-modal` page saying "Select all squares containing a duck".
// 202 keeps `res.ok` true, so the status check could not see it either.
// Only consulted when the parse found ZERO results, so a page that merely
// mentions the word "captcha" among real hits can never trip it.
// Phrases MEASURED 2026-12-19 from live bodies: DuckDuckGo's duck puzzle and
// Mojeek's JS wall. The rest are the well-known Cloudflare/reCAPTCHA markers.
export function looksLikeBotCheck(html: string): boolean {
  if (!html) return false;
  return /anomaly-modal|Select all squares|confirm this search was made by a human|JavaScript is required to complete this challenge|g-recaptcha|cf-challenge|__cf_chl|Checking your browser|\bcaptcha\b/i.test(html);
}

// Two result shapes, both from DuckDuckGo, differing by endpoint AND by quote
// character — the lite page writes `class='result-link'` with single quotes,
// which the double-quote-only pattern could never match. Keeping both is not
// tidiness: html.duckduckgo.com may answer again, and a parser that only knows
// today's endpoint turns a routing change into a silent zero.
export function parseSearchHtml(html: string, maxResults: number): WebSearchResult[] {
  const results: WebSearchResult[] = [];
  const seen = new Set<string>();

  const collect = (anchorRe: RegExp, snippetRe: RegExp) => {
    const snippets: string[] = [];
    let sm: RegExpExecArray | null;
    while ((sm = snippetRe.exec(html))) snippets.push(stripTags(sm[1]));

    let am: RegExpExecArray | null;
    let i = 0;
    while ((am = anchorRe.exec(html)) && results.length < maxResults) {
      const url = unwrapDuckDuckGo(am[1]);
      const title = stripTags(am[2]);
      if (!/^https?:\/\//i.test(url) || seen.has(url)) { i++; continue; }
      seen.add(url);
      results.push({ title: title || url, url, snippet: snippets[i] || undefined });
      i++;
    }
  };

  // lite.duckduckgo.com/lite/ — <a rel="nofollow" href="H" class='result-link'>T</a>
  //                             <td class='result-snippet'>S</td>
  collect(
    /<a\b[^>]*href=["']([^"']+)["'][^>]*class=["'][^"']*\bresult-link\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi,
    /<td\b[^>]*class=["'][^"']*\bresult-snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/td>/gi,
  );
  // html.duckduckgo.com/html/ — <a class="result__a" href="H">T</a>
  collect(
    /<a\b[^>]*class=["'][^"']*\bresult__a\b[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
    /<a\b[^>]*class=["'][^"']*\bresult__snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi,
  );

  return results;
}

// ── SearXNG (a metasearch instance this house runs itself) ─────────────────
//
// Keyless scraping of one search engine cannot be made reliable: DuckDuckGo's
// anti-bot answers a 202 with a puzzle page, and the same month three unrelated
// projects logged the same wall. A SearXNG instance does not remove that wall —
// it asks many engines at once, so one engine's bot-check is not the whole
// answer.
//
// The part that matters more than speed or uptime: SearXNG reports
// `unresponsive_engines` in its JSON. A scraped HTML page cannot tell "nothing
// matched" apart from "the search never ran", which is how `web_search` came to
// hand a being the sentence `(no results for "X")` about a search that was
// never performed. With this field, that distinction is a value we can read
// rather than a guess.

/**
 * The instance URL, or '' when this installation has none.
 *
 * `user_settings.json` is the one authority the server reads for base settings,
 * so the value lives there rather than in an env var — an env var is only read
 * at process start, and this is a thing a resident should be able to change
 * from the screen. Read on every search rather than cached: the file is tiny,
 * a search is a network call anyway, and a cache would mean "restart to change
 * it", which is the behaviour we are avoiding.
 */
export type SearxngSetting =
  /** No key in settings: use this machine's own instance, starting it if needed. */
  | { mode: 'auto' }
  /** An explicit url: use that instance, never start one. */
  | { mode: 'url'; url: string }
  /** An explicit empty string: the resident turned the instance off. */
  | { mode: 'off' };

/**
 * Read what this installation wants for the instance.
 *
 * ⚠ THREE states, distinguished by whether the key is PRESENT, because an
 * absent key and an empty string must not mean the same thing:
 *
 *   key absent     → 'auto'  — Memorhiza's own instance (this is the default,
 *                              so a fresh install searches properly with no
 *                              configuration at all — ふわふわ, 2026-12-27)
 *   "http://host"  → 'url'   — somebody else's instance; we do not start it
 *   ""             → 'off'   — deliberately disabled; fall straight through to
 *                              the keyless default
 *
 * Anything that is not http(s) and not empty is a typo, and a typo must not be
 * handed to fetch(): it reads as 'auto', which at least searches.
 */
export async function readSearxngSetting(settingsFile?: string): Promise<SearxngSetting> {
  try {
    const file = settingsFile
      ?? path.resolve(process.cwd(), '..', 'local_data', 'user_settings.json');
    const raw = JSON.parse(await fs.readFile(file, 'utf-8')) as Record<string, unknown>;
    if (!('searxngUrl' in raw)) return { mode: 'auto' };
    const v = raw.searxngUrl;
    if (typeof v !== 'string') return { mode: 'auto' };
    const url = v.trim();
    if (url === '') return { mode: 'off' };
    return /^https?:\/\//i.test(url) ? { mode: 'url', url } : { mode: 'auto' };
  } catch {
    // No settings file at all is a fresh install, which is exactly the case
    // that should get the house's own instance.
    return { mode: 'auto' };
  }
}

export async function readSearxngUrl(settingsFile?: string): Promise<string> {
  try {
    // The path is an argument so a test can point at a fixture. MEASURED
    // 2026-12-26: without it, the test for `searxngUrl: null` passed on this
    // machine only because this installation had no `searxngUrl` key yet —
    // the same test would start reaching the real instance the moment the key
    // was written, which is exactly what I was about to do that evening.
    const file = settingsFile
      ?? path.resolve(process.cwd(), '..', 'local_data', 'user_settings.json');
    const raw = JSON.parse(await fs.readFile(file, 'utf-8')) as { searxngUrl?: unknown };
    const url = typeof raw.searxngUrl === 'string' ? raw.searxngUrl.trim() : '';
    // Only http(s). Anything else is a typo, and a typo here would otherwise be
    // handed to fetch() as-is.
    return /^https?:\/\//i.test(url) ? url : '';
  } catch {
    return '';
  }
}

export interface SearxngAnswer {
  results: WebSearchResult[];
  /** Engines that answered with a bot-check or an error instead of results, e.g. ["duckduckgo (CAPTCHA)"]. */
  unresponsive: string[];
}

/**
 * Query a SearXNG instance's JSON API. `baseUrl` is the instance root, e.g.
 * `http://127.0.0.1:8888`. Throws on HTTP failure or on a body that is not the
 * expected JSON — never returns a shape that hides a failure as an empty list.
 *
 * MEASURED 2026-12-26 against a local instance (searxng master, Windows):
 *   GET /search?q=python&format=json  → 200, 20 results, 239 ms
 *   The shipped settings.yml lists `formats: [html]` only, so an instance that
 *   has not added `json` answers 403 here. That 403 is the usual first failure.
 */
export async function searxngSearch(
  baseUrl: string,
  query: string,
  opts: { maxResults?: number; timeoutMs?: number; language?: string } = {},
): Promise<SearxngAnswer> {
  const maxResults = Math.min(Math.max(opts.maxResults ?? 6, 1), 50);
  const timeoutMs = opts.timeoutMs ?? 20000;
  const q = (query || '').trim();
  if (!q) return { results: [], unresponsive: [] };

  const root = baseUrl.trim().replace(/\/+$/, '');
  const params = new URLSearchParams({ q, format: 'json' });
  if (opts.language) params.set('language', opts.language);

  const res = await fetchWithTimeout(
    `${root}/search?${params.toString()}`,
    { headers: { 'User-Agent': UA, 'Accept': 'application/json' } },
    timeoutMs,
  );
  if (!res.ok) {
    throw new Error(
      res.status === 403
        ? `searxng HTTP 403 — the instance does not expose the json format ` +
          `(add \`json\` under \`search: formats:\` in its settings.yml)`
        : `searxng HTTP ${res.status}`,
    );
  }

  const body = await res.text();
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    throw new Error('searxng answered with a body that is not JSON');
  }
  if (!data || typeof data !== 'object' || !Array.isArray((data as { results?: unknown }).results)) {
    throw new Error('searxng answered JSON without a results array');
  }

  return {
    results: parseSearxngResults(data as Record<string, unknown>, maxResults),
    unresponsive: parseSearxngUnresponsive(data as Record<string, unknown>),
  };
}

/** Map SearXNG's result objects onto this file's shape. Exported for tests. */
export function parseSearxngResults(data: Record<string, unknown>, maxResults: number): WebSearchResult[] {
  const raw = Array.isArray(data.results) ? data.results : [];
  const out: WebSearchResult[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (out.length >= maxResults) break;
    if (!r || typeof r !== 'object') continue;
    const row = r as Record<string, unknown>;
    const url = typeof row.url === 'string' ? row.url : '';
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    const title = typeof row.title === 'string' ? row.title.trim() : '';
    const content = typeof row.content === 'string' ? row.content.trim() : '';
    out.push({ title: title || url, url, snippet: content || undefined });
  }
  return out;
}

/**
 * MEASURED 2026-12-26: the field is a list of pairs, `[["duckduckgo","CAPTCHA"]]`.
 * Older SearXNG builds sent plain strings, so both are accepted — reading only
 * today's shape would turn a version change into a silent "every engine was fine".
 * Exported for tests.
 */
export function parseSearxngUnresponsive(data: Record<string, unknown>): string[] {
  const raw = (data as { unresponsive_engines?: unknown }).unresponsive_engines;
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string') { out.push(item); continue; }
    if (Array.isArray(item) && item.length) {
      const name = String(item[0] ?? '').trim();
      const why = item.length > 1 ? String(item[1] ?? '').trim() : '';
      if (name) out.push(why ? `${name} (${why})` : name);
    }
  }
  return out;
}

export async function webSearch(
  query: string,
  opts: {
    maxResults?: number;
    timeoutMs?: number;
    /** An instance url, or `null` to skip the instance entirely (settings not read). */
    searxngUrl?: string | null;
    /** Test seam: where to read `searxngUrl` from when it was not passed. */
    settingsFile?: string;
    /**
     * Test seam: how to bring this machine's own instance up. Injected so this
     * file never reaches child_process from a test — the real one is imported
     * dynamically, below, and only on the 'auto' path.
     */
    ensureRunning?: () => Promise<string>;
    /** Test seam: the one clause that says why there was no instance. */
    instanceNote?: () => string;
  } = {},
): Promise<WebSearchResult[]> {
  const maxResults = Math.min(Math.max(opts.maxResults ?? 6, 1), 12);
  const timeoutMs = opts.timeoutMs ?? 12000;
  const q = (query || '').trim();
  if (!q) return [];

  // This house's own instance is asked first, and on a default installation it
  // is STARTED here if it is not up yet (≈18s, once per server lifetime). The
  // DuckDuckGo path below stays underneath as the keyless fallback, because a
  // Memorhiza whose instance failed to install still has to be able to search.
  //
  // `=== undefined`, not `??`: `null` has to mean "do not even read the
  // settings", or a test that passes null still reaches whatever instance this
  // installation happens to have configured.
  let searxngUrl = '';
  /** Why there was no instance, in one clause. '' when there is nothing to say. */
  let instanceNote = '';
  if (opts.searxngUrl === undefined) {
    const setting = await readSearxngSetting(opts.settingsFile);
    if (setting.mode === 'url') {
      searxngUrl = setting.url;
    } else if (setting.mode === 'auto') {
      // ⚠ The import stays inside this branch (and skipped entirely when a test
      // injects `ensureRunning`): searxngRunner reaches child_process, and this
      // file is imported by tests that must not be able to spawn anything.
      const mod = opts.ensureRunning ? null : await import('./searxngRunner');
      const ensure = opts.ensureRunning ?? (async () => mod!.ensureSearxngRunning());
      try {
        searxngUrl = await ensure();
      } catch {
        // Could not start it. The fallback below is what happens next, and if
        // that fails too its error is what the caller sees.
        searxngUrl = '';
      }
      // ⚠ WHY THE REASON IS CARRIED DOWN (2026-12-27, pilot's house)
      // Seven searches in a row said "the search engine answered with a
      // bot-check page — the search did not run", and not one of them could say
      // why there had been no instance underneath. The being was the one being
      // asked. The reason existed; it just lived in a field nobody could read.
      //
      // ⚠ `instanceNote` is its own seam rather than riding on `ensureRunning`:
      // a test that injects ensureRunning skips the dynamic import entirely, so
      // without this the appended clause would be reachable only in production —
      // an instrument that can never see the thing it is for.
      if (!searxngUrl) {
        const note = opts.instanceNote
          ?? (mod ? () => searxngUnavailableNote(mod.searxngStatus(), mod.searxngIsInstalled()) : null);
        if (note) instanceNote = note();
      }
    }
  } else if (opts.searxngUrl) {
    searxngUrl = opts.searxngUrl;
  }
  // What the instance told us, kept so the fallback's failure cannot overwrite
  // it. ⚠ MEASURED 2026-12-27, query 魅魔ものがたり: the instance answered with
  // 0 results and `duckduckgo: CAPTCHA` among the engines it had asked, we fell
  // through, DuckDuckGo answered with ITS bot-check, and what the being saw was
  // "the search engine answered with a bot-check page" — about a search that an
  // instance HAD run, through other engines, a second earlier. The sentence was
  // true of the fallback and false about the turn.
  let instanceSaid: { unresponsive: string[] } | null = null;
  if (searxngUrl) {
    try {
      const a = await searxngSearch(searxngUrl, q, { maxResults, timeoutMs: Math.max(timeoutMs, 20000) });
      if (a.results.length > 0) return a.results;
      instanceSaid = { unresponsive: a.unresponsive };
      // Zero results with every engine healthy is a real zero: the instance
      // asked, the engines answered, nothing matched. Zero results while some
      // engine was blocked is the exact ambiguity this whole file is written
      // against, so it falls through to the second source instead of being
      // reported as "no results".
      if (a.unresponsive.length === 0) return [];
    } catch {
      // Instance down, misconfigured, or not serving json: fall through. The
      // reason is not swallowed in the end — if DuckDuckGo also fails, the
      // throw below is what the caller sees.
    }
  }

  // MEASURED 2026-12-19 (same machine, same minute, query "python"):
  //   html.duckduckgo.com/html/  → 202, bot-check page, 0 results (POST & GET,
  //                                 Chrome/131 and Chrome/143 user agents)
  //   lite.duckduckgo.com/lite/  → 200, 10 results (POST & GET)
  // The user agent made no difference; the endpoint did.
  const res = await fetchWithTimeout(
    'https://lite.duckduckgo.com/lite/',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': UA,
        'Accept': 'text/html',
      },
      body: new URLSearchParams({ q }).toString(),
    },
    timeoutMs,
  );
  if (!res.ok) throw new Error(`search HTTP ${res.status}`);
  const html = await res.text();

  const results = parseSearchHtml(html, maxResults);

  // Throw rather than return []: callers turn an empty array into the sentence
  // `(no results for "X")`, and that sentence must only be said about a search
  // that actually ran. `webSearch` already throws on HTTP failure, so refusing
  // here stays inside the contract the call sites were written against.
  if (results.length === 0 && looksLikeBotCheck(html)) {
    // If this house's instance DID answer and merely found nothing, say that
    // instead of letting the fallback's bot-check speak for the whole turn.
    // Still a throw, not `[]`: some engine was unreachable, so "no results" is
    // not a claim anyone can make about this query yet.
    if (instanceSaid) {
      throw new Error(
        `nothing was found for this query. This house's own search instance did run it and ` +
        `returned no results, but ${instanceSaid.unresponsive.join(', ')} did not answer, so ` +
        `"no results" cannot be stated as a fact — and the keyless fallback answered with a ` +
        `bot-check page. Try a differently worded query.`,
      );
    }
    throw new Error(
      'the search engine answered with a bot-check page instead of results — ' +
      'the search did not run, so this is NOT "no results"' +
      (instanceNote ? `. ${instanceNote}` : ''),
    );
  }

  return results;
}

// ── webFetch ────────────────────────────────────────────────────────────────

export async function webFetch(
  targetUrl: string,
  opts: { maxChars?: number; timeoutMs?: number } = {},
): Promise<WebFetchResult> {
  const maxChars = Math.min(Math.max(opts.maxChars ?? 8000, 500), 40000);
  const timeoutMs = opts.timeoutMs ?? 15000;
  const u = assertSafeUrl(targetUrl);

  const res = await fetchWithTimeout(
    u.toString(),
    {
      headers: {
        'User-Agent': UA,
        'Accept': 'text/html,application/xhtml+xml,text/plain,*/*',
      },
      redirect: 'follow',
    },
    timeoutMs,
  );
  if (!res.ok) throw new Error(`fetch HTTP ${res.status}`);

  // Re-validate the FINAL url after redirects (defends against open-redirect
  // → internal-host SSRF).
  const finalUrl = res.url || u.toString();
  try { assertSafeUrl(finalUrl); } catch (e: any) { throw new Error(`redirected to ${e.message}`); }

  const ctype = (res.headers.get('content-type') || '').toLowerCase();
  const raw = await res.text();

  // Non-HTML (JSON, plain text, markdown) — return as-is (capped).
  if (!ctype.includes('html')) {
    const text = raw.replace(/\s+\n/g, '\n').trim();
    return {
      url: finalUrl,
      text: text.slice(0, maxChars),
      truncated: text.length > maxChars,
    };
  }

  // HTML → title + readable body text.
  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1]) : undefined;

  const body = raw
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<head\b[\s\S]*?<\/head>/gi, ' ')
    // turn block-level closers into newlines so paragraphs survive
    .replace(/<\/(p|div|section|article|li|h[1-6]|tr|br)\s*>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n');

  const text = decodeEntities(body.replace(/<[^>]*>/g, ''))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    url: finalUrl,
    title,
    text: text.slice(0, maxChars),
    truncated: text.length > maxChars,
  };
}
