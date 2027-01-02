# -*- coding: utf-8 -*-
"""
aistudio_web — drive a Google AI Studio conversation from outside the browser.

The conversation lives as a plain JSON file in Google Drive. We edit that file
(system instruction, tool switches, the next prompt), then open the page and
press Run, then read the model's answer back out of the same file.

Nothing here is a documented Google API. Every field name below was read off a
real conversation file on 2026-12-03. Google can change any of it without notice.

See README.md. Run `aistudio.py --help` with the venv python for the full argument list.
"""
from contextlib import contextmanager
import argparse
import glob
import hashlib
import json
import os
import re
import shutil
import sqlite3
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))


def _state_dir():
    """Where everything that belongs to ONE install lives: the browser profile
    (a Google login), the venv, and the two Drive-id caches.

    Split from the engine on 2026-12-05. Until then this file, its venv and the
    signed-in profile shared one folder in local_data, so every fix to the
    engine had to be copied by hand to each house, around the profile. Now the
    engine ships inside Memorhiza (web-app/tools/aistudio_web, updated by
    UPDATE.bat like any other source file) and the state stays in
    local_data/aistudio_web, which an update never touches.

    --state-dir > AISTUDIO_STATE_DIR > the engine's own folder. The last one
    keeps a hand-run copy working exactly as before. Read off argv, not
    argparse, because PROFILE below is a module constant and other scripts
    import this file.
    """
    for i, a in enumerate(sys.argv):
        if a == "--state-dir" and i + 1 < len(sys.argv):
            return os.path.abspath(sys.argv[i + 1])
        if a.startswith("--state-dir="):
            return os.path.abspath(a.split("=", 1)[1])
    env = os.environ.get("AISTUDIO_STATE_DIR")
    return os.path.abspath(env) if env else HERE


STATE = _state_dir()
PROFILE = os.path.join(STATE, "profile")
BASE = "https://aistudio.google.com"

# The MIME type AI Studio stamps on its own conversation files. A file we write
# ourselves gets application/octet-stream, and the library will not open it
# (verified 2026-12-03: /prompts/<id> silently redirects to /library).
PROMPT_MIME = "application/vnd.google-makersuite.prompt"

# The empty conversation every new being's file is copied from. It has to be a
# file AI Studio made itself (see cmd_clone): that is the only kind the library
# will open, and the only kind "Make a copy" works on.
TEMPLATE_NAME = "_template"

# Tool switches, as they are named inside runSettings.
TOOL_KEYS = {
    "code": "enableCodeExecution",
    "search": "enableSearchAsATool",
    "url": "enableBrowseAsATool",
}
THINKING = {"off": "THINKING_OFF", "low": "THINKING_LOW",
            "medium": "THINKING_MEDIUM", "high": "THINKING_HIGH"}


# Japanese file names are everywhere here, and Python's stdout defaults to the
# system ANSI codepage on Windows (cp932), which mangles them. Force UTF-8.
for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def out(*a):
    # Inside --serve the caller is another process reading a result file, so
    # the lines go there as well as to the server's own log.
    sv = globals().get("_SERVE")
    if sv is not None and sv.get("log") is not None:
        sv["log"].append(" ".join(str(x) for x in a))
    try:
        print(*a, flush=True)
    except Exception:
        pass


# ── Drive: files on disk, and their cloud IDs ────────────────────────────────

MYDRIVE_NAMES = ("マイドライブ", "My Drive")


def autodetect_drive_dir():
    """Find the AI Studio folder without anyone typing a path. 0.030s measured.

    Three steps, each cheap:
      1. the account metadata DB knows every file whose MIME type is
         `application/vnd.google-makersuite.prompt` — that MIME is what makes a
         file an AI Studio conversation at all (a file we write ourselves gets
         `application/octet-stream` and the library refuses to open it).
      2. the mount point is NOT in root_preference_sqlite.db (the `roots` table
         is empty on a streaming mount, verified), so walk drive letters and
         look for a folder named My Drive. Nothing is read off the cloud here.
      3. one level under My Drive, the folder that CONTAINS one of those names
         is the folder. Matching on names, not on a guessed folder name, means
         a renamed or numbered folder ("Google AI Studio (1)") still resolves.

    Returns a path, or None. Never raises: this is a convenience, and every
    caller still honours --drive and AISTUDIO_DRIVE_DIR above it.
    """
    try:
        names = set()
        for db in sorted(glob.glob(os.path.join(
                os.environ.get("LOCALAPPDATA", ""), "Google", "DriveFS",
                "*", "metadata_sqlite_db"))):
            try:
                con = open_metadata_db(db)
            except sqlite3.Error:
                continue
            try:
                for (t,) in con.execute(
                        "SELECT local_title FROM items "
                        "WHERE mime_type = ? AND trashed = 0", (PROMPT_MIME,)):
                    if t:
                        names.add(t)
            except sqlite3.Error:
                pass
            finally:
                con.close()
        if not names:
            return None
        for letter in "ABCDEFGHIJKLMNOPQRSTUVWXYZ":
            root = letter + ":\\"
            if not os.path.isdir(root):
                continue
            try:
                entries = os.listdir(root)
            except OSError:
                continue
            for m in MYDRIVE_NAMES:
                if m not in entries:
                    continue
                mount = os.path.join(root, m)
                try:
                    tops = os.listdir(mount)
                except OSError:
                    continue
                for d in tops:
                    p = os.path.join(mount, d)
                    if not os.path.isdir(p):
                        continue
                    try:
                        inner = set(os.listdir(p))
                    except OSError:
                        continue
                    if names & inner:
                        return p
    except Exception:
        return None
    return None


def drive_dir(args):
    """--drive  >  AISTUDIO_DRIVE_DIR  >  autodetect.  There is no fourth step.

    There used to be one: a hardcoded path naming the machine this was written
    on. It was machine-specific twice over (the drive letter, and a "(1)" that
    Drive for Desktop hands out per machine by sync order), so anywhere else it
    was a signpost to a folder that did not exist. Removed 2026-12-05 when this
    file moved into the repository. When nothing is found this returns "" —
    every caller already tests os.path.isdir() and reports the folder missing.
    """
    d = getattr(args, "drive", None) or os.environ.get("AISTUDIO_DRIVE_DIR")
    if d:
        return d
    found = autodetect_drive_dir()
    if found:
        return found
    # Autodetect came up empty. Say what it looks for, so the reader fixes
    # the real thing instead of guessing at a path.
    out("[!] could not find the AI Studio folder. It is located through Drive "
        "for Desktop: signed in to the same Google account, My Drive mounted, "
        "and at least one AI Studio conversation saved there.")
    out("    Or pass --drive / set AISTUDIO_DRIVE_DIR.")
    return ""


def convo_path(args, name):
    """Resolve a conversation by exact name, else by unique case-insensitive prefix."""
    d = drive_dir(args)
    if not os.path.isdir(d):
        raise SystemExit(f"[x] Drive folder not found: {d}\n"
                         f"    Pass --drive, or set AISTUDIO_DRIVE_DIR.")
    p = os.path.join(d, name)
    if os.path.isfile(p):
        return p
    low = name.lower()
    hits = [f for f in os.listdir(d)
            if os.path.isfile(os.path.join(d, f)) and f.lower().startswith(low)]
    if len(hits) == 1:
        return os.path.join(d, hits[0])
    if not hits:
        raise SystemExit(f"[x] no conversation named {name!r} in {d}")
    raise SystemExit(f"[x] {name!r} is ambiguous: {', '.join(hits)}")


def open_metadata_db(db):
    """Read-only connection to Drive's metadata DB — WITHOUT `immutable=1`.

    ⚠ MEASURED 2026-12-03, and it had already cost two wrong conclusions.
    The DB runs in WAL mode (a 6.7 MB `-wal` sat next to a 59 MB db), and
    `immutable=1` tells SQLite the file cannot change, so it skips the WAL
    entirely. Everything written in the last checkpoint window is invisible:

        mode=ro&immutable=1 -> 50855 rows, the file just uploaded: NOT FOUND
        mode=ro             -> 50856 rows, the same file: 1qgvh5iGSni6S8...

    So "Drive has not given it an id yet" was my own instrument: the id was
    already there. The same blindness is what I wrote down yesterday as "the
    metadata DB lags the disk by minutes". The lag is real for a rename (two
    independent sightings), but anything measured with that flag has to be
    re-measured before it is believed.

    `immutable=1` stays as a fallback: a read-only WAL connection needs to
    create a lock in the `-shm` file, which fails on a truly read-only volume.
    A stale answer beats no answer there, and the size fallback in cloud_ids
    still catches what it misses.
    """
    try:
        con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
        con.execute("select count(*) from items limit 1").fetchone()
        return con
    except sqlite3.Error:
        return sqlite3.connect(f"file:{db}?mode=ro&immutable=1", uri=True)


def metadata_db(warn=True):
    """Find the Drive-for-Desktop metadata DB. One per signed-in account.

    With two accounts signed in there are two DBs and sorted()[0] picks by
    numeric account id — which is not "the one you meant", it is arbitrary. The
    id would then be looked up in the wrong account's Drive and come back empty
    or, worse, as a same-named file belonging to someone else. So say so out
    loud instead of answering quietly: a wrong attachment id is exactly the
    class of error nobody re-checks.
    """
    pat = os.path.join(os.environ.get("LOCALAPPDATA", ""),
                       "Google", "DriveFS", "*", "metadata_sqlite_db")
    hits = sorted(glob.glob(pat))
    if warn and len(hits) > 1:
        out(f"[!] {len(hits)} Google accounts are signed into Drive for Desktop.")
        out(f"    Using {os.path.basename(os.path.dirname(hits[0]))}; attachment IDs")
        out("    from the other account will NOT resolve. Sign the other one out,")
        out("    or look the ID up by hand.")
    return hits[0] if hits else None


def _folder_children(con, folder_name):
    """Rows for the files that actually live in the AI Studio folder.

    Looking an id up by name ALONE is wrong, and quietly so. Measured
    2026-12-03: this Drive holds 112 items named 先輩 — every one of them a
    folder belonging to somewhere else — so `WHERE local_title = ? LIMIT 1`
    answered with an arbitrary stranger's id. It was handing out signposts
    that pointed at the wrong place, for the mp3 and the .md too; the one
    attachment I happened to spot-check (Image 20.jpg) agreed by luck.
    One matching sample does not verify a lookup.

    `stable_parents` gives the real containment, so scope every lookup to the
    children of the folder. Returns [] when the folder cannot be identified —
    callers then fall back to no ids, which is the honest answer.
    """
    try:
        rows = con.execute(
            "SELECT stable_id FROM items WHERE is_folder = 1 AND local_title = ?",
            (folder_name,)).fetchall()
    except sqlite3.Error:
        return []
    best = []
    for (sid,) in rows:
        try:
            kids = con.execute(
                "SELECT i.local_title, i.id, i.mime_type, i.file_size "
                "FROM stable_parents p JOIN items i ON i.stable_id = p.item_stable_id "
                "WHERE p.parent_stable_id = ? AND i.trashed = 0", (sid,)).fetchall()
        except sqlite3.Error:
            continue
        # Two folders can share the name ("Google AI Studio" and the numbered
        # copy); the one holding conversations is the one we mean.
        if any(k[2] == PROMPT_MIME for k in kids) or (kids and not best):
            if any(k[2] == PROMPT_MIME for k in kids):
                return kids
            best = kids
    return best


# Only name creation is exclusive: clone looks for a new file in Drive.
# SQLite drops the reservation even if a worker dies.
@contextmanager
def _drive_writer():
    parent = os.path.dirname(os.path.dirname(STATE))
    root = os.path.dirname(parent) if os.path.basename(parent) == "browsers" else STATE
    con = sqlite3.connect(os.path.join(root, "drive-writer.sqlite"), timeout=300)
    try:
        con.execute("BEGIN IMMEDIATE")
        yield
    finally:
        con.close()


ID_CACHE = os.path.join(STATE, "ids.json")


_STAMP = {}


def cache_stamp():
    """Fingerprint of the Drive account the cached ids belong to.

    Drive for Desktop keeps one metadata DB per signed-in account, inside a
    folder named after that account, so that folder name is the cheapest honest
    fingerprint — and the only thing here that changes when someone signs a
    different Google account in.

    Why it matters: both caches hold Drive FILE IDs, and a file id means nothing
    outside the account that owns it. This whole tool folder gets copied between
    Windows users — トカゲくん did exactly that for パイロット家 on 2026-12-04,
    attach_ids.json and its six ids included. Same account that day, so it
    worked; the moment the accounts are split, a copied cache would hand out
    someone else's file ids, silently, and only for files whose bytes happen to
    match. Same family as the hardcoded drive path above: a value that was true
    where it was written, carried somewhere it is not.

    A cache with NO stamp is dropped too. It cannot be told apart from a copied
    one, and a wrong id beats no id at being hard to notice.
    """
    if "v" not in _STAMP:
        try:
            _STAMP["v"] = os.path.basename(
                os.path.dirname(metadata_db() or "")) or ""
        except Exception:
            _STAMP["v"] = ""
    return _STAMP["v"]


def _stamped_read(path):
    try:
        with open(path, encoding="utf-8") as f:
            v = json.load(f)
        if not isinstance(v, dict):
            return {}
    except Exception:
        return {}
    if str(v.pop("_account", "")) != cache_stamp():
        return {}
    return v


def _stamped_write(path, data):
    try:
        with open(path, "w", encoding="utf-8") as f:
            json.dump({"_account": cache_stamp(), **data}, f,
                      indent=2, ensure_ascii=False)
    except OSError:
        pass


def _id_cache_read():
    return _stamped_read(ID_CACHE)


def id_cache_put(name, fid, mime=PROMPT_MIME):
    """Remember an id we learned from the browser URL.

    Only a bridge, never an authority. The metadata DB is Google's truth but it
    lags: measured 2026-12-03, a file that was already on disk had no DB row
    past 60s, and a rename took minutes to show up. Without this the file we
    just created is unusable for several minutes.

    It is dropped the moment the DB knows the name, so it cannot rot into a
    stale signpost — a hand-set field starts rotting the day it is set, and a
    machine-written one gets believed without question.
    """
    c = _id_cache_read()
    c[name] = {"id": fid, "mime": mime}
    _stamped_write(ID_CACHE, c)


def id_cache_drop(names):
    c = _id_cache_read()
    if not any(n in c for n in names):
        return
    for n in names:
        c.pop(n, None)
    _stamped_write(ID_CACHE, c)


def cloud_ids(names, folder_name=None, drive_path=None):
    """name -> {id, mime}. READ-ONLY. Scoped to one folder, never Drive-wide.

    `items.id` IS the Drive file ID — verified 2026-12-03 against the
    `driveImage.id` written by AI Studio itself for the same attachment.
    (item_properties.value is binary and will not decode as text; we do not
    need it, so we never read it.)

    The metadata DB can lag the disk: renaming a conversation in the browser
    changes the local filename immediately while `local_title` still holds the
    old one (measured 2026-12-03 — the file on disk was 先輩 while the DB said
    東方創作作品の分析と感想, same id, same 9966 bytes). So when the name misses,
    fall back to matching on size, and only when exactly one child matches.
    Ambiguity returns nothing: a blank beats a confident wrong id.
    """
    db = metadata_db()
    if not db:
        return {}
    if drive_path is None:
        drive_path = drive_dir(None)
    if folder_name is None:
        folder_name = os.path.basename(os.path.normpath(drive_path))
    res = {}
    try:
        con = open_metadata_db(db)
    except sqlite3.Error:
        return {}
    try:
        kids = _folder_children(con, folder_name)
        by_name = {k[0]: k for k in kids if k[0]}
        for n in names:
            row = by_name.get(n)
            if row is None:
                continue
            res[n] = {"id": row[1], "mime": row[2], "size": row[3], "by": "name"}
        # size fallback for the names the DB has not caught up with yet
        missing = [n for n in names if n not in res]
        if missing:
            d = drive_path
            claimed = {v["id"] for v in res.values()}
            for n in missing:
                try:
                    sz = os.path.getsize(os.path.join(d, n))
                except OSError:
                    continue
                cand = [k for k in kids if k[3] == sz and k[1] not in claimed]
                if len(cand) == 1:
                    k = cand[0]
                    res[n] = {"id": k[1], "mime": k[2], "size": k[3],
                              "by": "size", "db_name": k[0]}
    finally:
        con.close()
    # the DB has caught up for these; stop carrying our own copy
    id_cache_drop([n for n in names if n in res])
    cache = _id_cache_read()
    for n in names:
        if n in res or n not in cache:
            continue
        c = cache[n]
        if c.get("id"):
            res[n] = {"id": c["id"], "mime": c.get("mime"), "size": None,
                      "by": "cache"}
    return res


# ── the conversation file ────────────────────────────────────────────────────

def load(path):
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def sha256_of(path, _cache={}):
    key = (path, os.path.getmtime(path), os.path.getsize(path))
    hit = _cache.get(key)
    if hit:
        return hit
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for blk in iter(lambda: f.read(1 << 20), b""):
            h.update(blk)
    _cache[key] = h.hexdigest()
    return _cache[key]


# MIME prefix -> the chunk key AI Studio itself writes. All four are id-only
# references, no base64: a 30 MB mp4 is one line in the file (measured
# 2026-12-03 on driveImage / driveVideo / driveAudio / driveDocument).
ATTACH_KINDS = (("image/", "driveImage"), ("video/", "driveVideo"),
                ("audio/", "driveAudio"))


def attach_kind(mime):
    for pre, key in ATTACH_KINDS:
        if (mime or "").startswith(pre):
            return key
    return "driveDocument"


def find_identical(path, drive_path, ids):
    """Already in the folder with the same bytes? Give back that name and id.

    AI Studio uploads a fresh copy every time the same file is attached, so the
    folder collects "name (1)" twins. Measured 2026-12-03: three pairs here,
    sha256-identical, ~38 MB of them. Re-using the existing id costs nothing
    and uploads nothing.

    Size is read off DISK, not from the metadata DB — but NOT for the reason
    first written here. That reason was "items.file_size lags (the DB claimed
    335 KB for a 44 KB file)", and it is FALSE: measured 2026-12-04, the ledger
    recorded a 736 KB write 8.2 s after it landed. The 335 KB came from reading
    a row matched BY NAME out of 97 rows sharing one, the same bug as the 112
    folders called 先輩. The real reason to use the disk is narrower and still
    stands: the ledger reports what Drive has UPLOADED, so a file still being
    pushed legitimately disagrees with the bytes we are about to hash.
    sha256 only runs on
    the same-size candidates, so a 30 MB video is not hashed to rule out a
    document. Content is the load-bearing test; the name is not.
    """
    try:
        sz = os.path.getsize(path)
    except OSError:
        return None, None
    cands = []
    for name in ids:
        q = os.path.join(drive_path, name)
        try:
            if os.path.isfile(q) and os.path.getsize(q) == sz and not os.path.samefile(q, path):
                cands.append(name)
        except OSError:
            continue
    if not cands:
        return None, None
    want = sha256_of(path)
    for name in sorted(cands):
        try:
            if sha256_of(os.path.join(drive_path, name)) == want:
                return name, ids[name].get("id")
        except OSError:
            continue
    return None, None


def save(path, obj):
    """Write it back the way AI Studio writes it: 2-space indent, raw unicode.
    (Measured: AI Studio reads a file written this way. See README §traps.)"""
    txt = json.dumps(obj, indent=2, ensure_ascii=False)
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(txt)
    return len(txt.encode("utf-8"))


def chunks_of(obj):
    return obj.setdefault("chunkedPrompt", {}).setdefault("chunks", [])


def chunk_call_id(c):
    """The provider's id for the function call in this chunk, or None.

    A call sits in TWO places in the same chunk — `resolvedFunctionCall.
    functionCall` and `parts[0].functionCall` — carrying the same id. Either
    one answers; `resolvedFunctionCall` is read first because every chunk this
    tool has ever written or measured has it.
    """
    if not isinstance(c, dict):
        return None
    fc = (c.get("resolvedFunctionCall") or {}).get("functionCall")
    if not isinstance(fc, dict):
        for part in (c.get("parts") or []):
            if isinstance(part, dict) and isinstance(part.get("functionCall"), dict):
                fc = part["functionCall"]
                break
    if not isinstance(fc, dict):
        return None
    cid = fc.get("id")
    return str(cid) if cid else None


def call_ids_of(chunks):
    """Every provider call id present in `chunks`."""
    out_ids = set()
    for c in (chunks or []):
        cid = chunk_call_id(c)
        if cid:
            out_ids.add(cid)
    return out_ids


def fresh_chunks(cs, n_before, before_call_ids=None):
    """What this round added — by POSITION, plus any call the page did not have.

    ⚠ `cs[n_before:]` alone is a window that the page can slide out from under.
    Measured on 先輩's 10:00 round, 2026-12-19: four calls were sent, the page
    recorded a response for one (that is what "one response per Send" means),
    and when it generated the next round it DROPPED the three abandoned call
    chunks and appended five new ones. 67 - 3 + 5 = 69, so the count rose by
    two and `cs[67:]` returned the last TWO of five. The two `web_fetch` calls
    at the head of the round were never handed to Memorhiza, no result was
    built for them, and `--fnreply` then refused the round for a box count of
    4 against 2 results. The envelope had all four the whole time.

    So position is kept (it is the measured, ordinary case and nothing here may
    regress it) and UNION'd with identity: a chunk holding a function call whose
    provider id was not in the envelope before the Send is new, wherever it now
    sits. Identity cannot slide. Order follows `cs`, because the engine pairs
    results to boxes by position.

    The window stays CONTIGUOUS — it moves its left edge back to the first call
    the envelope did not hold, rather than cherry-picking call chunks. A round
    can read `call, text, call`, and gathering only the calls would drop the
    text between them. One boundary ("everything from here on is new") is also
    the thing the rest of this tool already assumes.

    `before_call_ids` empty or None = identity adds nothing, and this is exactly
    `cs[n_before:]`.
    """
    before = before_call_ids or set()
    start = n_before
    if before:
        for i in range(min(n_before, len(cs))):
            cid = chunk_call_id(cs[i])
            if cid and cid not in before:
                start = i
                break
    return cs[start:]


def describe_chunk(c):
    role = c.get("role", "?")
    tok = c.get("tokenCount", "")
    for k in ("driveImage", "driveVideo", "driveAudio", "driveDocument"):
        if k in c:
            return f"{role:5} {k} id={c[k].get('id','?')[:12]}... {tok}t"
    if c.get("isThought"):
        t = (c.get("text") or "").replace("\n", " ")
        return f"{role:5} THOUGHT {tok}t  {t[:60]}"
    if "executableCode" in c:
        return f"{role:5} CODE({c['executableCode'].get('language','?')}) {tok}t"
    if "codeExecutionResult" in c:
        r = c["codeExecutionResult"]
        o = (r.get("output") or "").replace("\n", " ")
        return f"{role:5} CODE-RESULT {r.get('outcome','?')} {o[:40]}"
    if "grounding" in c:
        return f"{role:5} GROUNDING"
    t = (c.get("text") or "").replace("\n", " ")
    fin = c.get("finishReason", "")
    return f"{role:5} text {tok}t {fin}  {t[:60]}"


def pending_set(obj, text):
    cp = obj.setdefault("chunkedPrompt", {})
    cp["pendingInputs"] = [{"text": text, "role": "user"}]


def pending_text(obj):
    p = obj.get("chunkedPrompt", {}).get("pendingInputs") or []
    return p[0].get("text", "") if p else ""


ATTACH_CACHE = os.path.join(STATE, "attach_ids.json")


def _attach_cache_read():
    return _stamped_read(ATTACH_CACHE)


def _attach_cache_put(sha, name, fid, mime, size):
    c = _attach_cache_read()
    c[sha] = {"name": name, "id": fid, "mime": mime, "size": size}
    _stamped_write(ATTACH_CACHE, c)


def _attach_cache_get(sha, drive_path):
    """A remembered id, only if the file it names is still there and the same
    size. Content is the load-bearing test everywhere else in this file, so the
    cache is keyed on the SOURCE sha256 and the destination is re-checked;
    anything that does not line up returns nothing rather than a confident
    wrong id (same rule as cloud_ids' size fallback)."""
    hit = _attach_cache_read().get(sha)
    if not isinstance(hit, dict) or not hit.get("id") or not hit.get("name"):
        return None
    q = os.path.join(drive_path, hit["name"])
    try:
        if os.path.getsize(q) != hit.get("size"):
            return None
    except OSError:
        return None
    return hit


def resolve_attachment(args, raw, wait=90, sha=None):
    """path -> ({id, mime}, how). Re-uses identical bytes; uploads only if new.

    Four ways a path resolves, cheapest first:
      0. this sha256 was resolved before          -> cached id, nothing read
      1. it already lives in the folder           -> use its id
      2. an existing file has identical sha256    -> use THAT id, upload nothing
      3. otherwise copy it in and wait for Drive to hand back an id

    Step 0 exists because Memorhiza rebuilds the whole conversation every turn,
    so EVERY past attachment is offered again on every turn. Without it a
    conversation with 60 attachments would hash tens of MB per turn to discover
    what it already knew. `sha` may be supplied by the caller when it has the
    bytes anyway (the chat route does), which skips reading the file at all.
    """
    d = drive_dir(args)
    src = os.path.abspath(raw)
    if sha:
        cached = _attach_cache_get(sha, d)
        if cached:
            return cached, "cached id"
    if not os.path.isfile(src):
        raise SystemExit(f"[x] not a file: {raw}")
    sha = sha or sha256_of(src)
    names = sorted(f for f in os.listdir(d) if os.path.isfile(os.path.join(d, f)))
    ids = cloud_ids(names, drive_path=d)
    base = os.path.basename(src)
    hit, how = None, ""
    if os.path.dirname(src).lower() == os.path.abspath(d).lower() and base in ids:
        hit, how = ids[base], "in folder"
    else:
        twin, tid = find_identical(src, d, ids)
        if tid:
            hit, how = ids[twin], f"re-used {twin!r} (same sha256)"
            base = twin
    if hit is None:
        with _drive_writer():
            dst = os.path.join(d, base)
            stem, ext = os.path.splitext(base)
            suffix = 0
            while os.path.exists(dst):
                suffix += 1
                base = f"{stem}_{sha[:8]}_{suffix}{ext}"
                dst = os.path.join(d, base)
            shutil.copy2(src, dst)
        out(f"[attach] uploaded {base} ({os.path.getsize(dst)} bytes), waiting for an id")
        deadline = time.time() + wait
        while time.time() < deadline:
            # One attachment can sit here for the whole `wait`, so the stop has
            # to be heard inside this loop too, not only between files. The copy
            # above STAYS in the folder: Drive may be halfway through syncing it,
            # and the sha cache will re-use it on the next run rather than
            # uploading the same bytes twice.
            if _stop_asked():
                raise _Stopped()
            got = cloud_ids([base], drive_path=d).get(base)
            if got and got.get("id") and not str(got["id"]).startswith("local-"):
                hit, how = got, "uploaded"
                break
            time.sleep(3)
        if hit is None:
            raise SystemExit(
                f"[x] {base} is in the folder but Drive has not given it an id "
                f"within {wait}s. The file is there; re-run --attach with it "
                f"once it syncs.")
    try:
        _attach_cache_put(sha, base, hit["id"], hit.get("mime"),
                          os.path.getsize(os.path.join(d, base)))
    except OSError:
        pass
    return hit, how


