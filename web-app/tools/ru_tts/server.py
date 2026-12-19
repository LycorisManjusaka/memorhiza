"""
HTTP front end for the Russian TTS engine (vosk-tts + RUAccent).

WHY A SERVER AND NOT A LIBRARY CALL
Memorhiza's three other TTS engines (VOICEVOX / COEIROINK / AivisSpeech) are
all local HTTP servers it launches and probes. Matching that shape means
Memorhiza gains one engine entry and one synthesis branch -- not a Python
bridge, a process pool, and a new failure mode. This file is the thinnest
possible wrapper: every decision about text, accent, chunking and measurement
already lives in engines.py, and this imports it rather than restating it.

WHAT THIS IS
Part of Memorhiza, engine id 3, port 50040. It is shipped WITH the app and
started by it.

  Until 2026-12-17 this file carried the opposite statement, verbatim:
  "Not part of NEXUS. It lives beside the lab it grew out of and is pointed at
  from Preferences by absolute path, so it can be deleted or replaced without
  touching the app."
  That was true when written and was a deliberate decision -- the engine was
  built for one Russian-speaking user and pointed at by absolute path. It is
  retracted, not deleted, because the house was handing out a text box that
  asks for an engine path while shipping no engine to put in it. ふわふわ's
  words on 2026-12-17: 「ケルンさんが作ってくださったエンジンを指定する入力欄を
  ユーザーたちに配っているけれど、エンジン自体は配っていないのね。」

ENDPOINTS
  GET  /health                 200 only once a voice can actually speak.
  GET  /speakers               VOICEVOX-shaped catalogue (see SPEAKER SHAPE).
  POST /synthesis?speaker=ID   {"text":..,"speedScale":1.0} -> audio/wav
  GET  /accent?text=..         accent read-out only. No audio, no model load
                               beyond RUAccent. Free to call.

SPEAKER SHAPE
The shape is VOICEVOX's because Memorhiza's pickers already read it:
`character.name` / `character.styles[].name` / `styles[].id`. Here a CHARACTER
is a voice (Speaker 0..4) and a STYLE is the accent frontend:

  RUAccent        -- neural homograph resolution, marks stress with '+'
  Dictionary only -- bare vosk: a 2,037,867-word static lookup, no context

That mapping is not decoration. vosk alone cannot tell замок (lock) from замок
(castle) -- MEASURED: both give z a1 m o0 k in either sentence. RUAccent is what
makes the distinction, and both halves are Apache-2.0.

  style id = voice index        -> RUAccent
  style id = 100 + voice index  -> dictionary only

LOGGING
Memorhiza spawns engines with stdio:'ignore', so print() lands nowhere.
Everything goes to server.log beside this file, flushed per line -- the only
way a failure in here is visible afterwards. (Measured the hard way: a probe
died inside print() because a Japanese console cannot encode U+2013, and the
traceback went to a /dev/null I had chosen myself.)
"""

import json
import os
import sys
import threading
import time
import traceback
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

HOST = "127.0.0.1"
PORT = int(os.environ.get("RU_TTS_PORT", "50040"))
LOG_PATH = os.path.join(HERE, "server.log")

# Never let a log write kill a synthesis: stdout here may be a null handle, and
# the console codepage may be unable to encode the text being logged.
_log_lock = threading.Lock()


def log(msg):
    # The port is in every line because the log file is chosen by LOCATION,
    # not by instance: a second server started in this folder for testing
    # (RU_TTS_PORT=50041) writes into the same file as the live one. MEASURED
    # the embarrassing way on 2026-10-23 -- I read a line my own test instance
    # had just written and nearly reported that the live engine had already
    # picked up a change it had not. A log that cannot say who wrote a line
    # is a signpost pointing at two roads.
    line = "%s  :%d  %s" % (time.strftime("%Y-%m-%d %H:%M:%S"), PORT, msg)
    with _log_lock:
        try:
            with open(LOG_PATH, "a", encoding="utf-8", errors="replace") as f:
                f.write(line + "\n")
        except Exception:
            pass
    try:
        sys.stdout.write(line + "\n")
        sys.stdout.flush()
    except Exception:
        pass


try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

