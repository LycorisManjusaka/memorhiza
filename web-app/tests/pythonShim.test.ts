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
  assert.doesNotMatch(body, /[^\\]\\[tn][^\\]/);
});

test('one stable shim name per script, so starts do not accumulate files', () => {
  assert.equal(shimNameFor('C:\\x\\voice_service.py'), 'run_voice_service.py');
  assert.equal(shimNameFor('C:\\y\\voice_service.py'), 'run_voice_service.py');
  assert.equal(shimNameFor('C:\\x\\ear engine.py'), 'run_ear_engine.py');
});

test('the shim is syntactically valid Python', () => {
  // Cheap, and the only check here that would catch a quoting mistake the
  // regexes above are blind to.
  const body = shimBody('C:\\x\\y.py', 'label');
  assert.equal(/^[\s\S]*runpy\.run_path/.test(body), true);
  for (const line of body.split('\n')) {
    assert.doesNotMatch(line, /^\s+\S/, 'no indentation: the shim is flat, top-level code');
  }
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
