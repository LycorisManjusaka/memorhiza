// ───────────────────────────────────────────────────────────────────────────
// MEMORHIZA's own search instance (SearXNG), as a part of Memorhiza rather
// than a window somebody has to remember to open.
//
// ふわふわ, 2026-12-27: "C:\dev\searxng\RUN_SEARXNG.bat を手動で起動させる負担
// は、新規ユーザーの誰にもかけたくないよ？ ちゃんと Memorhiza の一部にして
// くれないかしら？" — the same line she drew for the voice engines: install it
// with Memorhiza, start it when it is first needed, never ask.
//
// WHY A SEPARATE PROCESS AND NOT VENDORED CODE
//   SearXNG is AGPL-3.0-or-later; Memorhiza is MPL-2.0. So not one byte of it
//   lives in this repository: the installer fetches it onto the machine at
//   install time, and we talk to it over loopback HTTP. web-app/tools/searxng/
//   is gitignored for that reason, not for its size.
//
// WHY THE FIXES LIVE IN THE VENV
//   Three things in SearXNG need Python 3.11 or POSIX, and this house's Python
//   is 3.10.11 (the same interpreter ru_tts, the ears and the voice changer
//   use — MEASURED 2026-12-27: identical pyvenv.cfg home, C:\Program Files\
//   Python310). All three are answered from inside the venv's site-packages —
//   pwd.py, tomllib.py, sitecustomize.py — so SearXNG's own source stays
//   byte-for-byte upstream and a later update cannot undo or conflict with the
//   fix. See searxngShimFiles().
// ───────────────────────────────────────────────────────────────────────────

import path from 'path';

/** Default port. Loopback only; nothing outside the machine can reach it. */
export const SEARXNG_PORT = 8888;

/** The instance url Memorhiza uses when settings do not name another one. */
export function defaultSearxngUrl(port: number = SEARXNG_PORT): string {
  return `http://127.0.0.1:${port}`;
}

export interface SearxngPaths {
  /** The unpacked SearXNG tree. */
  root: string;
  /** The venv interpreter that runs it. */
  python: string;
  /** Memorhiza's settings file (ours, not SearXNG's). */
  settings: string;
  /** A file that only exists if the tree was really unpacked. */
  marker: string;
  /** Where the three venv shims go. */
  sitePackages: string;
}

/**
 * Pure: where the instance lives, given the directory the server runs from.
 * `cwd` is Memorhiza's web-app directory (process.cwd() in a route).
 */
export function searxngPaths(cwd: string): SearxngPaths {
  const root = path.join(cwd, 'tools', 'searxng');
  return {
    root,
    python: path.join(root, '.venv', 'Scripts', 'python.exe'),
    settings: path.join(root, 'settings_memorhiza.yml'),
    marker: path.join(root, 'searx', 'webapp.py'),
    sitePackages: path.join(root, '.venv', 'Lib', 'site-packages'),
  };
}

/**
 * Pure: is there an instance on this machine that could be started?
 * Both halves are required — a tree without a venv cannot run, and a venv
 * without a tree has nothing to run.
 */
export function searxngInstalled(p: SearxngPaths, exists: (f: string) => boolean): boolean {
  return exists(p.marker) && exists(p.python);
}