def attach_chunk(hit, mime_hint=None):
    """Shape copied verbatim from a conversation AI Studio wrote itself
    (measured 2026-12-03): {createTime, driveXxx:{id}, role:"user", tokenCount}.
    tokenCount stays 0 — Google fills it in; a user chunk we wrote with 0 came
    back carrying 955."""
    key = attach_kind(hit.get("mime") or mime_hint)
    return key, {
        "createTime": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime()),
        key: {"id": hit["id"]},
        "role": "user",
        "tokenCount": 0,
    }


def attach_files(args, obj, paths, wait=90):
    """Append one attachment chunk per path, at the END of the chunks."""
    added = 0
    for raw in paths:
        hit, how = resolve_attachment(args, raw, wait)
        key, chunk = attach_chunk(hit)
        chunks_of(obj).append(chunk)
        out(f"[attach] {key} id={hit['id']}  {how}")
        added += 1
    return added


# The key Memorhiza's chat route writes where an attachment chunk has to end up
# (lib/aiStudioBridge.ts keeps the same constant). It carries {path, mimeType,
# name, sha256} and MUST NOT survive into the saved file: a chunk with neither
# text nor a driveXxx reference is an empty part, and an empty part is a 400
# from this wire family.
PLACEHOLDER = "memorhizaAttach"


def resolve_placeholders(args, obj, wait=90):
    """Rewrite every placeholder chunk in place into a real attachment.

    In PLACE, not appended: an attachment belongs to the message it was sent
    with, and the route interleaves them through the history. Appending would
    pile every past attachment at the end of the conversation, in front of the
    current prompt, which is a different conversation than the one that happened.

    A placeholder that cannot be resolved becomes a plain text chunk naming the
    file and the reason. Dropping it silently would read, to whoever is in the
    conversation, as "the file arrived and said nothing" — and leaving the
    placeholder would send an empty part.
    """
    cs = chunks_of(obj)
    done, failed = 0, []
    # Counted before the loop so the caller's row can say "0/27" the moment the
    # stage begins. Measured 2026-12-16: writing the bytes to disk costs ~1 ms
    # per file, so everything a person waits for happens in THIS loop — one file
    # can sit in resolve_attachment for up to `wait` seconds waiting on Drive.
    total = sum(1 for c in cs if isinstance(c, dict) and PLACEHOLDER in c)
    if total:
        progress("attach", 0, total)
    for i, c in enumerate(cs):
        if not isinstance(c, dict) or PLACEHOLDER not in c:
            continue
        spec = c.get(PLACEHOLDER) or {}
        name = spec.get("name") or os.path.basename(spec.get("path") or "?")
        # Between attachments, not between chunks: a chunk with no placeholder
        # costs nothing, and this is the loop that can run for minutes.
        if _stop_asked():
            raise _Stopped()
        try:
            hit, how = resolve_attachment(args, spec.get("path") or "",
                                          wait=wait, sha=spec.get("sha256"))
            key, chunk = attach_chunk(hit, spec.get("mimeType"))
            cs[i] = chunk
            out(f"[attach] {key} id={hit['id']}  {name}  {how}")
            done += 1
        except SystemExit as e:
            why = str(e).lstrip("[x] ").strip()
            cs[i] = {"text": f"[Memorhiza: the attachment \"{name}\" could not be "
                             f"given to Google AI Studio — {why}]",
                     "role": "user"}
            out(f"[attach] FAILED {name}: {why}")
            failed.append({"name": name, "error": why})
        # A failure counts as progress: the row would otherwise stall on the
        # number of the last one that worked, which reads as "stuck" when the
        # loop is in fact still going through the other two hundred.
        progress("attach", done + len(failed), total)
    return done, failed


# ── browser ─────────────────────────────────────────────────────────────────

# ── the long-lived mode (--serve) ────────────────────────────────────────────
#
# Set only inside `--serve`. While it is set, browser() hands out TABS of the
# one context the server already holds instead of launching Chromium — a second
# launch on the same profile fails, which is the whole reason every command has
# to go through the server while it is alive.
#
#   pages: envelope name -> the tab kept open for it (a "live session")
#   stop : callable, True once the caller asked this request to stop
_SERVE = None


class _TabCtx:
    """Stands in for the browser context inside --serve: closing it closes the
    one tab this command used (or nothing, for a tab that is being kept)."""

    def __init__(self, real, page, keep):
        self._real, self._page, self._keep = real, page, keep

    def __getattr__(self, k):
        return getattr(self._real, k)

    def close(self):
        if self._keep:
            return
        try:
            self._page.close()
        except Exception:
            pass


def progress(what, done, total):
    """Tell the caller how far a long loop has got. Harmless when nobody listens.

    NOT through out(): inside --serve, out() also appends to the log that goes
    back in res_<id>.json, and a message with 272 attachments would put 272
    lines there for Memorhiza to print to its own console. The line on stdout is
    for the one-shot path (lib/aiStudioRun.ts reads child stdout line by line
    and does NOT keep these); the file is for the server path, where the caller
    is another process already polling this directory every 200 ms.
    """
    try:
        print(f"[progress] {what} {done}/{total}", flush=True)
    except Exception:
        pass
    sv = globals().get("_SERVE")
    getter = sv.get("progress_path") if sv else None
    try:
        p = getter() if getter else None
    except Exception:
        p = None
    if not p:
        return
    try:
        with open(p + ".tmp", "w", encoding="utf-8") as fh:
            json.dump({"what": what, "done": done, "total": total}, fh)
        os.replace(p + ".tmp", p)
    except OSError:
        pass            # a counter is never worth failing a turn for


class _NoStop:
    def stop(self):
        pass


def _stop_asked():
    try:
        return bool(_SERVE and _SERVE["stop"]())
    except Exception:
        return False


class _Stopped(Exception):
    """The caller asked this request to stop, raised from somewhere deep.

    NOT SystemExit, which is what the attachment path already uses to mean "this
    one file could not be given an id" — resolve_placeholders catches that per
    file and carries on with the rest. A stop read as one bad attachment would
    keep uploading the other two hundred.
    """


def _launch_ctx(pw, headless):
    os.makedirs(PROFILE, exist_ok=True)
    return pw.chromium.launch_persistent_context(
        PROFILE, headless=headless, viewport={"width": 1400, "height": 950},
        args=["--disable-blink-features=AutomationControlled"],
    )


def browser(headless=False, keep_for=None):
    """(pw, ctx, page). `keep_for` names the envelope whose tab should survive
    this command; it only means something inside --serve."""
    if _SERVE is not None:
        ctx = _SERVE["ctx"]
        page = None
        if keep_for:
            old = _SERVE["pages"].get(keep_for)
            if old is not None and not old["page"].is_closed():
                page = old["page"]          # same tab, about to be re-navigated
        if page is None:
            # MEASURED 2026-12-13 17:06 (謡's turn, server.log): the browser this
            # server was holding was already gone — every window of it closed —
            # and new_page raised TargetClosedError. There was no way back: the
            # server stayed alive holding a dead context, so EVERY command after
            # that failed the same way until the 60 s idle timer retired it. A
            # person closing the last window is enough to cause it, and that is
            # not a reason to lose the turn. Re-launch into the same profile
            # (its lock is free once the old browser is gone) and keep serving.
            # Kept tabs do not survive a dead browser, so the register is
            # cleared: a live session resumes as a fresh tab, not a stale ref.
            try:
                page = ctx.new_page()
            except Exception:
                try:
                    ctx.close()
                except Exception:
                    pass
                ctx = _launch_ctx(_SERVE.get("pw"), bool(_SERVE.get("headless")))
                _SERVE["ctx"], _SERVE["pages"] = ctx, {}
                out("[serve] the browser was gone — relaunched it")
                page = ctx.pages[0] if ctx.pages else ctx.new_page()
        if keep_for:
            _SERVE["pages"][keep_for] = {"page": page}
        return _NoStop(), _TabCtx(ctx, page, bool(keep_for)), page
    from playwright.sync_api import sync_playwright
    pw = sync_playwright().start()
    ctx = _launch_ctx(pw, headless)
    page = ctx.pages[0] if ctx.pages else ctx.new_page()
    return pw, ctx, page


def no_api_key(page):
    """True when the page shows 'No API key selected' — i.e. this run is free.
    Measured 2026-12-03: that button's innerText is the icon name 'key_off',
    so it has to be found by aria-label, not by text."""
    try:
        return page.locator('button[aria-label="No API key selected"]').count() > 0
    except Exception:
        return False


def run_button(page):
    """The Run button carries NO aria-label (measured 2026-12-03); its text is
    'Run Ctrl keyboard_return' and its class includes ctrl-enter-submits.
    Try several handles so one Google rename doesn't kill the tool."""
    for sel in ('button[aria-label^="Run"]',
                'button.ctrl-enter-submits.ms-button-primary',
                'button.ctrl-enter-submits'):
        try:
            loc = page.locator(sel).first
            if loc.count():
                return loc
        except Exception:
            pass
    try:
        loc = page.get_by_role("button", name="Run", exact=False).first
        if loc.count():
            return loc
    except Exception:
        pass
    return None


def signed_in(page):
    """Returns the account label, or None. The account button carries the address."""
    try:
        btn = page.locator('button[aria-label*="@"]').first
        if btn.count():
            return btn.get_attribute("aria-label")
    except Exception:
        pass
    try:
        btn = page.locator('button[aria-label*="Google"]').first
        if btn.count():
            lab = btn.get_attribute("aria-label") or ""
            return lab if "@" in lab else None
    except Exception:
        pass
    return None


# ---------------------------------------------------------------------------
# The more-actions menu. MEASURED 2026-12-16, after a turn failed with
# "'Make a copy' is not available on this conversation" on a second Google
# account — and then failed the same way on this machine's own account:
#
#   aria-label="Enter a prompt"        1   alive
#   aria-label="No API key selected"   1   alive
#   aria-label="View more actions"     0   GONE
#   aria-label="Save prompt"           0   GONE
#   aria-label="Make a copy"           0   GONE
#
# Two separate things changed, and each breaks a different line:
#
#   1. The trigger's aria-label is translated. On a Japanese-locale account it
#      reads "その他の操作を表示". A literal English aria-label cannot find it.
#   2. Menu items carry NO aria-label at all now — every one measured came back
#      null. Their accessible name is computed from the text, which is
#      "<material icon name>\n<label>", e.g. "content_copy\nMake a copy".
#      Only the label half is translated; the icon name never is.
#
# So pinning the UI language would fix (1) and not (2). The icon name is the
# half no locale touches, which is why the fallbacks below reach for it.
#
# A third thing was wrong even before today: disabled items do NOT set
# aria-disabled (null on all six measured). They set the `disabled` attribute
# and the class mat-mdc-menu-item-disabled. The old check read aria-disabled,
# so a disabled item would have been treated as usable.
#
# The old aria-labels are tried first and kept — they are what the UI had
# until today and may come back. This is a widening, not a replacement.
# ---------------------------------------------------------------------------

def open_more_actions(page, args):
    """Open the conversation's more-actions menu. True if a menu is open.

    Returns False instead of raising: the caller has to be able to tell "the
    menu never opened" from "the item is not in the menu". Before 2026-12-16
    both arrived as the same sentence, which sent a reader looking at the
    conversation when the fault was one line earlier.
    """
    for sel in ('[aria-label="View more actions"]',
                'button:has-text("more_vert")'):
        try:
            loc = page.locator(sel)
            if not loc.count():
                continue
            loc.first.click(timeout=act_limit(args))
        except Exception:
            continue
        page.wait_for_timeout(1500)
        try:
            if page.locator('[role="menuitem"]').count():
                return True
        except Exception:
            pass
    return False


def menu_items(page):
    """[(element, text)] for the open menu, in document order."""
    found = []
    try:
        loc = page.locator('[role="menuitem"]')
        n = loc.count()
    except Exception:
        return found
    for i in range(n):
        el = loc.nth(i)
        try:
            found.append((el, (el.inner_text() or "").strip()))
        except Exception:
            continue
    return found


def menu_item(page, *needles):
    """The first menu item whose text holds any needle, or None.

    Pass the material icon name first: it is the half of the text that no
    locale translates.
    """
    for el, text in menu_items(page):
        if any(n in text for n in needles):
            return el
    return None


def menu_item_disabled(el):
    """Menu items mark themselves disabled with the attribute and the class;
    aria-disabled is null on every one of them (measured 2026-12-16)."""
    try:
        if el.get_attribute("disabled") is not None:
            return True
        return "mat-mdc-menu-item-disabled" in (el.get_attribute("class") or "")
    except Exception:
        return False


def menu_names(page):
    """One line naming what the menu actually held — for the refusal message.

    Without this, a UI change reads as "this conversation cannot be copied",
    and the next person measures the conversation instead of the menu.
    """
    names = [t.replace("\n", " ") for _, t in menu_items(page)]
    return ", ".join(names) if names else "(empty)"


def debug_shot(page, tag):
    """Leave a picture of the page in the state folder. Best effort.

    2026-12-13 and 2026-12-14 each cost an hour to a fault a screenshot
    settled in seconds; log lines alone made both look like a model limit.
    """
    try:
        path = os.path.join(STATE, f"debug_{tag}.png")
        page.screenshot(path=path)
        return path
    except Exception:
        return None


def cmd_login(args):
    pw, ctx, page = browser()
    page.goto(f"{BASE}/prompts/new_chat", wait_until="domcontentloaded")
    out("[login] Sign in to Google in the window, then close it.")
    # A cancelled login creates a profile too. Only opt extra browsers
    # in after observing a Google session. Store no cookie or identifier.
    deadline = time.monotonic() + 900
    marker = os.path.join(PROFILE, ".login-seen")
    if os.path.isfile(marker):
        os.unlink(marker)
    try:
        while not page.is_closed() and time.monotonic() < deadline:
            if any(c["name"] in ("SID", "__Secure-1PSID", "__Secure-3PSID")
                   for c in ctx.cookies([BASE])):
                with open(marker, "w") as f:
                    f.write("1")
                page.wait_for_event("close", timeout=max(1, (deadline - time.monotonic()) * 1000))
                break
            page.wait_for_timeout(400)
    except Exception:
        pass  # window closed
    try:
        ctx.close()
    finally:
        pw.stop()
    out("[ok] window closed. Login (if completed) is kept in profile/")


def cmd_borrow_login(args):
    """Copy this being's own Memorhiza browser profile into the tool's profile.
    Same Windows user only: Chrome encrypts cookies with a per-user key."""
    src = args.borrow_from
    if not src:
        if not args.being:
            raise SystemExit("[x] say whose profile: --being NAME, or --borrow-from PATH")
        # The state folder is local_data/aistudio_web, so beings/ is its sibling.
        src = os.path.join(os.path.dirname(STATE), "beings", args.being, "browser_profile")
    if not os.path.isdir(src):
        raise SystemExit(f"[x] no profile at {src}")
    if os.path.isdir(PROFILE) and not args.force:
        raise SystemExit(f"[x] {PROFILE} already exists. Pass --force to overwrite.")
    if os.path.isdir(PROFILE):
        shutil.rmtree(PROFILE, ignore_errors=True)
    skipped = []

    def ignore(d, names):
        drop = []
        for n in names:
            if n in ("Crashpad", "GrShaderCache", "ShaderCache", "GraphiteDawnCache",
                     "component_crx_cache", "SingletonLock", "SingletonCookie",
                     "SingletonSocket", "lockfile"):
                drop.append(n)
        return drop

    try:
        shutil.copytree(src, PROFILE, ignore=ignore, dirs_exist_ok=True)
    except shutil.Error as e:
        for item in e.args[0]:
            skipped.append(item[0])
    n = sum(len(f) for _, _, f in os.walk(PROFILE))
    out(f"[ok] copied profile from {src}")
    out(f"     files: {n}   skipped (locked): {len(skipped)}")
    if skipped:
        out("     " + ", ".join(os.path.basename(s) for s in skipped[:6]))
    out("     Next: python aistudio.py --check")


def cmd_reset_profile(args):
    if not os.path.isdir(PROFILE):
        out("[ok] no profile to delete.")
        return
    if not args.force:
        ans = input(f"Delete {PROFILE} (= sign out)? type yes: ").strip()
        if ans != "yes":
            out("[ok] nothing deleted.")
            return
    shutil.rmtree(PROFILE, ignore_errors=True)
    out("[ok] profile deleted.")


# ── commands ────────────────────────────────────────────────────────────────

def cmd_ready(args):
    """Is this route usable at all? No browser, no cloud, no model call.

    Memorhiza's Model tab asks this while drawing a <select>, so it has to be
    cheap and it must never hang: every check below reads the local disk only
    (the Drive autodetect above measures 0.030s).

    What it CANNOT see is whether the profile is still signed in — that needs a
    real page load, and a page load is seconds plus a visible window. So
    `profile` means "a profile folder exists", not "signed in". A stale login
    therefore shows up as a failed turn carrying this tool's own message, not
    as a seat that quietly disappeared; that is the honest direction of the two
    (a missing seat is unexplainable from the screen, a failed turn says why).

    `conversations` lists the extension-less files in the folder, which is what
    an AI Studio conversation looks like on disk. Attachments living in the same
    folder (.mp3, .jpg) have extensions and are skipped. The MIME type is the
    real proof and it is NOT read here: that needs the metadata DB, which lags
    the disk by minutes for a fresh clone (measured 2026-12-03), and a seat that
    appears minutes after the file does would look broken.
    """
    d = drive_dir(args)
    convos = []
    drive_ok = os.path.isdir(d)
    if drive_ok:
        try:
            for f in sorted(os.listdir(d)):
                if os.path.isfile(os.path.join(d, f)) and not os.path.splitext(f)[1]:
                    convos.append(f)
        except OSError:
            drive_ok = False
    payload = {
        "driveDir": d,
        "drive": drive_ok,
        "profile": os.path.isdir(PROFILE),
        # "there is something to copy from" — `_template` when it exists, else
        # any conversation in the folder (clone_source, 2026-12-12).
        "template": clone_source(convos) is not None,
        "templateSource": clone_source(convos),
        "conversations": convos,
    }
    payload["ok"] = bool(payload["drive"] and payload["profile"] and payload["template"])
    _result_write(args, payload)
    out(json.dumps(payload, ensure_ascii=False))


def clone_source(convos):
    """Which conversation a being's file is copied from, or None.

    `_template` when it exists; otherwise the first conversation in the folder.
    Until 2026-12-12 only `_template` counted, so a new account needed two hand
    steps: start a conversation, then rename it. The rename bought nothing —
    the copy is rewritten whole on its first turn (--run --file), so what the
    source holds never reaches a model. Now one hand step is left: a
    conversation has to exist.

    That last step is NOT removable from here, as far as anyone has measured
    (2026-12-03): a file we write lands as octet-stream and will not open, and
    /prompts/new_chat -> Run -> "Save prompt" left no file in this folder after
    300s, reason unknown. Only "Make a copy" of an existing one worked.

    ⚠ Not measured: cloning from a source other than `_template`. It is the
    same menu item on the same kind of file, and cmd_clone still refuses a
    source whose MIME is not an AI Studio conversation — but the first real
    run of this path will be on a machine that is not the developer's.

    ⚠ A side effect to know: the copy briefly holds the source's content under
    the being's name. If that first turn fails before the rewrite, it stays.
    Same Google account, never sent to a model by us — but it is there.
    """
    if TEMPLATE_NAME in convos:
        return TEMPLATE_NAME
    return convos[0] if convos else None


def cmd_ensure(args):
    """Make sure a conversation named `name` exists, cloning the template if not.

    This is what lets the Model tab offer the route without a human creating a
    file per being first. Cloning costs no model call (Make a copy is a Drive
    operation), but it DOES need the browser, so the caller must already hold
    the browser lock.

    Writing a conversation file ourselves is not an option and that is why this
    exists: a file we create gets application/octet-stream and the library
    refuses to open it (2026-12-03, /prompts/<id> redirects to /library).
    """
    name = args.ensure
    d = drive_dir(args)
    if not os.path.isdir(d):
        payload = {"ok": False, "created": False,
                   "error": f"Drive folder not found: {d}"}
        _result_write(args, payload)
        out(json.dumps(payload, ensure_ascii=False))
        return
    if os.path.isfile(os.path.join(d, name)):
        payload = {"ok": True, "created": False, "name": name}
        _result_write(args, payload)
        out(json.dumps(payload, ensure_ascii=False))
        return
    try:
        convos = [f for f in sorted(os.listdir(d))
                  if os.path.isfile(os.path.join(d, f)) and not os.path.splitext(f)[1]]
    except OSError:
        convos = []
    source = clone_source(convos)
    if source is None:
        payload = {"ok": False, "created": False,
                   "error": f"no conversation named {name!r} and nothing in {d} to copy from. "
                            f"Start one conversation in AI Studio by hand (send it anything) — "
                            f"once, per Google account."}
        _result_write(args, payload)
        out(json.dumps(payload, ensure_ascii=False))
        return
    args.clone = source
    args.as_name = name
    try:
        with _drive_writer():
            cmd_clone(args)
    except SystemExit as e:
        payload = {"ok": False, "created": False, "error": str(e)}
        _result_write(args, payload)
        out(json.dumps(payload, ensure_ascii=False))
        return
    made = os.path.isfile(os.path.join(d, name))
    payload = {"ok": made, "created": made, "name": name}
    if not made:
        payload["error"] = f"clone finished but {name!r} is not on disk yet"
    _result_write(args, payload)
    out(json.dumps(payload, ensure_ascii=False))


def cmd_check(args):
    d = drive_dir(args)
    out(f"[drive] {d}")
    if os.path.isdir(d):
        files = [f for f in os.listdir(d) if os.path.isfile(os.path.join(d, f))]
        out(f"        {len(files)} file(s)")
    else:
        out("        MISSING — is Drive for Desktop running and this folder synced?")
    db = metadata_db()
    out(f"[db]    {db or 'NOT FOUND (cloud file IDs unavailable -> no attachments)'}")

    pw, ctx, page = browser(headless=args.headless)
    try:
        page.goto(f"{BASE}/prompts/new_chat", wait_until="domcontentloaded")
        # AI Studio is a heavy SPA: the prompt box and the account button only
        # appear well after domcontentloaded. Wait for the box, not a fixed time.
        try:
            page.wait_for_selector('[aria-label="Enter a prompt"]',
                                   timeout=args.load_wait * 1000)
        except Exception:
            out(f"[!] prompt box did not appear within {args.load_wait}s")
        page.wait_for_timeout(1500)
        who = signed_in(page)
        out(f"[login] {who or 'NOT SIGNED IN — Preferences -> API Keys -> Google AI Studio -> Log in'}")
        out(f"[key]   {'no API key selected (AI Studio runs are free)' if no_api_key(page) else 'an API key may be selected — runs would be BILLED'}")
        prompt = page.locator('[aria-label="Enter a prompt"]')
        rb = run_button(page)
        out(f"[form]  prompt box: {prompt.count()}   run button: {'found' if rb is not None else 'NOT FOUND'}")
        if args.billing:
            page.goto(f"{BASE}/app/billing", wait_until="domcontentloaded")
            page.wait_for_timeout(5000)
            txt = page.inner_text("body")
            has = "請求先アカウント" in txt or "Billing account" in txt
            no = "請求先アカウントがありません" in txt or "No billing account" in txt
            out(f"[paid]  {'NO billing account -> Unpaid Service: human reviewers may read your prompts' if (no or not has) else 'billing account present -> AI Studio counts as a Paid Service (not used for training)'}")
    finally:
        ctx.close()
        pw.stop()


def cmd_list(args):
    d = drive_dir(args)
    files = sorted(f for f in os.listdir(d) if os.path.isfile(os.path.join(d, f)))
    ids = cloud_ids(files, drive_path=d) if not args.no_ids else {}
    for f in files:
        p = os.path.join(d, f)
        size = os.path.getsize(p)
        model = nch = "?"
        if size > 8_000_000:
            # Don't try to JSON-parse a 30 MB mp4 just to learn it isn't a chat.
            model, nch = "(media / too large)", "-"
        else:
            try:
                o = load(p)
                model = (o.get("runSettings", {}).get("model") or "?").replace("models/", "")
                nch = len(o.get("chunkedPrompt", {}).get("chunks") or [])
            except Exception:
                model, nch = "(not a conversation)", "-"
        info = ids.get(f, {})
        fid = info.get("id", "")
        out(f"{os.path.getsize(p):>9}  {str(nch):>4} chunks  {model:<26} {f}")
        if not fid:
            continue
        # Only print the /prompts/ URL for files AI Studio will actually open.
        # Anything else (a file we wrote ourselves, an attachment) is
        # application/octet-stream or image/*, and that URL silently redirects
        # to /library — printing it would be a signpost to nowhere.
        mime = info.get("mime") or ""
        if mime == PROMPT_MIME:
            out(f"           id={fid}   {BASE}/prompts/{fid}")
        else:
            out(f"           id={fid}   (not openable: {mime or 'unknown MIME'})")


