"""
The native ear: microphone -> faster-whisper -> the websocket the house already
listens on.

WHY THIS EXISTS
Until now the ears were recognize.exe (ゆーかねすぴれこ), which every machine has
to build for itself: its README asks for ~10 GB of space, Visual C++ and a
Python between 3.10 and 3.12. A fresh clone of Memorhiza does not have it, so
"install it and it works" was never true for the ears. ふわふわ named it on
2026-12-20, looking at a button that could do nothing on either of her machines:

    "さあ、今度こそやっと壊して、recognizeの依存性を解除して、自分のツールを作るの？"

WHAT IT REPLACES, AND WHAT IT DOES NOT TOUCH
Only the microphone half. The protocol was measured on 2026-12-20 and it is as
small as a protocol gets: connect as a websocket client and send one line of
plain text per utterance. No JSON, no framing, no handshake beyond the socket.

    voice_service.py        port 13000   -> kohai.txt   (Audio Session)
    voice_changer.py        port 13000   -> kohai.txt + TTS
    ear_service.py          port 13001   -> ear_log.txt (listening only)

So everything downstream — the hallucination filter, nexus_identity, kohai.txt,
OSC, the beeps — is untouched by this file. It speaks the same single line.

⚠ WHAT IS MEASURED AND WHAT IS NOT (2026-12-20, this machine, RTX 3090)
Measured: faster-whisper loads kotoba-whisper-v2.0-faster in ~1.9 GB of VRAM and
transcribes 7.74 s of speech in 0.38 s (RTF 0.049). Its dependency set is 183 MB
and needs no torch. cuBLAS 12 and cuDNN 9 must exist — cuDNN ships inside the
ctranslate2 wheel, cuBLAS does not and comes from the CUDA Toolkit.

NOT measured: how well silence-splitting handles real conversation. recognize.exe
uses silero-VAD on the stream; this file cuts on silence with SpeechRecognition
and then runs faster-whisper's own VAD over each chunk. Two different ways of
deciding where an utterance ends, and only one of them has years of use behind
it. That is the open question this engine exists to answer, not a solved one.

⚠ DEVICE NAMES, NEVER INDICES
nexus_identity.py's header has carried this since August: "Everything is a NAME.
indices turned out to be actively harmful." Audio device indices on Windows move
within minutes as devices appear and disappear. This file matches the device by
a substring of its name and refuses to start if that name is not there — it
never falls back to the default input, because quietly listening to the wrong
microphone is worse than not listening at all.
"""

import argparse
import json
import os
import queue
import sys
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent

# ⚠ An embeddable Python (python312._pth) builds sys.path from that file alone:
# the current directory is not added and PYTHONPATH is ignored. Scripts know
# where they live; `python -c` does not. Measured 2026-12-20 when the ru_tts
# warm-up died with ModuleNotFoundError on a runtime that had the module.
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

# Models land beside Memorhiza's own data, not beside some other program.
# recognize.exe hardcodes its download root (__main__.py:251) and cannot be told
# otherwise; this engine can, so it puts them where a person can delete them.
DATA_DIR = HERE.parents[2] / "local_data"
MODELS_DIR = Path(os.environ.get("MEMORHIZA_EAR_MODELS") or (DATA_DIR / "ear_models"))
LOG_FILE = DATA_DIR / "voicechanger" / "ear_engine_log.txt"


_CONSOLE_LOCK = threading.Lock()
_BAR_PENDING = False   # a level bar is sitting unterminated on the current line


