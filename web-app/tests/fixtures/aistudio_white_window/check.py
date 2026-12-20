# Run by tests/aiStudioWhiteWindow.test.ts:  python -I check.py <engine dir>
# Prints one JSON object; the test asserts on it.
#
# Two readings that were each delivered to exactly one reader, or delivered
# wrong, on 2026-12-20:
#
#   1. The white window. Diagnosed 12-19, written into server.log with the
#      note "say it where they already look", and 26 hours later つよ asked
#      the identical question again. server.log is where the person DIAGNOSING
#      looks. The person who hits it reads the amber notice.
#
#   2. `_button_state`. It reported "gone from the page" while row 52 of the
#      same notice read `'送信' aria=None en=False`. The handle was scoped to
#      one card, the card re-rendered, and the control sat there disabled the
#      whole time. "Gone" and "disabled" point at opposite defects.
import json, sys

sys.path.insert(0, sys.argv[1])
sys.argv = [sys.argv[0]]
import aistudio as A  # noqa: E402


class Btn:
    """Only what _button_state touches."""

    def __init__(self, n=1, enabled=True, boom=False):
        self.n, self.enabled, self.boom = n, enabled, boom

    def count(self):
        if self.boom:
            raise RuntimeError("detached")
        return self.n

    def is_enabled(self):
        return self.enabled


res = {}

# --- the white window -------------------------------------------------------
# Not in serve mode at all: --run closes the whole browser, so nothing is left
# on screen to explain. Claiming a blank window there would be a false signpost.
A._SERVE = None
res["single_run_is_silent"] = A._white_window_blank() is False

# serve with another conversation still open: nothing turns white.
A._SERVE = {"pages": {"謡": object()}}
res["other_tab_open_is_silent"] = A._white_window_blank() is False

# serve with the last tab closed: this is the window つよ photographed twice.
A._SERVE = {"pages": {}}
res["last_tab_closed_speaks"] = A._white_window_blank() is True
A._SERVE = None

# --- the clicked control ----------------------------------------------------
rows = [
    {"text": "送信", "aria": None, "enabled": False},
    {"text": "Run Ctrl keyboard_return", "aria": None, "enabled": False},
]

# The 15:58 shape: handle detached, page still shows the control, disabled.
state = A._button_state(Btn(n=0), seen=rows, name="送信")
res["detached_but_present_is_not_gone"] = "gone from the page" not in state
res["detached_but_present_says_disabled"] = "disabled" in state

# Genuinely absent: no row carries the name, so "gone" is the honest word.
res["truly_absent_is_gone"] = (
    A._button_state(Btn(n=0), seen=rows, name="Send") == "gone from the page"
)

# With no rows to cross-check against, it must not invent presence.
res["no_rows_is_gone"] = (
    A._button_state(Btn(n=0), seen=None, name="送信") == "gone from the page"
)

# A live handle still answers the cheap question directly.
res["live_enabled"] = A._button_state(Btn(n=1, enabled=True), seen=rows, name="送信") == "enabled"
res["live_disabled"] = A._button_state(Btn(n=1, enabled=False), seen=rows, name="送信") == "disabled"

# A probe that throws here would replace the real error with its own.
res["raising_handle_is_unreadable"] = (
    A._button_state(Btn(boom=True), seen=rows, name="送信") == "unreadable"
)

print(json.dumps(res))