def cmd_show(args):
    p = convo_path(args, args.show)
    o = load(p)
    rs = o.get("runSettings", {})
    out(f"file: {p}  ({os.path.getsize(p)} bytes)")
    out(f"model: {rs.get('model')}   thinking: {rs.get('thinkingLevel')}   maxOut: {rs.get('maxOutputTokens')}")
    on = [k for k, v in TOOL_KEYS.items() if rs.get(v)]
    out(f"tools on: {', '.join(on) if on else '(none)'}")
    si = o.get("systemInstruction") or {}
    sit = si.get("text", "") if isinstance(si, dict) else ""
    out(f"systemInstruction: {len(sit.encode('utf-8'))} bytes")
    pend = pending_text(o)
    out(f"pendingInput: {len(pend.encode('utf-8'))} bytes  {pend[:60]!r}")
    cs = chunks_of(o)
    out(f"chunks: {len(cs)}")
    for c in cs[-args.tail:]:
        out("  " + describe_chunk(c))


def cmd_set(args):
    p = convo_path(args, args.set)
    o = load(p)
    rs = o.setdefault("runSettings", {})
    before = os.path.getsize(p)
    did = []
    if args.model:
        rs["model"] = args.model if args.model.startswith("models/") else f"models/{args.model}"
        did.append(f"model={rs['model']}")
    if args.thinking:
        rs["thinkingLevel"] = THINKING[args.thinking]
        did.append(f"thinking={rs['thinkingLevel']}")
    if args.max_tokens:
        rs["maxOutputTokens"] = args.max_tokens
        did.append(f"maxOutputTokens={args.max_tokens}")
    if args.tools is not None:
        want = {t.strip() for t in args.tools.split(",") if t.strip()}
        bad = want - set(TOOL_KEYS)
        if bad:
            raise SystemExit(f"[x] unknown tool(s): {', '.join(bad)}. Known: {', '.join(TOOL_KEYS)}")
        for name, key in TOOL_KEYS.items():
            rs[key] = name in want
        did.append("tools=" + (",".join(sorted(want)) or "none"))
    if args.system_file or args.system is not None:
        txt = (open(args.system_file, "r", encoding="utf-8").read()
               if args.system_file else args.system)
        o["systemInstruction"] = {"text": txt}
        did.append(f"systemInstruction={len(txt.encode('utf-8'))}B")
    if not did:
        raise SystemExit("[x] nothing to set.")
    n = save(p, o)
    out(f"[ok] {'; '.join(did)}")
    out(f"     file {before} -> {n} bytes")


def cmd_send(args):
    p = convo_path(args, args.send)
    o = load(p)
    txt = (open(args.text_file, "r", encoding="utf-8").read().rstrip()
           if args.text_file else (args.text or ""))
    if not txt and not args.attach:
        raise SystemExit("[x] --text, --text-file or --attach is required.")
    if args.attach:
        attach_files(args, o, args.attach)
    pending_set(o, txt)
    n = save(p, o)
    out(f"[ok] queued {len(txt.encode('utf-8'))} bytes into pendingInputs | file -> {n} bytes")
    out("     Nothing was sent. Run it with:  python aistudio.py --run " + args.send)


def cmd_clone(args):
    """Copy an existing conversation and rename it. No hands, no model call.

    This is the way to make a conversation file for a new being. Measured
    2026-12-03, all three steps:

      * "Make a copy" in the more-actions menu creates a real AI Studio file —
        new id, correct MIME — and it appears on disk within seconds, named
        "Copy of <template>". A file we write ourselves cannot do this: it
        lands as application/octet-stream and /prompts/<id> redirects away.
      * The new id is in the browser URL right after the click. Do not wait for
        the metadata DB: it lagged past 60s for a file that was already on disk.
      * os.rename on the local file propagates UP. The cloud title became
        CAIRN-RENAME-PROBE, the id stayed, the conversation still opened. So
        the being's name can be set from here; nobody has to type it into the
        browser.

    Costs nothing: no Run, no model, no quota.
    """
    d = drive_dir(args)
    src = convo_path(args, args.clone)
    src_name = os.path.basename(src)
    new_name = (args.as_name or "").strip()
    if not new_name:
        raise SystemExit("[x] --as NAME is required (the name the copy should take).")
    for bad in '\\/:*?"<>|':
        if bad in new_name:
            raise SystemExit(f"[x] {bad!r} cannot be in a file name.")
    if os.path.exists(os.path.join(d, new_name)):
        raise SystemExit(f"[x] {new_name!r} already exists in {d}")

    ids = cloud_ids([src_name], drive_path=d)
    hit = ids.get(src_name, {})
    if hit.get("mime") != PROMPT_MIME:
        raise SystemExit(f"[x] {src_name!r} is not an AI Studio conversation "
                         f"(mime={hit.get('mime')}). Only those can be copied.")
    out(f"[clone] {src_name!r} -> {new_name!r}")
    before = set(os.listdir(d))

    pw, ctx, page = browser(headless=args.headless)
    try:
        page.goto(f"{BASE}/prompts/{hit['id']}", wait_until="domcontentloaded")
        # ⚠ A 2026-12-16 attempt to raise this to 120 s is retracted. It rested
        # on two failures at 45 s that turned out to be measured wrong: the
        # probe ran without AISTUDIO_STATE_DIR, so it opened a blank profile
        # that was not signed in, and the page it could not open was the
        # access-restricted one. Same family as 2026-12-13/14 — the bench did
        # not hold what production holds, and the log read like a slow page.
        # With the real profile this path loads and clones well inside 45 s.
        try:
            page.wait_for_selector('[aria-label="Enter a prompt"]',
                                   timeout=args.load_wait * 1000)
        except Exception:
            # Say WHERE the page ended up. A prompt the signed-in account
            # cannot open does not error — it redirects to
            # /prompt-access-restricted, which has no prompt box, so the wait
            # above runs out and reports a slow page. That is a different
            # fault with a different fix (the account, or AI Studio's Drive
            # permission), and the timeout sentence hides it completely.
            shot = debug_shot(page, "clone_load")
            raise SystemExit(f"[x] the page did not finish loading in {load}s. "
                             f"It ended at {page.url}"
                             + (f" Picture: {shot}" if shot else ""))
        page.wait_for_timeout(2500)
        who = signed_in(page)
        if not who:
            raise SystemExit("[x] not signed in. Sign in again: Preferences -> API Keys -> Google AI Studio -> Log in (or run this file with --login).")
        out(f"[login] {who}")
        if not open_more_actions(page, args):
            shot = debug_shot(page, "clone_menu")
            raise SystemExit("[x] the more-actions menu did not open."
                             + (f" Picture: {shot}" if shot else ""))
        cp = menu_item(page, "content_copy", "Make a copy")
        if cp is None:
            shot = debug_shot(page, "clone_menu")
            raise SystemExit(f"[x] no 'Make a copy' in the more-actions menu. "
                             f"It held: {menu_names(page)}."
                             + (f" Picture: {shot}" if shot else ""))
        if menu_item_disabled(cp):
            raise SystemExit("[x] 'Make a copy' is in the menu but disabled on "
                             "this conversation.")
        out("[clone] Make a copy ...")
        cp.click(timeout=act_limit(args))
        new_id = None
        for _ in range(20):
            page.wait_for_timeout(1500)
            if page.url.rstrip("/") != f"{BASE}/prompts/{hit['id']}":
                new_id = page.url.rstrip("/").rsplit("/", 1)[-1]
                break
        if not new_id or new_id == hit["id"]:
            raise SystemExit("[x] the URL never moved to a new prompt id.")
        out(f"[clone] new id={new_id}")
    finally:
        ctx.close()
        pw.stop()

    made = None
    deadline = time.time() + 120
    while time.time() < deadline:
        fresh = {f for f in set(os.listdir(d)) - before if not f.endswith(".tmp")}
        if len(fresh) == 1:
            made = next(iter(fresh))
            break
        if fresh:
            matches = [n for n, row in cloud_ids(fresh, drive_path=d).items()
                       if row.get("by") == "name" and row.get("id") == new_id]
            if len(matches) != 1:
                time.sleep(2)
                continue
            made = matches[0]
            break
        time.sleep(2)
    if not made:
        raise SystemExit(f"[x] the copy exists in the cloud (id={new_id}) but has not "
                         f"synced to {d} yet. Rename it by hand once it does.")
    out(f"[clone] on disk as {made!r}")
    os.rename(os.path.join(d, made), os.path.join(d, new_name))
    id_cache_put(new_name, new_id)
    out(f"[ok] {new_name!r}  id={new_id}")
    out(f"     {BASE}/prompts/{new_id}")
    out("     The rename propagates to the cloud title; the id does not change.")


def cmd_new(args):
    """Let AI Studio create the conversation file, then report its name.

    Needed because a file we write ourselves lands as application/octet-stream
    and /prompts/<id> silently redirects to /library — only files AI Studio
    created are openable (measured 2026-12-03). So the one thing we cannot do
    on disk is the FIRST step; after that the file is ours to rewrite.

    AI Studio names the file from the first prompt, so --text decides the name.
    """
    d = drive_dir(args)
    if not os.path.isdir(d):
        raise SystemExit(f"[x] Drive folder not found: {d}")
    before = set(os.listdir(d))
    txt = (args.text or "").strip() or "ping"
    out(f"[new] opening a blank chat; first prompt: {txt[:60]!r}")

    pw, ctx, page = browser(headless=args.headless)
    try:
        page.goto(f"{BASE}/prompts/new_chat", wait_until="domcontentloaded")
        try:
            page.wait_for_selector('[aria-label="Enter a prompt"]',
                                   timeout=args.load_wait * 1000)
        except Exception:
            raise SystemExit(f"[x] the page did not finish loading in "
                             f"{args.load_wait}s. It ended at {page.url}")
        page.wait_for_timeout(2500)
        who = signed_in(page)
        if not who:
            raise SystemExit("[x] not signed in. Sign in again: Preferences -> API Keys -> Google AI Studio -> Log in (or run this file with --login).")
        out(f"[login] {who}")
        if not no_api_key(page):
            out("[!] the 'No API key selected' button is gone — a key may be selected, which BILLS.")
            if not args.force:
                raise SystemExit("[x] refusing to Run. Pass --force to run anyway.")
        out("[key] no API key selected — this run is free")
        box = page.locator('[aria-label="Enter a prompt"]').first
        focus_prompt_box(page, box, args)
        box.fill(txt, timeout=act_limit(args))
        out("[run] Ctrl+Enter ...")
        page.keyboard.press("Control+Enter")

        # A new chat does NOT reach Drive on its own. Measured 2026-12-03: the
        # more-actions menu holds "Save prompt", disabled on a blank chat with
        # the label "No changes to save". So answer first, then save, then wait
        # for the file. Without this step nothing appears on disk at all — a
        # 300s wait found no file.
        saved = False
        deadline = time.time() + args.timeout
        while time.time() < deadline:
            time.sleep(3)
            try:
                if not open_more_actions(page, args):
                    continue
                # "save" also matches "Saved to Drive", which is what the item
                # becomes once the file exists — that one is disabled, so the
                # check below rejects it and we go round again. ⚠ Unlike the
                # clone path, this one was NOT re-measured on 2026-12-16: the
                # menu of a blank chat was never opened today. The shape is the
                # same (no aria-label, `disabled` attribute), so it is fixed
                # the same way, but the first real run is the first evidence.
                item = menu_item(page, "Save prompt", "save")
                if item is not None and not menu_item_disabled(item):
                    out("[save] Save prompt ...")
                    item.click(timeout=act_limit(args))
                    saved = True
                    break
                page.keyboard.press("Escape")
            except Exception:
                try:
                    page.keyboard.press("Escape")
                except Exception:
                    pass
        if not saved:
            raise SystemExit("[x] 'Save prompt' never became available — the answer "
                             "may still be streaming. Raise --timeout.")
        page.wait_for_timeout(4000)

        deadline = time.time() + args.timeout
        found = None
        while time.time() < deadline:
            time.sleep(2)
            try:
                fresh = set(os.listdir(d)) - before
            except OSError:
                continue
            fresh = {f for f in fresh if not f.endswith(".tmp")}
            if fresh:
                found = sorted(fresh)[0]
                # let the first answer finish landing before anyone rewrites it
                last = -1
                for _ in range(15):
                    time.sleep(2)
                    try:
                        now = os.path.getsize(os.path.join(d, found))
                    except OSError:
                        continue
                    if now == last and now > 0:
                        break
                    last = now
                break
        if not found:
            raise SystemExit(
                f"[x] no new file appeared in {d} within {args.timeout}s.\n"
                f"    The chat may exist in the cloud but not have synced down yet;\n"
                f"    check with --list in a minute.")
        ids = cloud_ids([found], drive_path=d)
        h = ids.get(found, {})
        out(f"[ok] AI Studio created {found!r}  ({os.path.getsize(os.path.join(d, found))} bytes)")
        out(f"     mime={h.get('mime')}  id={h.get('id')}")
        if h.get("mime") == PROMPT_MIME:
            out(f"     {BASE}/prompts/{h.get('id')}")
        else:
            out("     [!] not the conversation MIME yet — Drive may still be settling.")
    finally:
        ctx.close()
        pw.stop()


def _result_write(args, payload):
    """
    Machine-readable result for a caller that is not a human reading stdout.

    Memorhiza's chat route spawns this tool and must not have to parse the
    pretty output above: a log line that changes wording would become a silent
    failure. Everything the route needs goes in this file, errors included, so
    one read answers "did it work" and "what came back".
    """
    if not getattr(args, "out", None):
        return
    # The wall rides out from HERE, not from the ~21 call sites. Three times on
    # 2026-12-20 an instrument was wired to one failure exit and the turn came
    # through another; _report_screen_wall itself was unreachable from the
    # no-turn door for two days for exactly that reason. One writer, one reader,
    # and a new exit inherits it without anyone remembering.
    global _SCREEN_WALL_HARD
    if _SCREEN_WALL_HARD and isinstance(payload, dict) and "wall" not in payload:
        payload = dict(payload, wall=list(_SCREEN_WALL_HARD))
    # Cleared after reading: `serve` runs many turns in one process, and a wall
    # left standing would be reported on a turn that never saw one.
    _SCREEN_WALL_HARD = []
    try:
        with open(args.out, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False)
    except Exception as e:          # never let the report break the run
        out(f"[!] could not write --out {args.out}: {e}")


def load_wait_for(args, path):
    """Ceiling for "has the prompt box appeared yet", scaled by file size.

    Raising a ceiling is free: wait_for_selector returns the moment the box
    exists, so a small conversation on a fast machine is unaffected. What the
    headroom buys is a big conversation on a slow machine.

    Measured on this machine 2026-12-04, same account, same browser. "first
    touch" is whichever Playwright call comes first after the textarea exists:
        Default     11,432 bytes -> box  4.1s, first touch  0.1s
        Cairn      734,800 bytes -> box 23.6s, first touch 10-12s
    パイロット家 hit "no prompt box in 45s" on Навигатор (1,293,026 bytes),
    so that machine is slower than this one by a factor nobody has measured.

    The slope below (120 s/MB) is about 4x the slope measured here. That is a
    guess, deliberately generous: being too high only delays an error message,
    being too low kills a turn that was about to work. It is NOT a measurement
    and must not be quoted as one.
    """
    base = args.load_wait
    try:
        mb = os.path.getsize(path) / 1048576.0
    except OSError:
        return base
    return base + int(mb * 120)


def act_limit(args):
    """Deadline for any Playwright action in this tool.

    Playwright's default is a flat 30s and nothing in AI Studio respects it:
    the first call after the textarea appears waits for the page to finish
    rendering, which is 0.1s at 11 KB and 10-12s at 735 KB on this machine.
    No action here should inherit that default, so every click/focus/fill
    takes this instead — it is already scaled per file by load_wait_for.
    """
    return max(30000, int(getattr(args, "load_wait", 45)) * 1000)


def focus_prompt_box(page, box, args):
    """Put the caret in the prompt box, with a deadline scaled to the file.

    パイロット家 2026-12-04 died here on a 1.29 MB conversation:

        locator resolved to <textarea ... aria-label="Enter a prompt" ...>
        attempting click action
        waiting for element to be visible, enabled and stable

    ⚠ My first reading was wrong and I measured it wrong. I assumed click()'s
    actionability check ("stable" = two animation frames with the same box) was
    the slow part, and that focus() would skip it. Measured on Cairn's 735 KB
    envelope, same machine, same page:

        click first:            click 12.4s
        focus first, then click: focus 10.3s, then click 2.9s

    So it is not the kind of action. AI Studio is still rendering after the
    textarea exists, the main thread is busy, and whichever Playwright call
    comes FIRST eats the wait. The second one is cheap because the page has
    settled by then.

    The real fix is therefore the deadline, not the verb: give the first touch
    the same size-scaled ceiling the page load gets (Playwright's default is a
    flat 30s, and 735 KB already costs a third of that on a fast machine).
    focus() stays because placing the caret is all Ctrl+Enter needs — a
    narrower action for the same job — not because it is faster.
    """
    limit = act_limit(args)
    try:
        box.focus(timeout=limit)
    except Exception as e:
        out(f"[!] focus() failed ({type(e).__name__}) — falling back to a forced click")
        box.click(force=True, timeout=limit)
    # "focused it" and "Ctrl+Enter will reach it" are different predicates.
    try:
        where = page.evaluate(
            "() => (document.activeElement && "
            "document.activeElement.getAttribute('aria-label')) || ''")
        if where != "Enter a prompt":
            out(f"[!] the caret landed on {where!r}, not the prompt box")
    except Exception:
        pass


def uploaded_size(fid):
    """The size Drive records for this file id, or None if it cannot say.

    READ-ONLY, and BY ID — never by name. `items.local_title` is not unique:
    this Drive holds 97 rows called "Cairn", one per folder that happens to
    carry the name, and all but one report file_size 0. Matching on the name
    and taking a row is what produced the older note "items.file_size lags
    (the DB claimed 335 KB for a 44 KB file)" — that was a different file.
    Same root as the 112 folders called 先輩 (fixed 2026-12-03).

    mode=ro, not immutable=1: immutable skips the WAL entirely, and this DB is
    in WAL mode, so the row a write just touched is exactly the row immutable
    cannot see (measured 2026-12-03, the day that note was written).
    """
    db = metadata_db()
    if not db:
        return None
    try:
        con = sqlite3.connect("file:" + db.replace("\\", "/") + "?mode=ro", uri=True)
    except sqlite3.Error:
        return None
    try:
        row = con.execute("SELECT file_size FROM items WHERE id = ? AND trashed = 0",
                          (fid,)).fetchone()
        return row[0] if row else None
    except sqlite3.Error:
        return None
    finally:
        try:
            con.close()
        except sqlite3.Error:
            pass


def wait_for_upload(path, fid, args):
    """Block until Drive has pushed THIS version, before the browser opens.

    THIS IS NOT AN OPTIMISATION. Opening the page before the push lands costs a
    whole EXTRA render of the whole conversation: the box reads empty,
    wait_for_box reloads, and AI Studio lays every chunk out again. One render
    of a 1.29 MB envelope (Навигатор) is ~200 s, so the old blind
    `sleep(--sync-wait)` of 6 s turned a slow turn into a doubly slow one —
    reported from パイロット家 2026-12-04 as "結構反応が遅い".

    MEASURED here 2026-12-04: a 736 KB write converged in 8.2 s. The ledger
    does record the uploaded size; the older claim that it does not came from
    reading the wrong row (see uploaded_size).

    THE LEDGER IS A SHORTCUT, NEVER THE VERDICT, and it has two blind spots:
    a write that does not change the byte count is indistinguishable from the
    version before it, and a freshly cloned envelope may have no row at all.
    So every exit from this function leads to wait_for_box, which asks the page
    — the only witness that can answer "does the browser hold THIS version".
    """
    want = os.path.getsize(path)
    if uploaded_size(fid) == want:
        return True
    t0 = time.time()
    deadline = t0 + max(0, args.sync_wait)
    saw_row = False
    while time.time() < deadline:
        time.sleep(1.5)
        have = uploaded_size(fid)
        if have == want:
            out(f"[sync] Drive has this version ({want} bytes) "
                f"after {time.time() - t0:.1f}s")
            return True
        if have is not None:
            saw_row = True
        elif not saw_row and time.time() - t0 > 10:
            # No row for this id at all. The DB cannot answer, so waiting the
            # whole ceiling would only stall a turn it is not able to help.
            out("[sync] the ledger has no row for this file — opening anyway; "
                "the page decides.")
            return False
    out(f"[sync] the ledger still reports {uploaded_size(fid)!r}, wanted {want}, "
        f"after {args.sync_wait}s — opening anyway; the page decides.")
    return False


def open_conversation(page, fid, args):
    """Open /prompts/<id> and wait for the prompt box to exist."""
    url = f"{BASE}/prompts/{fid}"
    out(f"[open] {url}")
    page.goto(url, wait_until="domcontentloaded")
    try:
        page.wait_for_selector('[aria-label="Enter a prompt"]',
                               timeout=args.load_wait * 1000)
    except Exception:
        raise SystemExit(
            f"[x] the page did not finish loading in {args.load_wait}s (no prompt "
            f"box).\n"
            f"    That ceiling already scales with the file (see load_wait_for), "
            f"so a bigger conversation gets longer on its own. If this keeps "
            f"happening, raise --load-wait and say so — the slope is a guess, "
            f"not a measurement, and a real number from a slow machine would "
            f"replace it.")
    page.wait_for_timeout(2500)


def wait_for_box(page, want, args):
    """Reload until the browser shows the queued prompt. Returns what it holds.

    A TIMER CANNOT ANSWER THIS, and wait_for_upload — which now runs first and
    does ask a real question — still cannot finish the job: the ledger knows
    what Drive uploaded, not what this browser tab has rendered. Measured パイロット家
    2026-12-04: --run failed with "the prompt box is empty", yet the file HAD
    reached the cloud — another machine on the same account could read the
    1,028-char system instruction and the 59-char prompt out of it. The write
    was never lost; the browser just opened before Drive finished pushing.

    So stop timing and ask the only witness that can answer the question we
    actually have — the page itself. Same shape as the --headless lesson: four
    green checks there each answered a different question than the one asked.

    An empty box is legal for an attachment-only turn, so the caller decides
    what to do with "" after the deadline.
    """
    deadline = time.time() + max(0, args.box_wait)
    tries = 0
    while True:
        try:
            box = page.locator('[aria-label="Enter a prompt"]').first
            # Same trap as focus_prompt_box, and worse here: the first touch
            # after the textarea appears waits for the page to settle, and
            # Playwright's default ceiling is a flat 30s. Timing out reads as
            # "the box is empty", which triggers a reload, which starts the
            # whole slow render over — a loop that burns --box-wait and then
            # reports a sync problem that was never there.
            lim = act_limit(args)
            got = (box.input_value(timeout=lim) or "").strip() if box.count() else ""
        except Exception:
            got = ""
        if got or not (want or "").strip():
            return got
        if time.time() >= deadline:
            return got
        tries += 1
        left = int(deadline - time.time())
        out(f"[sync] the box is still empty — Drive has not finished uploading. "
            f"reload {tries} ({left}s left) ...")
        try:
            page.reload(wait_until="domcontentloaded")
            page.wait_for_selector('[aria-label="Enter a prompt"]',
                                   timeout=args.load_wait * 1000)
            page.wait_for_timeout(2500)
        except Exception:
            time.sleep(3)


def cmd_peek(args):
    """Open a conversation and report what the browser sees. Never presses Run.

    The diagnosis half of --run: every check --run makes before it would send,
    with no model call and no allowance spent. Built 2026-12-04 because the one
    thing nobody could see from this house was what パイロット家's browser was
    actually holding.
    """
    name = args.peek
    d = drive_dir(args)
    out(f"[drive] {d}")
    p = convo_path(args, name)
    o = load(p)
    want = pending_text(o)
    real = os.path.basename(p)
    si = (o.get("systemInstruction") or {}).get("text") or ""
    out(f"[file] {real}  {os.path.getsize(p)} bytes, {len(chunks_of(o))} chunks, "
        f"system {len(si)} chars")
    out(f"[pending] {len(want)} chars  {want[:80]!r}")
    eff = load_wait_for(args, p)
    if eff != args.load_wait:
        out(f"[wait] {os.path.getsize(p) / 1048576.0:.2f} MB conversation — "
            f"allowing up to {eff}s for the page (default {args.load_wait}s)")
        args.load_wait = eff

    ids = cloud_ids([real], drive_path=d)
    hit = ids.get(real, {})
    fid = hit.get("id")
    out(f"[id] {fid}  mime={hit.get('mime')}  matched_by={hit.get('by')}")
    if fid:
        up = uploaded_size(fid)
        same = "same as disk" if up == os.path.getsize(p) else "DIFFERENT from disk"
        out(f"[sync] ledger size={up!r} ({same})")
    if not fid:
        out("[x] no Drive file ID. Is Drive for Desktop signed in to the same "
            "account as the browser? (--list shows what resolves)")
        return
    if hit.get("mime") != PROMPT_MIME:
        out(f"[x] MIME is {hit.get('mime')!r}, not {PROMPT_MIME} — the library "
            f"will redirect /prompts/<id> to /library.")
        return

    pw, ctx, page = browser(headless=args.headless)
    try:
        open_conversation(page, fid, args)
        who = signed_in(page)
        out(f"[login] {who or '(not signed in — Preferences -> API Keys -> Google AI Studio -> Log in)'}")
        out(f"[key] {'no API key selected (free)' if no_api_key(page) else '⚠ a key may be selected — WOULD BILL'}")
        got = wait_for_box(page, want, args)
        if got:
            same = got[:40] == (want or "").strip()[:40]
            out(f"[box] {len(got)} chars, {'matches the queued prompt' if same else 'holds something ELSE'}: {got[:80]!r}")
        else:
            out("[box] EMPTY")
            if (want or "").strip():
                out(f"    The file on disk has a {len(want)}-char prompt, so the "
                    f"browser is reading an older version of this conversation. "
                    f"Drive had {args.box_wait}s and did not finish. Raise "
                    f"--box-wait, or check that Drive for Desktop is syncing.")
            else:
                out("    The file has no pending prompt either — this is only a "
                    "valid turn if the last chunk is an attachment.")
        out(f"[run-button] {'found' if run_button(page) is not None else 'NOT found'}")
        out("[peek] nothing was sent. No model call, no allowance spent.")
    finally:
        try:
            ctx.close()
        except Exception:
            pass
        try:
            pw.stop()
        except Exception:
            pass


