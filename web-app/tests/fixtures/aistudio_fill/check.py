# Run by tests/aiStudioFillCheck.test.ts:  python -I check.py <engine dir>
# Prints one JSON object; the test asserts on it.
#
# The subject is a LOG LINE that was true and silent. `[fnreply] Bash: 38780
# chars in 1.3s` is the length of the string handed to fill(); it says nothing
# about whether the page kept it. 睡 died three times on 2026-12-20 with that
# line printed each time and an empty box in the screenshot.
import json, sys
sys.path.insert(0, sys.argv[1])
sys.argv = [sys.argv[0]]
import aistudio as A  # noqa: E402


class Box:
    """Only what _filled_length touches."""

    def __init__(self, value=None, boom=False):
        self.value, self.boom = value, boom

    def evaluate(self, _js):
        if self.boom:
            raise RuntimeError("detached")
        return len(self.value)


res = {}

# A healthy round must stay silent. A warning that fires every time is read as
# noise, and then so is the real one (measured twice this week).
res["agree_is_silent"] = A._fill_mismatch(38780, 38780) == ""

# The shape that killed three turns: sent 38780, box holds 0.
note = A._fill_mismatch(38780, 0)
res["short_fill_speaks"] = note != ""
res["short_fill_names_the_number"] = "0" in note

# A partial fill is just as wrong and must not be rounded away.
res["partial_fill_speaks"] = A._fill_mismatch(38780, 1024) != ""

# Unreadable is NOT a failure: a check that cannot see has not seen a fault.
res["unreadable_is_silent"] = A._fill_mismatch(38780, None) == ""

# _filled_length itself: a number when the page answers, None when it cannot.
res["length_reads_the_box"] = A._filled_length(Box("abcd")) == 4
res["length_survives_a_dead_box"] = A._filled_length(Box(boom=True)) is None

# The suffix goes into the sentence a person reads. Empty when nothing is
# wrong — the death sentence must not grow a tail on every unrelated failure.
res["suffix_empty_when_clean"] = A._fill_suffix([]) == ""
suf = A._fill_suffix(["Bash: sent 38780, box holds 0"])
res["suffix_carries_the_finding"] = "38780" in suf and "0" in suf


# ── 2026-12-20 15:42 ─────────────────────────────────────────────────────
# The one cheap reading that separates "the click was consumed" from "the
# click bounced": what the control looks like now. 睡's dead page listed
# `'送信' aria=None en=False` with the box empty. Must never raise — it runs
# on a page that has already failed, and a probe that throws here replaces
# the real error with its own.
class Btn:
    def __init__(self, n=1, enabled=True, boom=False):
        self.n, self.enabled, self.boom = n, enabled, boom

    def count(self):
        if self.boom:
            raise RuntimeError("detached")
        return self.n

    def is_enabled(self):
        return self.enabled


res["state_enabled"] = A._button_state(Btn(enabled=True)) == "enabled"
res["state_disabled"] = A._button_state(Btn(enabled=False)) == "disabled"
res["state_gone"] = "gone" in A._button_state(Btn(n=0))
res["state_none"] = "gone" in A._button_state(None)
res["state_survives_a_dead_handle"] = A._button_state(Btn(boom=True)) == "unreadable"
# Four distinct answers: a word that collapsed two of them would be a reading
# that cannot disagree with itself.
res["states_are_distinct"] = len({
    A._button_state(Btn(enabled=True)),
    A._button_state(Btn(enabled=False)),
    A._button_state(Btn(n=0)),
    A._button_state(Btn(boom=True)),
}) == 4


# ── 2026-12-20 16:15 ─────────────────────────────────────────────────────
# Did the page put anything on the network for this Send? Measured by hand on
# the 15:42 / 15:58 / 16:15 dumps: all three tagged `noturn` carried the
# PREVIOUS round's response, so the Send produced no request at all. Zero and
# non-zero point at opposite halves of the system, so the reading has to be
# able to come out either way — and has to stay silent when it was never
# armed (a send that died before the click has no snapshot to compare).
res["wire_silent_without_snapshot"] = A._wire_suffix({"n": 7}, None) == ""
zero = A._wire_suffix({"n": 7}, 7)
res["wire_zero_speaks"] = "NOTHING" in zero
res["wire_zero_rules_out_the_far_side"] = (
    "not the model" in zero and "save" in zero)
some = A._wire_suffix({"n": 9}, 7)
res["wire_nonzero_counts"] = "2 request" in some
# The two answers must be distinguishable: a sentence covering both would be
# the convenient zero wearing a different coat.
res["wire_answers_are_distinct"] = zero != some

print(json.dumps(res))
