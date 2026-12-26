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
