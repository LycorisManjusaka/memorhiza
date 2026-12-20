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

print(json.dumps(res))