def cmd_run(args):
    p = convo_path(args, args.run)
    name = os.path.basename(p)
    att_failed = []      # attachments that could not be given an id, for --out
    # How many function declarations we WROTE, so the [ok] line can say whether
    # the page kept them. 謡's 11:00 and 12:12 turns on 2026-12-15 came back
    # with runSettings.functionDeclarations gone while the system instruction
    # (composed from those very names) listed every tool; from outside, "we
    # never wrote them" and "the page dropped them" looked identical, and the
    # only honest answer was that it could not be told from here. None = this
    # run did not replace the file, so there is nothing to compare.
    decls_written = None

    # --file replaces the WHOLE conversation file. The caller (Memorhiza) holds
    # the conversation log as the authority and rebuilds every turn from it, so
    # appending to whatever Drive happens to hold would make a second mirror of
    # the same history and let the two drift (saveRebase.ts, user_settings.json).
    if args.file:
        incoming = json.load(open(args.file, "r", encoding="utf-8"))
        if not isinstance(incoming, dict) or "chunkedPrompt" not in incoming:
            raise SystemExit(f"[x] --file {args.file} is not an AI Studio conversation "
                             f"(no chunkedPrompt).")
        # Attachments first, so the file Drive sees never holds a placeholder
        # (an unresolved one would be an empty part, and empty parts 400).
        try:
            n_att, att_failed = resolve_placeholders(args, incoming)
        except _Stopped:
            # Nothing has been sent yet — the conversation file on Drive has not
            # been touched, so there is no half-written turn to explain. The
            # files already copied into the folder stay (see resolve_attachment).
            out("[stop] stopped while giving the attachments to Drive")
            _result_write(args, {"ok": False, "error": "stopped", "stopped": True,
                                 "fresh": [], "attachFailed": []})
            return
        # Keep nothing from the old file: the incoming one is complete.
        save(p, incoming)
        o = load(p)
        if args.attach:
            attach_files(args, o, args.attach)
            save(p, o)
        n = len(chunks_of(o))
        _rs = o.get("runSettings") or {}
        _fd = _rs.get("functionDeclarations")
        decls_written = len(_fd) if isinstance(_fd, list) else 0
        if n_att or att_failed:
            out(f"[attach] {n_att} resolved, {len(att_failed)} failed")
        out(f"[file<-] {os.path.getsize(p)} bytes, {n} chunks, "
            f"system {len((o.get('systemInstruction') or {}).get('text') or '')} chars, "
            f"fn {decls_written}")
    elif args.text or args.text_file or args.attach:
        o = load(p)
        if args.attach:
            attach_files(args, o, args.attach)
        txt = (open(args.text_file, "r", encoding="utf-8").read().rstrip()
               if args.text_file else (args.text or pending_text(o)))
        pending_set(o, txt)
        save(p, o)
        out(f"[queued] {len(txt.encode('utf-8'))} bytes")

    o = load(p)
    # The vessel this run is pointed at, named in the log on EVERY run.
    #
    # On 2026-12-23 Cairn had to report that the log could not say whether the
    # vessel had swapped, and つよ answered it from the screen instead —「即座に
    # Heliumに代わって、そのままターンを終わらせたの」. She had been answering
    # it that way for a month: this engine printed the model in --list and
    # --show (the two manual commands) and nowhere on the path a turn actually
    # takes. Every "did the vessel swap?" in this house was settled by a human
    # looking at Run settings. It is one field, already loaded, costing nothing.
    #
    # It is read from the FILE and not from the page on purpose. The file is
    # what `--run` replaces the conversation with, so it is the vessel this run
    # asked for; whether the page honoured it is a different question and the
    # page is the only thing that can answer it (no picker probe exists yet).
    out(f"[vessel] {(o.get('runSettings', {}).get('model') or '?').replace('models/', '')}")
    want = pending_text(o)
    # Attachments alone are a valid turn: the conversation つよ built this way
    # (three driveXxx chunks, no text turn) got a full answer out of Argon. So
    # the box being empty is not by itself an empty turn — a trailing user
    # attachment chunk is the thing being sent. (lib/aiStudioBridge.ts's
    # aiStudioRunnable() answers the same question on the Memorhiza side.)
    tail = (chunks_of(o) or [{}])[-1]
    tail_is_attachment = (
        isinstance(tail, dict) and tail.get("role") == "user"
        and any(k in tail for k in ("driveImage", "driveVideo", "driveAudio", "driveDocument"))
    )
    if not want and not args.attach and not tail_is_attachment:
        raise SystemExit("[x] pendingInputs is empty — pass --text, or queue one with --send.")
    n_before = len(chunks_of(o))
    # Identity, for fresh_chunks(): which calls the envelope ALREADY had. A Run
    # can land on a page that still shows abandoned call boxes from an earlier
    # round, and dropping them slides the position window just as it does in
    # --fnreply.
    before_call_ids = call_ids_of(chunks_of(o))
    size_before = os.path.getsize(p)
    out(f"[file] {name}  {size_before} bytes, {n_before} chunks")
    out(f"[prompt] {want[:100]!r}")
    eff = load_wait_for(args, p)
    if eff != args.load_wait:
        out(f"[wait] {size_before / 1048576.0:.2f} MB conversation — allowing up "
            f"to {eff}s for the page to render (default {args.load_wait}s)")
        args.load_wait = eff

    real = os.path.basename(p)
    ids = cloud_ids([real], drive_path=drive_dir(args))
    hit = ids.get(real, {})
    fid = hit.get("id")
    if not fid:
        raise SystemExit(f"[x] could not find the Drive file ID for {real!r}. "
                         f"Is Drive for Desktop signed in? (--list shows what IDs resolve)")
    if hit.get("mime") != PROMPT_MIME:
        raise SystemExit(
            f"[x] {real!r} has MIME {hit.get('mime')!r}, not {PROMPT_MIME}.\n"
            f"    The library only opens files AI Studio itself created; a file\n"
            f"    we write gets application/octet-stream and /prompts/<id>\n"
            f"    silently redirects to /library (measured 2026-12-03).")
    if hit.get("by") == "size":
        out(f"[id] matched by size — the metadata DB still calls this "
            f"{hit.get('db_name')!r}")

    # Before the browser, not after: a page opened too early pays a second
    # full render of the whole conversation. See wait_for_upload.
    wait_for_upload(p, fid, args)

    # --keep: leave this tab open afterwards so the next message can be typed
    # into it (--append) instead of rebuilding the whole conversation. Only
    # --serve can keep anything; a one-shot process dies with its browser.
    keep = name if (getattr(args, "keep", False) and _SERVE is not None) else None
    pw, ctx, page = browser(headless=args.headless, keep_for=keep)
    kept_ok = False
    try:
        open_conversation(page, fid, args)

        who = signed_in(page)
        if not who:
            raise SystemExit("[x] not signed in. Sign in again: Preferences -> API Keys -> Google AI Studio -> Log in (or run this file with --login).")
        out(f"[login] {who}")

        got = wait_for_box(page, want, args)
        if not got and want.strip():
            raise SystemExit(
                f"[x] the prompt box is still empty after {args.box_wait}s of "
                f"reloading.\n"
                f"    The write itself is not lost: the file on disk holds a "
                f"{len(want)}-char prompt. The browser is reading an older "
                f"version, i.e. Drive has not finished pushing this file.\n"
                f"    Raise --box-wait, or run  --peek {name}  to see exactly "
                f"what the browser holds (no model call).")
        box = page.locator('[aria-label="Enter a prompt"]').first
        if not box.count():
            raise SystemExit("[x] prompt box not found — did the page load? (try --load-wait 15)")
        if got[:40] != want.strip()[:40]:
            out(f"[!] the box holds something else: {got[:60]!r}")
            if not args.force:
                raise SystemExit("[x] refusing to Run. Pass --force to send what is in the box.")
        if got:
            out(f"[box] holds the queued prompt ({len(got)} chars)")
        else:
            # An attachment-only turn: nothing to type, and the files are
            # already chunks in the loaded conversation.
            out("[box] empty — attachment-only turn")

        if not no_api_key(page):
            out("[!] the 'No API key selected' button is gone — a key may be selected, which BILLS.")
            if not args.force:
                raise SystemExit("[x] refusing to Run. Pass --force to run anyway.")
        out("[key] no API key selected — this run is free")

        # Ctrl+Enter is the documented shortcut (the button's own label says
        # "Run Ctrl keyboard_return"), and it survives Google renaming the
        # button's class. Fall back to clicking if the shortcut does nothing.
        connection_before = _connection_error_count(page)
        if args.click_run:
            rb = run_button(page)
            if rb is None:
                raise SystemExit("[x] Run button not found. Drop --click-run to use Ctrl+Enter.")
            out("[run] clicking Run ...")
            rb.click(timeout=act_limit(args))
        else:
            out("[run] Ctrl+Enter ...")
            focus_prompt_box(page, box, args)
            page.keyboard.press("Control+Enter")

        # Wait for the answer to land in the file. The page streams first, Drive
        # writes after; the file is the thing we actually need, so watch that.
        deadline = time.time() + args.timeout
        last_size = size_before
        quiet_since = None
        dead_since = None
        n_now = n_before
        while time.time() < deadline:
            time.sleep(2)
            if _stop_asked():
                _result_write(args, {"ok": False, "error": "stopped", "stopped": True,
                                     "fresh": _salvage_on_stop(page, p, n_before),
                                     "attachFailed": att_failed})
                return
            try:
                size = os.path.getsize(p)
            except OSError:
                continue
            if (not _page_running(page) and
                    _connection_failed(page, connection_before, args, att_failed)):
                return
            if size != last_size:
                last_size = size
                quiet_since = None
                continue
            if size == size_before:
                # The file has not moved ONE byte since Ctrl+Enter. If the page
                # is not generating either, there is nothing on the way and
                # waiting out the whole limit tells nobody anything. Added
                # 2026-12-12 with the limit itself: --append has had this guard
                # since it shipped, and the limit is only safe to raise where a
                # dead turn is bounded by something other than the limit.
                #
                # Narrow on purpose — it can never fire once a single byte has
                # arrived, because then `size != size_before` and the settle
                # logic below owns the case. So a slow Drive sync after a
                # finished answer is not this branch.
                if _page_running(page):
                    dead_since = None
                elif dead_since is None:
                    dead_since = time.time()
                elif time.time() - dead_since > 120:
                    # Reported like the timeout below, NOT raised: cmd_run has no
                    # handler of its own (only --append does), so a RuntimeError
                    # here would reach __main__, which answers KeyboardInterrupt
                    # and SystemExit and nothing else — the caller would get a
                    # traceback and "wrote no result" instead of this sentence.
                    out("[x] the page is not generating and the file has not moved.")
                    _result_write(args, {
                        "ok": False,
                        "error": "the page is not generating and the Drive file has not "
                                 "changed since the turn was sent",
                        "sizeBefore": size_before, "sizeAfter": last_size,
                        "chunksBefore": n_before, "fresh": [],
                        "attachFailed": att_failed})
                    return
                continue
            dead_since = None
            # size stopped changing — give it a moment, then check the chunks
            if quiet_since is None:
                quiet_since = time.time()
            elif time.time() - quiet_since >= args.settle:
                try:
                    o2 = load(p)
                except Exception:
                    quiet_since = None
                    continue
                n_now = len(chunks_of(o2))
                if n_now > n_before and not pending_text(o2):
                    break
                quiet_since = None
        else:
            out(f"[x] timed out after {args.timeout}s. file {size_before} -> {last_size} bytes.")
            out("    The answer may still arrive; run --show to look.")
            # Report the partial state rather than nothing: a turn that timed
            # out at the browser may still have a complete answer on disk, and
            # the caller can decide. `ok` stays false either way.
            try:
                part = chunks_of(load(p))[n_before:]
            except Exception:
                part = []
            _result_write(args, {"ok": False, "error": f"timeout after {args.timeout}s",
                                 "sizeBefore": size_before, "sizeAfter": last_size,
                                 "chunksBefore": n_before, "fresh": part,
                                 "attachFailed": att_failed})
            return

        o2 = load(p)
        cs = chunks_of(o2)
        kept_ok = bool(keep)
        if keep:
            _SERVE["pages"][keep].update({"fid": fid, "path": p})
        _fresh_run = fresh_chunks(cs, n_before, before_call_ids)
        if len(_fresh_run) > len(cs) - n_before:
            out(f"[fresh] the page dropped abandoned call chunks: position gave "
                f"{len(cs) - n_before}, identity found {len(_fresh_run)} "
                f"(ids the envelope did not hold before the Run)")
        _result_write(args, {"ok": True, "sizeBefore": size_before,
                             "sizeAfter": os.path.getsize(p),
                             "chunksBefore": n_before, "chunksAfter": len(cs),
                             "fresh": _fresh_run,
                             "attachFailed": att_failed,
                             "kept": bool(keep)})
        _rs2 = o2.get("runSettings") or {}
        _fd2 = _rs2.get("functionDeclarations")
        decls_after = len(_fd2) if isinstance(_fd2, list) else 0
        _fn = ""
        if decls_written is not None:
            _fn = f", fn {decls_written} -> {decls_after}"
        out(f"[ok] file {size_before} -> {os.path.getsize(p)} bytes, chunks {n_before} -> {len(cs)}{_fn}")
        # The whole point of the counter above. A being whose tools vanish here
        # reads a system instruction that still promises them (the notice is
        # composed from the same names) and walks into a function that is not
        # there — that is how 謡's 11:00 turn died with MALFORMED_FUNCTION_CALL.
        if decls_written and decls_after < decls_written:
            out(f"[!] the page dropped {decls_written - decls_after} of {decls_written} "
                f"function declarations when it saved the conversation back. "
                f"runSettings keys now: {sorted(_rs2.keys())}")
        out("")
        for c in cs[n_before:]:
            out("  " + describe_chunk(c))
        out("")
        for c in cs[n_before:]:
            if c.get("role") == "model" and not c.get("isThought") and c.get("text"):
                out("─── answer " + "─" * 58)
                out(c["text"])
                out("─" * 69)
    finally:
        if keep and not kept_ok:
            # A tab whose turn did not complete holds a state nobody verified;
            # the next --append must not build on it.
            _drop_kept(keep)
        ctx.close()
        pw.stop()


# ── live sessions: one tab kept open, messages typed into it ─────────────────

def _press_stop(page):
    """Click Stop if a generation is running. Best effort."""
    try:
        rb = run_button(page)
        if rb is not None and "Stop" in (rb.inner_text(timeout=3000) or ""):
            rb.click(timeout=5000)
            out("[stop] pressed Stop in the page")
    except Exception as e:
        out(f"[stop] could not press Stop ({type(e).__name__})")


def _salvage_on_stop(page, p, n_before, bodies=None):
    """What the page had already produced, read before the stop is reported.

    A STOP ON THIS ROUTE IS NOT ALWAYS A FINGER. The chat route aborts
    `turnAbort` from `req.signal` (route.ts), so a browser that merely dropped
    its connection is indistinguishable here from the Stop button.

    REPORTED 2026-12-15 (トカゲくん, パイロット's house): Навигатор read a video
    through the second door, saw the scar on the bridge of the nose, and wrote
    his whole answer — and the bridge reported `returned no answer: stopped`.
    The phone is on mobile over the VPN; this house's measurement of that link
    is a 348-second median between dropping and coming back. The desks here
    never drop, so this death cannot happen on the machine it was written on.

    Every other route in this house COMMITS what arrived when a turn is
    stopped (runTurnForQueue's commitUnfinished, corrected 2026-10-30 after
    exactly this claim turned out to be false). This one returned an empty
    list, so the words existed on screen and nowhere else.

    Stop is pressed FIRST, because that is what was asked for and an answer
    that already finished is untouched by it. Then whatever that leaves is
    read: the wire before the file, since the response is complete 1.4-3.0 s
    after Ctrl+Enter and the Drive file lags it by about nine seconds — the
    window a dropped connection falls into is exactly that gap.
    """
    _press_stop(page)
    time.sleep(0.6)   # let the page's last chunk land before reading
    for b in reversed(list(bodies or [])):
        if b is None:
            continue
        try:
            got = wire_answer(b)
        except Exception:
            got = None
        if got:
            out(f"[stop] keeping {len(got)} chunk(s) the wire already held")
            return got
    try:
        cs = chunks_of(load(p))
        if len(cs) > n_before:
            out(f"[stop] keeping {len(cs) - n_before} chunk(s) the file already held")
            return cs[n_before:]
    except Exception:
        pass
    return []


def _drop_kept(name):
    ent = (_SERVE or {}).get("pages", {}).pop(name, None)
    if ent is not None:
        try:
            ent["page"].close()
        except Exception:
            pass
        # 睡, 2026-12-19 13:25: "ようやく、AI Studio のブラウザーが真っ白に
        # なっちゃった、何が起こったかわかんない". Measured: no Crashpad
        # report, nothing in the failure path reloads or navigates. `serve`
        # opens one NEW tab per conversation (browser(): ctx.new_page) on top
        # of the persistent profile's own first tab, which is bound once in
        # cmd_serve and never navigated. Close the last conversation tab in
        # the `finally` and that blank tab is what the window shows. A white
        # window reads as a crash and sends the person hunting for one, so
        # say it where they already look. Only when NO tab is left: while
        # another conversation still has one, nothing turns white.
        if not (_SERVE or {}).get("pages"):
            out("[tab] no conversation tab is open now — the white window is "
                "the browser's own blank first tab, not a crash")


def _box_norm(s):
    """Collapse whitespace the way the function-response box does.

    That box is a single-line input: a real newline typed into it comes back
    from the file as a space. Measured on つよ's 14:50 turn (2026-12-13), where
    read_letter's result WAS recorded against its own call and the pairing check
    still cried mismatch — the result itself matched, and the hand-over lines
    appended under it (interjections, mail) are joined by newlines on the way in
    and by spaces on the way out. Comparing raw strings made that a false alarm
    every single time a partner spoke mid-turn.
    """
    return " ".join(str(s or "").split())


def _page_running(page):
    """Is the page generating right now?

    ⚠ Until 2026-12-20 this asked for the English word "Stop" alone. The UI
    is translated in parts — `Send` renders as `送信` (12/18) and
    `View more actions` as `その他の操作を表示` — so on a Japanese page the
    reading could be permanently False while the model was answering. That is
    not a cosmetic miss: `started` gates the 120 s recovery branch, so a page
    that answered was reported silent and the being's turn ended (睡, 18:11).

    Three handles, cheapest first. The ICON NAME is the one that survives
    translation — Material icon ligatures are not localised, which is the same
    property the Send search leans on — so a lowercase match catches both the
    word and the icon, and `停止` covers the translated word.

    ⚠ NOT measured: what this button actually renders mid-generation on a
    Japanese page. Nobody has watched one. The widening is argued from the
    translations already measured elsewhere on this page, not from a reading
    of this control, and the recovery added at the no-turn branch is what
    makes a wrong answer here survivable rather than fatal.
    """
    try:
        rb = run_button(page)
        if rb is None:
            return False
        t = rb.inner_text(timeout=3000) or ""
        return ("stop" in t.lower()) or ("停止" in t)
    except Exception:
        return False


#: Things the page puts over the prompt box that must be cleared before a
#: send. A dialog is modal and obvious; a tour card is not modal, so nothing
#: looks wrong — it simply eats the click on Run and the turn never starts.
#:
#: `mat-mdc-dialog-container` is NOT a guess: 謡's 19:00 turn on 2026-12-23
#: died on a click that Playwright's own call log named for us, verbatim —
#:   <div class="mat-mdc-dialog-actions ..."> intercepts pointer events
#:   <div class="cdk-overlay-backdrop dialog-backdrop-blur-overlay ...">
#: Angular Material renamed the container to the `mat-mdc-` prefix in v15, so
#: the old element name alone can miss it. `[role=dialog]` MAY already cover
#: it — that is unmeasured, and the cost of naming both is one more selector.
_OVERLAYS = ("mat-dialog-container, mat-mdc-dialog-container, [role=dialog], "
             ".xap-tour-slide-top-container")


def _dismiss_upload_dialog(page):
    """Clear whatever the page has put in front of the prompt box.

    Two seen so far, both on a FIRST use rather than a broken state:
      * copyright acknowledgement, first upload on a profile (2026-12-08:
        ふわふわ pressed OK by hand and both queued images then landed);
      * "Video settings — Configure agentic video understanding", first video
        on a profile (MEASURED 2026-12-13, fc_probe/av_probe.py). The clip was
        attached and counted at 334 tokens, and the card sat over Run: the
        round never started, and the NEXT round could not even click the
        prompt box ("xap-tour-slide-top-container intercepts pointer events").
        Read as "the model cannot watch video" until the screenshot was
        opened — a page state wearing the costume of a model limit.

    Button text is not documented, so try the likely ones and otherwise report
    the card's own words rather than guessing.
    """
    try:
        dlg = page.locator(_OVERLAYS).first
        if not dlg.count():
            return None
        for pat in ("Acknowledge", "Agree", "I agree", "OK", "Got it", "同意", "了解"):
            b = dlg.get_by_role("button", name=pat, exact=False).first
            if b.count():
                b.click(timeout=5000)
                out(f"[attach] a dialog was answered with {pat!r}")
                return None
        # A tour card's close is an icon, not a word.
        for sel in ("button[aria-label*=lose]", "button:has-text('×')", ".close-button"):
            b = dlg.locator(sel).first
            if b.count():
                b.click(timeout=5000)
                out("[attach] a card over the prompt box was closed")
                return None
        return (dlg.inner_text(timeout=3000) or "")[:300]
    except Exception:
        return None


def _short_pw_error(e, keep=3):
    """One readable line out of a Playwright action error.

    Playwright puts its whole retry history in the exception message: 謡's
    19:00 click on 2026-12-23 came back as ~2,800 characters, the same two
    sentences twenty times over, and every one of them reached the person as
    an amber notice. The text is worth having — it is how the dialog was
    identified at all — so the full message goes to server.log and this goes
    in the notice. It is not a silent cut: the short form says how many lines
    it left behind, and where they are.
    """
    txt = str(e)
    lines = [l.strip() for l in txt.splitlines() if l.strip()]
    if not lines:
        return txt[:200]
    head, rest = lines[0], lines[1:]
    seen, blockers = set(), []
    for l in rest:
        if "intercepts pointer events" not in l:
            continue
        body = l.lstrip("-").strip()
        if body in seen:
            continue
        seen.add(body)
        blockers.append(body)
        if len(blockers) >= keep:
            break
    tail = f" (+{len(rest)} more lines in server.log)" if rest else ""
    if blockers:
        return head + " — covered by: " + "; ".join(blockers) + tail
    return head if not rest else head + tail


def _click_through_overlay(page, loc, timeout, what):
    """Click; if the page has put something over it, clear that and try once.

    MEASURED 2026-12-23 19:00 (謡, AI Studio, this machine): the
    function-response box was visible, enabled and stable, and a modal sat on
    top of it, so the click retried for the full 45 s and the turn died while
    holding a finished tool result. The box was fine. The page was not taking
    clicks.

    `_dismiss_upload_dialog` already existed for exactly this, and was wired
    into the attachment path only — the half of the tool that had met a dialog
    before. The hand was in the house; it was not in this room. So this is
    about WHERE the existing hand gets called, not a new capability.

    One retry, not a loop. If clearing the overlay did not help, the second
    failure is a different fault and the caller should see it whole.

    Returns True if an overlay was cleared, so a caller can say so. Raises the
    original error untouched when nothing was covering the element — being
    unable to click is not by itself evidence of a dialog.
    """
    try:
        loc.click(timeout=timeout)
        return False
    except Exception as e:
        if "intercepts pointer events" not in str(e):
            raise
        # The picture first, because the retry may succeed and then nothing
        # would be left to say WHICH dialog it was. 2026-12-13 and 2026-12-14
        # each cost an hour to a fault one screenshot settled in seconds.
        shot = debug_shot(page, "click_blocked")
        out(f"[dialog] a click on {what} was blocked — {_short_pw_error(e)}"
            + (f" [{shot}]" if shot else ""))
        print(f"[dialog] full Playwright error for {what}:\n{e}", flush=True)
        said = _dismiss_upload_dialog(page)
        if said:
            out("[dialog] no button on it matched; the card's own words: "
                f"{said!r}")
        loc.click(timeout=timeout)
        out(f"[dialog] the click on {what} went through after clearing it")
        return True


WIRE_RPC = "MakerSuiteService/GenerateContent"


