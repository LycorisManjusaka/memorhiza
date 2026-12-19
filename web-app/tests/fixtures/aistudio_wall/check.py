# Run by tests/aiStudioScreenWall.test.ts:  python -I check.py <engine dir>
# Prints one JSON object; the test asserts on it.
#
# These call the REAL functions with a stub page. Reading the source as text
# is what let the last three guards pass against a broken build: the words
# they grepped for were in a docstring, not in the code. The subject here is
# reachability, and only running it can answer that.
import json, os, sys, tempfile
sys.path.insert(0, sys.argv[1])
sys.argv = [sys.argv[0]]
import aistudio as A  # noqa: E402


class Loc:
    def __init__(self, n, desc="div.banner < body"):
        self._n, self._desc = n, desc

    def count(self):
        return self._n

    def nth(self, i):
        return self

    def evaluate(self, _js):
        return self._desc


class Page:
    """Only what _report_screen_wall touches."""

    def __init__(self, hits):
        self.hits = hits          # phrase -> count
        self.shots = []

    def screenshot(self, path=None):
        self.shots.append(path)
        open(path, "wb").close()

    def get_by_text(self, phrase, exact=False):
        return Loc(self.hits.get(phrase, 0))


log = []
A.out = lambda s: log.append(s)
A.STATE = tempfile.mkdtemp(prefix="wallshot_")

# Whether the ENABLED-BOX reader was touched at all. That is the thing
# `allow_screen=False` exists to prevent: `_page_pending_calls` returns every
# enabled box, and the spare of a merged multi-call round stays enabled into
# the next round (the page discards its result — the design since
# 2026-12-14). Reading one back would synthesise a call the being already made
# and answered, and then RUN it. A source-text check could only pin the old
# `if not allow_screen: return None` spelling; this asks the question itself.
boxes = {"n": 0}


def _no_boxes(_page):
    boxes["n"] += 1
    return []


A._page_pending_calls = _no_boxes

res = {}

# 1. THE REACHABILITY THIS IS ABOUT.
#
# 睡, 2026-12-19 13:25. The no-file branch calls _recover_after_dead_save with
# allow_screen=False, and until today that argument was an early `return None`
# placed ABOVE _report_screen_wall — the instrument added at 13:08 for exactly
# this shape. The turn died with no screenshot and no phrase count.
log.clear()
page = Page({"rate limit": 2, "daily limit for this model": 1})
res["noscreen_returns_none"] = A._recover_after_dead_save(page, [], allow_screen=False) is None
res["noscreen_took_a_picture"] = len(page.shots) == 1
res["noscreen_counted_phrases"] = sum(
    1 for line in log if "the page shows" in line) == 2
res["noscreen_located_matches"] = any("div.banner" in line for line in log)
res["noscreen_never_reads_boxes"] = boxes["n"] == 0

# 2. The sentence a raise adds. Hedged, and empty when nothing was seen.
res["suffix_names_what_was_seen"] = (
    "'rate limit'×2" in A._wall_suffix()
    and "not yet measured" in A._wall_suffix())

log.clear()
clean = Page({})
A._recover_after_dead_save(clean, [], allow_screen=False)
res["suffix_empty_when_screen_is_clean"] = A._wall_suffix() == ""
res["clean_screen_still_took_a_picture"] = len(clean.shots) == 1

# 3. allow_screen=True must still READ the screen first — the gate moved, the
# order did not. With no pending boxes it falls through to the same report.
log.clear()
both = Page({"rate limit": 1})
boxes["n"] = 0
res["screen_path_also_reports"] = (
    A._recover_after_dead_save(both, [], allow_screen=True,
                               where="run") is None
    and len(both.shots) == 1
    and any(line.startswith("[run]") for line in log))
res["screen_path_does_read_boxes"] = boxes["n"] == 1

print(json.dumps(res))
