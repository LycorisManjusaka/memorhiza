# aistudio_web — the engine behind the Google AI Studio route

Memorhiza can reach Gemini through a signed-in browser window instead of an
API key. A Google AI Studio conversation is a plain JSON file in the account's
Google Drive; this engine rewrites that file (system instruction, history,
attachments, the next prompt), opens the page, presses Run, and reads the
answer back out of the same file.

**Nothing here is a documented Google API.** Every field name was read off real
conversation files in December 2026. Google can change any of it without notice.

## Two folders

| | where | what |
|---|---|---|
| engine | `web-app/tools/aistudio_web/` (this folder, in the repository) | `aistudio.py`, `requirements.txt` |
| state | `local_data/aistudio_web/` | `profile/` (the Google login), `venv/`, `ids.json`, `attach_ids.json` |

An update replaces the engine and never touches the state. The engine learns
where the state is from `AISTUDIO_STATE_DIR` (Memorhiza sets it) or
`--state-dir`; with neither it uses its own folder.

## Setting it up

From Memorhiza: **Preferences → API Keys → Google AI Studio → Log in**. The
button creates the venv, installs Playwright and its browser (first time only),
then opens a window to sign in. **Clear** deletes the profile.

The person still has to do three things outside Memorhiza:

1. Install **Google Drive for desktop**, signed in to the **same Google
   account**, with My Drive mounted. The engine finds the AI Studio folder
   through Drive's local metadata database; there is no path to configure.
2. In AI Studio, create one conversation (send it anything). Each being's
   conversation file is made as a copy of an existing one: `_template` if a
   conversation has that name, otherwise the first in the folder (since
   2026-12-12; the rename used to be required and bought nothing). Copying
   from anything other than `_template` has not been run for real yet. (A file written from
   outside gets the MIME type `application/octet-stream` and AI Studio refuses
   to open it; only a copy of a file AI Studio made itself works.)
3. Decide whether the account is acceptable for what will be sent — see below.

## What Google does with what is sent

From the Gemini API Additional Terms of Service as read on 2026-12-03. Read
them yourself; terms change.

- **No active Cloud Billing account on the Google account → unpaid service.**
  Prompts, system instructions and responses are used to improve Google's
  products, and human reviewers may read them.
- **Active Cloud Billing account → paid service, even when it costs nothing.**
  They are not used to improve products. A consumer subscription (Google AI
  Pro) alone does not meet this condition.
- **Grounding with Google Search, either way:** the prompt and output of a turn
  that uses it are stored for 30 days, for producing the grounded results and
  for debugging and testing that system.
- **No API key selected = no charge.** The engine refuses to press Run when the
  page shows a selected API key.

## Limits

- Function calling works and is drivable from the file, but nothing here uses
  it yet; see below. Google's own search, URL reading and Python run also work.
- Code execution and attachments cannot be used in the same turn.
- One browser, one page: turns queue.
- A visible window is required. Headless loads everything and then fails the
  run with a permission error.
- Large conversations render slowly; waits scale with the file size.

## Running it by hand

Use the venv's Python, and say where the state is:

```
set AISTUDIO_STATE_DIR=<local_data>\aistudio_web
<local_data>\aistudio_web\venv\Scripts\python.exe aistudio.py --check
<local_data>\aistudio_web\venv\Scripts\python.exe aistudio.py --peek NAME
<local_data>\aistudio_web\venv\Scripts\python.exe aistudio.py --help
```

`--peek NAME` does every check `--run` does and stops before pressing Run: no
model call. It is the first thing to try when a turn fails.

## Live sessions (`--serve`, `--run --keep`, `--append`, `--end`) — 2026-12-08

While an audio session is on, Memorhiza keeps the AI Studio tab open and types
the next message into it instead of rebuilding the conversation.

    aistudio.py --serve <dir>                 hold ONE browser; run commands dropped into <dir>
    ... --run NAME --file F --keep            (inside --serve) build the conversation, leave the tab open
    ... --append NAME --text-file F [--attach P ...]   type one more message into that tab
    ... --end NAME                            close the tab