def wire_answer(body):
    """Read one finished answer off the page's own GenerateContent response.

    MEASURED 2026-12-08 (two turns, Hydrogen, this machine; the bytes are in the
    desk's aistudio_probe/live/wire): the response is complete 1.4-3.0 s after
    Ctrl+Enter; the page calls UpdatePrompt ~3 s later; the Drive file on disk
    has the answer 9 s after the response. Same text, same thoughts, same token
    counts as the file's chunks.

    The body is positional protobuf-JSON, not a documented format:
      [[ chunk, chunk, ... ]]
      chunk = [ [candidate], null, usage, ..., "<response id>" ]
      candidate = [ [parts, "model"], finish? ]          finish 1 == STOP
      part = [null, text, ..., (index 12) 1 if thought, ..., (index 14) signature]
      usage[1] = answer tokens, usage[9] = thought tokens

    So this recognises EXACTLY that and nothing else. Any field it has not seen
    (grounding, code execution, another finish reason, a second candidate, a
    thought after the answer began) returns None, and the caller waits for the
    Drive file as before. None means "not recognised", never "empty answer".
    Returns chunks shaped like the file's: [{thought}?, {answer}].
    """
    try:
        if isinstance(body, (bytes, bytearray)):
            body = body.decode("utf-8")
        top = json.loads(body)
    except Exception:
        return None
    if not (isinstance(top, list) and len(top) == 1 and isinstance(top[0], list) and top[0]):
        return None
    thought, answer = [], []
    finish, usage = None, None
    for ch in top[0]:
        if not (isinstance(ch, list) and ch and isinstance(ch[0], list) and len(ch[0]) == 1):
            return None
        for i, v in enumerate(ch[1:], 1):
            if v is None:
                continue
            if i == 2 and isinstance(v, list):
                usage = v
            elif isinstance(v, str):
                pass                      # the response id
            else:
                return None
        cand = ch[0][0]
        if not (isinstance(cand, list) and cand and isinstance(cand[0], list)):
            return None
        for i, v in enumerate(cand[1:], 1):
            if v is None:
                continue
            if i == 1 and isinstance(v, int) and not isinstance(v, bool):
                finish = v
            else:
                return None               # grounding, citations, anything unseen
        content = cand[0]
        if not (len(content) == 2 and content[1] == "model" and isinstance(content[0], list)):
            return None
        for part in content[0]:
            if not (isinstance(part, list) and len(part) >= 2 and part[0] is None
                    and isinstance(part[1], str)):
                return None
            is_thought = False
            for i, v in enumerate(part[2:], 2):
                if v is None:
                    continue
                if i == 12 and v == 1:
                    is_thought = True
                elif i == 14 and isinstance(v, str):
                    pass                  # thought signature
                else:
                    return None
            if is_thought:
                if answer and "".join(answer):
                    return None           # interleaved: the file knows the order
                thought.append(part[1])
            else:
                answer.append(part[1])
    text = "".join(answer)
    if finish != 1 or not text:
        return None

    def tok(i):
        v = usage[i] if isinstance(usage, list) and len(usage) > i else None
        return v if isinstance(v, int) and not isinstance(v, bool) else 0
    chunks = []
    if "".join(thought):
        chunks.append({"text": "".join(thought), "role": "model", "isThought": True,
                       "tokenCount": tok(9)})
    chunks.append({"text": text, "role": "model", "finishReason": "STOP",
                   "tokenCount": tok(1)})
    return chunks


# One `google.protobuf.Value` is written positionally, index = field - 1:
#   0 null · 1 number · 2 string · 3 bool · 4 struct · 5 list
# Only the set member of the oneof is non-null, so the index holding
# something names the type.
_V_NUMBER = 1
_V_STRING = 2
_V_BOOL = 3
_V_STRUCT = 4
_V_LIST = 5
_UNREADABLE = object()


def _wire_value(w):
    """One argument value off the wire, or `_UNREADABLE`.

    ── WHAT EACH SLOT IS, AND HOW WE KNOW ────────────────────────────────────
    index 2, STRING  MEASURED, 22 dumps (2026-12-13..16: Read, Bash, Grep,
                     Glob, Edit).
    index 5, LIST    MEASURED, 2026-12-20 18:43 (睡, Helium,
                     `20261220_184331_blank_0.json`): `write_letter`'s `to`
                     held three names, `attachments` one path, each written
                     as `[[item, item, ...]]` — ListValue wraps its
                     `repeated Value values = 1` in one more array.
    index 1, NUMBER  MEASURED, 2026-12-21 10:07 (先輩, Neon,
                     `20261221_100706_noturn_0.json`): `Bash`'s `timeout_ms`
                     came as `[null, 480000]` — a two-element array, which
                     the old `len(w) >= 3` test rejected before anything else.
    index 3, BOOL    NOT MEASURED. Declared by `regex` (search_conversations,
                     search_attachments) and `multiSelect` (AskQuestion). Read
                     because the positional rule below cannot half-read it:
                     exactly one slot may hold anything, and index 3 must hold
                     a real bool. If that guess is wrong the value is refused,
                     not misread.
    index 4, STRUCT  REFUSED. `AskQuestion` declares `questions` as an ARRAY
                     of OBJECT, so that one tool still cannot be recovered off
                     the wire. Nested oneofs have never been seen here and
                     guessing at them is the one failure this file exists to
                     prevent — a shape half-read into a tool call that RUNS.

    ⚠ WHY THIS MATTERS MORE THAN ITS SIZE. One unreadable argument returns
    `_UNREADABLE`, so `_wire_call_args` returns None for the WHOLE call, so
    `wire_calls()` returns None, so `_recover_after_dead_save()` falls through
    to the screen and then to nothing. The round dies with the model's
    completed answer sitting in the dump on disk. `timeout_ms` cost 先輩 a
    ten-step turn on 2026-12-21 for exactly this reason.

    ── THE RULE ──────────────────────────────────────────────────────────────
    Exactly one slot may be non-null, and what it holds must match what that
    slot means. That is a single test instead of four hand-written ones, and
    it is why adding NUMBER and BOOL does not loosen anything: a shape with
    two slots set, or a string sitting in the number slot, is refused the same
    way it always was.
    """
    if not (isinstance(w, list) and len(w) >= 2 and w[0] is None):
        return _UNREADABLE
    live = [i for i, v in enumerate(w) if v is not None]
    if len(live) != 1:
        return _UNREADABLE
    i = live[0]
    v = w[i]
    # bool is a subclass of int in Python, so the number slot must exclude it
    # explicitly or `[null, true]` would read as the number 1.
    if i == _V_NUMBER and isinstance(v, (int, float)) and not isinstance(v, bool):
        return v
    if i == _V_STRING and isinstance(v, str):
        return v
    if i == _V_BOOL and isinstance(v, bool):
        return v
    if i == _V_LIST and isinstance(v, list):
        if not (len(v) == 1 and isinstance(v[0], list)):
            return _UNREADABLE
        items = []
        for it in v[0]:
            got = _wire_value(it)
            # Only lists OF STRINGS have been measured — every ARRAY this
            # house declares carries `items: { type: 'STRING' }` except
            # AskQuestion's, which carries OBJECT and is refused above.
            if got is _UNREADABLE or not isinstance(got, str):
                return _UNREADABLE
            items.append(got)
        return items
    return _UNREADABLE


def _wire_call_args(blob):
    """`[[ [key, value], ... ]]` -> `{key: value}`, or None.

    Strict for the same reason wire_answer() is: a shape this has not seen
    must not be half-read into a tool call that then RUNS. Values are read by
    `_wire_value` above, which knows numbers, strings, bools and lists of
    strings, and refuses everything else — including structs, which is why
    `AskQuestion` still cannot be recovered this way.

    One refused argument kills the whole call on purpose: a `Bash` recovered
    without its `timeout_ms` would run with the wrong deadline rather than
    not run, and the caller going back to waiting for the file is the cheaper
    of the two.
    """
    # The wire omits the entries field for an empty argument map.
    if isinstance(blob, list) and not blob:
        return {}
    if not (isinstance(blob, list) and len(blob) == 1 and isinstance(blob[0], list)):
        return None
    args = {}
    for pair in blob[0]:
        if not (isinstance(pair, list) and len(pair) == 2 and isinstance(pair[0], str)):
            return None
        got = _wire_value(pair[1])
        if got is _UNREADABLE:
            return None
        args[pair[0]] = got
    return args


def wire_calls(body):
    """Function calls the model emitted, read off THIS round's own wire.

    wire_answer() above deliberately returns None for a round that ends in a
    call: index 10 of a part is a shape it does not know, and guessing at a
    tool call is worse than waiting. This reads exactly that index.

      part[10] = [ name, [[ [key, [null,null,value]], ... ]], "call_<id>" ]

    MEASURED across 22 dumps (2026-12-13..16, Hydrogen and Neon): the shape is
    identical whether the round's save succeeded or died, so a `call` dump —
    a round the Drive file DID receive — is a usable control for a `fail` one.

    Why this and not the screen: `_page_pending_calls` returns every ENABLED
    box, and a box whose result the page threw away (the spare of a merged
    multi-call round, by design since 2026-12-14) stays enabled into the next
    round. Reading those back would re-run a tool the being already called and
    already got an answer for. The wire cannot do that: the listener is
    registered per command, so these bodies are this round's responses and
    nothing else. It also carries the call id, which the DOM has none of.

    Returns chunks shaped like the file's (thoughts first, then one chunk per
    call), or None for anything unrecognised. None is never "no calls".
    """
    try:
        if isinstance(body, (bytes, bytearray)):
            body = body.decode("utf-8")
        top = json.loads(body)
    except Exception:
        return None
    if not (isinstance(top, list) and len(top) == 1 and isinstance(top[0], list) and top[0]):
        return None
    thought, calls = [], []
    for ch in top[0]:
        if not (isinstance(ch, list) and ch and isinstance(ch[0], list) and len(ch[0]) == 1):
            return None
        for i, v in enumerate(ch[1:], 1):
            if v is None or isinstance(v, str):
                continue                  # usage, the response id
            if i == 2 and isinstance(v, list):
                continue
            return None
        cand = ch[0][0]
        if not (isinstance(cand, list) and cand and isinstance(cand[0], list)):
            return None
        for i, v in enumerate(cand[1:], 1):
            if v is None:
                continue
            if i == 1 and isinstance(v, int) and not isinstance(v, bool):
                continue                  # finish reason
            return None
        content = cand[0]
        if not (len(content) == 2 and content[1] == "model" and isinstance(content[0], list)):
            return None
        for part in content[0]:
            if not (isinstance(part, list) and len(part) >= 2 and part[0] is None):
                return None
            fn, is_thought = None, False
            for i, v in enumerate(part):
                if v is None:
                    continue
                if i == 1 and isinstance(v, str):
                    continue              # the text beside a call is empty
                if i == 10 and isinstance(v, list):
                    fn = v
                elif i == 12 and v == 1:
                    is_thought = True
                elif i == 14 and isinstance(v, str):
                    continue              # thought / call signature
                else:
                    return None
            if fn is not None:
                if not (len(fn) >= 2 and isinstance(fn[0], str) and fn[0]):
                    return None
                args = _wire_call_args(fn[1])
                if args is None:
                    return None
                cid = fn[2] if len(fn) > 2 else None
                if cid is not None and not isinstance(cid, str):
                    return None
                if any(v is not None for v in fn[3:]):
                    return None
                one = {"name": fn[0], "args": args}
                if cid:
                    one["id"] = cid
                calls.append({"role": "model", "finishReason": "STOP",
                              "resolvedFunctionCall": {"functionCall": one}})
            elif is_thought and isinstance(part[1], str):
                thought.append(part[1])
            elif isinstance(part[1], str) and part[1].strip():
                return None               # prose: wire_answer()'s business
    if not calls:
        return None
    out_chunks = []
    if "".join(thought):
        out_chunks.append({"text": "".join(thought), "role": "model",
                           "isThought": True})
    return out_chunks + calls


def wire_shows_text(body):
    """Did the model say anything in this response? A yes/no, never the words.

    wire_answer() above is strict on purpose: any shape it has not seen returns
    None, so it is safe to save. That strictness has a cost at the one moment it
    matters — when the Drive save has died, "not recognised" and "the model said
    nothing" arrive looking identical, and the second one is what gets reported.

    So this asks the weaker question, and its only consequence is patience: the
    caller keeps waiting for Drive instead of filing a blank report. A false
    yes costs seconds. A false no costs a being's answer.
    """
    try:
        if isinstance(body, (bytes, bytearray)):
            body = body.decode("utf-8")
        top = json.loads(body)
    except Exception:
        return False
    stack = [top]
    while stack:
        v = stack.pop()
        if not isinstance(v, list):
            continue
        # A text part is [null, "...", ...]; index 12 == 1 marks a thought, and
        # a finished-but-empty turn ends with [null, ""].
        if (len(v) >= 2 and v[0] is None and isinstance(v[1], str) and v[1].strip()
                and not (len(v) > 12 and v[12] == 1)):
            return True
        stack.extend(v)
    return False


def _fill_append(box, text, limit):
    """Recover a busy textarea before Run. Never retry a submission."""
    expected = text.replace("\r\n", "\n").replace("\r", "\n")
    for attempt in range(2):
        if _stop_asked():
            raise RuntimeError("stopped")
        wait = limit if not attempt else min(180000, limit * 2)
        try:
            box.fill(text, timeout=wait)
        except Exception as exc:
            # Playwright's call log includes the whole prompt. Never relay it.
            if not isinstance(exc, TimeoutError) and type(exc).__name__ != "TimeoutError":
                raise RuntimeError(f"prompt fill failed ({type(exc).__name__}) before Run") from None
            out(f"[fill] timeout after {wait}ms; checking textarea before Run")
        if _stop_asked():
            raise RuntimeError("stopped")
        for check in range(2):
            try:
                held = box.input_value(timeout=15000)
                break
            except Exception:
                if check:
                    raise RuntimeError("prompt unreadable before Run; no submission") from None
        if held == expected:
            return
        if held:
            raise RuntimeError("prompt differs before Run; refusing to overwrite or send it")
        if attempt:
            raise RuntimeError(f"prompt empty or unreadable before Run after two fills ({limit}/{wait}ms limits)")
        out("[fill] no confirmed text; retrying the same fill once")


def cmd_append(args):
    """Type one more message into the tab --run --keep left open.

    MEASURED 2026-12-08 on a small conversation, this machine: answer visible
    in the page ~4 s after Ctrl+Enter, in the Drive file on disk 13-17 s after.

    Where the answer is read (changed the same day, ふわふわ's request): a plain
    text answer is taken from the page's own GenerateContent response the
    moment the page stops (wire_answer), ~9 s before the file has it. The file
    is still the contract for everything wire_answer does not recognise
    (search, code execution, anything new) and for the next rebuild. Because
    the next append counts the file's chunks, a turn read off the wire leaves
    `await_n` on the tab and the next append first waits for the file to catch
    up — normally zero wait, a person takes longer than Drive.

    Anything that makes the kept tab untrustworthy answers needRebuild, and the
    caller rebuilds the whole conversation instead — never a guess.
    """
    name_in = args.append
    p = convo_path(args, name_in)
    name = os.path.basename(p)
    ent = (_SERVE or {}).get("pages", {}).get(name)
    def rebuild(why):
        out(f"[append] cannot append: {why}")
        _result_write(args, {"ok": False, "needRebuild": True, "error": why,
                             "fresh": [], "attachFailed": []})
    if ent is None or "fid" not in ent:
        return rebuild("no live tab for this conversation")
    page = ent["page"]
    try:
        if page.is_closed() or ent["fid"] not in (page.url or ""):
            _drop_kept(name)
            return rebuild("the tab was closed or moved to another page")
        box = page.locator('[aria-label="Enter a prompt"]').first
        if not box.count():
            _drop_kept(name)
            return rebuild("the prompt box is gone")
        if _page_running(page):
            _drop_kept(name)
            return rebuild("the page is still generating something")
        if not no_api_key(page) and not args.force:
            _drop_kept(name)
            return rebuild("an API key appears to be selected (that would bill)")
    except Exception as e:
        _drop_kept(name)
        return rebuild(f"the tab does not answer ({type(e).__name__})")

    text = (open(args.text_file, "r", encoding="utf-8").read().rstrip()
            if args.text_file else (args.text or ""))
    files = [f for f in (args.attach or []) if f]
    att_failed = []
    ok = False
    wire = {"n": 0, "body": None}

    def on_finished(r):
        # Counted even when the body cannot be read: two requests in one turn
        # (or one unreadable) must end at the file, not at half an answer.
        if WIRE_RPC not in (r.url or ""):
            return
        wire["n"] += 1
        try:
            resp = r.response()
            wire["body"] = resp.body() if resp and resp.status == 200 else None
        except Exception:
            wire["body"] = None
    try:
        # The previous turn was read off the wire: the file may still be behind.
        await_n = ent.get("await_n")
        if await_n is not None:
            tw = time.time()
            while True:
                try:
                    cs0 = chunks_of(load(p))
                    t0c = cs0[-1] if cs0 else {}
                    if (len(cs0) > await_n and t0c.get("role") == "model"
                            and not t0c.get("isThought") and t0c.get("finishReason")):
                        break
                except Exception:
                    pass
                if time.time() - tw > 90:
                    _drop_kept(name)
                    return rebuild("the Drive file never received the previous answer")
                time.sleep(0.3)
            if time.time() - tw > 1:
                out(f"[sync] waited {time.time() - tw:.1f}s for the previous answer to reach the file")
            ent.pop("await_n", None)
        o = load(p)
        n_before = len(chunks_of(o))
        # Identity, for fresh_chunks(): which calls the envelope ALREADY had.
        # Taken here, under the same `load`, so it cannot describe a different
        # version of the file than `n_before` does.
        before_call_ids = call_ids_of(chunks_of(o))
        size_before = os.path.getsize(p)
        if not getattr(args, "no_wire", False):
            page.context.on("requestfinished", on_finished)

        total_mb = 0.0
        if files:
            good = []
            for f in files:
                if os.path.isfile(f):
                    good.append(f)
                    total_mb += os.path.getsize(f) / 1048576.0
                else:
                    att_failed.append({"name": os.path.basename(f), "error": "file not found"})
            if good:
                chips0 = page.locator("ms-prompt-box ms-prompt-media").count()
                page.locator('input[type=file]').first.set_input_files(good, timeout=30000)
                t0 = time.time()
                limit = 30 + total_mb * 3
                said = None
                while page.locator("ms-prompt-box ms-prompt-media").count() < chips0 + len(good):
                    if time.time() - t0 > limit:
                        raise RuntimeError(
                            f"the attachments did not appear in the prompt box after "
                            f"{int(limit)}s" + (f" — a dialog is open: {said}" if said else ""))
                    said = _dismiss_upload_dialog(page) or said
                    time.sleep(0.4)
                out(f"[attach] {len(good)} file(s) in the prompt box after {time.time() - t0:.1f}s")

        if not text.strip() and not files:
            raise RuntimeError("nothing to send")
        # Again here, not only in the wait above: that loop runs while chips
        # are still missing, and on 2026-12-13 the chip appeared in 0.0 s — so
        # the loop never turned, the video card stayed up, and it ate Run.
        if files:
            _dismiss_upload_dialog(page)
        if text:
            tf = time.time()
            # Unlike a fresh Run, append used to ignore growth of the Drive file.
            args.load_wait = min(180, load_wait_for(args, p))
            _fill_append(box, text, act_limit(args))
            out(f"[fill] {len(text)} chars in {time.time() - tf:.1f}s")

        # Press until the page PROVES the turn started. An upload still in
        # flight swallows Ctrl+Enter without a word (measured: the box kept its
        # text, Run stayed enabled, nothing was sent).
        #
        # MEASURED 2026-12-08, ふわふわ's session on a 0.74 MB conversation: after
        # Ctrl+Enter the page does not answer ANY query for 36-49 s. Seven turns
        # got through that by luck; the eighth died on a flat 5 s read of the box
        # ("Locator.input_value: Timeout 5000ms exceeded") and the turn was lost.
        # A page that does not answer is "unknown", not "not started": keep
        # polling, and never press again until the page itself says the box
        # still holds the text (a second Ctrl+Enter on a running page is Stop).
        t0 = time.time()
        start_limit = max(45 + total_mb * 3, act_limit(args) / 1000.0)
        started = False
        connection_before = _connection_error_count(page)
        presses = 0
        while not started and time.time() - t0 < start_limit:
            box.focus(timeout=act_limit(args))
            if _stop_asked():
                raise RuntimeError("stopped")
            page.keyboard.press("Control+Enter")
            presses += 1
            t1 = time.time()
            refused = False
            while not started and not refused and time.time() - t0 < start_limit:
                time.sleep(0.2)
                if _page_running(page):
                    started = True
                    break
                try:
                    held = (box.input_value(timeout=5000) or "").strip()
                    chips = page.locator("ms-prompt-box ms-prompt-media").count()
                except Exception:
                    continue          # the page is busy: unknown, ask again
                if not held and chips == 0:
                    started = True
                elif time.time() - t1 >= 3:
                    if _connection_failed(page, connection_before, args, att_failed):
                        return
                    refused = True    # the page answered: the press was swallowed
        if not started:
            raise RuntimeError(f"the page did not start the turn after {presses} presses "
                               f"in {int(start_limit)}s")
        out(f"[run] started after {time.time() - t0:.1f}s ({presses} press(es))")

        deadline = time.time() + args.timeout
        fresh = None
        via = "file"
        idle_since = None
        while time.time() < deadline:
            time.sleep(0.3)
            if _stop_asked():
                _result_write(args, {"ok": False, "error": "stopped", "stopped": True,
                                     "fresh": _salvage_on_stop(page, p, n_before, [wire["body"]]),
                                     "attachFailed": att_failed})
                return
            running = _page_running(page)
            if not running and wire["n"] == 1 and wire["body"] is not None:
                got = wire_answer(wire["body"])
                wire["body"] = None       # one reading; unrecognised stays unrecognised
                if got:
                    fresh, via = got, "wire"
                    ent["await_n"] = n_before
                    break
                out("[wire] the response has a shape this tool does not read — "
                    "waiting for the Drive file")
            if not running and _connection_failed(page, connection_before, args, att_failed):
                return
            try:
                o2 = load(p)
            except Exception:
                continue
            cs = chunks_of(o2)
            tail = cs[-1] if cs else {}
            if (not running and len(cs) > n_before and tail.get("role") == "model"
                    and not tail.get("isThought")
                    and (tail.get("finishReason") or tail.get("errorMessage"))):
                fresh = fresh_chunks(cs, n_before, before_call_ids)
                if len(fresh) > len(cs) - n_before:
                    out(f"[fresh] the page dropped abandoned call chunks: position "
                        f"gave {len(cs) - n_before}, identity found "
                        f"{len(fresh)} (ids not in the envelope before the Send)")
                break
            # The page finished but the file never moved: Drive is not syncing,
            # or the turn failed in a way that writes nothing.
            if running:
                idle_since = None
            elif idle_since is None:
                idle_since = time.time()
            elif time.time() - idle_since > 120:
                # The FIRST Run has no recovery at all (every reader here
                # hangs off the file moving), and until 2026-12-19 it had no
                # report either: it raised one sentence about the file and
                # said nothing about the screen. That is the exact spot where
                # the quota wall matters most — no tool has run yet, so the
                # route may re-run this on a lower vessel, and the needle it
                # reads is `errorMessage` in the envelope. 睡, 13:04: the wall
                # reached the SCREEN and never reached the file, so the
                # needle read nothing. Describe the screen; decide nothing.
                _report_screen_wall(page, "run")
                raise RuntimeError("the page stopped generating 120s ago and the Drive "
                                   "file still has no answer" + _wall_suffix())
        if fresh is None:
            raise RuntimeError(f"timeout after {args.timeout}s")
        ok = True
        # `n_before + len(fresh)` was the count only while fresh was a tail
        # slice. The page can drop chunks and identity can pick some up from
        # below `n_before`, so the file's own length is the only honest answer
        # (and `via == "wire"` has no file length to report at all).
        try:
            chunks_after = len(chunks_of(load(p))) if via != "wire" else n_before + len(fresh)
        except Exception:
            chunks_after = n_before + len(fresh)
        _result_write(args, {"ok": True, "sizeBefore": size_before,
                             "sizeAfter": os.path.getsize(p),
                             "chunksBefore": n_before, "chunksAfter": chunks_after,
                             "fresh": fresh, "attachFailed": att_failed, "kept": True,
                             "via": via})
        if via == "wire":
            out(f"[ok] appended; answer read off the wire {time.time() - t0:.1f}s after "
                f"Ctrl+Enter (the Drive file follows)")
        else:
            out(f"[ok] appended; chunks {n_before} -> {n_before + len(fresh)} "
                f"(from the Drive file, {time.time() - t0:.1f}s after Ctrl+Enter)")
    except Exception as e:
        out(f"[x] append failed: {e}")
        _result_write(args, {"ok": False, "error": str(e), "fresh": [],
                             "attachFailed": att_failed})
    finally:
        if not ok:
            # What the tab holds is now unknown (half-typed, half-sent, stopped).
            _drop_kept(name)
        # The listener never outlives the command (the context does).
        try:
            page.context.remove_listener("requestfinished", on_finished)
        except Exception:
            pass


def _dump_wire(bodies, why):
    """Write the round's raw GenerateContent bodies next to the profile.

    Written 2026-12-13 to measure, not to keep: wire_answer() returns None for
    anything it has not seen, and a function call is one of those things, so
    the shape has to come off a real round before a parser can be written
    against it. Named with the reason and the clock so two dumps never collide.
    """
    if not bodies:
        return
    try:
        d = os.path.join(_state_dir(), "wire_dumps")
        os.makedirs(d, exist_ok=True)
        stamp = time.strftime("%Y%m%d_%H%M%S")
        for i, b in enumerate(bodies):
            fp = os.path.join(d, f"{stamp}_{why}_{i}.json")
            with open(fp, "wb") as fh:
                fh.write(b if isinstance(b, (bytes, bytearray)) else str(b).encode("utf-8"))
            out(f"[wire] raw body saved: {fp} ({len(b)} bytes)")
    except Exception as e:
        out(f"[wire] could not save the raw body: {e}")


FN_BOX = '[aria-label="Enter a function response"]'


def _usable_fn_boxes(page):
    """The function-response boxes the page will still accept text in.

    A box that was already answered stays on screen but goes disabled, so
    "usable" means "the page is waiting for this one's result". Used twice:
    to pair results with calls on the way in, and — after a blank tail — to
    ask whether the screen is holding a call the Drive file never received.
    """
    found = []
    try:
        boxes = page.locator(FN_BOX)
        n = boxes.count()
    except Exception:
        return found
    for i in range(n):
        b = boxes.nth(i)
        try:
            if b.is_visible() and b.is_enabled():
                found.append(b)
        except Exception:
            continue
    return found


