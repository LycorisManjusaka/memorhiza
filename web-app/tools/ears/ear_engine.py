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

# Shared text-level hallucination filter (lives beside hallucinations.json in
# tools/voicechanger so recognizer and websocket sink read ONE rulebook).
# Optional by contract: if absent, the ear still runs — it just keeps yesterday's
# behaviour and logs one line saying why filtering is off. Imported lazily-safe
# at module load with no audio/network side effects.
_VC_DIR = HERE.parent / "voicechanger"
if _VC_DIR.is_dir() and str(_VC_DIR) not in sys.path:
    sys.path.insert(0, str(_VC_DIR))
try:
    from transcript_filter import TranscriptFilter, filter_segments_by_no_speech
except Exception as _tf_err:  # pragma: no cover - fallback tested via injection
    TranscriptFilter = None
    filter_segments_by_no_speech = None
    _TF_IMPORT_ERROR = f"{type(_tf_err).__name__}: {_tf_err}"
else:
    _TF_IMPORT_ERROR = ""

# Models land beside Memorhiza's own data, not beside some other program.
# recognize.exe hardcodes its download root (__main__.py:251) and cannot be told
# otherwise; this engine can, so it puts them where a person can delete them.
DATA_DIR = HERE.parents[2] / "local_data"
MODELS_DIR = Path(os.environ.get("MEMORHIZA_EAR_MODELS") or (DATA_DIR / "ear_models"))
LOG_FILE = DATA_DIR / "voicechanger" / "ear_engine_log.txt"


def add_nvidia_dll_dirs() -> list:
    """Make CUDA libraries installed BY PIP findable. Returns what it added.

    ⚠ WHY THIS IS NOT DEAD CODE, MEASURED 2026-12-24.
    ドック's company PC has a 3090 and no CUDA Toolkit, so cublas64_12.dll is
    simply absent and the ear falls back to the CPU. Measured on this machine's
    CPU, that fall-back costs about nine seconds PER UTTERANCE and does not
    care how long the utterance was: 1s of audio 9.27 s, 4s 9.01 s, 16s 9.49 s.
    Working, and still not an ear.

    ⚠ The first version of this paragraph said "4 s takes 8.66 s (RTF 2.16)"
    and called an RTF above 1 a growing backlog. Both halves were wrong in the
    same way, found 2026-12-24 from ドック's log: whisper's encoder runs over a
    fixed 30-second window, so the constant is the measurement and the RTF is
    just that constant divided by whatever arrived. A short utterance has a
    terrible RTF and costs no more than a long one, and the backlog stays at
    zero for anyone who pauses — his log showed exactly that, no backlog on any
    line and a person still saying 遅い. Latency came first; I had named the
    second symptom and missed the first.

    cuBLAS can come from pip — `nvidia-cublas-cu12`, 553 MB — and then it has to
    be FOUND, which is the half that surprised me:

        os.add_dll_directory(.../nvidia/cublas/bin)   -> still fell to cpu/int8
        PATH = .../nvidia/cublas/bin + PATH           -> cuda, RTF 0.03x

    add_dll_directory is the call PyTorch makes, and it is the one that failed:
    it only affects loads that ask for the altered search path, and ctranslate2
    uses the plain LoadLibrary, which reads PATH. faster-whisper has no torch —
    that is deliberate, it is why this engine's dependency set is 183 MB — so
    nothing was doing either.

    ⚠ So pip-installing the package alone does nothing. The DLL lands in a
    directory Windows is not looking in, the ear keeps running on the CPU, and
    nothing anywhere says why. This function is the other half of that fix.

    Harmless when the package is absent: the directory does not exist and
    nothing is added. It does not download, install, or decide anything.
    """
    added = []
    roots = []
    try:
        import sysconfig
        for key in ("purelib", "platlib"):
            p = sysconfig.get_paths().get(key)
            if p:
                roots.append(Path(p))
    except Exception:
        pass
    for entry in sys.path:
        if entry and entry.lower().endswith("site-packages"):
            roots.append(Path(entry))
    seen = set()
    for root in roots:
        nv = root / "nvidia"
        if not nv.is_dir():
            continue
        for binn in sorted(nv.glob("*/bin")):
            key = str(binn).lower()
            if key in seen or not binn.is_dir():
                continue
            seen.add(key)
            if not any(binn.glob("*.dll")):
                continue
            os.environ["PATH"] = str(binn) + os.pathsep + os.environ.get("PATH", "")
            added.append(str(binn))
    return added


_NVIDIA_DLL_DIRS = add_nvidia_dll_dirs()


# ⚠ THE CONSOLE MUST NOT BE ABLE TO KILL THE ENGINE, MEASURED 2026-12-24.
# This window's stdout is the console's own code page, which on a Japanese
# Windows is cp932. Japanese encodes fine there. An EM DASH does not:
#
#     PYTHONIOENCODING=cp932  print("—")  -> UnicodeEncodeError
#     PYTHONIOENCODING=cp932  print("こんにちは") -> fine
#
# and `log()` writes to the console with a bare `print`, outside the try that
# guards the file. Every em dash in this file sits in a FAILURE message, so the
# hazard is invisible while things work and fires exactly when something has
# gone wrong — a diagnostic that kills what it was sent to diagnose. `--help`
# already died of it (argparse, which does not go through log at all).
#
# errors="replace" and not a rewrite of the text: the alternative is to police
# every string in this file forever, and the next person to type an em dash
# would not know they had armed anything. One unreadable character beats one
# dead ear. The log FILE stays utf-8 and keeps the character intact.
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(errors="replace")
    except Exception:
        pass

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
        # ⚠ Chunks of silence this engine SUPPLIED because a loopback endpoint
        # had nothing to give. See install_loopback_pacer: an idle WASAPI
        # loopback returns no frames rather than quiet ones, so "the room is
        # quiet" and "nothing is being rendered" arrive as the same bytes. This
        # is the only number that separates them, which is why it is not folded
        # into `reads`.
        self.padded = 0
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


