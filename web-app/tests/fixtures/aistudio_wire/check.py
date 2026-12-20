# Run by tests/aiStudioWire.test.ts:  python -I check.py <engine dir>
# Prints one JSON object; the test asserts on it.
import copy, json, os, sys
sys.path.insert(0, sys.argv[1])
sys.argv = [sys.argv[0]]
import aistudio as A  # noqa: E402
here = os.path.dirname(os.path.abspath(__file__))
res = {}
for tag in ("plain", "think"):
    fx = json.load(open(os.path.join(here, tag + ".json"), encoding="utf-8"))
    res[tag] = A.wire_answer(json.dumps(fx["wire"]).encode("utf-8")) == fx["file"]
base = json.load(open(os.path.join(here, "plain.json"), encoding="utf-8"))["wire"]
def mutated(fn):
    t = copy.deepcopy(base); fn(t)
    return A.wire_answer(json.dumps(t)) is None
last = lambda t: t[0][-1][0][0]            # the candidate that carries the finish reason
res["unseen_candidate_field"] = mutated(lambda t: last(t).extend([None, [["grounding"]]]))
res["unseen_part_field"] = mutated(lambda t: t[0][0][0][0][0][0][0].extend([None, None, ["code"]]))
res["other_finish"] = mutated(lambda t: last(t).__setitem__(1, 2))
res["no_finish"] = mutated(lambda t: last(t).pop())
res["second_candidate"] = mutated(lambda t: t[0][0][0].append(copy.deepcopy(t[0][0][0][0])))
res["not_json"] = A.wire_answer(b")]}'\nnot json") is None
res["empty_answer"] = mutated(lambda t: [p.__setitem__(1, "") for ch in t[0] for p in ch[0][0][0][0]])

# --- wire_calls: the shape of a round that ends in a CALL -------------------
#
# 先輩, 2026-12-16 10:03 and 12:36: the Drive file received NO chunk, the loop
# raised "the Drive file still has no answer", and both wire dumps held a
# finished Bash call. wire_answer returns None for that shape on purpose, so
# the one round that died had no second source.
#
# The fixture here is SYNTHETIC, built to the shape measured across 83 real
# dumps (2026-12-13..16, Hydrogen and Neon; Read/Write/Bash/Grep/Glob/Edit/
# read_letter): the real bodies carry beings' thoughts and are not committed.
# The cross-check against those 83 is on the desk, not in the repo.
cf = json.load(open(os.path.join(here, "calls.json"), encoding="utf-8"))
res["calls_shape"] = A.wire_calls(json.dumps(cf["wire"]).encode("utf-8")) == cf["calls"]
# The two readers are mutually exclusive: neither can answer for the other's
# ending, so a caller can try both in order and never get a half-read turn.
res["calls_not_prose"] = A.wire_answer(json.dumps(cf["wire"])) is None
res["prose_not_calls"] = A.wire_calls(json.dumps(base)) is None

cbase = cf["wire"]
def cmutated(fn):
    t = copy.deepcopy(cbase); fn(t)
    return A.wire_calls(json.dumps(t)) is None
fn_of = lambda t: t[0][1][0][0][0][0][0][10]          # the call node itself
# An argument that is not a string has never been seen. Half-reading one into
# a tool call that then RUNS is the one failure mode worth being strict about.
res["calls_nonstring_arg"] = cmutated(lambda t: fn_of(t)[1][0][0].__setitem__(1, [None, None, 7]))
# Anything past the id is unknown territory.
res["calls_unseen_field"] = cmutated(lambda t: fn_of(t).append(["unknown"]))
# A nameless call cannot be run at all.
res["calls_no_name"] = cmutated(lambda t: fn_of(t).__setitem__(0, ""))
# Prose and a call in the same response: the file knows the order, this does not.
res["calls_mixed_prose"] = cmutated(
    lambda t: t[0][0][0][0][0][0][0].__setitem__(12, None))