def log(msg: str) -> None:
    """stdout AND a file.

    Memorhiza starts engines with stdio ignored, so a message that only goes to
    stdout is a message nobody can read. Measured 2026-12-19: an import failure
    at module level left no window, no port and not one line of record.

    ⚠ Single writer for the console. The level meter below draws with a bare
    `\\r` and no newline, so a log line printed on top of it would splice the two
    together; this ends the bar's line first. Only the console needs that — the
    log FILE never receives a bar, because a file that grows twelve lines a
    second is a file nobody greps.
    """
    global _BAR_PENDING
    line = time.strftime("[%H:%M:%S] ") + msg
    with _CONSOLE_LOCK:
        if _BAR_PENDING:
            print(flush=True)
            _BAR_PENDING = False
        print(line, flush=True)
    try:
        LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        with open(LOG_FILE, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass


class Folded:
    """Reports the 1st, 2nd, 4th, 8th... occurrence of a repeating event.

    ⚠ WHY THIS EXISTS. ふわふわ's log of 2026-12-21 is sixteen seconds long and
    four of its nine lines are the same ConnectionRefusedError, printed between
    redraws of the level bar: "the display gets dirty". Her complaint is the
    house rule turned outward — a warning that fires on a NORMAL condition is
    read as noise, and after that the real one is read as noise too. No listener
    on the socket is normal: nobody has started voice_service.py yet.

    Folding keeps the first occurrence (which carries the information) and the
    doublings (which carry "it is STILL happening, and for how long") and drops
    everything in between. A changed `key` restarts the run, because a DIFFERENT
    failure is news even in the middle of a folded run of the previous one —
    otherwise the fold would swallow the one line worth having.
    """

    def __init__(self) -> None:
        self.n = 0
        self.said = 0
        self.key = ""

    def hit(self, key: str = "") -> int:
        """Run length if this occurrence should be reported, else 0."""
        if key != self.key:
            self.key = key
            self.n = 0
            self.said = 0
        self.n += 1
        if self.n == 1 or self.n >= self.said * 2:
            self.said = self.n
            return self.n
        return 0

    def reset(self) -> None:
        self.n = 0
        self.said = 0
        self.key = ""


def explain_send_failure(exc_name: str, detail: str, url: str, queued: int) -> str:
    """One console line for a socket that will not open.

    ⚠ The exception's own text is quoted verbatim, never rewritten: on ふわふわ's
    machine it arrives in Japanese from Windows itself ("[WinError 1225] リモート
    コンピューターにより…"), and translating output nobody produced would be
    inventing a sentence. What this engine ADDS is the part Windows cannot know:
    that transcription keeps running and nothing already heard is being lost.
    """
    refused = exc_name in (
        "ConnectionRefusedError", "ConnectionResetError",
        "ConnectionAbortedError", "InvalidStatusCode", "InvalidMessage",
    ) or "refus" in detail.lower() or "1225" in detail
    if refused:
        head = (f"not sending yet: nothing is listening on {url} — start "
                "voice_service.py or voice_changer.py")
    else:
        head = f"not sending: {url} failed to open"
    waiting = f"; {queued} transcribed line(s) waiting" if queued else ""
    return f"{head}{waiting}. Listening and transcribing continue."


# ---------------------------------------------------------------- level meter

class Meter:
    """The live microphone level, in this engine's own console window.

    ふわふわ asked for it by name on 2026-12-21, having had it from
    recognize.exe: "can you make that magic where the console shows the volume
    from the microphone level instantly?" It is not decoration — it answers the
    one question a silent ear cannot: whether nothing is being heard because
    nobody is speaking, because the wrong device is selected, or because the
    energy threshold sits above the speaker's voice.

    ⚠ WHERE THE SAMPLES COME FROM
    Not a second audio stream. `SpeechRecognition.Microphone.MicrophoneStream`
    is a two-line wrapper around one `pyaudio` read, so wrapping that read gives
    the exact bytes the recognizer itself is deciding on, with no extra capture
    and — the part that matters — no change whatsoever to where utterances are
    cut. Opening a parallel stream would have cost a second device handle and
    measured something adjacent to the truth instead of the truth.

    ⚠ WHY dB AND NOT A LINEAR BAR
    The threshold default is 300 and speech lands anywhere from ~500 to ~15000,
    so a linear bar is pinned to the floor or to the wall and reads as broken
    either way. The raw RMS is printed as a number beside it, because that is
    the unit `--energy` is set in: a person comparing the two is comparing like
    with like.
    """

    WIDTH = 28
    FLOOR_DB = -60.0

    def __init__(self, enabled: bool) -> None:
        self.enabled = enabled
        self.rms = 0
        self.peak = 0
        self.threshold = 0
        # ⚠ Asked of the recognizer every frame, never cached. With
        # --dynamic-energy the threshold moves as the room changes, and a mark
        # drawn from a remembered value would sit still while the real line it
        # claims to show walks away from it.
        self.recognizer = None
        # ⚠ The one field that separates "measured silence" from "nothing is
        # looking". Both report rms 0, and the difference is the whole
        # diagnosis: digital silence on a virtual cable is exactly 0, and so is
        # a meter that was never attached. Measured 2026-12-21 — a probe
        # returned `rms 0 peak 0` and only a read count proved it had seen 158
        # frames.
        self.reads = 0
        # ⚠ Reads that came back with NO BYTES. SpeechRecognition's listen()
        # treats a zero-length read as "reached end of the stream" and returns
        # whatever it holds, so a device in this state produces a flood of
        # fragments a tenth of a second long with the level never once crossing
        # the threshold — which is what 1000W did on 2026-12-21 while 180W, with
        # the same physical microphone, behaved. Without this counter the two
        # are indistinguishable from the log: both show `rms 0`.
        self.empty = 0
        self._last = 0.0
        self._peak_at = 0.0

    def feed(self, rms: int) -> None:
        """Called on the capture thread, ~15x a second. Kept cheap."""
        self.rms = rms
        self.reads += 1
        rec = self.recognizer
        if rec is not None:
            try:
                self.threshold = int(rec.energy_threshold)
            except Exception:
                pass
        now = time.time()
        # Peak HOLD over a 1.5 s window, not a session maximum: it rises
        # instantly and only falls once the held value has gone stale. A
        # session maximum would be pinned by the first door slam and then never
        # move again, which is a number that stops answering after one second
        # of use.
        if rms >= self.peak or now - self._peak_at > 1.5:
            self.peak = rms
            self._peak_at = now
        if not self.enabled:
            return
        # ~12 Hz. Faster is not more informative and starts to cost the capture
        # thread the time it owes the audio.
        if now - self._last < 0.08:
            return
        self._last = now
        self._draw()

    def _cells(self, rms: int) -> int:
        if rms <= 0:
            return 0
        import math
        db = 20.0 * math.log10(max(rms, 1) / 32768.0)
        frac = (db - self.FLOOR_DB) / (0.0 - self.FLOOR_DB)
        return max(0, min(self.WIDTH, int(round(frac * self.WIDTH))))

    def _draw(self) -> None:
        global _BAR_PENDING
        n = self._cells(self.rms)
        mark = self._cells(self.threshold)
        row = []
        for i in range(self.WIDTH):
            if i < n:
                row.append("#")
            elif i == mark:
                # Where the threshold sits, so a voice that never reaches it is
                # visibly short of the line rather than mysteriously ignored.
                row.append("|")
            else:
                row.append("-")
        bar = "".join(row)
        text = f"\r  [{bar}] rms {self.rms:>6} / th {self.threshold:>6} / peak {self.peak:>6}  "
        with _CONSOLE_LOCK:
            sys.stdout.write(text)
            sys.stdout.flush()
            _BAR_PENDING = True


METER = Meter(enabled=True)


def install_meter(sr_module) -> bool:
    """Tee every microphone read into METER.

    Returns False rather than raising if SpeechRecognition's internals ever move:
    an engine that refuses to listen because its volume display could not be
    attached would have traded the whole job for an ornament.
    """
    try:
        stream_cls = sr_module.Microphone.MicrophoneStream
        original = stream_cls.read
        if getattr(original, "_memorhiza_meter", False):
            return True
        import audioop

        def read(self, size):
            data = original(self, size)
            try:
                if not data:
                    METER.empty += 1
                METER.feed(audioop.rms(data, 2) if data else 0)
            except Exception:
                pass
            return data

        read._memorhiza_meter = True  # type: ignore[attr-defined]
        stream_cls.read = read  # type: ignore[assignment]
        return True
    except Exception as e:
        log(f"level meter not attached: {type(e).__name__}: {e}")
        return False


# ---------------------------------------------------------------- state

class State:
    """What the engine is doing right now, in one place.

    ⚠ `detail` carries verbatim text from faster-whisper, HuggingFace or
    PortAudio when something fails. Translating output nobody produced would
    invent a sentence; Memorhiza says its own sentences in the reader's
    language and quotes everyone else's.
    """

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.phase = "starting"      # starting | loading | listening | failed
        self.detail = ""
        self.device = ""
        self.device_compute = ""
        self.model = ""
        self.language = ""
        self.heard = 0               # utterances sent since start
        self.last_text = ""
        # ⚠ Utterances that were CUT but transcribed to nothing. Reported
        # separately from `heard` because the two answer different questions:
        # heard=0, blank=0 means the level never crossed the threshold, while
        # heard=0, blank=7 means it crossed seven times and whisper returned
        # nothing each time. Collapsing them loses the only distinction a person
        # watching a quiet ear actually needs.
        self.blank = 0
        # ⚠ Fragments shorter than --min-phrase, thrown away before the model
        # ran. A third answer to the same question, and the one that names a
        # broken capture: heard=0, blank=0, dropped=400 is a stream ending over
        # and over, which no amount of speaking into the microphone will fix.
        self.dropped = 0
        self.sending = False         # the websocket to the house is open
        self.started_at = time.time()

    def set(self, **kw) -> None:
        with self.lock:
            for k, v in kw.items():
                setattr(self, k, v)

    def snapshot(self) -> dict:
        with self.lock:
            return {
                "phase": self.phase,
                "detail": self.detail,
                "device": self.device,
                "device_compute": self.device_compute,
                "model": self.model,
                "language": self.language,
                "heard": self.heard,
                "blank": self.blank,
                "dropped": self.dropped,
                "sending": self.sending,
                "last_text": self.last_text,
                "elapsed": round(time.time() - self.started_at, 1),
                # The same numbers the console bar draws, so anything that can
                # reach this port can show a level without a second measurement
                # of its own.
                #
                # ⚠ Gated on the READ COUNT, not on the values. Gating on
                # `rms or peak` — which this did for an hour — hides the level
                # during exactly the silence a person is trying to explain, and
                # worse, makes "the microphone is quiet" look identical to "the
                # meter is not attached". `reads` is what tells those apart, so
                # it ships alongside rather than being inferred from a zero.
                **({"rms": METER.rms, "threshold": METER.threshold,
                    "peak": METER.peak, "reads": METER.reads,
                    "empty_reads": METER.empty} if METER.reads else {}),
            }


STATE = State()


class StatusHandler(BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802
        snap = STATE.snapshot()
        # 200 only when actually listening. A port that opens while the model is
        # still loading would report the ear as up for the ~10 s it is deaf.
        code = 200 if snap["phase"] == "listening" else 503
        body = json.dumps(snap, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):  # silence BaseHTTPRequestHandler's stderr spam
        pass


def start_status_server(port: int) -> None:
    srv = HTTPServer(("127.0.0.1", port), StatusHandler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    log(f"status port {port} open")


# ---------------------------------------------------------------- sending

class Sender(threading.Thread):
    """Holds the websocket to voice_service.py / voice_changer.py.

    Runs on its own thread with a queue in front of it so that a dropped socket
    never costs an utterance that was already transcribed: the text waits in the
    queue while the socket is being rebuilt.
    """

    def __init__(self, url: str) -> None:
        super().__init__(daemon=True)
        self.url = url
        self.q: "queue.Queue[str]" = queue.Queue()
        self.connected = False

    def send(self, text: str) -> None:
        self.q.put(text)

    def run(self) -> None:
        import asyncio
        import websockets

        fold = Folded()

        async def pump():
            backoff = 1.0
            while True:
                try:
                    async with websockets.connect(self.url) as ws:
                        self.connected = True
                        STATE.set(sending=True)
                        backoff = 1.0
                        queued = self.q.qsize()
                        if fold.n:
                            # Says how long the gap was and what it cost, since
                            # the failures in between were folded away.
                            log(f"connected to {self.url} after {fold.n} "
                                f"attempt(s)" +
                                (f"; delivering {queued} waiting line(s)"
                                 if queued else ""))
                        else:
                            log(f"connected to {self.url}")
                        fold.reset()
                        while True:
                            text = await asyncio.get_event_loop().run_in_executor(
                                None, self.q.get
                            )
                            await ws.send(text)
                except Exception as e:
                    self.connected = False
                    STATE.set(sending=False)
                    # Not fatal: the listener may simply not be running yet,
                    # which is the normal state of a machine where only the ear
                    # has been started. Folded — see Folded's docstring.
                    if fold.hit(type(e).__name__):
                        log(explain_send_failure(
                            type(e).__name__, str(e), self.url, self.q.qsize()))
                        if fold.n == 1:
                            # Verbatim, once per distinct failure: the operating
                            # system's own wording is the part a reader can look
                            # up, and it is the only part this engine did not
                            # write itself.
                            log(f"  ({type(e).__name__}: {e})")
                    await asyncio.sleep(backoff)
                    backoff = min(backoff * 2, 30.0)

        asyncio.run(pump())


# ---------------------------------------------------------------- device

def compute_ladder(device: str, compute_type: str):
    """What to try, in order, starting from what was asked for.

    A compute type is not a preference the machine can be told to have. float16
    needs a GPU whose tensor path supports it efficiently; ctranslate2 refuses
    rather than degrading, and the refusal arrives as a ValueError at load time
    with the model already downloaded. So the request is the FIRST candidate,
    not the only one, and what actually loaded is logged and published in the
    status so nobody has to guess which one answered.

    GPU candidates come before CPU ones, and within each the cheaper precisions
    follow the richer: a GPU that cannot do float16 can usually do int8, and
    int8 on a GPU still beats anything on a CPU.

    ⚠ int8_float32 before plain float32. The machine that found this is a GTX
    1060 — Pascal, which 式 named in May as physically lacking the modern tensor
    paths — where float16 is not slow but refused outright. It stands in for
    every card old enough to be someone's only card: int8 runs there, and takes
    half the VRAM of float32 on any card at all.
    """
    out = []
    for cand in (
        (device, compute_type),
        *((("cuda", ct) for ct in ("int8_float16", "int8_float32", "int8", "float32"))
          if device in ("cuda", "auto") else ()),
        ("cpu", "int8"),
        ("cpu", "float32"),
    ):
        if cand not in out:
            out.append(cand)
    return out


def pick_device(name_fragment: str):
    """Index of the first input device whose name contains `name_fragment`.

    Returns (index, full_name). Raises with the full list when nothing matches —
    a person who typed the wrong fragment needs to see what was actually there,
    not a default.
    """
    import pyaudio

    pa = pyaudio.PyAudio()
    try:
        found = []
        for i in range(pa.get_device_count()):
            d = pa.get_device_info_by_index(i)
            if d.get("maxInputChannels", 0) > 0:
                found.append((i, str(d.get("name", ""))))
        if not name_fragment:
            try:
                di = pa.get_default_input_device_info()
                return int(di["index"]), str(di["name"])
            except Exception as e:
                raise RuntimeError(f"no default input device: {e}")
        frag = name_fragment.lower()
        for i, n in found:
            if frag in n.lower():
                return i, n
        listing = "; ".join(f"[{i}] {n}" for i, n in found)
        raise RuntimeError(
            f"no input device matches {name_fragment!r}. Present: {listing}"
        )
    finally:
        pa.terminate()


# ---------------------------------------------------------------- main loop

def run(args) -> int:
    STATE.set(model=args.model, language=args.language)
    start_status_server(args.status_port)

    try:
        import speech_recognition as sr
    except Exception as e:
        STATE.set(phase="failed", detail=f"import speech_recognition: {e}")
        log(f"IMPORT FAILED: {e}\nfix: run pip install -r requirements.txt in {HERE}")
        return 2

    try:
        from faster_whisper import WhisperModel
    except Exception as e:
        STATE.set(phase="failed", detail=f"import faster_whisper: {e}")
        log(f"IMPORT FAILED: {e}\nfix: run pip install -r requirements.txt in {HERE}")
        return 2

    try:
        dev_index, dev_name = pick_device(args.device_name)
    except Exception as e:
        STATE.set(phase="failed", detail=str(e))
        log(f"DEVICE FAILED: {e}")
        return 3
    STATE.set(device=dev_name)
    log(f"input device [{dev_index}] {dev_name}")

    STATE.set(phase="loading", detail=f"loading {args.model}")
    log(f"loading {args.model} ({args.device}/{args.compute_type}) into {MODELS_DIR}")
    t0 = time.time()
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    model = None
    attempts = []
    for dev, ct in compute_ladder(args.device, args.compute_type):
        try:
            model = WhisperModel(
                args.model, device=dev, compute_type=ct,
                download_root=str(MODELS_DIR),
            )
        except Exception as e:
            attempts.append(f"{dev}/{ct}: {type(e).__name__}: {e}")
            log(f"  {dev}/{ct} refused — {type(e).__name__}: {e}")
            continue
        if (dev, ct) != (args.device, args.compute_type):
            # ⚠ Said out loud. cpu/int8 transcribes at roughly real time where
            # cuda/float16 runs twenty times faster, so a silent fall-back
            # would turn "the ears are slow" into a mystery. ふわふわ's 180W,
            # 2026-12-21: float16 on its GPU raised "the target device or
            # backend do not support efficient float16 computation", which is
            # a fact about that machine, not about Memorhiza.
            log(f"  using {dev}/{ct} instead of {args.device}/{args.compute_type}")
        STATE.set(device_compute=f"{dev}/{ct}")
        break
    if model is None:
        detail = " | ".join(attempts) or "no candidate was tried"
        STATE.set(phase="failed", detail=detail)
        log("MODEL FAILED, every combination refused:\n  " + "\n  ".join(attempts))
        return 4
    log(f"model ready in {time.time() - t0:.1f}s")

    sender = Sender(args.url)
    sender.start()

    rec = sr.Recognizer()
    rec.energy_threshold = args.energy
    rec.dynamic_energy_threshold = args.dynamic_energy
    rec.pause_threshold = args.pause

    # The level meter, attached to the recognizer it reports on. Installed after
    # the model has loaded so the bar never appears while the ear is still deaf
    # — a volume display over a window that cannot yet hear anything would be
    # the most convincing wrong answer this engine could give.
    METER.enabled = not args.no_meter
    METER.recognizer = rec
    # ⚠ Attached whether or not the bar is drawn. The read counter and the
    # empty-read counter are DIAGNOSIS, not display, and making them depend on
    # --no-meter would mean the one machine quiet enough to want the bar off is
    # the one machine that cannot be diagnosed.
    install_meter(sr)

    mic = sr.Microphone(device_index=dev_index, sample_rate=16000)
    if args.db_threshold > 0:
        # A FIXED threshold, named in dB, which is how recognize.exe has always
        # solved this: `--mic_db_threshold`, "設定した値より小さい音を無言として
        # 扱う閾値", converted with db2rms(db) = 10**(db/20) and no ambient
        # calibration anywhere in the path. Its `--mic_energy_threshold`, the
        # raw RMS number, is marked 互換性のため残されています — the dB form
        # replaced it. Same conversion and same unit here on purpose: a number
        # that worked over there has to mean the same thing here.
        #
        # ⚠ And it REPLACES calibration rather than adjusting it. Calibration
        # reads the room for one second and trusts it; on 1000W that second
        # landed on a burst and set the line at 17754, which no later speech
        # could reach.
        rec.energy_threshold = 10.0 ** (args.db_threshold / 20.0)
        log(f"energy threshold fixed at {rec.energy_threshold:.0f}"
            f" (--db-threshold {args.db_threshold:g} dB; ambient calibration skipped)")
    elif args.calibrate > 0:
        with mic as source:
            rec.adjust_for_ambient_noise(source, duration=args.calibrate)
        log(f"energy threshold after calibration: {rec.energy_threshold:.0f}")

    # ⚠ RECORDING AND TRANSCRIBING MUST NOT SHARE A THREAD.
    # The first end-to-end run (2026-12-20, loopback through a virtual cable)
    # played two sentences and delivered one. The loop was listen -> transcribe
    # -> listen, so for the 0.54 s of transcription the microphone was not being
    # read at all, and the start of the next utterance fell on the floor. In a
    # real conversation that is every sentence spoken while the previous one is
    # still being written down. listen_in_background keeps a capture thread
    # running and hands finished chunks over a queue.
    audio_q: "queue.Queue" = queue.Queue()
    blanks = Folded()
    shorts = Folded()
    empty_seen = 0

    def on_audio(_recognizer, audio) -> None:
        audio_q.put(audio)

    stop_listening = rec.listen_in_background(
        mic, on_audio, phrase_time_limit=args.max_phrase
    )

    STATE.set(phase="listening", detail="")
    if METER.enabled:
        # One legend, once. The bar itself is unlabelled by necessity — it is
        # rewritten twelve times a second — and a '|' nobody can name is just
        # noise in the middle of the level.
        log("level meter: [###] = now, '|' = the energy threshold, "
            "peak = loudest in the last 1.5s, rms/th in the same unit as --energy")
    log("listening")

    try:
        while True:
            audio = audio_q.get()
            # Depth is the honest measure of whether transcription is keeping
            # up; it is reported, not acted on, because dropping audio to catch
            # up would lose exactly the speech this engine exists to carry.
            backlog = audio_q.qsize()

            secs = (len(audio.get_raw_data())
                    / max(1, audio.sample_width) / max(1, audio.sample_rate))

            # ⚠ A FLOOR ON HOW SHORT AN UTTERANCE MAY BE.
            # 2026-12-21, 1000W: hundreds of chunks of 0.13–0.19 s, each one
            # transcribed into え / はい / ごめん — whisper inventing syllables
            # out of a fragment too short to hold one. Nothing here was heard;
            # every one of those words was manufactured downstream of a broken
            # capture. Dropping them before the model runs costs nothing real
            # (no human utterance is a seventh of a second) and stops the flood
            # at its source instead of filtering its output.
            if secs < args.min_phrase:
                with STATE.lock:
                    STATE.dropped += 1
                run = shorts.hit()
                if run:
                    # ⚠ Two different faults produce short chunks, and the
                    # message must not merge them: speech genuinely clipped
                    # short, versus a stream handing back nothing at all. Empty
                    # reads tell them apart, so the count goes in the sentence.
                    grew = METER.empty - empty_seen
                    empty_seen = METER.empty
                    tail = ""
                    if grew:
                        tail = (f" — the microphone returned {grew} EMPTY read(s)"
                                " since the last one, so the stream is ending"
                                " rather than producing audio; this is a device"
                                " fault, not a quiet room")
                    elif METER.peak < METER.threshold:
                        tail = (f" — the level never crossed the threshold"
                                f" (peak {METER.peak} < th {METER.threshold}),"
                                " so nothing here was loud enough to be speech")
                    log(f"ignored {secs:.2f}s fragment, under --min-phrase"
                        f" {args.min_phrase:g}s"
                        + (f" ({run} in a row)" if run > 1 else "")
                        + tail)
                continue
            shorts.reset()

            try:
                import numpy as np

                pcm = np.frombuffer(audio.get_raw_data(), dtype=np.int16)
                samples = pcm.astype(np.float32) / 32768.0
                t = time.time()
                segments, _info = model.transcribe(
                    samples,
                    language=args.language or None,
                    beam_size=args.beam,
                    vad_filter=True,
                    vad_parameters=vad_options(args.vad_level),
                    condition_on_previous_text=False,
                )
                text = "".join(s.text for s in segments).strip()
                took = time.time() - t
            except Exception as e:
                log(f"transcribe: {type(e).__name__}: {e}")
                continue

            if not text:
                # ⚠ RETRACTED 2026-12-21, kept verbatim because it was the
                # defect: "Not an error and not worth a line every few seconds:
                # whisper returning nothing for silence is the VAD doing its
                # job." Both halves are still true — it is not an error, and the
                # VAD is working. What was false is the conclusion, because a
                # chunk only ARRIVES here if the level crossed the energy
                # threshold. Silence does not reach this branch; a cut utterance
                # that transcribed to nothing does. Staying quiet made those two
                # identical from the window, and ふわふわ's whole question on
                # 2026-12-21 was which of them she was looking at: "I can't tell
                # whether any words were recognised".
                with STATE.lock:
                    STATE.blank += 1
                run = blanks.hit()
                if run:
                    log(f"no words in {secs:.1f}s of audio"
                        + (f" ({run} in a row)" if run > 1 else "")
                        + " — the level crossed the threshold but nothing was"
                          " transcribed")
                continue

            blanks.reset()
            with STATE.lock:
                STATE.heard += 1
                STATE.last_text = text
            log(f"heard ({took:.2f}s{', backlog ' + str(backlog) if backlog else ''}): {text}")
            sender.send(text)
    finally:
        # Releases the capture thread and the PortAudio stream, so a stop does
        # not leave the device held open against the next start.
        try:
            stop_listening(wait_for_stop=False)
        except Exception:
            pass


#: Silero speech probability per --vad-level.
#:
#: ふわふわ remembered a 0–3 strength and was right about where it lives:
#: recognize.exe's `--vad_google_mode`, 0–3, is webrtcvad's aggressiveness.
#: faster-whisper does not take that scale — its VAD is Silero, tuned by a
#: probability — so this maps 0–3 onto the knob that exists rather than
#: inventing a webrtc setting the model would ignore.
#:
#: ⚠ THE DEFAULT IS 0, NOT THE LIBRARY'S 2 (changed 2026-12-22).
#: Shipped on 2026-12-21 defaulting to 2 with this reasoning, which was wrong:
#:
#:   "Level 2 is the library's own default, so the middle of this scale is
#:    exactly what this engine did before the control existed and nobody's
#:    working setup moves by upgrading."
#:
#: Both halves are true and the conclusion still failed. Nobody's setup moved —
#: because at level 2 there were no transcriptions to move. ふわふわ measured it
#: the same night on BOTH machines she has: "ケルンさんが初期値としてつけた
#: 「声の検出の強さ」の２は強すぎて、ほとんど認識されない状態よ" — 1000W and
#: 180W, different microphones, different compute types, both usable only at 0.
#:
#: A library default is a claim about that library's typical input. Two
#: independent machines running THIS pipeline (SpeechRecognition cuts on
#: silence first, so Silero is handed an already-trimmed chunk and judges it a
#: second time) outrank it. The cost of 0 is more false positives, and those
#: already have two defences downstream: the 0.35 s minimum here, and
#: voice_service.py's hallucination filter.
VAD_THRESHOLDS = {0: 0.20, 1: 0.35, 2: 0.50, 3: 0.70}


def vad_options(level: int) -> dict:
    return {"threshold": VAD_THRESHOLDS.get(int(level), 0.50)}


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Memorhiza native ear")
    p.add_argument("--model", default="kotoba-tech/kotoba-whisper-v2.0-faster",
                   help="HuggingFace repo id of a CTranslate2 whisper model")
    p.add_argument("--language", default="ja", help="ja / ru / en … empty = autodetect")
    p.add_argument("--device-name", default="",
                   help="substring of the input device NAME (never an index)")
    p.add_argument("--port", type=int, default=13000,
                   help="13000 = voice_service/voice_changer, 13001 = ear_service")
    p.add_argument("--status-port", type=int, default=13002)
    p.add_argument("--device", default="cuda", choices=["cuda", "cpu", "auto"])
    p.add_argument("--compute-type", default="float16")
    p.add_argument("--beam", type=int, default=5)
    p.add_argument("--energy", type=int, default=300)
    p.add_argument("--dynamic-energy", action="store_true", default=False)
    p.add_argument("--pause", type=float, default=0.8,
                   help="seconds of silence that end an utterance")
    p.add_argument("--max-phrase", type=float, default=15.0)
    p.add_argument("--db-threshold", type=float, default=0.0,
                   help="fixed silence threshold in dB (recognize.exe's "
                        "--mic_db_threshold); 0 = use ambient calibration")
    p.add_argument("--min-phrase", type=float, default=0.35,
                   help="shortest utterance kept, in seconds; shorter chunks "
                        "are dropped before transcription")
    p.add_argument("--vad-level", type=int, default=0, choices=[0, 1, 2, 3],
                   help="speech-detection strictness, 0 loose … 3 strict "
                        "(0 is the default here; see VAD_THRESHOLDS for why it "
                        "is not the library's 2)")
    p.add_argument("--calibrate", type=float, default=1.0,
                   help="seconds of ambient noise calibration at start; 0 = skip")
    p.add_argument("--no-meter", action="store_true",
                   help="do not draw the live microphone level in the console")
    p.add_argument("--list-devices", action="store_true")
    return p


def main() -> int:
    args = build_parser().parse_args()
    args.url = f"ws://127.0.0.1:{args.port}"

    if args.list_devices:
        import pyaudio

        pa = pyaudio.PyAudio()
        for i in range(pa.get_device_count()):
            d = pa.get_device_info_by_index(i)
            if d.get("maxInputChannels", 0) > 0:
                print(f"[{i}] {d['name']}")
        pa.terminate()
        return 0

    try:
        return run(args)
    except KeyboardInterrupt:
        log("stopped")
        return 0


if __name__ == "__main__":
    sys.exit(main())
