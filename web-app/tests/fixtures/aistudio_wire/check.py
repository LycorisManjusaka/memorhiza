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
print(json.dumps(res))