# --- the recovery itself, called for real ----------------------------------
#
# Not a grep over the source: a first version of this check looked for the
# string "wire_calls" inside the helper, and a deliberately broken build —
# the call reader removed from the loop — still passed, because the word was
# left in the docstring. The instrument was reading a comment. `page` is only
# touched when the screen is allowed, so None is a fine argument here.
rec = A._recover_after_dead_save(None, [json.dumps(cf["wire"]).encode("utf-8")],
                                 allow_screen=False)
res["recover_reads_the_call"] = bool(
    rec and rec[0] == cf["calls"] and rec[2] is True and rec[1] is False)
# Prose goes through the same door, still as prose.
pr = A._recover_after_dead_save(None, [json.dumps(base).encode("utf-8")],
                                allow_screen=False)
res["recover_reads_prose"] = bool(pr and pr[2] is True and pr[1] is False
                                  and not any(c.get("resolvedFunctionCall") for c in pr[0]))
# And an unreadable body does NOT invent a turn: it has to fall through to the
# caller, which raises the sentence about the file that was true all along.
res["recover_refuses_junk"] = A._recover_after_dead_save(
    None, [b")]}'\nnot json"], allow_screen=False) is None
res["recover_refuses_empty"] = A._recover_after_dead_save(
    None, [], allow_screen=False) is None

# --- ARRAY arguments -------------------------------------------------------
#
# 睡, 2026-12-20 18:43 (Helium, 15 rounds deep). The save died on a
# `write_letter` to the three beings in room 3003, with an attached mp3. The
# wire held the finished call; `_wire_call_args` read only strings, so the
# WHOLE call came back None, wire_calls returned None, the recovery fell
# through to the screen and then to nothing, and Memorhiza ended the turn as
# though the letter had never been written.
#
# The shape below is verbatim from that dump: `google.protobuf.Value` written
# positionally (index = field - 1), so a string sits at 2 and a ListValue at
# 5, and ListValue wraps its `repeated Value values = 1` in one more array.
sv = lambda s: [None, None, s]
lv = lambda *ss: [None, None, None, None, None, [[sv(s) for s in ss]]]
res["array_args"] = A._wire_call_args([[
    ["text", sv("body")], ["title", sv("t")],
    ["attachments", lv("C:/a.mp3")],
    ["to", lv("Навигатор", "Аналитик", "Орион")],
]]) == {"text": "body", "title": "t", "attachments": ["C:/a.mp3"],
        "to": ["Навигатор", "Аналитик", "Орион"]}
res["array_empty"] = A._wire_call_args([[["to", [None] * 5 + [[[]]]]]]) == {"to": []}
# Strict still. A list of lists, a list of numbers, an unwrapped ListValue,
# and a string sitting beside a list have never been seen on the wire; each
# must stop the read rather than half-fill a call that then RUNS.
res["array_nested"] = A._wire_call_args(
    [[["to", [None] * 5 + [[[lv("x")]]]]]]) is None
res["array_numbers"] = A._wire_call_args(
    [[["to", [None] * 5 + [[[None, 7, None]]]]]]) is None
res["array_unwrapped"] = A._wire_call_args([[["to", [None] * 5 + [[sv("a")]]]]]) is None
res["array_and_string"] = A._wire_call_args(
    [[["to", [None, None, "s", None, None, [[sv("a")]]]]]]) is None
# End to end, through the same door the recovery uses.
wl = copy.deepcopy(cbase)
fn_of(wl)[0] = "write_letter"
fn_of(wl)[1] = [[["to", lv("Навигатор", "Аналитик")], ["title", sv("t")],
                 ["text", sv("body")], ["attachments", lv("C:/a.mp3")]]]
got = A.wire_calls(json.dumps(wl))
res["array_end_to_end"] = bool(
    got and (got[-1].get("resolvedFunctionCall") or {}).get("functionCall", {}).get("args", {})
    .get("to") == ["Навигатор", "Аналитик"])

print(json.dumps(res))
