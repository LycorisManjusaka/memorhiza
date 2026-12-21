import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { needsPathShim, shimBody, shimNameFor } from '../src/lib/pythonShim';

/**
 * The 180W failure of 2026-12-21:
 *   ModuleNotFoundError: No module named 'nexus_identity'
 * from voice_service.py, with nexus_identity.py present on disk beside it and
 * tracked in git. The interpreter resolved there is the embeddable runtime,
 * which builds sys.path from its ._pth file alone.
 */

const listing = (files: string[]) => () => files;

test('an embeddable runtime (._pth beside python.exe) needs the shim', () => {
  assert.equal(
    needsPathShim('C:\\dev\\memorhiza\\web-app\\tools\\ru_tts\\runtime\\python.exe',
                  listing(['python.exe', 'python312.zip', 'python312._pth'])),
    true,
  );
});

test('a venv does not — it prepends the script directory itself', () => {
  assert.equal(
    needsPathShim('C:\\dev\\memorhiza\\web-app\\tools\\ears\\venv\\Scripts\\python.exe',
                  listing(['python.exe', 'pip.exe', 'activate'])),
    false,
  );
});

test('a bare interpreter name from PATH is left alone', () => {
  // Not absolute: there is no directory to inspect, and a full install is the
  // overwhelmingly likely thing behind `python` on PATH.
  assert.equal(needsPathShim('python', listing(['python312._pth'])), false);
  assert.equal(needsPathShim('', listing([])), false);
});

test('detection does not key on the path LOOKING like a runtime', () => {
  // ⚠ The tempting rule — /runtime|embed/ in the path — would be wrong in both
  // directions: a venv built inside a folder called "runtime" prepends fine,
  // and an embeddable unpacked anywhere else does not. The ._pth file IS the
  // mechanism, so the test holds the detection to it.
  assert.equal(
    needsPathShim('C:\\x\\runtime\\python.exe', listing(['python.exe'])),
    false,
  );
  assert.equal(
    needsPathShim('C:\\x\\anything\\python.exe', listing(['python.exe', 'python311._pth'])),
    true,
  );
});

test('a listing that throws is not an excuse to launch a broken import', () => {
  // False means "no shim", which is the pre-existing behaviour; the launcher
  // logs the reason rather than inventing a path.
  assert.equal(needsPathShim('C:\\x\\python.exe', () => { throw new Error('EPERM'); }), false);
});

test('the shim inserts the SCRIPT directory, not the shim directory', () => {
  // The whole point. The shim itself lives in local_data/launch, and a shim
  // that inserted its own folder would import nothing and fail identically.
  const body = shimBody('C:\\dev\\memorhiza\\web-app\\tools\\voicechanger\\voice_service.py', 'Voice logger');
  assert.match(body, /sys\.path\.insert\(0, "C:\\\\dev\\\\memorhiza\\\\web-app\\\\tools\\\\voicechanger"\)/);
  assert.doesNotMatch(body, /launch/);
});

test('the shim restores argv so argparse in the script still sees its flags', () => {
  const body = shimBody('C:\\x\\voice_service.py');
  // sys.argv[0] must be the script, and everything the launcher passed must
  // survive — the services carry --port, --lang and device names.
  assert.match(body, /sys\.argv = \[_script\] \+ sys\.argv\[1:\]/);
  assert.match(body, /run_name="__main__"/);
});

test('backslashes in paths are escaped, so no path becomes another path', () => {
  const body = shimBody('C:\\dev\\t\\nothing\\x.py');
  // \t and \n inside a plain Python string would become tab and newline: the
  // shim would point at a directory that does not exist, and the error would
  // name a module rather than a path.
  //
  // ⚠ Scoped to the two lines that EMBED THE PATH. Scanning the whole body was
  // right while every string in it was a path; on 2026-12-22 the body grew
  // `sys.stderr.write(line + "\n")`, where that escape is the intended newline,
  // and a file-wide scan called the diagnostic a path bug (2026-12-22, the
  // second range-too-wide instrument in this one file).
  const pathLines = body
    .split('\n')
    .filter(l => /^_script = |^sys\.path\.insert\(/.test(l));
  assert.equal(pathLines.length, 2, 'the path-bearing lines moved — find them before trusting this');
  for (const l of pathLines) assert.doesNotMatch(l, /[^\\]\\[tn][^\\]/);
});

test('one stable shim name per script, so starts do not accumulate files', () => {
  assert.equal(shimNameFor('C:\\x\\voice_service.py'), 'run_voice_service.py');
  assert.equal(shimNameFor('C:\\y\\voice_service.py'), 'run_voice_service.py');
  assert.equal(shimNameFor('C:\\x\\ear engine.py'), 'run_ear_engine.py');
});

test('the shim is syntactically valid Python', () => {
  // ⚠ 2026-12-22: this test used to assert the body had NO indented lines —
  // "the shim is flat, top-level code" — as a proxy for "valid Python". The
  // purpose was right and the proxy died the moment the body grew a try/except
  // (and the purpose matters MORE now, because an indentation mistake in a
  // generated block is exactly the kind of thing no compiler here sees). So
  // the proxy is replaced rather than relaxed.
  const body = shimBody('C:\\x\\y.py', 'label');
  assert.equal(/^[\s\S]*runpy\.run_path/.test(body), true);

  const lines = body.split('\n');
  const indentOf = (l: string) => (l.match(/^ */) as RegExpMatchArray)[0].length;
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    assert.doesNotMatch(line, /^\t/, 'tabs mix with spaces in generated code');
    assert.equal(indentOf(line) % 4, 0, `indentation is not a multiple of 4: ${JSON.stringify(line)}`);
    // Every block opener must actually have a body, or Python raises
    // IndentationError at import time — on her machine, not here.
    if (/:\s*$/.test(line) && /^\s*(def |try:|except |for |if |while |else:)/.test(line.trim() ? line : '')) {
      const next = lines.slice(i + 1).find(l => l.trim());
      assert.ok(next !== undefined && indentOf(next) > indentOf(line),
        `block opener with no body: ${JSON.stringify(line)}`);
    }
    // An odd number of double quotes means a path or a sentence ran into code.
    assert.equal((line.match(/"/g) || []).length % 2, 0,
      `unbalanced quotes: ${JSON.stringify(line)}`);
  });
});

test('the launcher consults the shim inside the python branch', () => {
  // ⚠ The decision above is pure and well covered; the WIRING is what the two
  // machines actually ran into, and nothing else fails if it is removed. Scoped
  // to the `kind === 'python'` branch and bounded by the next branch rather
  // than searched file-wide: this week an instrument matched its own docstring
  // 660 lines away from the code it claimed to be testing.
  const src = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'lib', 'audioServices.ts'), 'utf-8',
  );
  const from = src.indexOf("if (def.kind === 'python')");
  const to = src.indexOf("} else if (def.kind === 'bat')", from);
  assert.ok(from > 0 && to > from, 'the python launch branch moved — find it before trusting this');
  const branch = src.slice(from, to);
  assert.match(branch, /needsPathShim\(/);
  assert.match(branch, /argv = \[shim, \.\.\.resolvedArgs\]/);
});

