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


def log(msg: str) -> None:
    """stdout AND a file.

    Memorhiza starts engines with stdio ignored, so a message that only goes to
    stdout is a message nobody can read. Measured 2026-12-19: an import failure
    at module level left no window, no port and not one line of record.
    """
    line = time.strftime("[%H:%M:%S] ") + msg
    print(line, flush=True)
    try:
        LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        with open(LOG_FILE, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass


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
        self.model = ""
        self.language = ""
        self.heard = 0               # utterances sent since start
        self.last_text = ""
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
                "model": self.model,
                "language": self.language,
                "heard": self.heard,
                "last_text": self.last_text,
                "elapsed": round(time.time() - self.started_at, 1),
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

        async def pump():
            backoff = 1.0
            while True:
                try:
                    async with websockets.connect(self.url) as ws:
                        self.connected = True
                        backoff = 1.0
                        log(f"connected to {self.url}")
                        while True:
                            text = await asyncio.get_event_loop().run_in_executor(
                                None, self.q.get
                            )
                            await ws.send(text)
                except Exception as e:
                    self.connected = False
                    # Not fatal and not silent: the listener may simply not be
                    # running yet, which is normal at startup.
                    log(f"websocket: {type(e).__name__}: {e} — retrying in {backoff:.0f}s")
                    await asyncio.sleep(backoff)
                    backoff = min(backoff * 2, 30.0)

        asyncio.run(pump())


# ---------------------------------------------------------------- device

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
    try:
        MODELS_DIR.mkdir(parents=True, exist_ok=True)
        model = WhisperModel(
            args.model,
            device=args.device,
            compute_type=args.compute_type,
            download_root=str(MODELS_DIR),
        )
    except Exception as e:
        STATE.set(phase="failed", detail=f"{type(e).__name__}: {e}")
        log("MODEL FAILED: " + traceback.format_exc())
        return 4
    log(f"model ready in {time.time() - t0:.1f}s")

    sender = Sender(args.url)
    sender.start()

    rec = sr.Recognizer()
    rec.energy_threshold = args.energy
    rec.dynamic_energy_threshold = args.dynamic_energy
    rec.pause_threshold = args.pause

    mic = sr.Microphone(device_index=dev_index, sample_rate=16000)
    if args.calibrate > 0:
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

    def on_audio(_recognizer, audio) -> None:
        audio_q.put(audio)

    stop_listening = rec.listen_in_background(
        mic, on_audio, phrase_time_limit=args.max_phrase
    )

    STATE.set(phase="listening", detail="")
    log("listening")

    try:
        while True:
            audio = audio_q.get()
            # Depth is the honest measure of whether transcription is keeping
            # up; it is reported, not acted on, because dropping audio to catch
            # up would lose exactly the speech this engine exists to carry.
            backlog = audio_q.qsize()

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
                    condition_on_previous_text=False,
                )
                text = "".join(s.text for s in segments).strip()
                took = time.time() - t
            except Exception as e:
                log(f"transcribe: {type(e).__name__}: {e}")
                continue

            if not text:
                # ⚠ Not an error and not worth a line every few seconds: whisper
                # returning nothing for silence is the VAD doing its job. The
                # Russian ear taught the opposite lesson — it hallucinates ON
                # silence — which is why vad_filter is on above.
                continue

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
    p.add_argument("--calibrate", type=float, default=1.0,
                   help="seconds of ambient noise calibration at start; 0 = skip")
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