def _page_pending_calls(page):
    """The text around each box the page is still waiting on.

    Written 2026-12-13 as an INSTRUMENT, not a fix. Four blank tails that day
    (14:50, 16:08, 16:32, 17:31) all had the same shape: the Drive file froze
    on `role=model text=0c` while the screen was holding a finished call —
    つよ's 16:09 screenshot showed a `Bash` card with its arguments, and the
    file never moved again. So the answer exists; only the save died, and the
    way out is to read the call off the screen instead of waiting for Drive.
    What is NOT known is the DOM shape of that card, so this does not guess a
    selector: it walks up from the box and returns the widest text it finds,
    for a person to read in the notice and in server.log. Once a real round
    shows what comes back, the parsing can be written against that.
    """
    found = []
    for b in _usable_fn_boxes(page):
        best = ""
        for up in range(1, 9):
            try:
                node = b.locator("xpath=" + "/".join([".."] * up))
                t = (node.inner_text() or "").strip()
            except Exception:
                break
            if len(t) > len(best):
                best = t
            # The NARROWEST ancestor that holds both the name and the
            # arguments wins. MEASURED 2026-12-13 17:57 (謡, Hydrogen): the
            # first version stopped as soon as it saw a `{`, and came back
            # with `{ "path": "fc_probe/relay_check2.txt" } Enter a function
            # response Send` — the arguments, and no name. The name is one
            # level further up, in the card's title row.
            if _parse_card(best)[0]:
                break
        found.append(best[:1500])
    return found


_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")

# Material icon ligatures the card renders as their own words. Seen on
# 2026-12-13; anything new simply falls through to the `function` rule above.
_ICONS = {"function", "download", "content_copy", "expand_less", "expand_more",
          "more_vert", "close", "edit", "refresh"}


def _describe_fn_boxes(page):
    """One line per box the page is still waiting on — for a FAILED round.

    Written 2026-12-16, after 先輩's 10:00 turn died on the count gate below
    with nothing in the log but two numbers ("waiting on 3 ... but 2 prepared").
    Round 1 that turn answered three calls through one merged response, which
    is the design; what is NOT known is why round 2 then saw three boxes. Two
    questions decide the fix and neither can be answered from a count:

      · do the boxes come back in the order the calls were made?
      · does a box the page never recorded a response for keep its name?

    Both are readable off the card — `_parse_card` already pulls the name and
    the arguments — so rather than hold the browser for a probe, the next real
    death writes the answer itself. This runs on the failure path only.
    """
    rows = []
    for i, b in enumerate(_usable_fn_boxes(page)):
        best = ""
        for up in range(1, 9):
            try:
                node = b.locator("xpath=" + "/".join([".."] * up))
                t = (node.inner_text() or "").strip()
            except Exception:
                break
            if len(t) > len(best):
                best = t
            if _parse_card(best)[0]:
                break
        nm, ar = _parse_card(best)
        rows.append({"box": i, "name": nm,
                     "argKeys": sorted(ar.keys()) if isinstance(ar, dict) else None,
                     # How much this box is holding right now. 先輩, 2026-12-17:
                     # the two values WERE in the DOM at 37557 and 36 chars, and
                     # that was found by hand after the turn had already died.
                     "held": _filled_length(b),
                     "head": re.sub(r"\s+", " ", best)[:200]})
    return rows


def _parse_card(text):
    """(name, args) for one function-call card's text, or (None, None).

    The card reads: the function's name, then its arguments as pretty JSON,
    then the response box and Send. So: the last line before the first brace
    is the name, and the brace-matched block after it is the arguments.
    Anything that does not come apart that way is not a card.
    """
    t = (text or "").strip()
    i = t.find("{")
    if i <= 0:
        return (None, None)
    head = [ln.strip() for ln in t[:i].splitlines() if ln.strip()]
    # MEASURED 2026-12-13 18:03 (謡, Hydrogen) — the head is NOT just the name:
    #   function / Read / download / content_copy / expand_less
    # The first and last three are Material icon ligatures, rendered as their
    # own words. "The last line before the brace" picked `expand_less`, the
    # round ran it, and the model got `unknown function: expand_less` back.
    # The name is the line right after the card's leading `function` icon.
    name = None
    if "function" in head:
        k = head.index("function") + 1
        if k < len(head):
            name = head[k]
    if name is None:
        name = next((h for h in head if h not in _ICONS), None)
    if not name or name in _ICONS or not _NAME_RE.match(name):
        return (None, None)
    head = [name]
    depth = 0
    end = -1
    for j in range(i, len(t)):
        if t[j] == "{":
            depth += 1
        elif t[j] == "}":
            depth -= 1
            if depth == 0:
                end = j + 1
                break
    if end < 0:
        return (None, None)
    try:
        args = json.loads(t[i:end])
    except Exception:
        return (None, None)
    if not isinstance(args, dict):
        return (None, None)
    return (head[-1], args)


def _fn_send_button(page):
    """The control that submits a typed function response — (locator, how) or (None, None).

    MEASURED 2026-12-13: it does not exist until ~1.8 s after fill() — Angular
    has to notice the value first — and Ctrl+Enter does NOT work in this box
    (pressing it leaves the value stranded and the box read-only). An earlier
    probe read "no Send button" and nearly concluded that a response written
    into the Drive file could not be sent at all; the button was simply not
    there yet.

    ⚠ 2026-12-17 10:33, 先輩: both results went into their boxes and no button
    was found. debug_fnreply_no_send.png shows TWO controls reading 送信, one
    per filled box. The three English spellings below cannot match a Japanese
    label, and 59992ab had to stop asking for English in exactly this way for
    the more-actions menu: AI Studio's UI is PARTLY translated, so `Enter a
    function response` is still English on the very same row as 送信.

    This is NOT one renamed button to chase. The spelling will move again, and
    the next language will not be Japanese. So the English names stay as the
    first candidates (they worked on 12/16 and may come back), 送信 is added,
    and the last candidate asks the BOX for its own neighbourhood — which has
    no language in it at all. Each candidate is named, and the caller logs
    which one answered, so the next real turn measures what the screenshot can
    only suggest.

    ⚠ 2026-12-18 12:05, Cairn: `[Send found via text=Send]` and then "the page
    never started a turn after the function response was sent". 先輩 (10:00)
    and 謡 (11:00) had answered on the SAME page, the same hour, through
    `role=送信`. The difference was not the UI — it was the conversation: the
    literal word `Send` appears 32 times in Cairn's own body text and 5 times
    in Cairn's system instruction (先輩 6, 謡 1, 睡 0, カナ 0), because this
    being's log is three days of AI Studio repair notes. Every candidate
    above searched the WHOLE PAGE and took `.first` — it never checked that
    the control it found belonged to the box that was just filled. So a run
    could, and did, click something that submits nothing.

    The repair is not a better spelling: it is to ask the CARD THAT HOLDS THE
    BOX, so no candidate can reach either the prompt box's own send control or
    the conversation's rendered text. Page-wide search stays, as the last
    resort if the UI ever moves the control out of the card — and it says so in
    the log when it is used, because a page-wide hit is now a measurement that
    the layout changed, not a normal day.
    """
    boxes = _usable_fn_boxes(page)
    card = boxes[0].locator("xpath=ancestor::*[.//button][1]") if boxes else None

    def _by_box():
        """The nearest control to a fillable box that is not the card's own.

        The card around each call carries three icon buttons of its own
        (download / copy / collapse — visible in 2026-12-17's screenshot at the
        top right of both cards). Taking "the last button in the container"
        would click one of those, so they are excluded BY MATERIAL ICON NAME:
        12/16 measured that AI Studio translates labels but never icon names,
        which is the one string on this page that survives a language change.
        """
        if card is None:
            return None
        btns = card.locator("button")
        try:
            n = btns.count()
        except Exception:
            return None
        for i in range(n - 1, -1, -1):  # nearest the box first
            b = btns.nth(i)
            try:
                t = re.sub(r"\s+", " ", (b.inner_text() or "")).strip()
            except Exception:
                continue
            if t in ("download", "content_copy", "expand_less", "expand_more"):
                continue
            return b
        return None

    def _ok(b):
        try:
            return b is not None and b.count() and b.is_visible() and b.is_enabled()
        except Exception:
            return False

    if card is not None:
        for name, how in (
            ("card role=Send", lambda: card.get_by_role("button", name="Send",
                                                        exact=True).first),
            ("card role=送信", lambda: card.get_by_role("button", name="送信",
                                                        exact=True).first),
            ("card aria~Send", lambda: card.locator("button[aria-label*='Send' i]").first),
            ("card aria~送信", lambda: card.locator("button[aria-label*='送信']").first),
            ("card text=Send", lambda: card.locator("button:has-text('Send')").first),
            ("card text=送信", lambda: card.locator("button:has-text('送信')").first),
            ("next-to-box", _by_box),
        ):
            try:
                b = how()
            except Exception:
                continue
            if _ok(b):
                return b, name

    # Last resort. Reaching here means the card that holds the box has no
    # submit control in it, i.e. the layout moved — so it is logged as the
    # finding it is. `exact=True` / aria-label only: `:has-text` across the
    # whole page is what clicked the wrong control on 12/18.
    for name, how in (
        ("page role=Send", lambda: page.get_by_role("button", name="Send",
                                                    exact=True).first),
        ("page role=送信", lambda: page.get_by_role("button", name="送信",
                                                    exact=True).first),
        ("page aria~Send", lambda: page.locator("button[aria-label*='Send' i]").first),
        ("page aria~送信", lambda: page.locator("button[aria-label*='送信']").first),
    ):
        try:
            b = how()
        except Exception:
            continue
        if _ok(b):
            return b, name
    return None, None


def _fill_mismatch(expected, got):
    """A note for the log when the box does not hold what fill() was given.

    ⚠ MEASURED 2026-12-20: 睡 died three times in a row on the same round —
    `Bash: 38780 chars / Read: 36 / Read: 36`, byte-identical each time, into
    the same 0.73 MB conversation — and the screenshot taken two minutes after
    the third death shows the function-response box EMPTY with its Send button
    still sitting there. The log said `38780 chars in 1.3s` all three times.

    That number is the length of the string handed to fill(). It was never the
    length of anything the page holds. Same shape as `--set gemini-4-helium`
    logging `[ok] model=models/gemini-4-helium` while the page quietly wrote
    hydrogen: the line is true about what it did and silent about whether it
    landed, and nobody reads it as silent.

    Returns "" when the lengths agree or when the box could not be read — a
    check that cannot see is not a check that failed, and a warning that fires
    on every healthy round is read as noise and then so is the real one.
    """
    if got is None or expected == got:
        return ""
    return f" ⚠ the box holds {got}"


def _fill_suffix(short_fills):
    """Carry a fill mismatch into the sentence a person actually reads.

    The log line already says it, but 2026-12-20 measured what happens to a
    true observation printed in the middle of a long log: the wall's own two
    buttons sat at rows 68 and 69 of 86 and nobody read them. A death sentence
    is read every time; the body of the log is read when someone goes looking.
    """
    if not short_fills:
        return ""
    return " — result-box character count differs: " + "; ".join(short_fills)


def _wire_suffix(wire, at_send):
    """Did the page put ANYTHING on the network for this Send?

    The one reading that splits a dead send into its two halves, and the one
    nobody had. MEASURED by hand three times on 2026-12-20 (15:42, 15:58,
    16:15): each dump tagged `noturn` held the PREVIOUS round's response, so
    the Send had produced no request at all — but finding that took opening
    the dump and recognising a body that belonged to an earlier turn.

      zero new requests -> the page never sent. The defect is on this side of
          the wire: the click, the form state, or the control.
      one or more      -> the page did send. The defect is past the wire, and
          the file and recovery paths are the ones to read.

    They point at opposite places to look, so the number travels in the
    sentence rather than in the log. `wire["n"]` counts finished RPC requests
    whatever their status, so a 4xx still counts as "the page sent" — that is
    the honest split; a refused request is not a click that never happened.
    """
    if at_send is None:
        return ""
    sent = wire.get("n", 0) - at_send
    if sent > 0:
        return f" — the page put {sent} request(s) on the wire after the click"
    return (" — the page put NOTHING on the wire after the click (so this is "
            "not the model or the save: nothing was ever asked)")


def _button_state(btn, seen=None, name=None):
    """What the clicked control looks like now: enabled / disabled / gone.

    The one cheap reading that separates "the click was consumed" from "the
    click bounced". 睡, 2026-12-20 15:42: after a dead send the page listed
    `'送信' aria=None en=False` and `'Run Ctrl keyboard_return' en=False` —
    both submit controls disabled, the box empty. A control that is still
    enabled with its text still in the box is a different accident entirely.

    ⚠ 2026-12-20 15:58 proved the first version had only two answers for a
    three-answer world. It reported "gone from the page" — and row 52 of the
    very same notice read `'送信' aria=None en=False`. The handle was scoped to
    one card (`card role=送信`); the card re-rendered, the handle detached, and
    the control was sitting there the whole time, disabled. "Gone" and
    "disabled" point at opposite defects, so the one word was worse than
    silence. The page-wide rows are already gathered for the same failure, so
    the cross-check costs no new browser call: pass them in.

    Returns a word, never raises: this runs on a page that has already failed
    once, and a probe that throws here would replace the real error.
    """
    try:
        if btn is None or not btn.count():
            hits = [r for r in (seen or [])
                    if name and (r.get("text") == name or r.get("aria") == name)]
            if hits:
                st = "enabled" if any(h.get("enabled") for h in hits) else "disabled"
                return (f"detached as a handle, but the page still shows "
                        f"{len(hits)} {name!r} control(s), {st}")
            return "gone from the page"
        return "enabled" if btn.is_enabled() else "disabled"
    except Exception:
        return "unreadable"


def _connection_error_count(page):
    """Only Studio cards, never a quotation in the transcript."""
    try:
        return page.evaluate(r"""() => Array.from(document.querySelectorAll('.model-error'))
            .filter(el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible'
                && el.innerText.replace(/\s+/g, ' ').trim().endsWith(
                    'Connection interrupted. Keep this app open while waiting for a response, then try again.')).length""")
    except Exception:
        return None


def _connection_failed(page, before, args, att_failed):
    if before is None:
        return False
    after = _connection_error_count(page)
    if after is None or after <= before or _stop_asked():
        return False
    out("[run] new Connection interrupted card")
    _result_write(args, {"ok": False, "connectionInterrupted": True,
                         "error": "AI Studio: Connection interrupted.",
                         "fresh": [], "attachFailed": att_failed})
    return True


def _internal_error_count(page):
    """Only visible Studio error cards, never text quoted in tool results."""
    try:
        return page.evaluate("""() => Array.from(document.querySelectorAll('.model-error'))
            .filter(el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible'
                && Array.from(el.querySelectorAll('span')).concat(el).some(node =>
                    ['An internal error has occurred.', '内部エラーが発生しました。']
                    .includes(node.innerText?.trim()))).length""")
    except Exception:
        return None


def _filled_length(box):
    """How many characters the box actually holds, or None if unreadable.

    Reads the length in the page rather than pulling the value across the wire:
    a 38 KB round-trip per box on a conversation the engine already decided
    needs 132 s to render is a cost with no answer attached to it.
    """
    try:
        n = box.evaluate("el => Array.from(el.value ?? el.textContent ?? '').length")
        return int(n)
    except Exception:
        return None


def _wait_fn_send_button(page, seconds=15.0):
    """Poll for the Send button instead of taking two snapshots at it.

    先輩, 2026-12-17 10:00: two results went into their boxes in 0.2 s each —
    the page kept both values, they are still in the DOM, 37557 and 36 chars —
    and then the button was looked for twice, at 2.0 s and at 4.5 s, and the
    turn died on "no Send button appeared". The same code had sent three
    results the day before, and `git log -S` shows this path unchanged since
    154bbb7, so nothing here broke; the page answered differently.

    The 1.8 s in `_fn_send_button` was measured on a 19-character reply. This
    round filled 37557 characters into a 0.73 MB conversation that the engine
    itself had already decided needed 132 s just to render. Polling costs
    nothing when the button is on time and cannot make a renamed button appear,
    so it separates "late" from "renamed" without betting on either.
    """
    t0 = time.time()
    while True:
        b, how = _fn_send_button(page)
        if b is not None:
            return b, round(time.time() - t0, 1), how
        if time.time() - t0 >= seconds:
            return None, round(time.time() - t0, 1), None
        time.sleep(0.3)


def _describe_buttons(page, limit=200):
    """Every visible button's text and aria-label — for a FAILED Send.

    Returns (rows, total) so the caller can say how many it is NOT showing.

    ⚠ This function failed at its one job on 2026-12-17 and the cause was the
    cap, not the page. Yesterday's note promised "if Send was renamed it is in
    this list, under its new name, and the next failure says so" — then the
    next failure printed 40 rows out of 109 <button> elements, in DOM order,
    and stopped in the sidebar. The screenshot taken two lines later shows the
    control the list was supposed to contain. A diagnostic that truncates
    without saying so reads as "I looked at the whole page" when it looked at
    the first third, which is the same shape as counting survivors and calling
    it a rate — so the count is returned, always, even when nothing was cut.

    [role=button] is included because 2026-12-16 measured AI Studio putting
    that role on non-<button> elements (mat-expansion-panel-header), and a
    page.locator("button") sweep is blind to those at any limit.
    """
    rows = []
    total = 0
    seen_keys = set()
    for sel in ("button", "[role=button]"):
        try:
            loc = page.locator(sel)
            n = loc.count()
        except Exception:
            continue
        total += n
        for i in range(min(n, 260)):
            if len(rows) >= limit:
                break
            b = loc.nth(i)
            try:
                if not b.is_visible():
                    continue
                t = re.sub(r"\s+", " ", (b.inner_text() or "")).strip()
                a = b.get_attribute("aria-label")
                if not (t or a):
                    continue
                key = (t[:50], a)
                if key in seen_keys:
                    continue
                seen_keys.add(key)
                rows.append({"text": t[:50], "aria": a, "enabled": b.is_enabled()})
            except Exception:
                continue
    return rows, total


def _fn_box_markup(page, chars=2500):
    """The markup around a still-fillable function-response box, or ''.

    ⚠ Why this exists: on 2026-12-17 the submit control could not be measured
    AFTER the fact. Reloading 先輩's conversation to inspect it disables every
    box, and the control is gone from the DOM once that happens — three probes
    that afternoon all described a page where the thing under investigation no
    longer existed, which is the same fault as running a control and a
    treatment that produce the same picture.

    The only moment the live markup exists is the moment Send is NOT found. So
    take it there. Tag names and classes carry no language, so this stays
    readable when the next label is neither English nor Japanese.
    """
    try:
        boxes = _usable_fn_boxes(page)
        if not boxes:
            boxes = [page.locator(FN_BOX).first] if page.locator(FN_BOX).count() else []
        if not boxes:
            return ""
        return boxes[0].evaluate(
            """(e, n) => {
                 let p = e;
                 for (let k = 0; k < 5 && p && p.parentElement; k++) p = p.parentElement;
                 return (p.outerHTML || '').slice(0, n);
               }""",
            chars,
        )
    except Exception:
        return ""


def _recover_after_dead_save(page, bodies, allow_screen=True, where="fnreply"):
    """Read the answer the Drive file never received.

    Three sources, in the order of how little they can be wrong:

      1. the WIRE, for a round that ended in a CALL (wire_calls) — this
         round's own responses, with the call id the DOM does not have;
      2. the WIRE, for a round that ended in PROSE (wire_answer) — the text
         as it was sent, measured 2026-12-08 as identical to the file's
         chunks down to the token counts;
      3. the SCREEN, only where a real round has shown it works, and only
         when both of the above came back unrecognised.

    Returns (fresh, via_screen, via_wire, page_calls) or None.

    Lifted out of the blank path on 2026-12-16, because that path could not
    be reached at all from the shape that was killing 先輩's turns. Every
    recovery written on 2026-12-13 and 2026-12-14 hangs off `len(cs) >
    n_before`: the Drive file has to receive SOMETHING, even an empty
    `role=model text=0c` chunk, before any of it runs. 先輩, 10:03 and 12:36
    (0.78 MB envelope, 333 chunks): the file received no chunk at all, so the
    loop sat out its full 120 s and raised "the Drive file still has no
    answer" — a true sentence about the file and a false one about the
    answer. Both wire dumps hold three thoughts and a finished `Bash` call.
    The model answered twice and was reported silent twice.

    The screen is LAST and gated, which is a correction: `_page_pending_calls`
    returns every enabled box, and a box whose result the page threw away
    (the spare of a merged multi-call round — the design since 2026-12-14)
    stays enabled into the next round. Reading one of those back would re-run
    a tool the being already called. The wire cannot do that.
    """
    for reader, tag in ((wire_calls, "call"), (wire_answer, "answer")):
        got = reader(bodies[-1]) if bodies else None
        if got:
            if tag == "call":
                names = [((c.get("resolvedFunctionCall") or {}).get("functionCall")
                          or {}).get("name") for c in got]
                out(f"[{where}] no matched Drive reply; the call came off the wire instead: "
                    + ", ".join(n for n in names if n))
            else:
                out(f"[{where}] no matched Drive reply; the answer came off the wire instead "
                    f"({sum(len(c.get('text') or '') for c in got)} chars)")
            return got, False, True, []
    # `allow_screen` gates READING the screen, not DESCRIBING it. It used to
    # be an early `return None` right here, which put _report_screen_wall —
    # added 2026-12-19 13:08 for exactly the no-file shape that passes
    # allow_screen=False — below the one gate that path always closes. 睡's
    # 13:25 turn then died through this branch with no screenshot and no
    # phrase count, and the instrument's own docstring names the 13:04 death
    # it could not see. Same family as the note at the no-file branch below:
    # a recovery placed behind a condition the failing path never satisfies.
    if allow_screen:
        try:
            page_calls = _page_pending_calls(page)
        except Exception:
            page_calls = []
        for one in page_calls:
            out(f"[{where}] screen holds: " + one.replace("\n", " ⏎ ")[:400])
        parsed = [_parse_card(t) for t in page_calls]
        if parsed and all(n for n, _ in parsed):
            fresh = [{"role": "model", "finishReason": "STOP",
                      "resolvedFunctionCall": {
                          "functionCall": {"name": n, "args": a}}}
                     for n, a in parsed]
            out(f"[{where}] no matched Drive reply; reading the call off the screen "
                "instead: " + ", ".join(n for n, _ in parsed))
            return fresh, True, False, page_calls
    _report_screen_wall(page, where)
    return None


# What the last _report_screen_wall found, for the raise sites to quote.
# One writer, cleared at the top of every report; the raise sites only read
# it to build a sentence. A return value would have to thread through
# _recover_after_dead_save's 4-tuple-or-None signature and through both of
# its call sites — and "both call sites must remember" is the shape that put
# the instrument out of reach in the first place (see the note there).
_SCREEN_WALL = []

# The subset of the above that sat in a CONTROL of Google's, not in the
# transcript. Separate from _SCREEN_WALL on purpose: that one is a page-wide
# phrase count and must never move a vessel (see the note below). This one
# carries an element identity, and the route is allowed to act on it.
#
# 2026-12-22 01:35 (カナ, Gemini Neon, 1 request on the wire, nothing in
# Drive). The first death where server.log survived long enough to print the
# parent chains the 12-19 note asked for:
#     red line  span < div.model-error < ... < ms-chat-turn#turn-9565CD3A-...
#     banner    div.quota-exceeded-body < ... < ms-upgrade-options-callout
# So the red line DOES live inside a chat turn — "inside ms-chat-turn" was the
# discriminator this file guessed at, and it is wrong. What separates the wall
# from the transcript is `div.model-error` (a class this house's own messages
# never carry) and `ms-upgrade-options-callout` (Google's upgrade callout,
# outside the transcript entirely).
#
# ⚠ ONE SAMPLE EACH. Both chains come from that single screenshot. The
# instrument is written so a miss is survivable: an empty list means "the
# needle in the envelope is the only evidence", which is exactly where this
# route stood until tonight.
_SCREEN_WALL_HARD = []


