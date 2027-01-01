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
empty = copy.deepcopy(cbase)
fn_of(empty)[:] = ["list_recipients", [], "call_zero"]
zero = A._recover_after_dead_save(None, [json.dumps(empty)], allow_screen=False) if A.wire_calls(json.dumps(empty)) else None
res["zero_args"] = bool(zero and zero[2] and zero[0][-1]["resolvedFunctionCall"]["functionCall"] ==
                        {"name": "list_recipients", "args": {}, "id": "call_zero"})
res["bad_empty"] = all(cmutated(lambda t: fn_of(t).__setitem__(1, v)) for v in (None, {}, "", [None], [[[]]]))
def carg(v):
    t = copy.deepcopy(cbase); fn_of(t)[1][0][0].__setitem__(1, v)
    cs = A.wire_calls(json.dumps(t))
    if not cs:
        return None
    return [c for c in cs if c.get("resolvedFunctionCall")][0][
        "resolvedFunctionCall"]["functionCall"]["args"]
key0 = cf["calls"][-1]["resolvedFunctionCall"]["functionCall"]["args"]
key0 = next(iter(key0))

# ── WHAT THE POSITIONAL SLOTS MEAN ────────────────────────────────────────
# A Value is written positionally: 0 null · 1 number · 2 string · 3 bool ·
# 4 struct · 5 list. Exactly one slot may hold something.
#
# ⚠ THE OLD NAME HERE WAS WIDER THAN THE CHECK. It said `calls_nonstring_arg`
# and read as "a number is refused", but what it actually pinned was a number
# sitting in the STRING slot — a type/slot MISMATCH. A number in its own slot
# was never tested, and on 2026-12-20/21 four rounds died because of it:
# Bash's `timeout_ms` arrives as `[null, 480000]`, which the old reader
# rejected on its length before looking at anything. Renamed, and the shape
# that actually broke is below it.
res["calls_type_slot_mismatch"] = cmutated(lambda t: fn_of(t)[1][0][0].__setitem__(1, [None, None, 7]))
# MEASURED 2026-12-21 10:07 (先輩, Neon): Bash timeout_ms = [null, 480000].
res["calls_number_arg"] = carg([None, 480000]) == {key0: 480000}
# NOT measured; declared by `regex` and `multiSelect`. Readable because the
# one-live-slot rule cannot half-read it.
res["calls_bool_arg"] = carg([None, None, None, True]) == {key0: True}
# Two live slots is not a Value this house has ever sent — refuse, do not pick.
res["calls_two_slots"] = carg([None, 5, "x"]) is None
# A struct is the one shape still refused: AskQuestion's questions/options are
# ARRAY of OBJECT, so that tool cannot be recovered off the wire at all.
res["calls_struct_arg"] = carg([None, None, None, None, {"a": 1}]) is None
# A list of anything but strings stops the read rather than guessing.
res["calls_list_of_numbers"] = carg([None, None, None, None, None, [[[None, 1]]]]) is None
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

# Four calls collapse into one result plus two model chunks (4 -> 3).
anchor = {"resolvedFunctionCall": {"functionCall": {"id": "current"}, "response": "ok"}}
def match(tail, bodies, old=()):
    return A._compacted_reply([anchor] + tail, {"current", "a", "b", "c", *old},
                              [{"id": "current"}], bodies)
prose = fx["file"]
body = json.dumps(fx["wire"])
batch = cf["calls"]
calls = json.dumps(cbase)
res["compacted"] = all((
    match(prose, [body]) == prose, match(batch, [calls]) == batch,
    not match(prose, []), not match(prose, [body, body]),
    not match(prose, [b"bad"]), not match(prose[:-1], [body]),
    not match(prose, [calls]), not match(batch, [calls], ["call_12345"]),
    not match(prose[:-1] + [dict(prose[-1], text="old")], [body]),
    not match(prose[:-1] + [dict(prose[-1], finishReason=None)], [body]),
    not A._compacted_reply([anchor] + prose, {"current"}, [{"id":"other"}], [body]),
))
# Exercise the actual Send loop, including an older response observed before
# the click. A pure suffix test would miss a count-only gate at the call site.
from types import SimpleNamespace
from unittest.mock import Mock, mock_open, patch
for count in (3, 4):
    page = Mock(url="test/fid")
    page.is_closed.return_value = False
    btn = Mock()
    rows = [{"id": cid, "name": "test", "text": "ok", "spare": i != 0}
            for i, cid in enumerate(["current", "a", "b", "c"][:count])]
    before = [{"resolvedFunctionCall": {"functionCall": {"id": r["id"]}}} for r in rows]
    after = [anchor] + prose
    def deliver(payload):
        req = Mock(url=A.WIRE_RPC)
        req.response.return_value.status = 200
        req.response.return_value.body.return_value = payload
        page.context.on.call_args.args[1](req)
    def click(_, target, *args):
        if target is btn:
            deliver(body)
    result = Mock()
    with patch("builtins.open", mock_open(read_data=json.dumps({"results": rows}))), patch.multiple(
            A, _SERVE={"pages": {"test": {"page": page, "fid": "fid"}}},
            convo_path=lambda *_: "test", no_api_key=lambda _: True, out=Mock(),
            _page_running=lambda _: False, _stop_asked=lambda: False,
            _usable_fn_boxes=lambda _: [Mock() for _ in rows],
            _wait_fn_send_button=lambda _: (deliver(calls) or btn, 0, "card"),
            _click_through_overlay=click, act_limit=lambda _: 1, _filled_length=lambda _: 2,
            load=Mock(side_effect=[{"chunkedPrompt": {"chunks": cs}} for cs in (before, after, after)]),
            _result_write=result, _dump_wire=Mock(), time=SimpleNamespace(
                time=Mock(side_effect=range(30)), sleep=Mock()), debug_shot=Mock(),
            _report_screen_wall=Mock(return_value=[]), _drop_kept=Mock()):
        A.cmd_fnreply(SimpleNamespace(fnreply="test", results="test", timeout=5))
    got = result.call_args.args[1]
    assert got["ok"] and got["fresh"] == prose and not got["viaWire"]
    assert got["chunksBefore"] == count and got["chunksAfter"] == 3

print(json.dumps(res))