# ---------------------------------------------------------- loopback capture

def audio_backend(loopback: bool):
    """The pyaudio module to hand SpeechRecognition.

    Plain `pyaudio` cannot see a WASAPI loopback endpoint at all: measured
    2026-12-22, its 0.2.14 build exposes no loopback entry point and the
    enumeration contains only real inputs. `pyaudiowpatch` is the same library
    with the WASAPI loopback host API exposed, installs as a separate module
    name, and does not shadow pyaudio.

    Raises with the install line rather than falling back, because the fall-back
    would be "capture the microphone instead of the speakers" — a working-looking
    ear pointed at the wrong sound.
    """
    if not loopback:
        import pyaudio
        return pyaudio
    try:
        import pyaudiowpatch
        return pyaudiowpatch
    except Exception as e:
        raise RuntimeError(
            f"--loopback needs PyAudioWPatch ({type(e).__name__}: {e}); "
            f"run pip install -r requirements.txt in {HERE}"
        )


class MonoLoopbackStream:
    """Keep PortAudio reads in native frames; expose one int16 per frame to SR.

    On Steam Streaming Speakers requesting channels=1 returned alternating
    L/R samples at half pitch. Downmix before the meter, splitter and resampler.
    """
    def __init__(self, stream, channels):
        self.stream = stream
        self.channels = channels

    def __getattr__(self, name):
        return getattr(self.stream, name)

    def read(self, size, **kwargs):
        import numpy as np
        data = self.stream.read(size, **kwargs)
        if self.channels == 1:
            return data
        frames = np.frombuffer(data, dtype=np.int16).reshape(-1, self.channels)
        return frames.mean(axis=1).astype(np.int16).tobytes()


def loopback_microphone(sr, index, rate):
    class LoopbackMicrophone(sr.Microphone):
        def __enter__(self):
            assert self.stream is None
            self.audio = self.pyaudio_module.PyAudio()
            try:
                info = self.audio.get_device_info_by_index(self.device_index)
                channels = int(info["maxInputChannels"])
                stream = self.audio.open(
                    input_device_index=self.device_index, channels=channels,
                    format=self.format, rate=self.SAMPLE_RATE,
                    frames_per_buffer=self.CHUNK, input=True,
                )
                self.stream = self.MicrophoneStream(MonoLoopbackStream(stream, channels))
            except Exception:
                self.audio.terminate()
                raise
            return self

    return LoopbackMicrophone(device_index=index, sample_rate=rate)


def install_loopback_pacer(sr_module, rate: int) -> bool:
    """Make an idle loopback endpoint look like a quiet microphone.

    ⚠ THE DEFECT THIS EXISTS FOR, MEASURED 2026-12-22.
    On a WASAPI loopback device, silence is not zero-valued frames — it is NO
    FRAMES AT ALL. With nothing playing, the stream opens in 0.05 s and then the
    first `read()` BLOCKS, indefinitely (probe_flow.txt: five trace lines, the
    sixth never printed, killed at 30 s). With audio playing, frames arrive and
    carry a real level (peak RMS 6875 against a floor of 0).

    SpeechRecognition's splitter ends an utterance after `pause_threshold`
    seconds of QUIET, so on a stream shaped like that it can never end one: the
    quiet it is waiting for arrives as a stalled read. The last sentence of a
    conversation would sit unflushed until the next sentence started, and
    `adjust_for_ambient_noise` would hang before the engine ever said
    "listening".

    So when the device has nothing to give, this hands back a chunk of digital
    silence — and sleeps for exactly as long as that chunk represents. Without
    the sleep the silence would be produced faster than real time and the
    splitter's clock would run fast, cutting utterances short; the pacing is the
    half that makes the lie honest.

    ⚠ Counted separately in METER.padded, never folded into reads. "The endpoint
    is idle" and "the room is quiet" produce identical bytes, and this counter
    is the only thing that tells them apart from the window.

    ⚠ Installed BEFORE install_meter so the meter wraps this one: the level the
    bar shows then includes the supplied silence, which is what a person watching
    a conversation they can hear should see.
    """
    try:
        stream_cls = sr_module.Microphone.MicrophoneStream
        original = stream_cls.read
        if getattr(original, "_memorhiza_pacer", False):
            return True

        # The clock the supplied silence is paced against. An absolute deadline
        # rather than "sleep for one chunk": measured 2026-12-22 on an idle
        # endpoint, per-chunk sleeping produced 31.4 reads/s where real time is
        # 43/s, because Windows' sleep granularity overshoots every 23 ms chunk
        # by ~9 ms. 27% slow sounds harmless and is not — it stretches
        # pause_threshold by the same factor, so an utterance ends a third of a
        # second later than the person asked for. A deadline self-corrects: an
        # overshoot leaves the next one already past, and the average converges.
        due = {"at": 0.0}

        def read(self, size):
            stream = self.pyaudio_stream
            try:
                available = stream.get_read_available()
            except Exception:
                # The query is the whole mechanism; without it there is no way
                # to avoid the blocking read, so behave exactly as before.
                return original(self, size)
            if available >= size:
                due["at"] = 0.0
                return original(self, size)
            # ⚠ The rate is closed over, not read off the stream object.
            # SpeechRecognition's MicrophoneStream holds only the PortAudio
            # handle — it has no SAMPLE_RATE — so asking it would quietly return
            # a default, and at 44100 a 16000-shaped guess paces the synthesised
            # silence 2.75x too slowly, which stretches pause_threshold by the
            # same factor without saying so.
            chunk_secs = max(0.005, float(size) / float(max(1, rate)))
            now = time.monotonic()
            deadline = due["at"] or (now + chunk_secs)
            # WASAPI delivers packets, not individual samples. At 48 kHz
            # a 1024-frame read can need three 10 ms packets. Don't insert
            # silence between those packets. Allow one extra chunk on a
            # live stream, but stay on the original clock during idle reads.
            wait_until = deadline if due["at"] else deadline + chunk_secs
            while available < size and time.monotonic() < wait_until:
                time.sleep(0.002)
                try:
                    available = stream.get_read_available()
                except Exception:
                    return original(self, size)
            if available >= size:
                due["at"] = 0.0
                return original(self, size)
            now = time.monotonic()
            if now < deadline:
                time.sleep(deadline - now)
            # The NEXT chunk is due one chunk after this one was, not one chunk
            # after it actually came out — that is the self-correction.
            due["at"] = deadline + chunk_secs
            METER.padded += 1
            # 16-bit mono: MonoLoopbackStream returns one int16 per frame,
            # and `size` is in FRAMES, so one frame is two bytes.
            return b"\x00" * (size * 2)

        read._memorhiza_pacer = True  # type: ignore[attr-defined]
        stream_cls.read = read  # type: ignore[assignment]
        return True
    except Exception as e:
        log(f"loopback pacer not attached: {type(e).__name__}: {e}")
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
        # ⚠ Why the CPU fall-back happened, for a reader who has no console.
        # See cuda_hint(). Empty until the ladder has finished, and empty is
        # NOT "fine" — it is "not known yet", which is why the screen has a
        # third state rather than defaulting to one of the two answers.
        self.cuda_hint = ""
        # The interpreter actually running this engine. Memorhiza resolves the
        # same question independently (resolvePythonInterpreter, the single
        # source that launches .py engines), and the two can legitimately
        # disagree when someone sets `interpreter` in audio_services.json by
        # hand. Shipping the fact lets a screen SAY they disagree instead of
        # installing 630 MB into the wrong one and reporting success.
        self.python = sys.executable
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
        # Hallucinations dropped AFTER transcription (by no_speech_prob segment
        # gate or by TranscriptFilter). Distinct from `blank` (model produced
        # nothing) and `dropped` (too short to transcribe): this number says
        # how many non-speech phrases would otherwise have been SENT.
        self.filtered = 0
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
                "cuda_hint": self.cuda_hint,
                "python": self.python,
                "model": self.model,
                "language": self.language,
                "heard": self.heard,
                "blank": self.blank,
                "dropped": self.dropped,
                "filtered": self.filtered,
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
                    "empty_reads": METER.empty,
                    # ⚠ Reported even when zero, unlike the block it sits in.
                    # On a loopback capture, zero here means the endpoint is
                    # feeding frames continuously and a missing key would be
                    # read as "this engine does not pad" — two different facts
                    # that must not share one absence.
                    "padded_reads": METER.padded} if METER.reads else {}),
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