/**
 * The general-web engines this house asks. ONE source: the settings file
 * writes these as `disabled: false`, and every query also names them in the
 * `engines=` parameter (see searxngEnginesParam) so a change lands without
 * waiting for the running instance to be restarted.
 *
 * ⚠ WHY THIS LIST EXISTS AT ALL — THE MEASUREMENT THAT BROKE MY OWN STORY
 *   2026-12-27. I reported that standing up an instance escaped DuckDuckGo's
 *   wall, and wrote that "it spreads across many engines, so one bot-check is
 *   not the whole answer". That sentence was never measured. Asked for its own
 *   configuration, the instance answers: of 56 engines in the `general`
 *   category, upstream enables TWO for the open web — `duckduckgo` and
 *   `google cse`. Everything else ships `disabled: true`.
 *
 *   So the instance had been fetching through DuckDuckGo all along. The 20
 *   results measured on 2026-12-26 were DuckDuckGo answering that minute, and
 *   every one of them carried the field `engine: "duckduckgo"` — in the JSON I
 *   was reading, in front of me, unread. Two days later DuckDuckGo stopped
 *   answering this machine at the network level (curl: exit 28, no TLS reply,
 *   both endpoints), `google cse` answered "too many requests" and is retired
 *   on 2027-01-01, and the instance went to zero results for every query while
 *   the panel correctly reported it as running.
 *
 * MEASURED 2026-12-27, one engine per request, query "largest freshwater lake
 * by surface area", against the live instance:
 *   google 9 results (0.3s)   brave 24 (0.9s)   yandex 15 (1.3s)
 *   wiby 11 (1.2s)            seznam 10 (2.0s)  naver 10 (0.8s)
 *   mwmbl 8 (1.1s)            yahoo 7 (1.4s)    360search 5 (4.0s)
 *   bing 0 (answered)         crowdview 0 (answered)
 *   qwant access denied   sogou/quark crash   baidu parsing error   yep HTTP error
 *   duckduckgo timeout    google cse too many requests
 *
 * ⚠ WHAT IS LEFT OUT, AND ON WHOSE AUTHORITY
 *   baidu, sogou, quark and 360search are mainland-China services. This house
 *   has exactly one measured rule about where traffic may go — トカゲくん's
 *   company forbids mainland China (measured 2026-12-24) — and web_search
 *   leaves the machine toward whatever is in this list, on the company PC too.
 *   360search works; it is off because of that rule, not because it failed.
 *
 *   `yandex` works and is off for a WEAKER reason, flagged as such: no rule in
 *   this house names Russia. Leaving it off is a guess that the same review
 *   would ask about it, and a guess is not a measurement. Either of these is
 *   one line to change, and whoever changes it should write down which of the
 *   two reasons they are overruling.
 *
 * ⚠ AND WHY IT IS A LIST AND NOT A BEST ENGINE. MEASURED 2026-12-27, the
 *   three queries right after this list went in: `google` answered the first
 *   one and then came back "access denied" for the next two, within a minute,
 *   while brave, yahoo, naver, seznam, wiby and mwmbl kept answering and every
 *   query still returned a full page of results. That is the redundancy this
 *   file claimed on 2026-12-26 and did not have.
 *
 * ⚠ duckduckgo stays in the list although it is the wall the instance exists
 *   to get away from. While it is unreachable SearXNG suspends it and it costs
 *   nothing; if it comes back, it answers. Removing a working engine because it
 *   is blocked today is how a list stops matching the world.
 */
export const SEARXNG_GENERAL_ENGINES: readonly string[] = [
  'google',
  'brave',
  'yahoo',
  'seznam',
  'naver',
  'wiby',
  'mwmbl',
  'duckduckgo',
];

/**
 * Pure: the `engines=` value for a query, given the engine names the instance
 * says it has (from /config), or null when that could not be asked.
 *
 * ⚠ WHY THE INTERSECTION. MEASURED 2026-12-27: a name the instance does not
 * know is not an error — the request is served with the DEFAULT engines
 * instead. Hit while probing: `engines=startpage`, `engines=mojeek` and
 * `engines=marginalia` all came back with `duckduckgo` and `google cse` in the
 * unresponsive list, which is to say those two had silently been asked. So a
 * list gone stale against a later SearXNG does not degrade a little; it
 * degrades all the way back to the two engines this file exists to get off,
 * and says nothing. Dropping unknown names keeps that failure visible.
 *
 * With null (config unreachable) the full list is sent anyway: it is correct
 * for the version this house installs, and sending nothing is the one outcome
 * that is certainly wrong.
 */
export function searxngEnginesParam(available: readonly string[] | null): string[] {
  if (!available) return [...SEARXNG_GENERAL_ENGINES];
  const have = new Set(available.map((n) => n.toLowerCase()));
  return SEARXNG_GENERAL_ENGINES.filter((n) => have.has(n.toLowerCase()));
}