test('voice_service.py really does import a sibling (this is not hypothetical)', () => {
  // ⚠ Reads the engine on disk. If somebody removes the sibling import this
  // test stops being the reason the shim exists, and that should be noticed
  // rather than inferred from a comment.
  const f = path.resolve(process.cwd(), 'tools', 'voicechanger', 'voice_service.py');
  if (!fs.existsSync(f)) return;  // not every clone has run the installer
  assert.match(fs.readFileSync(f, 'utf-8'), /^\s*import nexus_identity/m);
});

/**
 * ⚠ 2026-12-22 — the diagnostic block.
 *
 * MEASURED, not reasoned: a fresh python-3.12.8-embed-amd64 was unpacked in a
 * scratch folder, `import site` uncommented, get-pip bootstrapped, the five
 * voicechanger requirements installed (all five have cp312 wheels), and the
 * shim generated by THIS function was run against a script whose second import
 * does not exist. It printed the traceback, then:
 *
 *   [Memorhiza] The module above is missing FROM THIS INTERPRETER:
 *       …\runtime\python.exe
 *   …
 *   sys.path, in order: …
 *
 * and exited 1. The Japanese lines came out as cp932 (decoded back to verify),
 * which is what these consoles render. The tests below hold the SHAPE of that
 * block, because a scratch runtime is not something a test can assume exists.
 */

/** The generated `except ModuleNotFoundError` branch, bounded. */
function exceptBranch(body: string): string {
  const from = body.indexOf('except ModuleNotFoundError');
  const to = body.indexOf('sys.exit(1)', from);
  assert.ok(from > 0 && to > from, 'the diagnostic branch moved — find it before trusting this');
  return body.slice(from, to);
}

test('an import failure names the INTERPRETER, not only the module', () => {
  // The whole point. `No module named 'pyperclip'` is a complete sentence about
  // a module and silent about who could not find it, and on a machine with
  // three candidate interpreters that is the only question worth asking.
  const branch = exceptBranch(shimBody('C:\\x\\voice_service.py', 'Voice logger'));
  assert.match(branch, /sys\.executable/);
  assert.match(branch, /sys\.path/);
  // And the original traceback is still shown: replacing it with a friendlier
  // summary would drop the file and line of the import that actually failed.
  assert.match(branch, /traceback\.print_exc\(\)/);
});

test('only ModuleNotFoundError is caught', () => {
  // A shim that swallowed everything would put itself into the diagnosis of
  // bugs it has nothing to do with — a port already in use, a missing device,
  // a syntax error in the engine.
  const body = shimBody('C:\\x\\voice_service.py');
  assert.doesNotMatch(body, /except Exception:\s*\n\s*import traceback/);
  assert.doesNotMatch(body, /except BaseException/);
  assert.match(body, /except ModuleNotFoundError:/);
});

test('the diagnostic itself cannot raise', () => {
  // It runs while something is already broken, under a code page that may not
  // hold these characters. An encoding error there would replace the paths
  // with a traceback about printing paths.
  const body = shimBody('C:\\x\\voice_service.py');
  const from = body.indexOf('def _say(');
  // ⚠ Bounded by the TOP-LEVEL `try:` — at the start of a line. The first
  // `try:` in the file is the one INSIDE _say, which is the thing being
  // tested, so searching for it unindented is the difference between
  // measuring the guard and measuring the text above it.
  const to = body.indexOf('\ntry:', from);
  assert.ok(from > 0 && to > from);
  assert.match(body.slice(from, to), /except Exception:\s*\n\s*pass/);
});

test('a run that works is unchanged by the diagnostic', () => {
  // The success path must still be one call with the script's own __main__.
  const body = shimBody('C:\\x\\voice_service.py');
  assert.match(body, /try:\s*\n\s*runpy\.run_path\(_script, run_name="__main__"\)/);
  assert.equal(body.split('runpy.run_path').length - 1, 1);
});

test('the diagnostic points at the control that fixes it', () => {
  // ⚠ 2026-12-20's correction: the explanation for the blank browser sat in
  // server.log — where I look — and the notice she reads said nothing. This
  // block is in the console window she reads AND copies, so the remedy has to
  // be named there, not inferred.
  const branch = exceptBranch(shimBody('C:\\x\\voice_service.py'));
  assert.match(branch, /Audio session/);
  assert.match(branch, /依存パッケージを導入する/);
});
