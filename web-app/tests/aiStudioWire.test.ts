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
  assert.equal(res.compacted, true, "only a complete reply tied to this Send survives compaction");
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
  assert.equal(res.zero_args, true, 'recover a no-argument call when Drive misses the reply');
  assert.equal(res.bad_empty, true, 'malformed arguments must not become empty calls');
  assert.equal(res.calls_shape, true, 'a call round must come back with name, args and id');
  assert.equal(res.calls_not_prose, true, 'wire_answer must not half-read a call round');
  assert.equal(res.prose_not_calls, true, 'wire_calls must not invent a call out of prose');
  // Strictness matters more here than for prose: a half-read argument does not
  // get saved, it gets EXECUTED.
  for (const k of ['calls_type_slot_mismatch', 'calls_unseen_field', 'calls_no_name',
    'calls_mixed_prose', 'calls_two_slots', 'calls_struct_arg',
    'calls_list_of_numbers']) {
    assert.equal(res[k], true, `${k}: an unrecognised call must fall back to the file`);
  }
  // 先輩, 2026-12-21 10:07, ten steps in: Bash with `timeout_ms: 480000`. The
  // wire held the finished call; the value reader required three elements and
  // a null at index 1, so `[null, 480000]` was refused on its LENGTH and the
  // whole call came back None. 睡 lost two rounds to the same number on
  // 2026-12-20 (13:50 and 14:10) while three other explanations were being
  // measured and discarded.
  assert.equal(res.calls_number_arg, true, 'a number argument must read back as a number');
  assert.equal(res.calls_bool_arg, true, 'and a bool as a bool');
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

// The two files that must agree: whatever this house DECLARES to the Gemini
// wire is what the wire reader has to be able to read back.
//
// ⚠ THIS TEST USED TO COUNT ONE TYPE. On 2026-12-20 it was written after
// write_letter's arrays could not be recovered, and it looked for
// `type: 'array'` and nothing else. The rule written down the same day said
// "when you write a strict parser, ENUMERATE the shapes this house can
// actually send" — and the enumeration run was a single grep for one word.
// NUMBER was declared, never counted, and cost 先輩 and 睡 three rounds over
// the next twenty hours. Now every declared type has to be accounted for, so
// the next one that appears cannot be silently unreadable.
test('every type this house declares is one the wire reader can read', () => {
  const srcDir = path.join(process.cwd(), 'src');
  const declared = new Set<string>();
  // Gemini declarations spell types in UPPERCASE; the Anthropic-shaped
  // schemas elsewhere in route.ts are lowercase and go down a different wire.
  for (const f of [path.join(srcDir, 'app', 'api', 'chat', 'route.ts'),
    path.join(srcDir, 'lib', 'geminiToolDeclarations.ts')]) {
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/type:\s*'([A-Z]+)'/g)) {
      declared.add(m[1]);
    }
  }
  assert.ok(declared.size > 0,
    'if the Gemini declarations are gone, delete this test rather than let it pass silently');
  // OBJECT is a KNOWN hole, not an oversight: AskQuestion declares
  // `questions` as an ARRAY of OBJECT, and a nested oneof has never been
  // measured here. Guessing at one is the single failure this parser exists
  // to prevent — a shape half-read into a tool call that then RUNS. So that
  // one tool still cannot be recovered from a dead save, on purpose.
  const knownHoles = new Set(['OBJECT']);
  const py = fs.readFileSync(path.join(engineDir, 'aistudio.py'), 'utf8');
  const fn = py.slice(py.indexOf('def _wire_value('), py.indexOf('def _wire_call_args('));
  assert.ok(fn.length > 0, '_wire_value must exist');
  // Behaviour, not spelling: each branch has to be reachable. check.py above
  // proves what they actually do with a real Value.
  const slotFor: Record<string, string> = {
    STRING: '_V_STRING', NUMBER: '_V_NUMBER',
    BOOLEAN: '_V_BOOL', ARRAY: '_V_LIST',
  };
  const unreadable = [...declared].filter((t) => !knownHoles.has(t) && !slotFor[t]);
  assert.deepEqual(unreadable, [],
    `declared but the wire reader has no slot for it: ${unreadable.join(', ')} — `
    + 'a call carrying one of these cannot be recovered from a dead save');
  for (const t of declared) {
    if (knownHoles.has(t)) continue;
    assert.ok(fn.includes(slotFor[t]),
      `${t} is declared, so _wire_value needs its ${slotFor[t]} branch`);
  }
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