/**
 * Pure: Memorhiza's settings file for the instance.
 *
 * Every line here was measured on 2026-12-26/27 against a real instance; the
 * comments say which failure each one answers, because all three are silent
 * (a wrong one does not produce an error that names the setting).
 */
export function searxngSettingsYaml(port: number = SEARXNG_PORT): string {
  return [
    '# SearXNG settings for MEMORHIZA. Written by Memorhiza (searxngInstance.ts).',
    '# Local, loopback-only, single machine. Built on top of searx/settings.yml',
    '# via `use_default_settings: true`, so only the deltas live here.',
    'use_default_settings: true',
    '',
    'general:',
    '  instance_name: "MEMORHIZA search"',
    '  enable_metrics: false',
    '  # MEASURED 2026-12-26: without a contact url, wikipedia, wikidata and',
    '  # openstreetmap refuse to register at startup — those projects\' API',
    '  # policies want a way to reach whoever is making the requests. This is',
    '  # the house\'s public repository: already public, and it points at no',
    '  # one\'s physical name or address.',
    '  contact_url: "https://github.com/LycorisManjusaka/memorhiza"',
    '',
    'server:',
    `  port: ${port}`,
    '  # Loopback only. Nothing outside this machine can reach it.',
    '  bind_address: "127.0.0.1"',
    '  # Our own instance: the limiter exists to fend off bots on public ones.',
    '  limiter: false',
    '  public_instance: false',
    '  # MEASURED 2026-12-26: Flask refuses to start without a secret_key. This',
    '  # one is not a secret and is not treated as one: the instance is bound to',
    '  # loopback and serves no sessions.',
    '  secret_key: "memorhiza-local-only-not-a-public-instance"',
    '',
    'search:',
    '  # MEASURED 2026-12-26: the shipped default is `formats: [html]` only, so',
    '  # /search?format=json answers 403 until json is listed here. This is the',
    '  # one line that makes the instance usable as an API.',
    '  formats:',
    '    - html',
    '    - json',
    '  safe_search: 0',
    '  autocomplete: ""',
    '',
    '# MEASURED 2026-12-27: upstream ships only `duckduckgo` and `google cse`',
    '# enabled for the open web; the other 54 general engines are',
    '# `disabled: true`. Without this block the instance asks the one wall it',
    '# was installed to get away from. See SEARXNG_GENERAL_ENGINES for what is',
    '# in this list, what is left out, and on whose authority.',
    'engines:',
    ...SEARXNG_GENERAL_ENGINES.flatMap((name) => [
      `  - name: ${name}`,
      '    disabled: false',
    ]),
    '',
    'ui:',
    '  static_use_hash: true',
    '',
  ].join('\n');
}

/**
 * Pure: the three files that go into the venv's site-packages, as
 * { filename → contents }. Kept here rather than in the installer so the
 * installer and a later repair both write the same bytes from one source.
 */