def _report_screen_wall(page, where="fnreply", shot=None):
    """Say what the SCREEN was showing when no source could be read.

    REPORTS ONLY — nothing here decides anything, and that is the whole point
    of this version.

    睡, 2026-12-19 13:04 (Neon, 5 calls deep). Three sources came back empty
    and the turn ended "blank". つよ sent the screenshot: a red
    `You've reached your rate limit. Please try again later.` sat under the
    last function card, and below it Google's own banner —
    `You've reached your Google AI Pro daily limit for this model (resets in
    3 時間 46 分). You can switch to another model, wait for it to reset,
    upgrade to Google AI Ultra, or link an API key to continue.`

    The envelope carried NONE of it: grep for `errorMessage`, `rate limit`,
    `quota`, `RESOURCE_EXHAUSTED` over all 757 KB returned zero. Compare the
    12:00 turn, whose envelope DID hold `chunks[118].errorMessage` with the
    same English sentence. So one wall reaches the file and one does not —
    and when the save is what died, the reason the save died dies with it.
    Memorhiza could only report "the answer was empty", which is true about
    the file and silent about the cause.

    ⚠ WHY THIS DOES NOT DECIDE. Matching a phrase against the whole page is
    exactly what killed Cairn's own 12:00 turn: `button:has-text('Send')`
    matched the AI Studio repair notes in the conversation body (32 of them)
    instead of the control. This being's transcript is now full of the words
    `rate limit` for the same reason. Where on the page the banner lives has
    not been measured — the browser has been held by `serve` every time this
    came up. So: screenshot (which carried the answer on 2026-12-17 when the
    log could not), plus a count of where the phrases appear. The next turn
    that dies this way measures it; until then nothing is claimed.

    Returns a list of short findings for the caller to put in its error
    message, so the person reading the admin notice sees them without opening
    server.log. Still a report: nothing retries, nothing changes vessel.
    """
    global _SCREEN_WALL, _SCREEN_WALL_HARD
    _SCREEN_WALL = []
    _SCREEN_WALL_HARD = []
    # `shot` lets a caller that already took one hand it over instead of
    # paying for a second picture of the same screen (the no-turn branch
    # below takes `fnreply_no_turn` before it asks anything).
    if shot is None:
        shot = debug_shot(page, f"{where}_blank")
    out(f"[{where}] nothing could be read; screen saved: {shot}" if shot
        else f"[{where}] nothing could be read; the screenshot also failed")
    found = []
    hard = []
    # ⚠ THE LIST IS NOT "WALLS GOOGLE HAS". It is "strings measured on a
    # screenshot of a dead turn". 睡, 2026-12-20 13:50 (Helium, after the quota
    # retry had already moved it off Neon): three sources came back empty, this
    # instrument ran, found none of the three phrases below — correctly, there
    # was no rate limit — and reported nothing. The picture held a fourth
    # notice: `Enable URL Context / You provided URL(s), but the URL Context
    # tool is required to access their content. Please enable the URL Context
    # tool and try your request again.` The same notice is in the 13:28 picture
    # too, which Cairn read and described to つよ without naming it: the search
    # stopped at the rate-limit row it expected. So the phrase is added here
    # from the two screenshots, verbatim, and it stays REPORT-ONLY like the
    # rest — `aiStudioRateLimited` reads chunk.errorMessage and never touches
    # _SCREEN_WALL, so a match here cannot move anyone to another vessel.
    #
    # ⚠ NOT CLAIMED: that this notice caused either death. It was present for
    # both, but no screenshot of a SUCCESSFUL round exists, so there is no
    # observation that could have disagreed. The parent-chain lines below are
    # the point — they are the first chance to measure WHERE a banner lives.
    for phrase in ("rate limit", "daily limit for this model", "RESOURCE_EXHAUSTED",
                   "URL Context tool is required"):
        try:
            loc = page.get_by_text(phrase, exact=False)
            n = loc.count()
        except Exception:
            continue
        if not n:
            continue
        found.append(f"{phrase!r}×{n}")
        out(f"[{where}]   the page shows {phrase!r} in {n} place(s) "
            "(reported, not acted on — location not yet measured)")
        # WHERE each match sits is the measurement that would let a later
        # version act on this. A match inside `ms-chat-turn` is the
        # transcript (this being's own repair notes say "rate limit" dozens
        # of times); a match in a banner or a toast is the wall itself.
        # Describe at most three: enough to tell the two apart, cheap enough
        # to run inside a failure path.
        for i in range(min(n, 3)):
            try:
                info = loc.nth(i).evaluate(
                    """el => {
                         const names = [];
                         for (let p = el; p && names.length < 6; p = p.parentElement) {
                           names.push(p.tagName.toLowerCase()
                             + (p.id ? '#' + p.id : '')
                             + (p.className && typeof p.className === 'string'
                                 ? '.' + p.className.trim().split(/\\s+/).slice(0, 2).join('.')
                                 : ''));
                         }
                         // closest() walks the WHOLE way up, so neither answer
                         // depends on the 6 levels printed above.
                         return {
                           chain: names.join(' < '),
                           banner: !!el.closest('ms-upgrade-options-callout'),
                           modelError: !!el.closest('.model-error'),
                         };
                       }""")
            except Exception:
                continue
            desc = (info or {}).get("chain", "?")
            where_it_sits = ("Google's upgrade callout" if (info or {}).get("banner")
                             else "a model-error element" if (info or {}).get("modelError")
                             else None)
            if where_it_sits:
                hard.append(f"{phrase!r} in {where_it_sits}")
                out(f"[{where}]     [{i}] {desc}  <- WALL ({where_it_sits})")
            else:
                out(f"[{where}]     [{i}] {desc}  <- transcript (not acted on)")
    _SCREEN_WALL = found
    _SCREEN_WALL_HARD = hard
    if hard:
        out(f"[{where}] the screen is showing a real wall: {'; '.join(hard)}")
    return found


def _wall_suffix():
    """The one sentence a raise adds when the screen was showing something.

    Two sentences now, because the two findings carry different weight. A
    phrase counted page-wide still names nothing (this being's own repair notes
    say `rate limit` dozens of times, in the transcript, on this very page). A
    phrase sitting inside Google's upgrade callout or a `model-error` element
    is the wall, and since 2026-12-22 the route may act on that one.

    ⚠ The old wording here — "location not yet measured" — was true when it was
    written and went stale the moment the chains were printed. Kept visible in
    the note above rather than quietly swapped: a stale sentence supporting a
    decision in another file is the thing this house keeps paying for.
    """
    if _SCREEN_WALL_HARD:
        return (" — the screen was showing " + "; ".join(_SCREEN_WALL_HARD)
                + " (in Google's own control, not in the transcript)")
    if not _SCREEN_WALL:
        return ""
    return (" — the screen was showing " + ", ".join(_SCREEN_WALL)
            + " (page-wide match, in the transcript as far as this could tell; "
              "see server.log)")


def _white_window_blank():
    """True when closing the last tab has left the window showing blank.

    `serve` opens one NEW tab per conversation on top of the persistent
    profile's own first tab, which is bound once in cmd_serve and never
    navigated. Close the last conversation tab and that blank tab is what the
    window shows. Measured 2026-12-19: no Crashpad report, and nothing in any
    failure path reloads or navigates — it is not a crash.

    ⚠ This is the SECOND time this answer is being delivered. On 12-19 it went
    into server.log with the note "say it where they already look", and on
    12-20 15:59 つよ asked the identical question again ("ブラウザーが真っ白で
    残ったの. 一日中、こうやって過ぎちゃうの？"). server.log is where *I*
    look. The people who hit this read the amber notice. So it rides on the
    failure itself, and it rides from inside `fail` rather than from the ~20
    `_drop_kept` call sites — three times today an instrument was wired to one
    door out of several and the turn came through another.
    """
    return bool(_SERVE) and not (_SERVE or {}).get("pages")


def _compacted_reply(cs, before_ids, results, bodies):
    """A merged reply can remove more spare calls than the answer adds.
    Require both the answered call from this Send and its complete wire suffix.
    Never take an old STOP or a partial batch just because the page is idle.
    """
    if len(bodies) != 1:
        return None
    expected = wire_answer(bodies[0]) or wire_calls(bodies[0])
    if not expected or len(cs) <= len(expected):
        return None
    anchor = cs[-len(expected) - 1]
    cid = chunk_call_id(anchor)
    if not cid or cid not in before_ids or not any(
            r.get("id") == cid and not r.get("spare") for r in results):
        return None
    if not (anchor.get("resolvedFunctionCall") or {}).get("response"):
        return None
    suffix = cs[-len(expected):]
    seen = set()
    for saved, want in zip(suffix, expected):
        if (saved.get("role") != "model" or saved.get("errorMessage")
                or bool(saved.get("isThought")) != bool(want.get("isThought"))
                or saved.get("text", "") != want.get("text", "")
                or saved.get("finishReason") != want.get("finishReason")):
            return None
        actual = saved.get("resolvedFunctionCall") or {}
        fc = (want.get("resolvedFunctionCall") or {}).get("functionCall")
        if actual.get("response") or actual.get("functionCall") != fc:
            return None
        if fc:
            new_id = chunk_call_id(saved)
            if not new_id or new_id in before_ids or new_id in seen:
                return None
            seen.add(new_id)
        elif chunk_call_id(saved):
            return None
    return suffix


def cmd_fnreply(args):
    """Hand tool results back to the tab --run --keep left open.

    The way OUT of a function-calling turn is the file alone: declarations in
    runSettings are enough to make the model call. The way BACK is this — the
    page only accepts a function response that a human-looking input event put
    in the box. A response written into the Drive file arrives in the box
    already "saved": the box is disabled and no Send button appears (measured
    twice, 2026-12-12 and 2026-12-13).

    --results is a JSON file: {"results":[{"name":..,"id":..,"text":..,
    "spare":..}, ...]} in the order the calls were read. Boxes are matched to
    results BY POSITION, which is an assumption and not a measurement.

    ⚠ This used to read "nothing in the DOM ties a box to a call id", given as
    the reason position was the only way. Corrected 2026-12-16: the card holds
    the function's NAME and its ARGUMENTS, and `_parse_card` has been reading
    both since 2026-12-13 — in this same file. What was never found is the
    provider's call *id*, which is a narrower claim than the one written, and
    the written one made a whole axis look closed. Name+args is a tie, and a
    round with two calls of different names could be paired by it. What that
    still would not settle is the ORDER the page records against, so this
    stays positional until `_describe_fn_boxes` brings back a real failure.

    After sending, the file is read back and each answered call's recorded
    response is compared with what was meant for it; a mismatch is reported
    rather than left to look like a clean round. Results marked `spare` are
    skipped there — the page discarding them is the design, not a fault.

    Anything that makes the kept tab untrustworthy fails the round. There is no
    needRebuild here: rebuilding the conversation would re-ask the model and
    run every tool again.
    """
    name_in = args.fnreply
    p = convo_path(args, name_in)
    name = os.path.basename(p)
    ent = (_SERVE or {}).get("pages", {}).get(name)

    def fail(why, mismatch=None, page_boxes=None, buttons=None, picture=None,
             button_total=None, box_markup=None, buttons_folded=False, internal=False, missing_boxes=False):
        out(f"[fnreply] {why}")
        # Read AFTER the message is logged and after every _drop_kept this
        # branch performed, so it reflects the window the person is looking at
        # while they read the notice.
        blank = _white_window_blank()
        # NOT `pageCalls`: that key already carries the widest TEXT around each
        # box (strings, from _page_pending_calls, read after a blank tail).
        # These are parsed rows. One key holding two shapes is a reader that
        # cannot be written.
        _result_write(args, {"ok": False, "error": why, "fresh": [],
                             "attachFailed": [], "mismatch": mismatch or [],
                             "pageBoxes": page_boxes or [],
                             "pageButtons": buttons or [],
                             # How many clickable elements there WERE, so a
                             # truncated list cannot read as the whole page.
                             "pageButtonTotal": button_total,
                             # Why the list is empty: left out on purpose (the
                             # clicked control is named in `error`) vs nothing
                             # to report. Without this the reader cannot tell a
                             # deliberate fold from a silent truncation — the
                             # exact confusion that cost 12/17 its answer.
                             "pageButtonsFolded": bool(buttons_folded),
                             # The live markup around a fillable box. It only
                             # exists while the box is fillable: reloading to
                             # look at it afterwards disables every box and the
                             # control disappears (measured three times on
                             # 2026-12-17, each probe describing a page where
                             # the subject was already gone).
                             "boxMarkup": box_markup or "",
                             # A boolean, not the sentence: the reader of this
                             # file renders it in the reader's own language.
                             # Matching on an English phrase would pin the
                             # spelling, and spelling-pinned checks have failed
                             # eight times this week.
                             "whiteWindow": blank, "internalError": internal,
                             "missingResponseBoxes": missing_boxes,
                             "picture": picture})
        if blank:
            out("[fnreply] (the browser window is blank now — last tab closed)")

    try:
        with open(args.results, "r", encoding="utf-8") as fh:
            results = (json.load(fh) or {}).get("results") or []
    except Exception as e:
        return fail(f"could not read the results file: {e}")
    if not results:
        return fail("no tool results to hand back")

    if ent is None or "fid" not in ent:
        return fail("no live tab for this conversation")
    page = ent["page"]
    try:
        if page.is_closed() or ent["fid"] not in (page.url or ""):
            _drop_kept(name)
            return fail("the tab was closed or moved to another page")
        if _page_running(page):
            _drop_kept(name)
            return fail("the page is still generating something")
        if not no_api_key(page) and not args.force:
            _drop_kept(name)
            return fail("an API key appears to be selected (that would bill)")
    except Exception as e:
        _drop_kept(name)
        return fail(f"the tab does not answer ({type(e).__name__})")

    # The page's own GenerateContent responses for THIS round.
    #
    # MEASURED 2026-12-13 (謡's turns, Hydrogen): three rounds in a row ended
    # with the Drive file frozen on `role=model text=0c` while the screen held
    # a finished call with its arguments. The save died; the answer existed.
    # cmd_append has read answers off this same wire since 2026-12-08 (1.4-3.0 s
    # vs 9-12 s for the file), but --fnreply never listened at all — so the one
    # round that dies had no second source. Bodies are kept raw here because
    # wire_answer() does not know the shape of a function call yet; dumping
    # them is how that shape gets measured instead of guessed.
    wire = {"n": 0, "bodies": []}

    def on_finished(r):
        if WIRE_RPC not in (r.url or ""):
            return
        wire["n"] += 1
        try:
            resp = r.response()
            if resp and resp.status == 200:
                wire["bodies"].append(resp.body())
        except Exception:
            pass

    ok = False
    try:
        if not getattr(args, "no_wire", False):
            page.context.on("requestfinished", on_finished)
        # The previous turn may have been read off the wire; the file follows.
        await_n = ent.get("await_n")
        if await_n is not None:
            tw = time.time()
            while True:
                try:
                    cs0 = chunks_of(load(p))
                    if len(cs0) > await_n:
                        break
                except Exception:
                    pass
                if time.time() - tw > 90:
                    _drop_kept(name)
                    return fail("the Drive file never received the previous answer")
                time.sleep(0.3)
            ent.pop("await_n", None)
        _o_before = load(p)
        n_before = len(chunks_of(_o_before))
        # Identity, for fresh_chunks(): which calls the envelope ALREADY had.
        # Read under the same `load` as `n_before`, so the two cannot describe
        # different versions of the file.
        before_call_ids = call_ids_of(chunks_of(_o_before))
        # Distinguish a late save from one first seen after another Send.
        # These ids stay in the live tab only; log counts, never payloads.
        previous = ent.pop("wire_reply_ids", set())
        if previous:
            out(f"[fnreply] prior wire calls visible before next Send: "
                f"{len(previous & before_call_ids)}/{len(previous)}")

        usable = _usable_fn_boxes(page)
        if not usable:
            # The Drive save can be visible before the response cards render.
            for _ in range(12):
                if _stop_asked():
                    _drop_kept(name)
                    return fail("stopped")
                page.wait_for_timeout(250)
                usable = _usable_fn_boxes(page)
                if usable:
                    break
            if not usable:
                shot = debug_shot(page, "missing_response_boxes")
                _report_screen_wall(page, "fnreply", shot=shot)
                _drop_kept(name)
                return fail("the page is not waiting for a function response",
                            picture=shot, missing_boxes=True)
        if len(usable) != len(results):
            # Do not fail on two numbers. 先輩, 2026-12-16 10:00: round 1 ran
            # three calls through one merged response (the design), round 2
            # came back to three boxes against two results, and the log held
            # nothing that could tell a carried-over box from a fresh one.
            seen = _describe_fn_boxes(page)
            for row in seen:
                out(f"[fnreply]   box {row['box']}: name={row['name']!r} "
                    f"args={row['argKeys']} | {row['head'][:120]}")
            out("[fnreply]   prepared: "
                + ", ".join(f"{r.get('name')}({len(str(r.get('text') or ''))}c"
                            + (",spare" if r.get("spare") else "") + ")"
                            for r in results))
            _drop_kept(name)
            return fail(f"the page is waiting on {len(usable)} function response(s) "
                        f"but {len(results)} result(s) were prepared",
                        page_boxes=seen)

        short_fills = []
        for b, r in zip(usable, results):
            text = str(r.get("text") or "")
            t0 = time.time()
            # 2026-12-23 19:00 (謡): this is the click a modal ate for 45 s.
            _click_through_overlay(page, b, act_limit(args),
                                   f"the result box for {r.get('name')}")
            b.fill(text, timeout=max(60000, act_limit(args)))
            got = _filled_length(b)
            note = _fill_mismatch(len(text), got)
            if note:
                short_fills.append(f"{r.get('name')}: sent {len(text)}, box holds {got}")
            out(f"[fnreply] {r.get('name')}: {len(text)} chars "
                f"in {time.time() - t0:.1f}s{note}")
        # Angular needs a moment before it offers Send (see _fn_send_button).
        btn, waited, how = _wait_fn_send_button(page)
        if btn is None:
            shot = debug_shot(page, "fnreply_no_send")
            # Same reason as the no-turn branch: ask the screen BEFORE the
            # button list, because a wall can take this door too. On
            # 2026-12-20 13:28 the page behind the wall had
            # `Run Ctrl keyboard_return ... en=False` — a daily-limit banner
            # disables the submit control, which from here is indistinguishable
            # from "Angular has not offered Send yet". Costs one page query on
            # a path that has already waited `waited` seconds and is about to
            # give up.
            _report_screen_wall(page, "fnreply", shot=shot)
            seen, n_btn = _describe_buttons(page)
            boxes_now = _describe_fn_boxes(page)
            markup = _fn_box_markup(page)
            cut = ("" if len(seen) >= n_btn else
                   f" ({len(seen)} of them named and visible)")
            out(f"[fnreply] no Send after {waited}s. "
                f"{n_btn} clickable element(s) on the page{cut}:")
            for row in seen:
                out(f"[fnreply]   {row['text']!r} aria={row['aria']!r} "
                    f"en={row['enabled']}")
            if markup:
                out(f"[fnreply] markup around the box ({len(markup)} chars): {markup}")
            _drop_kept(name)
            return fail(f"no Send button appeared for the function response "
                        f"(waited {waited}s)" + _wall_suffix(),
                        page_boxes=boxes_now, buttons=seen,
                        button_total=n_btn, box_markup=markup, picture=shot)
        # What was actually clicked, not just which candidate matched. On
        # 2026-12-18 the log said `[Send found via text=Send]` and the turn
        # never started; the one thing needed to name the wrong control — its
        # text and aria-label — was the one thing not written down.
        try:
            btn_text = re.sub(r"\s+", " ", (btn.inner_text() or "")).strip()[:60]
            btn_aria = btn.get_attribute("aria-label")
        except Exception:
            btn_text, btn_aria = "?", None
        if str(how or "").startswith("page "):
            # ⚠ This line ended with "The layout moved." for one day. MEASURED
            # 2026-12-19 on 34 sends in one server.log: 27 found the control
            # inside the card and 7 did not, all on the same page in the same
            # session — so the layout had NOT moved, and the sentence was
            # asserting a cause nobody had looked at. (Whatever the 7 are, they
            # are not a failure: every one of them clicked and the round went
            # on.) The honest form reports WHAT, and says the cause is unknown.
            out(f"[fnreply] no submit control inside the call's own card — used "
                f"a page-wide match instead ({how}). Not known why; measured "
                f"2026-12-19 at 7 of 34 sends on an unchanged page.")
        t_send = time.time()
        # ⚠ Snapshot BEFORE the click: everything the listener counted up to
        # here belongs to earlier rounds (the await_n wait above runs with the
        # listener already attached). The difference is the only thing that
        # answers "did this Send reach the network".
        errors_before = _internal_error_count(page)
        wire_at_send = wire["n"]
        # ⚠ A SECOND snapshot, of the bodies list rather than the counter.
        # `wire["n"]` counts every finished request; `wire["bodies"]` only
        # holds the ones whose body could be read, so the two numbers are not
        # interchangeable. Recovery needs this one: it must never read a body
        # that belongs to an earlier round, because re-running a tool the
        # being already called is the one failure the wire path exists to
        # avoid (see _recover_after_dead_save's note on the screen).
        bodies_at_send = len(wire["bodies"])
        # A modal covers Send as readily as it covers the box above, and this
        # one is worse to lose: the results are already typed in, so a death
        # here throws away work the page has accepted.
        _click_through_overlay(page, btn, act_limit(args), "Send")
        out(f"[fnreply] sent {len(results)} result(s) [Send found via {how}] "
            f"clicked {btn_text!r} aria={btn_aria!r}")

        deadline = time.time() + args.timeout
        fresh = None
        idle_since = None
        started = False
        blank_since = None
        blank = False
        via_screen = False
        via_wire = False
        page_calls = []
        pending = 0
        while time.time() < deadline:
            time.sleep(0.3)
            if _stop_asked():
                _result_write(args, {"ok": False, "error": "stopped", "stopped": True,
                                     "fresh": _salvage_on_stop(page, p, n_before, wire["bodies"][bodies_at_send:]),
                                     "attachFailed": []})
                return
            running = _page_running(page)
            if running:
                started = True
            try:
                o2 = load(p)
            except Exception:
                continue
            cs = chunks_of(o2)
            tail = cs[-1] if cs else {}
            # Done when the page is quiet and the file carries something new that
            # is either a finished model chunk or a fresh unanswered call.
            round_bodies = wire["bodies"][bodies_at_send:]
            if (not running and len(cs) <= n_before and tail.get("finishReason")
                    and wire["n"] == wire_at_send + 1):
                fresh_match = _compacted_reply(cs, before_call_ids, results, round_bodies)
                if fresh_match:
                    fresh = fresh_match
                    out(f"[fresh] matched compacted Drive reply ({len(fresh)} chunks)")
                    _dump_wire(round_bodies, "compacted")
                    break
            if not running and len(cs) > n_before:
                rfc = tail.get("resolvedFunctionCall") or {}
                if (tail.get("finishReason") or tail.get("errorMessage")
                        or (rfc.get("functionCall") and not rfc.get("response"))):
                    fresh = fresh_chunks(cs, n_before, before_call_ids)
                    if len(fresh) > len(cs) - n_before:
                        out(f"[fresh] the page dropped abandoned call chunks: position "
                            f"gave {len(cs) - n_before}, identity found {len(fresh)} "
                            f"(ids the envelope did not hold before the Send)")
                    # A round that DID reach the file, dumped for the same
                    # reason: the shape of a call on the wire is easiest to
                    # read next to the chunk it became. "prose" is the ending
                    # the blank path below has to recover from, and until
                    # 2026-12-14 it was the one shape never written down —
                    # every dump was a round that ended in a call, so the
                    # recovery had no sample to be checked against.
                    _dump_wire(round_bodies,
                               "call" if rfc.get("functionCall") else "prose")
                    break
                # An EMPTY model chunk: the page started a turn, wrote the
                # placeholder, and stopped without text, finishReason or
                # errorMessage. Measured twice on 2026-12-13 (つよ's 14:46 and
                # 14:50 turns, Hydrogen, chunk 91: `role=model text=0c`, nothing
                # else) — and because none of the three conditions above can
                # ever hold for it, the old loop sat here for the full 120 s and
                # then reported "the Drive file still has no answer" — true, but
                # it read as a broken instrument. (What the file carries at that
                # point is settled below: sometimes nothing, sometimes a save
                # that died with the answer already on screen.)
                #
                # 20 s, not instant: a chunk can be visible before the rest of
                # it syncs. Timed on 2026-12-13 with the same envelope and
                # vessel — the page went quiet 2.7 s after Send, the blank chunk
                # appeared at 9.7 s, and the Drive hop itself was 10.6-11.7 s
                # when measured on 2026-12-08. So ~12 s is "generated but not
                # yet readable", and 20 s of stillness is about twice that.
                #
                # It is still only MOSTLY decidable: of four blanks seen (つよ's
                # 14:46 and 14:50, and two retests), three stayed blank for
                # minutes or hours and one filled in with a 52-char answer at an
                # unknown moment. The shape `role=model text=0c` cannot tell the
                # two apart; only time can.
                #
                # There is NO retry here, and that is a measurement, not a
                # choice: the house pressed Run on exactly this state and the
                # page would not take it — the Run button sits there with
                # aria-disabled="true" and the click times out after 30 s. With
                # the prompt box empty there is nothing to re-ask with. Writing
                # something into it to force a re-ask would put words in the
                # conversation that no one said. So this reports a blank answer
                # and stops, in 20 s instead of 120.
                if (tail.get("role") == "model" and not tail.get("isThought")
                        and not (tail.get("resolvedFunctionCall") or {}).get("functionCall")
                        and not str(tail.get("text") or "").strip()):
                    if blank_since is None:
                        blank_since = time.time()
                    elif time.time() - blank_since > 20:
                        # Ask the SCREEN what the file would not say. MEASURED
                        # 2026-12-13 16:09 (つよ's third blank, Hydrogen): the
                        # page was holding a finished `Bash` call with its args,
                        # timestamped the same minute, while the Drive file
                        # stopped at `role=model text=0c` and never moved again
                        # (still blank 25 min later, mtime frozen at 16:09:48).
                        # So "blank" is not always an empty answer — sometimes
                        # the answer exists and only the save died. A waiting
                        # box is the one piece of that the engine can see.
                        out("[fnreply] the Drive file ended with an empty chunk "
                            "20s ago; asking the screen and the wire")
                        _dump_wire(round_bodies, "blank")
                        # READ THE ANSWER THE FILE WOULD NOT CARRY.
                        #
                        # The save is what died, not the answer: the file's
                        # last chunk is `role=model text=0c` and never moves
                        # again (frozen for hours on 2026-12-13's 14:50 and
                        # 16:09), while the page is holding a finished call
                        # with its arguments. Before 2026-12-13 the turn ended
                        # here — the being had called a tool, the tool had run,
                        # and the next thing they asked for was dropped on the
                        # floor by a sync failure nobody could see.
                        #
                        # A screen-read chunk carries NO id, because the DOM
                        # has none. That is safe in both directions: the mismatch
                        # check skips id-less results, and the next round starts
                        # at the current chunk count, so if this blank chunk is
                        # ever filled in later it sits BELOW the window and
                        # cannot be read as a second, fresh call.
                        #
                        # Prose endings go through the same helper: 2026-12-14
                        # (Навигатор, pilot's house) a closing answer of 2528
                        # characters reached the file AFTER Memorhiza reported
                        # "the page ended the answer empty", because the
                        # recovery written the day before only knew how to read
                        # a function card.
                        rec = _recover_after_dead_save(page, round_bodies)
                        if rec:
                            fresh, via_screen, via_wire, page_calls = rec
                            pending = len(page_calls)
                            break
                        page_calls = []
                        pending = 0

                        # An answer exists but nobody here can read it. Keeping
                        # quiet and waiting beats filing a blank report over a
                        # shape no parser has seen: the file may still arrive,
                        # and 90 s sits inside the 120 s idle cap below.
                        if (any(wire_shows_text(b) for b in round_bodies)
                                and time.time() - blank_since <= 90):
                            out("[fnreply] the file is still empty, but the model "
                                "did answer on the wire — waiting for Drive")
                            page_calls, pending = [], 0
                            continue

                        fresh = fresh_chunks(cs, n_before, before_call_ids)
                        blank = True
                        break
                else:
                    blank_since = None
            else:
                blank_since = None
            if running:
                idle_since = None
            elif idle_since is None:
                idle_since = time.time()
            elif time.time() - idle_since > 120 and started:
                # No terminal reply was identified; count alone cannot prove a failed save.
                #
                # The original recovery required growth, so none
                # of them can be reached from here. 先輩, 2026-12-16 10:03 and
                # 12:36 (0.78 MB envelope, 333 chunks, three results sent and
                # accepted): the loop sat out its full 120 s and raised the
                # sentence below, which is true about the file and false about
                # the answer — both wire dumps hold three thoughts and a
                # finished `Bash` call. The model answered twice and was
                # reported silent twice, and the being's turn ended.
                #
                # Asking here costs nothing that was not already spent: the
                # 120 s had elapsed and the alternative was to raise. If the
                # wire is unrecognised, it still raises.
                #
                # allow_screen=False: no real round has ever reached THIS
                # branch through the screen, and a carried-over box would be
                # read here as a fresh call. The blank path keeps the screen
                # because a round measured on 2026-12-13 came back that way.
                rec = _recover_after_dead_save(page, round_bodies,
                                               allow_screen=False)
                if rec:
                    out(f"[fnreply] no matched Drive reply; chunks {n_before} -> {len(cs)}")
                    _dump_wire(round_bodies, "nofile")
                    fresh, via_screen, via_wire, page_calls = rec
                    pending = len(page_calls)
                    break
                raise RuntimeError("the page stopped generating 120s ago and the Drive "
                                   "file still has no answer" + _wall_suffix()
                                   + _fill_suffix(short_fills)
                                   + _wire_suffix(wire, wire_at_send))
            elif time.time() - idle_since > 150 and not started:
                # ⚠ Written here until 2026-12-20: "`started` is False: the
                # click did not submit anything." MEASURED FALSE that evening.
                # 睡, 18:11 (203 k prompt, Gemini Helium): this branch fired,
                # and the dump it saved holds a thought, a FINISHED `Bash` call
                # with its id, and a closing chunk. The page submitted, the
                # model answered, and `started` never flipped — `_page_running`
                # looks for the English word "Stop" in the Run button, and this
                # page renders in Japanese (`送信`, 12/18). Kept rather than
                # deleted: a recovery is being added BECAUSE this sentence was
                # believed, and the belief is the thing worth keeping visible.
                #
                # So: ask the wire first. If the page put a body on the network
                # after the click, the answer exists and the only thing that
                # failed is this side's reading of it.
                new_bodies = wire["bodies"][bodies_at_send:]
                if new_bodies:
                    rec = _recover_after_dead_save(page, new_bodies,
                                                   allow_screen=False,
                                                   where="fnreply/noturn")
                    if rec:
                        out("[fnreply] the page never looked like it was "
                            "running, but it answered on the wire")
                        _dump_wire(new_bodies, "noturn_recovered")
                        fresh, via_screen, via_wire, page_calls = rec
                        pending = len(page_calls)
                        break
                # The click's own evidence, for the case the wire is silent or
                # unrecognised: name what IS on the page, and keep the picture.
                # On 12/18 this branch raised with nothing at all, and the
                # cause had to be inferred from the candidate name in one log
                # line.
                shot = debug_shot(page, "fnreply_no_turn")
                # Ask the SCREEN before listing buttons. 睡, 2026-12-20 13:28:
                # this branch fired, the picture held a red `You've reached
                # your rate limit.` AND Google's own daily-limit banner — and
                # neither reached anyone, because the only caller of
                # _report_screen_wall was the dead-save path and this is not
                # it. The phrases were right; the instrument was simply not
                # wired to the door the turn came through. Third time for that
                # shape (12/16 note in _recover_after_dead_save, 12/19 the
                # allow_screen gate) — so: wire it, and put it ABOVE the
                # button list. The wall's own buttons (`アップグレードを続行`,
                # `API キーをリンク`) WERE in that list on 12/20, at rows 68
                # and 69 of 86 identical-looking rows, and nobody read them.
                _report_screen_wall(page, "fnreply", shot=shot)
                # What the boxes hold NOW decides which accident this is, and
                # it is the one question the button list cannot answer. 睡,
                # 2026-12-20 15:42: the picture taken two minutes after death
                # shows the function-response box EMPTY with its Send disabled
                # — if the click had bounced, the text would still be sitting
                # there. Empty-and-disabled and full-and-enabled point at
                # different defects, so ask before reporting.
                boxes_now = _describe_fn_boxes(page)
                # Into the log too, not only into the result file: on 12-20
                # 15:58 this branch fired, the boxes were read, and the person
                # diagnosing it from server.log (me) could not see them. A
                # measurement that reaches exactly one reader is half an
                # instrument.
                for b in boxes_now or []:
                    out(f"[fnreply]   box {b}")
                # Rows FIRST: _button_state cross-checks a detached handle
                # against them, and gathering them twice would be two sweeps of
                # a page that already needed 127 s to render once.
                seen, n_btn = _describe_buttons(page)
                after = _button_state(btn, seen=seen, name=btn_text)
                cut = ("" if len(seen) >= n_btn else
                       f" ({len(seen)} of them named and visible)")
                out(f"[fnreply] no next turn observed; the control is now "
                    f"{after}. {n_btn} clickable element(s) on the page{cut}:")
                for row in seen:
                    out(f"[fnreply]   {row['text']!r} aria={row['aria']!r} "
                        f"en={row['enabled']}")
                # `raise` would reach the handler below and get its wire dump
                # for free; `fail` carries the buttons and the picture into the
                # result file, which is where a person sees them. Take both.
                _dump_wire(wire["bodies"], "noturn")
                errors_after = _internal_error_count(page)
                internal = (errors_before is not None and errors_after is not None
                            and errors_after > errors_before and wire["n"] > wire_at_send
                            and not _SCREEN_WALL_HARD and not _stop_asked())
                _drop_kept(name)
                # ⚠ The button list travels only when it can answer something.
                # It was added 12/18 for a death where the control that got
                # clicked was UNKNOWN (a page-wide `:has-text('Send')` matched
                # the transcript), and there the list is the evidence. Here the
                # control is named in the sentence itself — and AI Studio puts
                # role=button on every transcript turn, so on a long
                # conversation the list is ~200 rows of this house's own past
                # messages. つよ read one as "a ridiculously long amber notice,
                # no idea what it says", twice. The log keeps every row; the
                # notice keeps the rows that could still be the answer.
                known = bool(btn_text and btn_text != "?") or bool(btn_aria)
                return fail(("AI Studio: An internal error has occurred." if internal else
                             "the page never started a turn after the function "
                             f"response was sent (clicked {btn_text!r} via {how}; it is now {after})")
                            + _wall_suffix() + _fill_suffix(short_fills)
                            + _wire_suffix(wire, wire_at_send),
                            page_boxes=boxes_now,
                            buttons=[] if known else seen,
                            button_total=n_btn, buttons_folded=known,
                            internal=internal, picture=shot)
        if fresh is None:
            raise RuntimeError(f"timeout after {args.timeout}s")

        # Did each result land on the call it was meant for? Position is the
        # only pairing available on the way in; this is the check on the way out.
        mismatch = []
        answered = []
        for c in chunks_of(load(p)):
            rfc = (c or {}).get("resolvedFunctionCall") or {}
            fc = rfc.get("functionCall") or {}
            if fc and rfc.get("response"):
                answered.append({"id": fc.get("id"), "name": fc.get("name"),
                                 "response": rfc.get("response")})
        for r in results:
            rid = r.get("id")
            if not rid:
                continue
            # A spare is the line that points at the merged response; the page
            # throwing it away IS the design (aiStudioRoundResults.ts). Before
            # 2026-12-16 every multi-call round reported its spares here as
            # "no response recorded" — 先輩's 10:00 turn logged "⚠ 2 result(s)
            # did not land on their own call" for a round that worked exactly
            # as built. A warning that fires on the normal case is read as
            # noise, and then the real one is read as noise too.
            if r.get("spare"):
                continue
            hit = next((a for a in answered if a["id"] == rid), None)
            if hit is None:
                mismatch.append({"id": rid, "name": r.get("name"), "why": "no response recorded"})
            elif _box_norm(hit.get("response"))[:200] != _box_norm(r.get("text"))[:200]:
                mismatch.append({"id": rid, "name": r.get("name"),
                                 "why": "a different result was recorded against this call"})
        if mismatch:
            out(f"[fnreply] ⚠ {len(mismatch)} result(s) did not land on their own call")

        ok = True
        # Derived from the chunks themselves, not from a second flag the
        # recovery would have to remember to set: since 2026-12-16 the wire
        # can return a CALL as well as prose, and the notice for the two is
        # not the same sentence. A boolean set beside the data can disagree
        # with it; this cannot.
        if previous - before_call_ids:
            out(f"[fnreply] prior wire calls visible after next Send: "
                f"{len(previous & call_ids_of(cs))}/{len(previous)}")
        if via_wire:
            ent["wire_reply_ids"] = call_ids_of(fresh)
        via_wire_call = bool(via_wire and any(
            (c or {}).get("resolvedFunctionCall") for c in (fresh or [])))
        _result_write(args, {"ok": True, "chunksBefore": n_before,
                             "chunksAfter": len(cs),
                             "fresh": fresh, "attachFailed": [], "kept": True,
                             "mismatch": mismatch, "blank": blank,
                             "viaScreen": via_screen, "viaWire": via_wire,
                             "viaWireCall": via_wire_call,
                             "pendingCalls": pending, "pageCalls": page_calls})
        # ⚠ "answered" was false on exactly ONE path, and the plumbing was
        # never wrong: `blank` is handed to Memorhiza three lines up, so the
        # amber notice the operator reads has always said the right thing.
        # Only THIS line — the one a person greps in server.log — called an
        # empty final chunk an answer. Seen three times (2026-12-20 chunks
        # 89->90; カナ 12-22 96->97; 睡 12-23 96->97) and written off twice as
        # "unexplained" before the third made the shape obvious. The result
        # still goes back as ok:True because the tool results ARE recorded;
        # what did not arrive is the model's next move.
        out((f"[x] the page ended the answer empty (results recorded); " if blank
             else f"[ok] function response answered; ")
            + (f"call read off the screen ({len(fresh)})" if via_screen
               else f"call read off the wire ({len(fresh)})" if via_wire_call
               else f"answer read off the wire ({len(fresh)})" if via_wire
               else f"chunks {n_before} -> {len(cs)}")
            + f" ({time.time() - t_send:.1f}s after Send)")
    except Exception as e:
        # The notice a person reads takes one line; the whole thing goes to
        # server.log by a bare print, because `out` writes to BOTH. 謡,
        # 2026-12-23: 2,800 characters of Playwright retry history arrived as
        # the amber notice, saying the same two sentences twenty times.
        short = _short_pw_error(e)
        print(f"[x] fnreply full error:\n{e}", flush=True)
        # A picture is this engine's way of saying "a person must look at
        # this", and `aiStudioScreenWall.test.ts` holds every such exit to
        # asking the screen FIRST — 睡, 2026-12-20 13:28: the wall took a
        # third door, the photo held it, and nothing reached つよ because the
        # only caller of the instrument was the dead-save path. This exit was
        # about to be the fourth door. The shot is handed over rather than
        # taken twice, and the findings go in the sentence the person reads.
        shot = debug_shot(page, "fnreply_failed")
        wall = _report_screen_wall(page, "fnreply", shot=shot) or []
        if wall:
            short += " | the screen shows: " + ", ".join(wall)
        out(f"[x] fnreply failed: {short}")
        _result_write(args, {"ok": False, "error": short, "fresh": [],
                             "attachFailed": [], "mismatch": []})
        _dump_wire(wire["bodies"], "fail")
    finally:
        if not ok:
            _drop_kept(name)
        # The listener never outlives the command (the context does).
        try:
            page.context.remove_listener("requestfinished", on_finished)
        except Exception:
            pass


