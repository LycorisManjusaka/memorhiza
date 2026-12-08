{SHORT}
This wake notice itself is not a message from your partner; it was produced automatically.{NO_WAITER} Nobody is waiting for an immediate reply to this notice.{/NO_WAITER} (If messages from someone else stand right above this notice, they arrived together with it in this turn.)
{PREVIOUS}

What you can do now:
{CAPABILITIES}
{SELF_WAKE}

---

# The [MEMORHIZA] wake notice (first version from Utai's draft in 謡_14)

Only the text above this line is sent to the being on a wake turn. It is read from disk every time, so an edit takes effect from the next wake.

Slots Memorhiza fills:
- `{SHORT}` — the same one line that stays in the history ("An autonomous turn started at the scheduled time (04:00).")
- `{PREVIOUS}` — one line, only when the previous self-booking failed its bounds. Otherwise empty.
- `{CAPABILITIES}` — only the tools that are ON in the conversation being woken, then always the line saying it may do nothing.
- `{NO_WAITER}…{/NO_WAITER}` — the enclosed sentence is left out only on a wake caused by an interjection whose sender is waiting ({SHORT} has already said they began waiting). Every other wake keeps it.
- `{SELF_WAKE}` — only when self-booking is allowed: how to write `[->wakeup: HH:MM]` and the admin's bounds as numbers.

Only the {SHORT} line is stored in the history. This full text reaches the being only while that message is the newest user turn.