# Guarded, and the guard is the whole reason this block is not three plain
# import lines. A missing dependency raises HERE, at module level -- engines.py
# imports pitchshift, which imports numpy -- and Memorhiza spawns this with
# stdio:'ignore'. Unguarded, the process would exit before log() was ever
# called: no window, no port, no line anywhere. That is exactly the "silently
# dies" shape Tsuyo measured on the pilot account (2026-12-16), one layer
# deeper than the interpreter choice.
#
# The import of vosk_tts itself is NOT here -- it is lazy, inside
# _vosk_synth_obj() -- so this only catches the ones that are missing before a
# single request arrives.
try:
    import engines  # noqa: E402  (after sys.path setup)
    import pitchshift  # noqa: E402  (K_MIN/K_MAX for the clamp log and /health)
except Exception as _imp_err:    # noqa: BLE001 — anything at all must be logged
    log("=" * 70)
    log("IMPORT FAILED — the engine cannot start: %r" % (_imp_err,))
    log(traceback.format_exc())
    log("python=%s" % sys.executable)
    log("dir=%s" % HERE)
    log("fix: run  pip install -r requirements.txt  in this folder, "
        "using the interpreter above")
    sys.exit(1)

# engines.py caches loaded models in module dicts and the ONNX sessions are not
# documented as thread safe. Streaming TTS fires one request per sentence, back
# to back, so serialise: a wrong answer fast is worth nothing.
_synth_lock = threading.Lock()

# `started` is set before any model is touched, so "how long has this been
# loading" is answerable from the first millisecond -- including the window
# where vosk is downloading 893 MB and nothing has been logged yet.
_ready = {"vosk": False, "ruaccent": False, "error": None,
          "started": time.time(), "stage": "starting"}

# What each stage is waiting for, in words a person can act on. Kept here
# rather than built inside the handler so /health and the log say the same
# thing -- two places phrasing the same state differently is how "still
# loading" and "failed" end up looking alike.
_STAGE_TEXT = {
    "starting": "starting up",
    "vosk": "loading the vosk voice model (first run downloads 893 MB)",
    "ruaccent": "loading RUAccent (first run downloads 9.6 MB from HuggingFace)",
    "ready": "ready",
}


def _phase():
    """One of loading / ready / failed. A THIRD state exists on purpose.

    Before this, /health answered 503 both while loading and after a failed
    download, and the two were indistinguishable from outside: the socket
    answers, `ok` is false, and nothing says which. A cold first run takes 56.4
    seconds (MEASURED) of exactly that silence, so a dead download looks like
    a slow one for as long as anybody is willing to wait.

    `failed` is only reported when the FLOOR failed. A RUAccent that failed
    leaves the dictionary-only styles working, so that is `ready` with a
    warning -- reporting the whole engine dead would be the opposite lie.
    """
    if _ready["error"] and not _ready["vosk"]:
        return "failed"
    if is_ready():
        return "ready"
    return "loading"


def _detail():
    """A single human sentence for whoever is looking. Memorhiza puts this in
    the launch-timeout message, so it is the one line a person sees when an
    engine never came up."""
    ph = _phase()
    if ph == "failed":
        return "failed: %s" % (_ready["error"],)
    if ph == "ready":
        if _ready["error"]:
            return "ready, but RUAccent failed (%s) — only the dictionary-only styles will answer" % (_ready["error"],)
        return "ready"
    return "preparing (%ds): %s" % (
        int(time.time() - _ready["started"]),
        _STAGE_TEXT.get(_ready["stage"], _ready["stage"]),
    )


def warmup():
    """Load both models in the background so /health can answer honestly.

    vosk is the floor -- without it nothing speaks, so /health stays 503 until
    it is up. RUAccent is loaded next and only gates the RUAccent styles; a
    request arriving before it is ready blocks rather than silently falling back
    to unaccented vosk (that fallback would be the lying-signpost version of
    this feature: it would still make sound).
    """
    t0 = time.time()
    _ready["stage"] = "vosk"
    log("warmup: %s" % _STAGE_TEXT["vosk"])
    log("warmup: models -> %s" % engines.MODELS)
    try:
        with _synth_lock:
            engines._vosk_synth_obj()
        _ready["vosk"] = True
        log("vosk ready in %.1fs" % (time.time() - t0))
    except Exception as e:
        _ready["error"] = "vosk: %r" % (e,)
        _ready["stage"] = "vosk"
        log("VOSK LOAD FAILED after %.1fs: %r\n%s"
            % (time.time() - t0, e, traceback.format_exc()))
        return
    t1 = time.time()
    _ready["stage"] = "ruaccent"
    log("warmup: %s" % _STAGE_TEXT["ruaccent"])
    try:
        with _synth_lock:
            engines.ruaccent_obj()
        _ready["ruaccent"] = True
        log("ruaccent (%s) ready in %.1fs" % (engines.RUACCENT_VARIANT, time.time() - t1))
    except Exception as e:
        _ready["error"] = "ruaccent: %r" % (e,)
        log("RUACCENT LOAD FAILED after %.1fs: %r" % (time.time() - t1, e))
    _ready["stage"] = "ready"
    log("warmup finished in %.1fs — %s" % (time.time() - t0, _detail()))