def prove_inference(model) -> None:
    """Run the model once. Raise exactly what a real utterance would raise.

    ⚠ THE DEFECT THIS EXISTS FOR, MEASURED 2026-12-24 ON ドック'S REPORT.
    His company PC ran this engine with a working microphone, a working level
    meter, phase "listening" — and transcribed nothing, ever, logging
    `transcribe: RuntimeError: Library cublas64_12.dll is not found or cannot
    be loaded` once per utterance. compute_ladder had reported cuda ACCEPTED.

    Both were telling the truth, because ctranslate2 does not load cuBLAS when a
    model is constructed. Measured in this very venv by listing the DLLs mapped
    into the process at four points:

        after import faster_whisper   cudnn64_9.dll
        after WhisperModel(cuda)      cudnn64_9.dll          <- no cuBLAS
        after one transcribe()        cudnn64_9, cublas64_12, cublaslt64_12

    cuDNN ships inside the ctranslate2 wheel; cuBLAS comes from the CUDA Toolkit
    and is simply absent on a machine that never installed it. So construction
    cannot fail on its absence, the ladder's "it loaded" answers a DIFFERENT
    QUESTION than "it runs", and the engine falls into a loop that fails
    identically forever while every status field reads healthy.

    ⚠ This file's own header has said since 2026-12-20: "cuBLAS 12 and cuDNN 9
    must exist — cuDNN ships inside the ctranslate2 wheel, cuBLAS does not and
    comes from the CUDA Toolkit." The fact was written one screen above the
    ladder that could not see it. Knowing a dependency is external is not the
    same as checking for it, and a comment never checks anything.

    ⚠ vad_filter MUST STAY FALSE. With the VAD on, a second of digital silence
    is discarded before the encoder runs — no inference, no cuBLAS, and this
    function would pass on exactly the machine it was written to catch. The
    check has to reach the matrix multiply, which is what the DLL is for.

    ⚠ THE GENERATOR MUST BE DRAINED. transcribe() returns a lazy generator and
    does no work until it is consumed; dropping the result on the floor would
    make this function always pass. That is the instrument's own failure mode,
    and earEngine.test.ts pins it under "a candidate is not accepted until it
    has actually transcribed something" — verified to fail when the drain is
    removed, which is the only thing that says the pin works.
    """
    import numpy as np

    # One second of silence at the model's own rate. Small enough to cost
    # ~0.1 s on a GPU and ~0.4 s on a CPU, long enough to be a real forward pass.
    segments, _info = model.transcribe(
        np.zeros(16000, dtype=np.float32),
        language=None,
        beam_size=1,
        vad_filter=False,
    )
    for _ in segments:
        pass


