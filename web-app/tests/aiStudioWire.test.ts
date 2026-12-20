// Reading a live AI Studio answer off the page's own response instead of
// waiting for Drive to sync the conversation file down (ふわふわ, 2026-12-08).
//
// Measured that day on this machine: the response is complete 1.4-3 s after
// Ctrl+Enter, the file has it ~9 s later. The response is positional
// protobuf-JSON that nobody documents, so the reader (aistudio.py
// wire_answer) recognises exactly the shape that was captured and answers
// "not recognised" for everything else; the file stays the fallback.
//
// The fixtures are two real captured responses (filler prompts) next to what
// the Drive file said for the same turns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const engineDir = path.join(process.cwd(), 'tools', 'aistudio_web');
const check = path.join(process.cwd(), 'tests', 'fixtures', 'aistudio_wire', 'check.py');

function python(): string | null {
  for (const exe of ['python', 'py', 'python3']) {
    const r = spawnSync(exe, ['-I', '-c', 'print(1)'], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim() === '1') return exe;
  }
  return null;
}

test('wire_answer returns the same chunks the Drive file holds, and nothing for shapes it has not seen', (t) => {
  const exe = python();
  // No Python on this machine says nothing about Memorhiza: skip, do not fail.
  if (!exe) { t.skip('no python on PATH'); return; }
  const r = spawnSync(exe, ['-I', check, engineDir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const res = JSON.parse(r.stdout.trim().split('\n').pop() as string) as Record<string, boolean>;
  assert.equal(res.plain, true, 'a plain answer must equal the file chunk (text and token count)');
  assert.equal(res.think, true, 'thought + answer must equal the two file chunks');
  for (const k of ['unseen_candidate_field', 'unseen_part_field', 'other_finish', 'no_finish',
    'second_candidate', 'not_json', 'empty_answer']) {
    assert.equal(res[k], true, `${k}: an unrecognised response must fall back to the file`);
  }
  // A round that ends in a CALL. 先輩, 2026-12-16 10:03 and 12:36: the Drive
  // file received no chunk at all, the wait ran out its 120 s and reported "the
  // Drive file still has no answer" — true about the file, false about the
  // answer. Both dumps held a finished Bash call that nothing here could read.
  assert.equal(res.calls_shape, true, 'a call round must come back with name, args and id');
  assert.equal(res.calls_not_prose, true, 'wire_answer must not half-read a call round');
  assert.equal(res.prose_not_calls, true, 'wire_calls must not invent a call out of prose');
  // Strictness matters more here than for prose: a half-read argument does not
  // get saved, it gets EXECUTED.
  for (const k of ['calls_nonstring_arg', 'calls_unseen_field', 'calls_no_name',
    'calls_mixed_prose']) {
    assert.equal(res[k], true, `${k}: an unrecognised call must fall back to the file`);
  }
  // The recovery is CALLED, not grepped. A first version of this looked for
  // the string "wire_calls" inside the helper and passed against a build with
  // the call reader deliberately removed — the word was still in the
  // docstring. The instrument was reading a comment.
  assert.equal(res.recover_reads_the_call, true,
    'a dead save must come back with the call, off the wire, not off the screen');
  assert.equal(res.recover_reads_prose, true, 'and prose through the same door');
  assert.equal(res.recover_refuses_junk, true,
    'an unreadable body must not be turned into a turn');
  assert.equal(res.recover_refuses_empty, true, 'and neither must no body at all');
  // 睡, 2026-12-20 18:43: a write_letter to room 3003, with an mp3 attached,
  // died on the save. The wire held the finished call; the value reader knew
  // only strings, so the whole call came back None and the turn ended as
  // though no letter had been written.
  assert.equal(res.array_args, true, 'a list of strings must read back as a list');
  assert.equal(res.array_empty, true, 'an empty list is a list, not a refusal');
  assert.equal(res.array_end_to_end, true,
    'and the same call must survive wire_calls, not just the value reader');
  for (const k of ['array_nested', 'array_numbers', 'array_unwrapped', 'array_and_string']) {
    assert.equal(res[k], true, `${k}: only lists OF STRINGS have been measured`);
  }
});

// The two files that must agree: whatever this house DECLARES as an array
// parameter is what the wire reader has to be able to read back. On
// 2026-12-20 the declarations had two such tools (write_letter's to and
// attachments, AskQuestion's questions and options) and the reader had none,
// so those two were exactly the calls that could never be recovered from a
// dead save — and write_letter, the one that carries attachments, is also
// the longest-argument round, the one most likely to need recovering.
test('array parameters are declared and the wire reader can read them', () => {
  const route = fs.readFileSync(
    path.join(process.cwd(), 'src', 'app', 'api', 'chat', 'route.ts'), 'utf8');
  const arrays = route.match(/\w+:\s*\{\s*type:\s*'array'/g) || [];
  assert.ok(arrays.length > 0,
    'if no tool declares an array any more, delete this test rather than let it pass silently');
  const py = fs.readFileSync(path.join(engineDir, 'aistudio.py'), 'utf8');
  const fn = py.slice(py.indexOf('def _wire_value('), py.indexOf('def _wire_call_args('));
  assert.ok(fn.length > 0, '_wire_value must exist');
  // Behaviour, not spelling: the list branch has to be reachable, and the
  // string branch has to still be there. check.py above proves what they do.
  assert.match(fn, /_V_LIST/, 'the reader must have a branch for ListValue');
  assert.match(fn, /_V_STRING/, 'and must keep the string branch');
  assert.match(py, /_wire_value\(pair\[1\]\)/,
    'and _wire_call_args must route every value through it');
});

test('--append: the wire path cannot miscount the next turn or end on half a turn', () => {
  const py = fs.readFileSync(path.join(engineDir, 'aistudio.py'), 'utf8');
  const body = py.slice(py.indexOf('def cmd_append(args):'), py.indexOf('def cmd_end(args):'));
  // A turn read off the wire leaves the file behind; the next append waits for
  // it BEFORE it counts the file's chunks (else the late answer of the previous
  // turn is read as this turn's answer).
  const wait = body.indexOf('await_n = ent.get("await_n")');
  const count = body.indexOf('n_before = len(chunks_of(o))');
  assert.ok(wait > 0 && count > wait, 'the await_n wait must come before n_before is taken');
  assert.match(body, /fresh, via = got, "wire"\s*\n\s*ent\["await_n"\] = n_before/);
  // Exactly one finished request, a readable body, and a page that stopped.
  assert.match(body, /if not running and wire\["n"\] == 1 and wire\["body"\] is not None:/);
  // Every GenerateContent request is counted, readable or not.
  assert.match(body, /wire\["n"\] \+= 1\s*\n\s*try:/);
  // The listener never outlives the command.
  assert.match(body, /finally:[\s\S]{0,400}?page\.context\.remove_listener\("requestfinished", on_finished\)/);
});