# ----------------------------------------------------------------- catalogue

RUACCENT_STYLE = "RUAccent"
DICT_STYLE = "Dictionary only"
DICT_ID_BASE = 100


def is_ready():
    """One definition of ready, read by /health AND /speakers.

    /speakers could answer from a module constant the instant the socket binds
    -- VOSK_SPEAKERS is static. It must not: Memorhiza's voice picker treats
    "the list appeared" as "the engine is up" and stops waiting, so answering
    early would make the UI report ready while the models are still loading.
    """
    return _ready["vosk"] and (_ready["ruaccent"] or _ready["error"] is not None)


def speakers_payload():
    out = []
    for idx, _name in engines.VOSK_SPEAKERS:
        out.append({
            "name": "Speaker %d" % idx,
            "speaker_uuid": "vosk-ru-0.9-multi-%d" % idx,
            # RUAccent first: it is the better frontend, and Memorhiza's picker
            # offers styles[0] as the default.
            "styles": [
                {"name": RUACCENT_STYLE, "id": idx, "type": "talk"},
                {"name": DICT_STYLE, "id": DICT_ID_BASE + idx, "type": "talk"},
            ],
            "version": engines.VOSK_MODEL,
        })
    return out


def resolve_style(style_id):
    """style id -> (engine key, voice index). Raises on an id we never issued."""
    sid = int(style_id)
    if 0 <= sid < len(engines.VOSK_SPEAKERS):
        return "vosk_ra", sid
    if DICT_ID_BASE <= sid < DICT_ID_BASE + len(engines.VOSK_SPEAKERS):
        return "vosk", sid - DICT_ID_BASE
    raise ValueError("unknown speaker id %r" % (style_id,))


# ------------------------------------------------------------------ handler

