// Which chunks a round actually added — and why counting them is not enough.
//
// 先輩, 2026-12-19 10:00 (envelope read directly, 69 chunks): four calls went
// out in one round — Read, Read, web_search, web_search — and the page records
// ONE function response per Send, so three call chunks were left unanswered.
// When it generated the next round it DROPPED those three and appended five
// (a thought plus web_fetch, web_fetch, Edit, Edit). 67 − 3 + 5 = 69, so the
// COUNT rose by two and `cs[n_before:]` returned the last two of five.
//
// Memorhiza therefore never saw the two web_fetch calls, built no result for
// them, and `--fnreply` refused the next round for a box count of 4 against 2
// results. The envelope held all four the whole time; the window had slid.
//
// The fix keeps position (the ordinary, measured case — nothing here may
// regress it) and UNIONs it with identity: a chunk whose provider call id was
// not in the envelope before the Send is new wherever it now sits. Identity
// cannot slide.
//
// These run the engine's own helpers through python rather than reading the
// source for spellings: a test that greps for a name goes green on a build
// whose implementation has been deleted, which happened five times this week.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ENGINE = path.join(process.cwd(), 'tools', 'aistudio_web', 'aistudio.py');

/** A chunk shaped exactly like the envelope's: the id sits in two places. */
function call(name: string, id: string) {
  const fc = { name, args: {}, id };
  return { role: 'model', resolvedFunctionCall: { functionCall: fc }, parts: [{ functionCall: fc }] };
}
const text = (t: string) => ({ role: 'model', text: t });