export function searxngShimFiles(): Record<string, string> {
  return {
    'pwd.py': [
      '"""Shim so `import pwd` does not kill SearXNG on Windows.',
      '',
      "SearXNG's searx/valkeydb.py imports pwd at module scope, and that module is",
      'reached through webapp.py -> limiter.py -> valkeydb.py on EVERY start, even',
      'with `limiter: false`. The import alone aborted startup here.',
      '',
      'MEASURED 2026-12-26: `pwd` is referenced in exactly one place in the whole',
      'codebase, and only to put a username into a log line when a Valkey',
      'connection fails. This instance has no Valkey, so that line never runs.',
      '',
      'Deliberately NOT an empty module. An empty one would answer "pwd exists"',
      'and then fail with AttributeError the first time anything actually used it,',
      'which is harder to read than the ImportError it replaced.',
      '"""',
      '',
      '',
      'class struct_passwd(tuple):  # noqa: N801 — the stdlib spells it this way',
      '    pass',
      '',
      '',
      'def _unavailable(name):',
      '    def fail(*_args, **_kwargs):',
      '        raise NotImplementedError(',
      '            f"pwd.{name}() was called on Windows. This is Memorhiza\'s shim "',
      '            f"(tools/searxng/.venv/Lib/site-packages/pwd.py), which exists "',
      '            f"only so `import pwd` succeeds. If you are reading this, "',
      '            f"something now needs a real passwd entry."',
      '        )',
      '    return fail',
      '',
      '',
      'getpwuid = _unavailable("getpwuid")',
      'getpwnam = _unavailable("getpwnam")',
      'getpwall = _unavailable("getpwall")',
      '',
    ].join('\n'),

    'tomllib.py': [
      '"""Shim: `tomllib` became part of the standard library in Python 3.11.',
      '',
      "This house's Python is 3.10.11 (the same interpreter ru_tts, the ears and",
      'the voice changer use), so searx/botdetection/config.py could not import it.',
      '',
      '`tomli` is the same parser by the same author — tomllib WAS tomli before it',
      'was adopted into the stdlib — so re-exporting it is not an approximation.',
      '"""',
      '',
      'from tomli import *  # noqa: F401,F403',
      'from tomli import TOMLDecodeError, load, loads  # noqa: F401',
      '',
    ].join('\n'),

    'sitecustomize.py': [
      '"""Runs automatically at interpreter start inside this venv (stdlib `site`).',
      '',
      'searx/search/processors/online.py uses `t.NotRequired` (three times, with',
      '`import typing as t`). NotRequired joined the standard `typing` module in',
      'Python 3.11; this house runs 3.10.11. typing_extensions has it and is',
      "already one of SearXNG's own requirements, so nothing extra is installed.",
      '',
      'Grafting it onto `typing` here instead of editing online.py keeps every byte',
      'of SearXNG\'s own (AGPL-3.0) source unmodified: the fix lives in the venv, so',
      'updating the upstream tree can never undo it and never conflict with it.',
      '"""',
      '',
      'import typing',
      '',
      'try:',
      '    import typing_extensions',
      'except ImportError:  # pragma: no cover — typing_extensions is a hard dep',
      '    typing_extensions = None',
      '',
      'if typing_extensions is not None:',
      '    # Only fill what 3.10 is missing; never shadow a real stdlib name.',
      '    for _name in ("NotRequired", "Required", "Self", "Never", "LiteralString", "Unpack"):',
      '        if not hasattr(typing, _name) and hasattr(typing_extensions, _name):',
      '            setattr(typing, _name, getattr(typing_extensions, _name))',
      '',
    ].join('\n'),
  };
}

// ── Keeping it running ──────────────────────────────────────────────────────

export type SearxngState = 'idle' | 'starting' | 'ready' | 'failed';

export interface SearxngStatus {
  state: SearxngState;
  /** Set while state is 'failed'. A sentence a person can act on. */
  error?: string;
  /** When the current 'failed' stops being believed and a start is retried. */
  retryAfter?: number;
  pid?: number;
  /**
   * When the instance was last seen ANSWERING — not when we decided it was up.
   * 'ready' means "it answered at readyAt", so the state can be falsified.
   */
  readyAt?: number;
  /**
   * Did THIS installation spawn it? False means another installation on this
   * machine owns the process and we are sharing it over loopback.
   *
   * ⚠ MEASURED 2026-12-27, and this is the whole reason the field exists: three
   * installations live on this machine (3000, 3001, pilot's 3003) and they all
   * rendezvous on the same port. The one that ADOPTED the instance worked once
   * and then answered '' for the rest of the server's life, because the old
   * code proved readiness by holding a child handle. Ownership is now an
   * optimisation at most, never the proof.
   *
   * ⚠ And it is NOT measured that owning the child was what kept the other
   * installation working — on that machine, at that hour, no server owned one
   * (a probe had spawned the process). The field is here so the panel can say
   * whose process it is, which decides what happens when that one shuts down.
   */
  owned?: boolean;
}

/**
 * ⚠ MEASURED, and the two measurements disagree by 7x:
 *   2026-12-26, first start of a freshly unpacked tree: about 18 seconds.
 *   2026-12-27, same machine, after it had run once:      2.5 seconds.
 * Both are real; what makes the difference is NOT measured (bytecode cache is
 * the obvious guess and remains a guess). So the timeout is set for the slow
 * reading with room to spare, and nothing promises a number to the reader.
 *
 * Either way it is far longer than a search, which is why the instance is
 * resident rather than started per query — and why the first search of a
 * server's life waits instead of failing.
 */