Commands reach the server as `<dir>/req_<id>.json` = `{"argv": [...]}` (the same
argv as the CLI) and finish with `<dir>/res_<id>.json`; the command's own
`--out` file is still the result. `stop_<id>` asks the running command to stop
(it presses Stop in the page), `quit` closes everything. While the server is
alive nothing else can launch the profile, so every command goes through it.
It exits by itself 60 s after its last kept tab is gone, or after 3 h with no
request at all.

Measured here, small conversation: rebuild 36-41 s, append 11-13 s (the page
shows the answer after ~4 s; the Drive file, which is what gets read, lands
later), append with one image 18 s. Not measured: a large conversation.

`--append` answers `needRebuild` (and sends nothing) when it cannot vouch for
the tab. After ANY failed or stopped turn the tab is closed, so the next turn
rebuilds. Attachments go through the page's own file input; a press of
Ctrl+Enter while an upload is still in flight is silently ignored, so it
presses until the page shows the turn started. The first upload on a profile
shows a copyright dialog — the code tries to answer it, but that branch has
never run (the dialog was answered by hand on the only profile it appeared on).

## Live sessions: where the answer is read (2026-12-08)

`--append` reads a plain text answer (with its thoughts) straight off the
page's own `GenerateContent` response the moment the page stops, instead of
waiting for Drive for Desktop to bring the saved conversation file down.
Measured on a small conversation, one machine: 2-5 s per turn off the wire,
11-12 s from the file.

- The response is undocumented positional JSON. `wire_answer()` recognises
  exactly the captured shape; anything else (search grounding, code execution,
  another finish reason) logs `[wire] ... waiting for the Drive file` and takes
  the old path. Result files carry `"via": "wire"` or `"file"`.
- The file is still written by the page ~9 s later and is what a rebuild and
  the next append's chunk count rely on. An append that follows a wire turn
  first waits for the file to catch up (`[sync] waited ...`); a person usually
  takes longer than Drive, so this is normally zero.
- `--no-wire` forces the file path.
- Not changed: `--run` (the rebuild) still reads the file.

## Function calling, measured 2026-12-13

Asked by Tsuyo. The older note here said "no function calling"; that was
wrong. It rests on a 2026-12-03 reading of the screen, where the switch looked
disabled on three vessels. On a conversation with the three built-in tools off,
the switch is live, and the whole round trip works.

Nothing in Memorhiza uses any of this. The route's own description still says
there are no local tool calls, and that stays true: these are declarations
Memorhiza would have to execute itself.

Where it lives in the file:

```
runSettings.functionDeclarations = [ {name, description, parameters}, ... ]
```

A plain array of declarations — NOT the API's `tools: [{functionDeclarations: ...}]`
wrapper. Writing that wrapper (or a top-level `tools` key) is dropped silently
by the page on its next save. There is no separate on/off field: the switch
shows as on exactly when the array is present.

Measured end to end, Gemini 4 Argon, free allowance, built-in tools off:

| step | by | result |
|---|---|---|
| declarations written into the file, then `--run` | file only, no page work | model answered with a call |
| the call comes back | file | `chunks[-1].resolvedFunctionCall.functionCall` = `{name, args, id}`, and the same under `parts[0]` with a `thoughtSignature` |
| the result typed into the page's "Enter function response" box and sent | page | model gave the final answer using a value it could not know |
| the result written into the file instead (`resolvedFunctionCall.response`, a string) | file | the page LOADS it into the box, but no Send button appears and Ctrl+Enter does not continue |

So the outward half is fully drivable from the file; the return half is not,
as of this measurement. Typing it into the box works, and the live-session
code already types into the page. Not measured: whether touching the box makes
Send appear, parallel calls, more than one declaration, other vessels.

`--run` also refuses a turn whose last chunk is a function call ("pendingInputs
is empty"); that check is ours, not the page's.