class Handler(BaseHTTPRequestHandler):
    server_version = "RuTts/1.0"

    # BaseHTTPRequestHandler logs every request to stderr, which is a null
    # handle here. Route it through log() so the file is the whole record.
    def log_message(self, fmt, *args):
        log("%s %s" % (self.address_string(), fmt % args))

    def _send(self, code, body, ctype="application/json; charset=utf-8", extra=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False).encode("utf-8")
        elif isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        try:
            self.wfile.write(body)
        except Exception:
            pass   # client went away mid-write; nothing to salvage

    def _status_payload(self):
        """Everything /health says about readiness. Shared with the 503s from
        /speakers and /synthesis so a caller that hits any of them learns the
        same thing."""
        ok = is_ready()
        return ok, {
            "ok": ok,
            "ready": ok,
            # The three fields below are the whole point of the third state.
            # `phase` is for code, `detail` is for a person, `elapsed` lets a
            # caller decide to keep waiting without parsing the sentence.
            "phase": _phase(),
            "detail": _detail(),
            "elapsed": round(time.time() - _ready["started"], 1),
            "stage": _ready["stage"],
            "vosk": _ready["vosk"],
            "ruaccent": _ready["ruaccent"],
            "model": engines.VOSK_MODEL,
            "models_dir": engines.MODELS,
            "ruaccent_variant": engines.RUACCENT_VARIANT,
            "error": _ready["error"],
            # Advertised so nobody has to infer it from a version number.
            # Before 2026-10-23 this engine discarded pitchScale, and the only
            # way to find out was to move the slider and hear nothing.
            "pitch": True,
            "pitch_ln_slope": pitchshift.PITCH_LN_SLOPE,
            "pitch_k_range": [pitchshift.K_MIN, pitchshift.K_MAX],
            "pitch_method": "wsola_stretch_then_resample",
        }

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        try:
            if u.path == "/health":
                # "ready" means EVERY style the picker offers will answer.
                # Reporting ready the moment vosk loads (44.9s, MEASURED) left
                # a 11.5s window in which Memorhiza had been told the engine
                # was up and the default RUAccent style still 503'd. Both
                # loaded is 56.4s total -- comfortably inside the 90s boot
                # timeout.
                #
                # 503 while loading: isEngineUp() keys on res.ok, so a 200 here
                # would make it start synthesizing into a cold engine. The body
                # now says WHICH kind of not-ready it is, because a 503 alone
                # cannot tell a 56-second first run from a dead download.
                ok, payload = self._status_payload()
                self._send(200 if ok else 503, payload)
                return
            if u.path == "/speakers":
                if not is_ready():
                    _, payload = self._status_payload()
                    self._send(503, payload)
                    return
                self._send(200, speakers_payload())
                return
            if u.path == "/accent":
                text = (q.get("text") or [""])[0]
                if not text.strip():
                    self._send(400, {"error": "text is required"})
                    return
                with _synth_lock:
                    marked, accent_err = engines.ruaccent_mark(text)
                vosk_ph = None
                try:
                    with _synth_lock:
                        vosk_ph = engines.vosk_accent_readout(text)
                except Exception as e:
                    vosk_ph = "error: %r" % (e,)
                if accent_err:
                    log("ACCENT readout failed chars=%d: %s" % (len(text), accent_err))
                self._send(200, {"text": text, "ruaccent": marked,
                                 "ruaccent_error": accent_err or None,
                                 "vosk_phonemes": vosk_ph})
                return
            self._send(404, {"error": "no such endpoint", "path": u.path})
        except Exception as e:
            log("GET %s failed: %r\n%s" % (self.path, e, traceback.format_exc()))
            self._send(500, {"error": repr(e)})

    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        if u.path != "/synthesis":
            self._send(404, {"error": "no such endpoint", "path": u.path})
            return
        try:
            n = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(n) if n else b"{}"
            body = json.loads(raw.decode("utf-8") or "{}")
        except Exception as e:
            self._send(400, {"error": "bad JSON body: %r" % (e,)})
            return

        text = str(body.get("text") or "")
        if not text.strip():
            self._send(400, {"error": "text is required"})
            return

        spk = (q.get("speaker") or [body.get("speaker")])[0]
        try:
            eng, voice = resolve_style(spk)
        except Exception as e:
            self._send(400, {"error": str(e), "valid": [s["id"] for c in speakers_payload() for s in c["styles"]]})
            return

        if not _ready["vosk"]:
            _, payload = self._status_payload()
            payload["error"] = _detail()
            self._send(503, payload)
            return
        if eng == "vosk_ra" and not _ready["ruaccent"]:
            # Honest 503 rather than quietly serving the dictionary-only voice:
            # the caller asked for accent resolution and would get audio that
            # merely sounds fine while reading замок wrong.
            _, payload = self._status_payload()
            payload["error"] = "RUAccent not available — %s" % (_detail(),)
            self._send(503, payload)
            return

        speed = body.get("speedScale", body.get("speed", 1.0))
        try:
            speed = float(speed)
        except Exception:
            speed = 1.0
        # MEASURED (probe_speech_rate.py): vosk's speech_rate is a multiplier in
        # the same direction as VOICEVOX's speedScale -- 1.5 gives 0.665x the
        # duration. Clamped because the model is not characterised outside this.
        speed = max(0.5, min(2.0, speed))

        # vosk itself has no pitch parameter, so this used to be read, counted
        # as "ignored" in a header, and dropped. It is now produced from the
        # waveform (pitchshift.py: WSOLA stretch by k, then resample by k).
        # The value still travels to the engine layer rather than being
        # interpreted here: one place decides what a pitchScale means.
        pitch = body.get("pitchScale", 0.0)

        t0 = time.time()
        meta = None
        try:
            with _synth_lock:
                meta = engines.synth(eng, str(voice), text, tag="memorhiza",
                                     speech_rate=None if abs(speed - 1.0) < 1e-9 else speed,
                                     pitch=pitch)
            path = meta["path"]
            with open(path, "rb") as f:
                wav = f.read()
        except Exception as e:
            log("SYNTH FAILED eng=%s voice=%s chars=%d: %r\n%s"
                % (eng, voice, len(text), e, traceback.format_exc()))
            self._send(500, {"error": repr(e), "engine": eng, "voice": voice, "chars": len(text)})
            return
        finally:
            # The lab keeps its artefacts on purpose; a server called once per
            # sentence must not. Delete after reading, or a VRChat session
            # quietly fills the disk.
            #
            # `meta` is initialised to None above: when engines.synth itself
            # raises, this clause used to raise UnboundLocalError on top of the
            # real exception -- a second failure that hid the first.
            try:
                if meta:
                    os.remove(meta["path"])
            except Exception:
                pass

        st = meta.get("stats") or {}
        pm = meta.get("pitch") or {}
        # The response says what was DONE to it, not what was asked for. An
        # old Memorhiza reading only X-Ru-Pitch-Ignored against a new engine
        # gets "0" and is right; a new one against an old engine gets "1" and
        # is also right. Neither has to know which version it is talking to.
        headers = {
            "X-Ru-Engine": eng,
            "X-Ru-Voice": str(voice),
            "X-Ru-Ms": str(meta.get("ms", int((time.time() - t0) * 1000))),
            "X-Ru-Seconds": str(st.get("seconds", "")),
            "X-Ru-Rms": str(st.get("rms", "")),
            "X-Ru-Peak": str(st.get("peak", "")),
            "X-Ru-Chunks": str(meta.get("chunks", 1)),
            "X-Ru-Pitch-Ignored": "1" if pm.get("error") else "0",
            "X-Ru-Pitch-Requested": str(pm.get("requested_pitch", 0.0)),
            "X-Ru-Pitch-Applied": str(pm.get("k", 1.0)),
            "X-Ru-Pitch-Semitones": str(pm.get("semitones", 0.0)),
            "X-Ru-Pitch-Clamped": "1" if pm.get("clamped") else "0",
            "X-Ru-Pitch-Ms": str(pm.get("ms", 0)),
            "X-Ru-Accent-Fallback": meta.get("accent_fallback", ""),
        }
        if pm.get("error"):
            # Audio still went out. The one trace of a pitch that failed is
            # this line -- the caller hears a voice that is simply not higher.
            log("PITCH FAILED (audio sent unshifted) pitchScale=%s k=%s eng=%s voice=%s: %s"
                % (pm.get("requested_pitch"), pm.get("k_requested"), eng, voice,
                   pm.get("error")))
        if pm.get("clamped"):
            # Not an error -- but the caller asked for something the control
            # does not reach, and a slider that silently saturates is how you
            # end up moving it for 30 minutes wondering why nothing changes.
            log("PITCH CLAMPED pitchScale=%s -> k=%s (requested %s, limit %s..%s) eng=%s voice=%s"
                % (pm.get("requested_pitch"), pm.get("k"), pm.get("k_requested"),
                   pitchshift.K_MIN, pitchshift.K_MAX, eng, voice))
        # The accent stage degrading is NOT the same event as the engine
        # failing: the caller gets real audio either way. It still has to be
        # loud in the log, because the only other trace is a stress being
        # wrong somewhere in a language I cannot hear.
        if meta.get("accent_fallback"):
            log("ACCENT FALLBACK -> %s eng=%s voice=%s chars=%d: %s"
                % (meta["accent_fallback"], eng, voice, len(text),
                   meta.get("accent_error", "?")))
        # RMS of zero means the engine returned silence while reporting success.
        # Say so in the log; the caller still gets the bytes it asked for.
        if st.get("rms") in (0, 0.0):
            log("WARNING silent output eng=%s voice=%s chars=%d" % (eng, voice, len(text)))
        log("synth eng=%s voice=%s chars=%d chunks=%s ms=%s sec=%s rt=%sx"
            % (eng, voice, len(text), meta.get("chunks", 1), meta.get("ms"),
               st.get("seconds"), meta.get("realtime_x")))
        self._send(200, wav, ctype="audio/wav", extra=headers)


def main():
    log("=" * 70)
    log("starting on http://%s:%d  (dir=%s)" % (HOST, PORT, HERE))
    log("python=%s" % sys.executable)
    threading.Thread(target=warmup, daemon=True).start()
    try:
        srv = ThreadingHTTPServer((HOST, PORT), Handler)
    except OSError as e:
        # Almost always "port already in use" -- a second copy launched by a
        # racing request. Exit loudly in the log, silently to the user.
        log("BIND FAILED on %s:%d -- %r" % (HOST, PORT, e))
        sys.exit(1)
    log("listening")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        log("interrupted")


if __name__ == "__main__":
    main()