def names_missing_cuda_library(message: str) -> bool:
    """Is this failure "a CUDA library is not on this machine"?

    The one measured specimen, from ドック's company PC on 2026-12-24 and
    reproduced here by removing the CUDA bin directory from PATH:

        Library cublas64_12.dll is not found or cannot be loaded

    ⚠ MATCHED ON THE SENTENCE, NOT ON THE LIBRARY NAME ALONE. "cublas" appears
    in failures that are about the GPU rather than about the disk, and the
    distinction decides whether the remaining cuda rungs are tried or skipped —
    skipping them on an out-of-memory would throw away the int8 rung that 式's
    Pascal card depends on. So both halves must be present: a library name AND
    language about not being found or loadable.

    ⚠ This is a STRING MATCH on another project's message and will go stale
    without warning the day ctranslate2 rewords it. The cost of going stale is
    bounded and known: the ladder goes back to hanging on the second cuda rung,
    which is what it did before this existed. It is not a silent wrong answer.
    """
    low = message.lower()
    named = any(lib in low for lib in ("cublas", "cudnn", "cudart", "cuda"))
    absent = any(phrase in low for phrase in (
        "is not found", "not found or cannot be loaded",
        "cannot be loaded", "cannot open shared object",
        "no such file", "could not load",
    ))
    return named and absent


def cuda_hint(chosen_device: str, attempts: list) -> str:
    """Why this ear is slow, in one word something outside can branch on.

    ⚠ WHY A SCREEN NEEDS THIS AND THE LOG IS NOT ENOUGH, 2026-12-24.
    The log already carries the whole diagnosis — ドック's company PC printed
    the missing DLL, the per-utterance cost and the pip line, all correctly.
    トカゲくん read it, and then said the thing that matters: "a normal user
    cannot even open cmd. They do not know what a command line IS." A sentence
    that is only true inside a console window is, for most of this house's
    future users, a sentence that does not exist.

        'ok'              running on the GPU
        'cublas-missing'  fell to the CPU because cuBLAS is not on this machine
        'no-gpu'          fell to the CPU because there is no usable CUDA device
        ''                nothing to say yet, or a reason not in this list

    ⚠ 'cublas-missing' AND 'no-gpu' MUST NOT COLLAPSE. They look identical on
    screen (both are "the ear is slow") and they differ in the only way that
    decides what a button can do: 630 MB of pip fixes the first and does
    nothing at all for the second. Offering an install to a machine with no
    card would spend ten minutes and change nothing — and the person would
    have no way to know that was predictable.

    ⚠ The 'ok' test is `!= cpu`, not `== cuda`. `auto` reaches this too, and on
    `auto` what ctranslate2 actually bound to is not measured here. It is not
    the default path — `--device` defaults to cuda and nothing in this house
    passes it — so the honest reading of a chosen `auto` is "not the CPU
    fall-back", which is exactly the question this answers.

    ⚠ This is also the second caller of the 973-line `any("cublas" in a)` test,
    so that one now calls this instead of asking separately. One question, one
    answer: a screen that said GPU while the log said cuBLAS was missing would
    be the worst of the three possible outcomes.
    """
    if str(chosen_device or "").lower() != "cpu":
        return "ok"
    lines = [str(a) for a in (attempts or [])]
    if any("cublas" in a.lower() and names_missing_cuda_library(a) for a in lines):
        return "cublas-missing"
    joined = " ".join(lines).lower()
    if any(p in joined for p in ("no cuda-capable device",
                                "no kernel image is available",
                                "cuda driver version is insufficient")):
        return "no-gpu"
    return ""