export const SEARXNG_START_TIMEOUT_MS = 90_000;

/**
 * How long a failure is believed before another start is attempted. A failure
 * must not be permanent: somebody who installs the instance, or frees the
 * port, after one failed start would otherwise never get it until a restart.
 */
export const SEARXNG_FAILURE_TTL_MS = 60_000;

/**
 * Pure: should ensureSearxngRunning() try to start, given what we know?
 * Split out from the spawning so the decision can be tested without a process.
 */
export function shouldAttemptStart(status: SearxngStatus | undefined, now: number): boolean {
  if (!status) return true;
  if (status.state === 'ready' || status.state === 'starting') return false;
  if (status.state === 'failed') return now >= (status.retryAfter ?? 0);
  return true;
}

/**
 * The cheap liveness check.
 *
 * MEASURED 2026-12-27 against the live instance: /healthz answers in 2.4 ms,
 * a real `format=json` query in 0.76–1.74 s. That difference is why readiness
 * is RE-checked on every search instead of being remembered: at 2.4 ms there
 * is no reason to carry a belief the house cannot verify.
 *
 * It is not a replacement for the json probe, though — /healthz says the
 * process is alive, not that it will serve json (403 until `formats:` lists
 * it). So: json once, when readiness is established; /healthz thereafter.
 */
export const SEARXNG_HEALTH_PATH = '/healthz';

/**
 * What a person should be told, as a kind rather than a sentence — the words
 * live in i18n, the decision lives here where it can be tested.
 *
 * ⚠ 'ready-shared' and 'ready-owned' are deliberately different kinds. On a
 * machine with several installations, "another install owns the process" is
 * the single most useful fact for reading what happens next: stopping that one
 * takes the search with it until this one notices and starts its own.
 */
export type SearxngPanelKind =
  | 'not-installed'
  | 'idle'
  | 'starting'
  | 'ready-owned'
  | 'ready-shared'
  | 'failed';

/**
 * One clause for a being to add when the fallback failed AND there was no
 * instance underneath it — so the sentence it hands a person says WHY.
 *
 * ⚠ 2026-12-27: pilot's house reported "the search engine answered with a
 * bot-check page" seven times and could not say one word about the reason,
 * because the reason was a field in a server process. The being was the one
 * being asked, and it had nothing.
 *
 * ⚠ The guard is at the CALL SITE, not here: this is only asked when there was
 * no instance url AND the fallback failed. A note that fires on a healthy turn
 * is noise, and noise is how a real one stops being read.
 */
export function searxngUnavailableNote(
  status: SearxngStatus | undefined,
  installed: boolean,
): string {
  if (!installed) {
    return "MEMORHIZA's own search instance is not installed on this machine, so there was " +
      'nothing underneath this fallback (Preferences → Other installs it)';
  }
  const s = status ?? { state: 'idle' as const };
  if (s.state === 'failed') {
    return `MEMORHIZA's own search instance could not start: ${s.error ?? 'reason not recorded'}`;
  }
  // Anything else here means the instance was installed, did not report a
  // failure, and still produced no url. Naming the state is honest; guessing
  // what it means is not.
  return `MEMORHIZA's own search instance gave no url while its state was "${s.state}"`;
}

export function describeSearxngState(
  status: SearxngStatus | undefined,
  installed: boolean,
): { kind: SearxngPanelKind; error?: string; pid?: number } {
  if (!installed) return { kind: 'not-installed' };
  const s = status ?? { state: 'idle' as const };
  if (s.state === 'ready') {
    return { kind: s.owned ? 'ready-owned' : 'ready-shared', pid: s.owned ? s.pid : undefined };
  }
  if (s.state === 'starting') return { kind: 'starting', pid: s.pid };
  if (s.state === 'failed') return { kind: 'failed', error: s.error };
  return { kind: 'idle' };
}