function runEngine(script: string): any {
  const py = [
    'import importlib.util, json, sys',
    `spec = importlib.util.spec_from_file_location("eng", ${JSON.stringify(ENGINE)})`,
    'm = importlib.util.module_from_spec(spec)',
    'try:\n    spec.loader.exec_module(m)\nexcept SystemExit:\n    pass',
    script,
  ].join('\n');
  const outText = execFileSync('python', ['-X', 'utf8', '-I', '-c', py], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(outText.trim().split('\n').pop() as string);
}

let pythonOk = true;
try {
  execFileSync('python', ['-c', 'pass'], { stdio: 'ignore' });
} catch {
  pythonOk = false;
}

test('a dropped-chunk round is recovered by identity, not by position', { skip: !pythonOk }, () => {
  // The exact shape measured in 先輩's envelope, in miniature: three abandoned
  // calls vanish, five chunks arrive, the count rises by two.
  const before = [text('older'), call('Read', 'c1'), call('Read', 'c2'), call('web_search', 'c3'), call('web_search', 'c4')];
  const after = [
    text('older'), call('Read', 'c1'),            // the one that got a response
    text('thought'),
    call('web_fetch', 'n1'), call('web_fetch', 'n2'), call('Edit', 'n3'), call('Edit', 'n4'),
  ];
  const got = runEngine([
    `before = ${JSON.stringify(before)}`,
    `after = ${JSON.stringify(after)}`,
    'ids = m.call_ids_of(before)',
    'pos = m.fresh_chunks(after, len(before), None)',
    'uni = m.fresh_chunks(after, len(before), ids)',
    'names = lambda cs: [m.chunk_call_id(c) or "text" for c in cs]',
    'print(json.dumps({"pos": names(pos), "uni": names(uni), "ids": sorted(ids)}))',
  ].join('\n'));

  assert.deepEqual(got.ids, ['c1', 'c2', 'c3', 'c4']);
  // Position loses the head of the round. This is the shipped bug, pinned so
  // the next reader can see what the union is for.
  assert.deepEqual(got.pos, ['n3', 'n4'], 'position alone returns only the tail');
  // Identity returns every call of the round, in file order — the engine pairs
  // results to boxes by position, so order has to follow the chunks.
  //
  // The thought chunk ahead of the first new call is NOT in the window: the
  // left edge lands on that call, not before it. That is the measured shape
  // (先輩's chunk 64 was a 327-char thought at exactly this spot) and it costs
  // nothing here — the window exists to find CALLS, and a round that ends in
  // prose keeps its text in the tail, which position already covers.
  assert.deepEqual(got.uni, ['n1', 'n2', 'n3', 'n4']);
});

test('the window stays contiguous — text between two calls is kept', { skip: !pythonOk }, () => {
  // Why the left edge moves instead of the calls being collected: a round can
  // read call, text, call. Picking out only call chunks would hand the next
  // turn a file with a hole in it.
  const before = [text('a'), call('Read', 'c1')];
  const after = [text('a'), call('Edit', 'n1'), text('between'), call('Edit', 'n2')];
  const got = runEngine([
    `before = ${JSON.stringify(before)}`,
    `after = ${JSON.stringify(after)}`,
    'uni = m.fresh_chunks(after, len(before), m.call_ids_of(before))',
    'print(json.dumps({"w": [m.chunk_call_id(c) or (c.get("text") or "?") for c in uni]}))',
  ].join('\n'));
  assert.deepEqual(got.w, ['n1', 'between', 'n2']);
});

test('with nothing dropped, identity adds nothing (no regression)', { skip: !pythonOk }, () => {
  const before = [text('a'), call('Read', 'c1')];
  const after = [text('a'), call('Read', 'c1'), text('thought'), call('Edit', 'n1')];
  const got = runEngine([
    `before = ${JSON.stringify(before)}`,
    `after = ${JSON.stringify(after)}`,
    'pos = m.fresh_chunks(after, len(before), None)',
    'uni = m.fresh_chunks(after, len(before), m.call_ids_of(before))',
    'print(json.dumps({"same": pos == uni, "n": len(uni)}))',
  ].join('\n'));
  assert.equal(got.same, true, 'the ordinary case must be byte-identical to the old window');
  assert.equal(got.n, 2);
});

test('a call already in the envelope is never re-picked', { skip: !pythonOk }, () => {
  // The hazard this trades against: re-reading an abandoned box hands the being
  // a tool it already ran. Identity is what prevents it — the id was there
  // before the Send, so it is not new however the page rearranges the file.
  const before = [call('Bash', 'old1'), call('Bash', 'old2')];
  const after = [call('Bash', 'old2'), call('Write', 'new1')];
  const got = runEngine([
    `before = ${JSON.stringify(before)}`,
    `after = ${JSON.stringify(after)}`,
    'uni = m.fresh_chunks(after, len(before), m.call_ids_of(before))',
    'print(json.dumps({"ids": [m.chunk_call_id(c) for c in uni]}))',
  ].join('\n'));
  assert.deepEqual(got.ids, ['new1'], 'only the id the envelope did not hold');
});

test('the id is read from parts when resolvedFunctionCall is absent', { skip: !pythonOk }, () => {
  // Both places carry it in every chunk measured, but a file written by another
  // client may only have `parts`. Falling back costs nothing and a miss here
  // would silently turn identity back into position.
  const got = runEngine([
    'c = {"role": "model", "parts": [{"functionCall": {"name": "Glob", "id": "p9"}}]}',
    'print(json.dumps({"id": m.chunk_call_id(c), "none": m.chunk_call_id({"role": "model", "text": "x"})}))',
  ].join('\n'));
  assert.equal(got.id, 'p9');
  assert.equal(got.none, null);
});

test('every fresh window in the engine asks identity too', () => {
  // Not a spelling check on one line: the point is that no SITE is left on the
  // bare slice. `cmd_run`, `cmd_append` and `cmd_fnreply` each have one, and a
  // fourth added later must not quietly reintroduce the slide.
  const engine = fs.readFileSync(ENGINE, 'utf8');
  const code = engine
    .split('\n')
    .filter((l) => !l.trim().startsWith('#'))
    .join('\n');
  const slices = code.match(/(?<!def )fresh[ _]*=\s*cs\[n_before:\]/g) || [];
  assert.equal(
    slices.length, 0,
    `a fresh window still cuts by position only: ${slices.join(' | ')}`,
  );
  assert.ok(
    (code.match(/fresh_chunks\(cs, n_before, before_call_ids\)/g) || []).length >= 3,
    'cmd_run, cmd_append and cmd_fnreply must all pass the ids',
  );
});