def cpu_thread_default(cores: int = 0) -> int:
    """How many cores the CPU fall-back should take. Half, floored at four.

    ⚠ MEASURED, AND THE DEFAULT WAS LEAVING MOST OF THE MACHINE IDLE.
    faster-whisper's cpu_threads defaults to 0, which hands the choice to
    ctranslate2, and on this 20-core machine that choice behaves like four
    threads. One 4-second utterance, kotoba-whisper, cpu/int8, 2026-12-24:

        default  9.08 s     10  5.34 s
              4  9.25 s     12  5.20 s
              8  6.20 s     14  4.98 s
                            16  5.14 s
                            18  5.05 s
                            20  5.59 s

    Flat from ten up, and twenty is WORSE than sixteen — past that point the
    threads fight each other. Half the cores buys 1.7x of the available 1.8x.

    ⚠ Deliberately not the maximum, for a reason this machine cannot test.
    The engine captures audio on another thread while this one transcribes, and
    there is no microphone in this session (RDP), so audio dropped by a starved
    capture thread is invisible here. Taking the whole machine would also stall
    whatever else lives on it — the voice services, VRChat, a build.

    ⚠ FLOORED AT FOUR, OR THIS WOULD BE A REGRESSION ON SMALL MACHINES.
    A plain half would hand a 4-core machine two threads. ctranslate2 documents
    its own default as nothing more than "0 to use a default value", and the
    measurement above says that value behaves like four here, so a rule that
    can return less than four can be SLOWER than doing nothing. Never below
    four, never above the core count.

    ⚠ One machine, 20 cores. Any rule written from it is an extrapolation, so
    --cpu-threads overrides and the engine prints what it picked.
    """
    cores = int(cores or os.cpu_count() or 1)
    return max(1, min(cores, 4), min(cores, cores // 2))


def load_working_model(whisper_model, name: str, device: str, compute_type: str,
                       cpu_threads: int = 0):
    """Walk the ladder and hand back the first candidate that LOADS AND RUNS.

    Returns (model, (device, compute_type), attempts). `model` is None when
    every candidate failed, and `attempts` then carries one line per candidate
    saying which of the two steps it died at.

    ⚠ A FUNCTION, NOT A LOOP INSIDE main(), AND THAT IS THE POINT.
    This machine has no microphone (RDP session, "No Default Input Device
    Available"), so the engine cannot be run end to end here at all — it dies
    at the device stage, three stages before the one being fixed. The only
    honest way to exercise the fix on the machine that cannot host it is for
    the probe to call the SAME function production calls. A probe that
    reassembles this loop would be checking a copy, and a copy agrees with the
    original right up until the day someone edits one of them.
    """
    model = None
    attempts: list = []
    cuda_library_missing = ""
    threads = int(cpu_threads) if cpu_threads else cpu_thread_default()
    for dev, ct in compute_ladder(device, compute_type):
        if dev in ("cuda", "auto") and cuda_library_missing:
            # ⚠ NOT AN OPTIMISATION. MEASURED 2026-12-24, AND IT HANGS.
            # With cuBLAS unreachable, the first cuda candidate loaded and then
            # raised at inference in about three seconds — and constructing a
            # SECOND cuda model after that never returned. Ten minutes, 30
            # threads, 2% CPU: blocked, not working. Killed. So walking the rest
            # of the cuda rungs would not merely waste time, it would hang the
            # ear at startup — strictly worse for ドック than the per-utterance
            # failure this function was written to fix.
            #
            # ⚠ And the rungs are pointless here on their own terms. Several
            # cuda precisions are tried because a CARD may support one and not
            # another (式's Pascal GTX 1060 takes int8 and refuses float16).
            # A DLL that is not on the disk is not a fact about precision at
            # all; every remaining cuda rung fails for the identical reason.
            #
            # ⚠ Narrow on purpose: only "this library could not be loaded".
            # An out-of-memory on int8_float16 CAN succeed on int8, so a blanket
            # "any cuda error skips cuda" would throw away the rungs that earn
            # their place.
            attempts.append(f"{dev}/{ct}: skipped: {cuda_library_missing}")
            continue
        try:
            # cpu_threads is ignored on cuda, so it is passed unconditionally
            # rather than branching on a device name that can be "auto".
            model = whisper_model(name, device=dev, compute_type=ct,
                                  download_root=str(MODELS_DIR),
                                  cpu_threads=threads)
        except Exception as e:
            attempts.append(f"{dev}/{ct}: load: {type(e).__name__}: {e}")
            log(f"  {dev}/{ct} refused at load — {type(e).__name__}: {e}")
            # Same rule on this side. A load that died because cudart is absent
            # says nothing about the next precision either.
            if dev in ("cuda", "auto") and names_missing_cuda_library(str(e)):
                cuda_library_missing = f"{type(e).__name__}: {e}"
            continue
        try:
            # ⚠ The candidate is not accepted until it has RUN. See
            # prove_inference: construction does not load cuBLAS, so without
            # this the ladder hands back a device that fails on every
            # utterance and reports itself healthy while doing it.
            prove_inference(model)
        except Exception as e:
            # ⚠ "at inference", not "refused", and the distinction is the whole
            # diagnosis: a load failure is about the precision this card
            # supports, an inference failure is about a library that is not on
            # the machine. A reader who sees both words knows which one to go
            # install.
            attempts.append(f"{dev}/{ct}: inference: {type(e).__name__}: {e}")
            log(f"  {dev}/{ct} loaded but failed at inference"
                f" — {type(e).__name__}: {e}")
            if dev in ("cuda", "auto") and names_missing_cuda_library(str(e)):
                cuda_library_missing = f"{type(e).__name__}: {e}"
            # ⚠ Dropped on purpose. A model that cannot run must not be the
            # value this returns if the ladder then runs out of candidates.
            model = None
            continue
        if (dev, ct) != (device, compute_type):
            # ⚠ Said out loud. cpu/int8 transcribes at roughly real time where
            # cuda/float16 runs twenty times faster, so a silent fall-back
            # would turn "the ears are slow" into a mystery. ふわふわ's 180W,
            # 2026-12-21: float16 on its GPU raised "the target device or
            # backend do not support efficient float16 computation", which is
            # a fact about that machine, not about Memorhiza.
            log(f"  using {dev}/{ct} instead of {device}/{compute_type}")
            # ⚠ The reason, in the same breath as the fall-back. ドック's PC
            # will now land on cpu/int8 and WORK — at roughly real time instead
            # of twenty times faster — and the only thing standing between it
            # and the GPU is one DLL. Printing the refusals here is what lets a
            # person decide whether to go get it; without them the fall-back is
            # just "the ears are slow on this machine" with no next step.
            for a in attempts:
                log(f"    skipped {a}")
            if cuda_hint(dev, attempts) == "cublas-missing":
                # ⚠ RETRACTED THE SAME DAY IT WAS WRITTEN, 2026-12-24, kept
                # verbatim because the retraction is the lesson: "The ear works
                # as it is — this only buys back GPU speed." I wrote that before
                # measuring the CPU, and then measured it: 4 s of audio takes
                # 8.66 s on the Japanese model here. Chunks are queued and never
                # dropped, so that is a backlog growing for as long as anyone
                # speaks. "Works" was true about the code and false about the ear.
                #
                # ⚠ AND THE REPLACEMENT WAS IN THE WRONG UNIT, corrected
                # 2026-12-24 after ドック's company-PC log. I reported an RTF
                # ("4s took 8.7s", 2.16) and told the reader to watch the
                # BACKLOG. His log showed no backlog on any line and 4.29-4.55 s
                # on every utterance, for texts as different as あ、あ、あ and
                # 結構遅くなった気がする. Measured on this machine, cpu/int8:
                # 1s of audio 9.27 s, 2s 8.97, 4s 9.01, 8s 9.30, 16s 9.49 —
                # sixteen times the audio for 2% more time. Whisper's encoder
                # runs over a fixed 30-second window, so the cost is PER
                # UTTERANCE and flat, and an RTF is just that constant divided
                # by whatever length happened to arrive. Latency is the first
                # symptom and the backlog is the second, so the line says them
                # in that order now.
                log("    cuBLAS 12 is MISSING on this machine, and the CPU"
                    " fall-back below costs about the same for every utterance"
                    " no matter how short: measured 2026-12-24 on one machine,"
                    " 9.0-9.5s whether the audio was 1s or 16s. Every line"
                    " below therefore arrives that many seconds late, and the"
                    " backlog grows on top of that only if somebody speaks"
                    " again before the previous utterance has finished.")
                log("    cuBLAS does NOT ship with faster-whisper (cuDNN does);"
                    " it comes from the CUDA Toolkit, or from pip:")
                log(f"      {sys.executable} -m pip install nvidia-cublas-cu12")
                # ⚠ "630 MB", not the 553 this said until 2026-12-24. pip pulls
                # nvidia-cuda-nvrtc-cu12 (76 MB) alongside it, measured by
                # installing for real: 915 MB on disk once unpacked. The old
                # figure was one wheel reported as the whole cost, and it also
                # made the UNINSTALL wrong — `pip uninstall nvidia-cublas-cu12`
                # alone leaves the nvrtc package behind as an orphan.
                log("    (630 MB of wheels, 915 MB on disk, and it brings"
                    " nvidia-cuda-nvrtc-cu12 with it. This engine puts"
                    " pip-installed CUDA libraries on PATH itself at startup,"
                    " so nothing else is needed afterwards — see"
                    " add_nvidia_dll_dirs. Measured on a 3090 with it present:"
                    " 4s of audio in 0.11s, against 5.3s on this CPU.)")
                log("    To undo it:  <the same python> -m pip uninstall -y"
                    " nvidia-cublas-cu12 nvidia-cuda-nvrtc-cu12")
        return model, (dev, ct), attempts
    return None, (device, compute_type), attempts


def input_devices(pa, loopback: bool):
    """(index, name, rate) for everything this mode can capture from.

    In loopback mode the candidates are the WASAPI loopback endpoints — the
    OUTPUTS, offered as inputs — and nothing else. Mixing the two lists would
    let a name fragment match a microphone while the person was asking for the
    speakers, which is the one mistake in this file that produces a transcript
    of the wrong voice.
    """
    found = []
    if loopback:
        for d in pa.get_loopback_device_info_generator():
            found.append((int(d["index"]), str(d.get("name", "")),
                          int(d.get("defaultSampleRate", 48000) or 48000)))
        return found
    for i in range(pa.get_device_count()):
        d = pa.get_device_info_by_index(i)
        if d.get("maxInputChannels", 0) > 0:
            found.append((i, str(d.get("name", "")),
                          int(d.get("defaultSampleRate", 16000) or 16000)))
    return found


def pick_device(name_fragment: str, loopback: bool = False):
    """Index of the first capture device whose name contains `name_fragment`.

    Returns (index, full_name, default_rate). Raises with the full list when
    nothing matches — a person who typed the wrong fragment needs to see what was
    actually there, not a default.
    """
    pa = audio_backend(loopback).PyAudio()
    try:
        found = input_devices(pa, loopback)
        if not name_fragment:
            if loopback:
                # ⚠ The DEFAULT OUTPUT's loopback, not the default input. With
                # no name given in loopback mode the thing a person means is
                # "whatever this machine is playing through".
                try:
                    out = pa.get_default_output_device_info()
                except Exception as e:
                    raise RuntimeError(f"no default output device: {e}")
                name = str(out.get("name", ""))
                for i, n, r in found:
                    if name and name.lower() in n.lower():
                        return i, n, r
                if found:
                    return found[0]
                raise RuntimeError(
                    "no WASAPI loopback endpoint is present on this machine"
                )
            try:
                di = pa.get_default_input_device_info()
                return (int(di["index"]), str(di["name"]),
                        int(di.get("defaultSampleRate", 16000) or 16000))
            except Exception as e:
                raise RuntimeError(f"no default input device: {e}")
        frag = name_fragment.lower()
        for i, n, r in found:
            if frag in n.lower():
                return i, n, r
        listing = "; ".join(f"[{i}] {n}" for i, n, _ in found)
        kind = "loopback endpoint" if loopback else "input device"
        raise RuntimeError(
            f"no {kind} matches {name_fragment!r}. Present: {listing}"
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

    loopback = bool(getattr(args, "loopback", False))
    if loopback:
        try:
            # Every Microphone in this process now asks PortAudio through the
            # WASAPI-aware build. The same one-staticmethod technique as
            # install_meter, for the same reason: SpeechRecognition reaches its
            # backend through exactly one seam.
            sr.Microphone.get_pyaudio = staticmethod(lambda: audio_backend(True))
        except Exception as e:
            STATE.set(phase="failed", detail=str(e))
            log(f"LOOPBACK FAILED: {e}")
            return 3

    try:
        dev_index, dev_name, dev_rate = pick_device(args.device_name, loopback)
    except Exception as e:
        STATE.set(phase="failed", detail=str(e))
        log(f"DEVICE FAILED: {e}")
        return 3
    STATE.set(device=dev_name)
    capture_rate = int(dev_rate) if loopback else 16000
    log(f"{'loopback endpoint' if loopback else 'input device'}"
        f" [{dev_index}] {dev_name}"
        + (f" at {capture_rate} Hz" if loopback else ""))

    if _NVIDIA_DLL_DIRS:
        # ⚠ Said out loud for the same reason the fall-back is: a machine whose
        # GPU works only because of a pip package needs that in the record, or
        # the day somebody uninstalls it the ear silently becomes four times
        # slower than speech with nothing to point at.
        for d in _NVIDIA_DLL_DIRS:
            log(f"CUDA libraries from pip added to PATH: {d}")

    STATE.set(phase="loading", detail=f"loading {args.model}")
    log(f"loading {args.model} ({args.device}/{args.compute_type}) into {MODELS_DIR}")
    t0 = time.time()
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    # ⚠ RESOLVED ONCE, HERE, and handed down already decided. The first version
    # of this computed the number twice — once for the model and once for the
    # line that tells a person what it picked — which is one question with two
    # answers, and the day somebody edits one the log is simply wrong about the
    # engine. load_working_model keeps its own `or default` for direct callers
    # (the probe, the tests); nothing in the production path uses it.
    threads = int(getattr(args, "cpu_threads", 0)) or cpu_thread_default()
    model, chosen, attempts = load_working_model(
        WhisperModel, args.model, args.device, args.compute_type, threads)
    if model is None:
        detail = " | ".join(attempts) or "no candidate was tried"
        STATE.set(phase="failed", detail=detail)
        log("MODEL FAILED, every combination refused:\n  " + "\n  ".join(attempts))
        return 4
    # ⚠ Both in one call. Setting the device and its reason separately is the
    # window where a screen polling 13002 reads "cpu" with an empty reason and
    # draws "slow, cause unknown" for a machine whose cause is known.
    STATE.set(device_compute="{}/{}".format(*chosen),
              cuda_hint=cuda_hint(chosen[0], attempts))
    if chosen[0] == "cpu":
        # ⚠ Said out loud because the number is a guess from one machine, and
        # because a person watching a slow ear needs to know there is a dial.
        log(f"    CPU transcription using {threads} of {os.cpu_count()} cores"
            f" (--cpu-threads to change; measured 2026-12-24, half the cores"
            f" ran 1.7x faster than faster-whisper's own default)")
    log(f"model ready and proven to run in {time.time() - t0:.1f}s"
        " (loaded, then transcribed one second of silence)")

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
    # ⚠ Installed BEFORE the meter, so the meter ends up on the outside and the
    # bar reports the supplied silence too. A loopback endpoint that stalls
    # would otherwise freeze the bar at its last value, which reads as a crashed
    # engine rather than as a quiet room.
    if loopback:
        install_loopback_pacer(sr, capture_rate)

    METER.enabled = not args.no_meter
    METER.recognizer = rec
    # ⚠ Attached whether or not the bar is drawn. The read counter and the
    # empty-read counter are DIAGNOSIS, not display, and making them depend on
    # --no-meter would mean the one machine quiet enough to want the bar off is
    # the one machine that cannot be diagnosed.
    install_meter(sr)

    # ⚠ 16 kHz for a microphone, the endpoint's OWN rate for a loopback.
    # A WASAPI loopback stream is opened in shared mode against a device that is
    # already rendering, and asking it for a rate the mixer is not running at is
    # how that open fails. Whisper still receives 16 kHz either way — the chunk
    # is resampled on its way to the model, see get_raw_data(convert_rate=...)
    # below — so this rate is a fact about the device and not about the model.
    mic = (loopback_microphone(sr, dev_index, capture_rate) if loopback else
           sr.Microphone(device_index=dev_index, sample_rate=capture_rate))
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
    elif loopback:
        # ⚠ NO AMBIENT CALIBRATION ON A LOOPBACK ENDPOINT.
        # adjust_for_ambient_noise reads the device for a second and trusts what
        # it hears. Here that second is either synthesised silence — which sets
        # the line at the floor, so every faint sound becomes an utterance — or,
        # if the pacer could not attach, a read that never returns and an engine
        # that never reaches "listening". --energy is used as given, and a
        # person who wants a different line sets --db-threshold.
        log(f"energy threshold fixed at {rec.energy_threshold:.0f}"
            " (--energy; ambient calibration is skipped on a loopback endpoint,"
            " which reports an idle device as no frames rather than as quiet)")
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
    bad_transcribe = Folded()
    fails = 0
    empty_seen = 0

    def on_audio(_recognizer, audio) -> None:
        audio_q.put(audio)

    # ── hallucination defences (2027-01-02) ──────────────────────────────────
    # Scope: ON by default for --loopback (the outside-voice [人] channel, which
    # hears rain/BGM/clock ticks on speakers), OFF by default on the microphone
    # (whose sinks already filter, and whose behaviour people already trust).
    # Both have explicit flags so either side can be switched deliberately.
    no_speech_threshold = float(getattr(args, "no_speech_drop", -1.0))
    if no_speech_threshold < 0:
        no_speech_threshold = 0.90 if loopback else 0.0
    boilerplate_enabled = (loopback and not getattr(args, "no_boilerplate_filter", False))
    transcript_filter = None
    if boilerplate_enabled:
        if TranscriptFilter is not None:
            lang_for_filter = (args.language or "ja").strip() or "ja"
            # include_lang_regex=False: loopback hears real humans, who joke out
            # loud with 'チャンネル登録お願いします' / 'ご視聴ありがとうございました'.
            transcript_filter = TranscriptFilter(
                lang=lang_for_filter, use_common_boilerplate=True, include_lang_regex=False)
            log(f"boilerplate filter on ({lang_for_filter} + common subtitle boilerplate,"
                f" {len(transcript_filter.exact)} exact / {len(transcript_filter.patterns)} patterns)")
            for err in transcript_filter.load_errors:
                log(f"  boilerplate filter load warning: {err}")
        elif _TF_IMPORT_ERROR:
            log(f"boilerplate filter unavailable ({_TF_IMPORT_ERROR}); continuing with segment gate only")
    if no_speech_threshold > 0:
        if filter_segments_by_no_speech is not None:
            log(f"segment no_speech_prob gate at {no_speech_threshold:g} (applies even when avg_logprob is high)")
        else:
            log(f"segment no_speech_prob gate requested at {no_speech_threshold:g} but filter helper is missing")
    elif loopback:
        log("segment no_speech_prob gate off (--no-speech-drop 0)")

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
                    elif METER.padded:
                        # On a loopback capture this is the ordinary case, not a
                        # fault: the endpoint went idle mid-phrase and the
                        # silence that ended the utterance was supplied here.
                        # Named so it is not read as a broken microphone.
                        tail = (f" — {METER.padded} chunk(s) of silence have been"
                                " SUPPLIED because the endpoint had no frames to"
                                " give; on a loopback capture that is how a quiet"
                                " moment arrives, not a device fault")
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

                # ⚠ RESAMPLED HERE, NOT AT CAPTURE.
                # Whisper is a 16 kHz model and reads the array as 16 kHz
                # whatever it actually is, so handing it a 44.1 kHz loopback
                # chunk unchanged would stretch every word to 2.75x its length —
                # an ear that transcribes confident nonsense rather than failing.
                # A no-op on the microphone path, which captures at 16 kHz.
                pcm = np.frombuffer(
                    audio.get_raw_data(convert_rate=16000, convert_width=2),
                    dtype=np.int16,
                )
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
                seg_list = list(segments)
                took = time.time() - t
            except Exception as e:
                # ⚠ A TRANSCRIBE FAILURE THAT REPEATS IS NOT A HICCUP.
                # 2026-12-24, ドック's company PC: this line printed once per
                # utterance for the whole session and the loop continued, so
                # the status kept reading phase "listening", device named,
                # heard 0 — indistinguishable from a room where nobody spoke.
                # He had to open the engine's own console to find out that the
                # ear was dead. The level meter worked the entire time, which
                # made it look MORE alive, not less.
                #
                # Folded so a single transient failure stays one line, and the
                # key is the exception text so a DIFFERENT failure appearing
                # mid-run is still news.
                detail = f"{type(e).__name__}: {e}"
                fails += 1
                run = bad_transcribe.hit(detail)
                if run:
                    log(f"transcribe: {detail}"
                        + (f" ({run} in a row)" if run > 1 else ""))
                # ⚠ Published, not just printed. The threshold is deliberately
                # small: three consecutive failures with a working capture is
                # already a broken ear, and nothing downstream can tell the
                # difference between a broken ear and a quiet room unless this
                # field says so.
                if fails >= 3:
                    STATE.set(
                        phase="failed",
                        detail=f"transcription failing on every utterance"
                               f" ({fails} so far) — {detail}",
                    )
                continue

            # ⚠ THE FAILED FLAG MUST BE ABLE TO COME BACK DOWN, and the reset
            # belongs HERE rather than in the `heard` branch: a chunk that
            # transcribed to nothing still proves the model RAN. Putting the
            # reset further down would leave an ear that recovered into silence
            # permanently labelled broken, which is the same lie as the one
            # above with the sign flipped.
            if fails:
                if fails >= 3:
                    log(f"transcription recovered after {fails} failures")
                    STATE.set(phase="listening", detail="")
                fails = 0
                bad_transcribe.reset()

            # Apply defences AFTER transcription succeeds and BEFORE `if not
            # text` (whose `blank` counter means "the model produced nothing",
            # which is a different diagnosis from "we threw away noise").
            had_segments = bool(seg_list)
            if filter_segments_by_no_speech is not None and no_speech_threshold > 0 and seg_list:
                kept_segs, dropped_segs = filter_segments_by_no_speech(seg_list, no_speech_threshold)
                if dropped_segs:
                    with STATE.lock:
                        STATE.filtered += len(dropped_segs)
                    sample = "".join(s.text for s in dropped_segs).strip()
                    log(f"filtered segment (no_speech_prob >= {no_speech_threshold:g}): {sample or '(empty)'}")
                seg_list = kept_segs
            text = "".join(s.text for s in seg_list).strip()
            if had_segments and not seg_list:
                # Segments existed but all were dropped by the segment gate and
                # already counted/logged above; do not also count them as `blank`.
                continue
            if text and transcript_filter is not None:
                kept_text, why = transcript_filter.check(text)
                if kept_text is None:
                    with STATE.lock:
                        STATE.filtered += 1
                    log(f"filtered hallucination ({why}): {text}")
                    continue
                text = kept_text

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
    p.add_argument("--loopback", action="store_true", default=False,
                   help="capture what an OUTPUT device is playing (WASAPI "
                        "loopback) instead of a microphone — the other voices "
                        "in a VRChat room, with no virtual audio cable")
    p.add_argument("--port", type=int, default=13000,
                   help="13000 = voice_service/voice_changer, 13001 = ear_service")
    p.add_argument("--status-port", type=int, default=13002)
    p.add_argument("--device", default="cuda", choices=["cuda", "cpu", "auto"])
    p.add_argument("--compute-type", default="float16")
    p.add_argument("--beam", type=int, default=5)
    p.add_argument("--cpu-threads", type=int, default=0,
                   help="cores for the CPU fall-back; 0 = half of them."
                        " Beam size is NOT the dial here: 5/3/1 measured"
                        " 8.94/9.10/9.01s on the same clip, because the encoder"
                        " dominates and it runs once per utterance either way.")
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
    p.add_argument("--no-speech-drop", type=float, default=-1.0,
                   help="drop segments whose Whisper no_speech_prob is >= this value even "
                        "when avg_logprob is high (faster-whisper's own 0.6 check is vetoed "
                        "by high avg_logprob). Default -1 = auto: 0.90 on --loopback, "
                        "0 (off) on microphone. 0 explicitly disables.")
    p.add_argument("--no-boilerplate-filter", action="store_true",
                   help="turn off subtitle/channel boilerplate filtering (on by default "
                        "for --loopback, off by default for microphone)")
    p.add_argument("--no-meter", action="store_true",
                   help="do not draw the live microphone level in the console")
    p.add_argument("--list-devices", action="store_true")
    return p


def main() -> int:
    args = build_parser().parse_args()
    args.url = f"ws://127.0.0.1:{args.port}"

    if args.list_devices:
        # ⚠ The flag is honoured here too. Listing microphones while the caller
        # asked about loopback would offer a picker full of names the engine
        # will then refuse, and the refusal happens later, in a console window.
        try:
            pa = audio_backend(bool(args.loopback)).PyAudio()
        except Exception as e:
            print(f"{type(e).__name__}: {e}", file=sys.stderr)
            return 2
        try:
            for i, name, _rate in input_devices(pa, bool(args.loopback)):
                print(f"[{i}] {name}")
        finally:
            pa.terminate()
        return 0

    try:
        return run(args)
    except KeyboardInterrupt:
        log("stopped")
        return 0


if __name__ == "__main__":
    sys.exit(main())