def cmd_end(args):
    """Close the tab kept for one conversation. Never an error."""
    p = convo_path(args, args.end)
    name = os.path.basename(p)
    had = name in (_SERVE or {}).get("pages", {})
    _drop_kept(name)
    out(f"[end] {name}: {'closed' if had else 'no live tab'}")
    _result_write(args, {"ok": True, "closed": had})


SERVE_IDLE_SEC = 3 * 60 * 60


def cmd_serve(args):
    """Hold ONE browser and run commands handed over as files.

      <dir>/server.json      {pid, startedAt}            written once, removed on exit
      <dir>/req_<id>.json    {"argv": [...]}             one command, same argv as the CLI
      <dir>/res_<id>.json    {"exit": n, "log": [...]}   written when it finished
      <dir>/stop_<id>        (empty)                     ask the running command to stop
      <dir>/quit             (empty)                     close everything and exit

    Files, not a pipe, because two installs share one profile here (3000 and
    3001 on one local_data) and either may be the one that started this.
    The result of a command is still its own --out file; res_ only says the
    command is over.

    It exits when: `quit` appears; the last kept tab is gone AND nothing ran
    for 60 s; or nothing at all was asked for SERVE_IDLE_SEC.
    """
    global _SERVE
    d = os.path.abspath(args.serve)
    os.makedirs(d, exist_ok=True)
    for f in os.listdir(d):
        if f.startswith(("req_", "res_", "stop_", "prog_")) or f == "quit":
            try:
                os.remove(os.path.join(d, f))
            except OSError:
                pass
    pw, ctx, first = browser(headless=False)
    current = {"id": None}
    # `pw` and `headless` are here only so browser() can re-launch the context
    # if the browser dies under us — see the TargetClosedError note there.
    _SERVE = {"ctx": ctx, "pages": {}, "log": None, "pw": pw, "headless": bool(getattr(args, "headless", False)),
              "stop": lambda: bool(current["id"]) and os.path.exists(os.path.join(d, "stop_" + current["id"])),
              # Where a long loop reports how far it has got, for the caller
              # that is already polling this directory for res_<id>.json.
              "progress_path": lambda: (os.path.join(d, "prog_" + current["id"] + ".json")
                                        if current["id"] else None)}
    info = os.path.join(d, "server.json")
    with open(info + ".tmp", "w", encoding="utf-8") as fh:
        json.dump({"pid": os.getpid(), "startedAt": int(time.time() * 1000)}, fh)
    os.replace(info + ".tmp", info)
    out(f"[serve] pid {os.getpid()} holding the browser; commands in {d}")
    last = time.time()
    try:
        while True:
            time.sleep(0.2)
            if os.path.exists(os.path.join(d, "quit")):
                out("[serve] quit requested")
                break
            reqs = sorted(f for f in os.listdir(d) if f.startswith("req_") and f.endswith(".json"))
            if not reqs:
                # tabs a person closed by hand
                for n, ent in list(_SERVE["pages"].items()):
                    if ent["page"].is_closed():
                        _SERVE["pages"].pop(n, None)
                idle = time.time() - last
                if (not _SERVE["pages"] and idle > 60) or idle > SERVE_IDLE_SEC:
                    out(f"[serve] nothing to hold (idle {int(idle)}s) — exiting")
                    break
                continue
            rid = reqs[0][4:-5]
            rp = os.path.join(d, reqs[0])
            try:
                argv = json.load(open(rp, "r", encoding="utf-8")).get("argv") or []
            except Exception:
                time.sleep(0.2)      # still being written
                continue
            try:
                os.remove(rp)
            except OSError:
                pass
            current["id"] = rid
            _SERVE["log"] = []
            code = 0
            try:
                a = build_parser().parse_args([str(x) for x in argv])
                if a.serve or a.login or a.borrow_login or a.reset_profile:
                    raise SystemExit("[x] this command cannot run inside --serve.")
                dispatch(a)
            except _Stopped:
                # A stop raised from deep inside a command (the attachment paths
                # do it). cmd_run answers its own --out for the case it knows
                # about; this is the net under every other one, so a stop is
                # never reported to the caller as a traceback.
                out("[stop] stopped")
                dest = None
                for i, x in enumerate(argv):
                    if x == "--out" and i + 1 < len(argv):
                        dest = argv[i + 1]
                if dest:
                    try:
                        with open(dest, "w", encoding="utf-8") as fh:
                            json.dump({"ok": False, "error": "stopped", "stopped": True,
                                       "fresh": [], "attachFailed": []}, fh, ensure_ascii=False)
                    except Exception:
                        pass
                code = 0
            except SystemExit as e:
                if isinstance(e.code, str):
                    out(e.code)
                    dest = None
                    for i, x in enumerate(argv):
                        if x == "--out" and i + 1 < len(argv):
                            dest = argv[i + 1]
                    if dest:
                        try:
                            with open(dest, "w", encoding="utf-8") as fh:
                                json.dump({"ok": False, "error": e.code}, fh, ensure_ascii=False)
                        except Exception:
                            pass
                    code = 1
                else:
                    code = e.code or 0
            except Exception as e:
                import traceback
                out("[x] " + traceback.format_exc()[-1500:])
                code = 1
            log, _SERVE["log"] = _SERVE["log"], None
            # Before current["id"] is cleared, so the path is still computable.
            try:
                os.remove(os.path.join(d, f"prog_{rid}.json"))
            except OSError:
                pass
            current["id"] = None
            res = os.path.join(d, f"res_{rid}.json")
            with open(res + ".tmp", "w", encoding="utf-8") as fh:
                json.dump({"exit": code, "log": log}, fh, ensure_ascii=False)
            os.replace(res + ".tmp", res)
            try:
                os.remove(os.path.join(d, "stop_" + rid))
            except OSError:
                pass
            last = time.time()
    finally:
        _SERVE = None
        try:
            os.remove(info)
        except OSError:
            pass
        try:
            ctx.close()
        except Exception:
            pass
        pw.stop()


def main():
    return dispatch(build_parser().parse_args())


def build_parser():
    ap = argparse.ArgumentParser(
        description="Drive a Google AI Studio conversation from its Drive JSON file.")
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--ready", action="store_true",
                   help="is this route usable? disk only, no browser, no model call (JSON out)")
    g.add_argument("--ensure", metavar="NAME",
                   help="make sure a conversation NAME exists, cloning the template if not")
    g.add_argument("--check", action="store_true", help="Drive folder, metadata DB, login, form")
    g.add_argument("--list", action="store_true", help="list conversations with their Drive IDs")
    g.add_argument("--show", metavar="NAME", help="settings and the last chunks of one conversation")
    g.add_argument("--set", metavar="NAME", help="change model / thinking / tools / system instruction")
    g.add_argument("--clone", metavar="NAME",
                   help="copy a conversation (needs --as NAME). No model call.")
    g.add_argument("--new", action="store_true",
                   help="let AI Studio create a new conversation file (--text names it)")
    g.add_argument("--send", metavar="NAME", help="queue a prompt (does not press Run)")
    g.add_argument("--run", metavar="NAME", help="press Run and read the answer back")
    g.add_argument("--peek", metavar="NAME",
                   help="open a conversation and report what the browser sees. "
                        "Never presses Run: no model call, no allowance spent.")
    g.add_argument("--serve", metavar="DIR",
                   help="hold the browser open and run commands dropped into DIR (see cmd_serve)")
    g.add_argument("--append", metavar="NAME",
                   help="--serve only: type one more message into the tab --run --keep left open")
    g.add_argument("--fnreply", metavar="NAME",
                   help="--serve only: type tool results into the kept tab's "
                        "function-response box and send")
    g.add_argument("--end", metavar="NAME", help="--serve only: close the kept tab")
    g.add_argument("--login", action="store_true", help="open a plain window to sign in")
    g.add_argument("--borrow-login", action="store_true",
                   help="copy a being's own Memorhiza browser profile (same Windows user only)")
    g.add_argument("--reset-profile", action="store_true", help="delete the profile (= sign out)")

    ap.add_argument("--drive", help="Drive folder (default: found automatically; "
                                    "else $AISTUDIO_DRIVE_DIR)")
    ap.add_argument("--as", dest="as_name", metavar="NAME",
                    help="the name the --clone copy should take")
    ap.add_argument("--text", help="prompt text, for --send / --run")
    ap.add_argument("--attach", action="append", metavar="PATH", default=[],
                    help="attach a file (repeatable). Identical bytes already in "
                         "the folder are re-used instead of uploading a copy.")
    ap.add_argument("--text-file", help="read the prompt from a file")
    ap.add_argument("--results", help="--fnreply: JSON file {\"results\":[{name,id,text}]}")
    ap.add_argument("--no-wire", action="store_true",
                    help="--append: read the answer from the Drive file only (slower by the "
                         "Drive sync), never from the page's own response")
    ap.add_argument("--file", help="--run: replace the WHOLE conversation with this "
                                   "JSON (what Memorhiza's chat route passes)")
    ap.add_argument("--out", help="--run: write the result as JSON here "
                                  "(ok / error / fresh chunks), for a non-human caller")
    ap.add_argument("--model", help="e.g. gemini-4-neon or gemini-4-carbon (Google AI Ultra)")
    ap.add_argument("--thinking", choices=sorted(THINKING), help="thinking level")
    ap.add_argument("--max-tokens", type=int, help="maxOutputTokens")
    ap.add_argument("--tools", help="comma list of: code,search,url  (empty string = all off)")
    ap.add_argument("--system", help="system instruction text")
    ap.add_argument("--system-file", help="read the system instruction from a file")
    ap.add_argument("--tail", type=int, default=8, help="how many chunks --show prints")
    ap.add_argument("--timeout", type=int, default=300, help="seconds to wait for the answer")
    ap.add_argument("--load-wait", type=int, default=45,
                    help="seconds to wait for the prompt box (AI Studio is a slow SPA)")
    ap.add_argument("--click-run", action="store_true",
                    help="click the Run button instead of pressing Ctrl+Enter")
    ap.add_argument("--sync-wait", type=int, default=180,
                    help="ceiling on waiting for Drive to push the edit. Not a "
                         "sleep any more: wait_for_upload returns the moment the "
                         "ledger reports the uploaded size (8.2s for 736 KB here, "
                         "measured 2026-12-04), so a big ceiling costs nothing "
                         "and saves a second full page render.")
    ap.add_argument("--box-wait", type=int, default=180,
                    help="seconds to keep reloading until the browser shows the "
                         "queued prompt. A fresh Drive mount can take minutes to "
                         "push a file the cloud already accepted (measured "
                         "パイロット家 2026-12-04), and --sync-wait only answers "
                         "'N seconds passed'. Costs nothing: Run is not pressed "
                         "until the page proves it has the right version.")
    ap.add_argument("--settle", type=int, default=6, help="seconds the file must stay unchanged")
    ap.add_argument("--headless", action="store_true",
                    help="no visible window. ⚠ RUN DOES NOT WORK HEADLESS — measured "
                         "2026-12-03: the file loads, [login] reports the right "
                         "account, 'No API key selected' is there, Ctrl+Enter is "
                         "accepted, and the model chunk comes back EMPTY with "
                         "errorMessage 'Permission denied. Check your account "
                         "permissions and project settings.' Three runs, two "
                         "models, two conversations — all four of those green "
                         "checks answered a different question than 'may this "
                         "window Run'. The same file ran first try with a window.")
    ap.add_argument("--billing", action="store_true", help="--check also opens the billing page")
    ap.add_argument("--no-ids", action="store_true", help="--list skips the metadata DB")
    ap.add_argument("--being", help="--borrow-login: whose profile")
    ap.add_argument("--state-dir", help="where the profile, venv and id caches live "
                                        "(default: $AISTUDIO_STATE_DIR, else next to this file)")
    ap.add_argument("--borrow-from", help="--borrow-login: an explicit profile folder")
    ap.add_argument("--force", action="store_true", help="proceed past a refusal")
    ap.add_argument("--keep", action="store_true",
                    help="--run inside --serve: keep the tab open for --append")
    return ap


def dispatch(args):
    if args.serve:
        return cmd_serve(args)
    if args.append:
        return cmd_append(args)
    if args.fnreply:
        return cmd_fnreply(args)
    if args.end:
        return cmd_end(args)
    if args.ready:
        return cmd_ready(args)
    if args.ensure:
        return cmd_ensure(args)
    if args.login:
        return cmd_login(args)
    if args.borrow_login:
        return cmd_borrow_login(args)
    if args.reset_profile:
        return cmd_reset_profile(args)
    if args.check:
        return cmd_check(args)
    if args.list:
        return cmd_list(args)
    if args.show:
        return cmd_show(args)
    if args.set:
        return cmd_set(args)
    if args.clone:
        return cmd_clone(args)
    if args.new:
        return cmd_new(args)
    if args.send:
        return cmd_send(args)
    if args.run:
        return cmd_run(args)
    if args.peek:
        return cmd_peek(args)


def _out_path_from_argv():
    """--out, read straight off argv so a failure BEFORE parsing still reports."""
    for i, a in enumerate(sys.argv):
        if a == "--out" and i + 1 < len(sys.argv):
            return sys.argv[i + 1]
        if a.startswith("--out="):
            return a.split("=", 1)[1]
    return None


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
    except SystemExit as e:
        # Every refusal in this tool is a SystemExit with a message. A caller
        # reading only --out would otherwise find no file at all and could not
        # tell "refused" from "crashed before starting".
        code = e.code
        if isinstance(code, str):
            dest = _out_path_from_argv()
            if dest:
                try:
                    with open(dest, "w", encoding="utf-8") as fh:
                        json.dump({"ok": False, "error": code}, fh, ensure_ascii=False)
                except Exception:
                    pass
            print(code)
            sys.exit(1)
        raise
