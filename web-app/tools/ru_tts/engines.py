"""
Russian TTS engine adapter: vosk-tts + RUAccent. Part of Memorhiza.

WHAT THIS IS
The engine behind the `vosk-tts + RUAccent` seat (engine id 3, port 50040).
Given (voice, text) it produces a wav on disk and returns MEASURED metadata.

WHERE IT CAME FROM, AND WHAT THAT MEANS FOR THE COMMENTS BELOW
This is the vosk half of a five-engine inspection lab that lived outside the
repository at C:\\dev\\ru_tts_lab through October 2026. Every "MEASURED" note in
this file is a real measurement from that lab, kept verbatim: the character
folding table, the number speller, the transliterator, the RUAccent session
patch and the chunk ceiling are all load-bearing findings, not decoration.
Removing the lab's other four engines (SAPI5, OneCore, Piper, Silero) is the
ONLY change -- 327 lines dropped, nothing in the vosk path rewritten.

  Dropped with them: torch, and 1.2 GB of venv. MEASURED 2026-12-19 --
  a fresh `pip install vosk-tts ruaccent` is 48 packages / 304 MB with no
  torch at all, against the lab's 136 packages / 1,540 MB. RUAccent runs
  on the transformers tokenizer alone (it warns that PyTorch was not found
  and then marks stress correctly: "Прив+ет, как дел+а? Я ид+у дом+ой.").

  The lab itself is NOT deleted and is NOT the source of truth any more. It
  keeps the probes, the logs and the 16 KB README that produced these numbers
  -- the record of how they were measured. This file is what runs.

WHY A SERVER AND NOT A LIBRARY CALL
Memorhiza's three other TTS engines (VOICEVOX / COEIROINK / AivisSpeech) are
all local HTTP servers it launches and probes. Matching that shape means
Memorhiza gains one engine entry and one synthesis branch -- not a Python
bridge, a process pool, and a new failure mode. server.py in this folder is the
thinnest possible wrapper over this module.

WHERE THE BIG FILES GO
Not here. The vosk model is 893.5 MB (MEASURED) and would otherwise land
inside a git working tree:

  models   ->  <repo>/local_data/ru_tts_models       (or $RU_TTS_MODELS)
  HF cache ->  <repo>/local_data/ru_tts_models/hf    (or $HF_HOME)
  wavs     ->  %TEMP%/memorhiza_ru_tts               (or $RU_TTS_OUT)

Everything this engine downloads is therefore under ONE deletable folder:
the 893.5 MB vosk voice and the 9.6 MB RUAccent models alike.

Both are created on import. The wavs are deleted by server.py after each
response -- a service called once per sentence must not keep its artefacts the
way a lab does, or a VRChat session quietly fills the disk.
"""

import os
import re
import struct
import sys
import tempfile
import time

import pitchshift          # vosk has no pitch parameter; see that file

HERE = os.path.dirname(os.path.abspath(__file__))

# Three levels up from web-app/tools/ru_tts is the repository root, which is
# where local_data lives (or points, when it is a junction). Resolved from
# __file__ rather than cwd: the engine is spawned with cwd set to this folder
# today, but a measurement script run from anywhere must land on the same
# model cache -- otherwise it silently re-downloads 893 MB.
_REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))

MODELS = os.environ.get("RU_TTS_MODELS") or os.path.join(_REPO, "local_data", "ru_tts_models")
OUT = os.environ.get("RU_TTS_OUT") or os.path.join(tempfile.gettempdir(), "memorhiza_ru_tts")

# makedirs, not a check: if local_data is unreachable (a non-junction install
# where the folder was never created) this raises HERE, at import, with the
# path in the traceback -- rather than 45 seconds later inside vosk's
# downloader, which reports it as a model error.
os.makedirs(MODELS, exist_ok=True)
os.makedirs(OUT, exist_ok=True)

# RUAccent's models come from the HuggingFace Hub, which by default caches into
# ~/.cache/huggingface -- SHARED with every other HF-based tool on the machine
# (on this one: faster-whisper, SAM, depth-anything, Real-ESRGAN). That made
# "what did Memorhiza download, and how do I delete it?" unanswerable in one
# sentence, which is the question ふわふわ actually asked on 2026-12-19.
#
# setdefault, not assignment: an operator who has already set HF_HOME (a shared
# cache on another drive, an offline mirror) keeps it. The cost of pointing it
# here is re-fetching 9.6 MB on a machine that happened to have RUAccent
# cached already -- against one deletable folder for everything this engine
# ever downloads.
os.environ.setdefault("HF_HOME", os.path.join(MODELS, "hf"))


# ---------------------------------------------------------------- measurement
def wav_stats(path):
    """Parse the WAV header (the data chunk can move — do not assume 44 bytes)
    and report whether there is actually audio in here."""
    with open(path, "rb") as f:
        buf = f.read()
    if len(buf) < 12 or buf[0:4] != b"RIFF":
        return {"error": "not RIFF", "bytes": len(buf)}
    off, fmt, data_off, data_len = 12, {}, -1, 0
    while off + 8 <= len(buf):
        cid = buf[off:off + 4]
        sz = struct.unpack_from("<I", buf, off + 4)[0]
        if cid == b"fmt ":
            ch, rate = struct.unpack_from("<HI", buf, off + 10)
            bits = struct.unpack_from("<H", buf, off + 22)[0]
            fmt = {"channels": ch, "rate": rate, "bits": bits}
        elif cid == b"data":
            data_off, data_len = off + 8, sz
            break
        off += 8 + sz + (sz % 2)
    if data_off < 0 or not fmt:
        return {"error": "no data/fmt chunk", "bytes": len(buf)}
    if fmt.get("bits") != 16:
        return {"error": "bits=%s (stats assume 16)" % fmt.get("bits"),
                "bytes": len(buf), **fmt}
    n = min(data_len, len(buf) - data_off) // 2
    if n == 0:
        return {"error": "zero samples", "bytes": len(buf), **fmt}
    s = struct.unpack_from("<%dh" % n, buf, data_off)
    acc = 0.0
    peak = 0
    voiced = 0
    for v in s:
        acc += float(v) * v
        a = -v if v < 0 else v
        if a > peak:
            peak = a
        if a > 327:            # 0.01 of full scale
            voiced += 1
    rms = (acc / n) ** 0.5 / 32768.0
    return {
        "bytes": len(buf), "rate": fmt["rate"], "bits": fmt["bits"],
        "channels": fmt["channels"], "samples": n,
        "seconds": round(n / fmt["rate"] / max(1, fmt["channels"]), 3),
        "rms": round(rms, 4), "peak": round(peak / 32768.0, 3),
        "voiced_pct": round(100.0 * voiced / n, 1),
    }


# -------------------------------------------------------------- windows voices
# Already present on this machine (measured 2026-10-07): no install, no
# download. SAPI5 sees Irina only; Pavel lives in OneCore and needs WinRT.
VOSK_MODEL = "vosk-model-tts-ru-0.9-multi"
VOSK_SPEAKERS = [
    (0, "speaker 0"), (1, "speaker 1"), (2, "speaker 2"),
    (3, "speaker 3"), (4, "speaker 4"),
]
_vosk = {}


def vosk_available():
    try:
        import vosk_tts  # noqa: F401
        return True, ""
    except Exception as e:
        return False, "import vosk_tts: %r" % (e,)


def vosk_list_voices():
    ok, why = vosk_available()
    if not ok:
        return [], [why]
    return ([{"engine": "vosk", "id": str(i), "label": "vosk %s" % name,
              "gender": "?", "culture": "ru-RU"} for i, name in VOSK_SPEAKERS], [])


def _vosk_synth_obj():
    if "synth" not in _vosk:
        # NOTE (2026-12-19): the env var is set BEFORE the import on purpose,
        # and even so it only half-works. vosk_tts/model.py builds
        #
        #   MODEL_DIRS = [os.getenv("VOSK_MODEL_PATH"), Path("/usr/share/vosk"),
        #                 Path.home()/"AppData/Local/vosk", Path.home()/".cache/vosk"]
        #
        # at IMPORT time, so setting it afterwards -- which this function did
        # until today -- was a dead line that read like a working one. Setting
        # it first does make vosk FIND a voice we placed under MODELS.
        #
        # It does NOT control where a fresh download lands. get_model_by_name()
        # falls through its search loop and then calls
        # download_model(Path(directory, ...)) using the leftover loop
        # variable, which is always the last entry: ~/.cache/vosk. So the
        # download target belongs to vosk, and Memorhiza's job is to look in
        # all four places rather than to assert one (see ruTtsSetup.voskDirs).
        os.environ.setdefault("VOSK_MODEL_PATH", MODELS)
        from vosk_tts import Model, Synth
        m = Model(model_name=VOSK_MODEL)
        _vosk["synth"] = Synth(m)
    return _vosk["synth"]


# vosk's frontend splits on ([,.?!;:"() ]) and looks every other token up in a
# dictionary; a character that is neither in that split set nor inside a known
# word reaches phoneme_id_map and raises KeyError. MEASURED to CRASH synthesis:
#
#   en-dash  U+2013  '–'   KeyError
#   «  »     U+00AB/BB     KeyError   <-- Russian's own quotation marks
#   (em-dash U+2014 survives synthesis but breaks the g2p readout)
#
# Every other engine here takes all four. Pasting a Navigator reply -- which
# will contain « » constantly -- would therefore fail on the ONE Apache-2.0
# candidate, and the lab would report that as "vosk cannot read your text".
# It can; it needs three lines of character mapping.
# Quotation marks are DROPPED, not folded to '"'. My first version folded
# « » -> " and that introduced a new KeyError: '"' is in vosk's split pattern
# but NOT in its phoneme_id_map, so it becomes its own token with no id. A fix
# that moves the crash to another path is not a fix. Quotes carry no phonemes.
#
# '+' is deliberately absent from this table and kept by the filter below: it
# is never a standalone token (it lives inside a word), so it reaches the
# rule-based converter instead of phoneme_id_map -- which is exactly why
# зам+ок works while a bare '"' does not.
_VOSK_FOLD = {
    "«": "", "»": "", "“": "", "”": "", "„": "",
    '"': "", "‘": "", "’": "", "‚": "",
    "–": "-", "—": "-", "−": "-", "‐": "-", "‑": "-",
    "…": "...", " ": " ", " ": " ", " ": " ",
    "́": "", "ё": "е",      # combining acute / ё -> е
}


# vosk-tts has NO text normalizer. Its frontend is dictionary + a Russian
# rule-based converter, and anything the converter passes through verbatim
# reaches phoneme_id_map and raises. MEASURED to crash synthesis outright:
#
#   "Порт 3000."                          KeyError: '0'   <-- any digit
#   "NEXUS"                               KeyError: 'u'   <-- Latin not in dict
#   "Версия NEXUS 1.0, модель Gemini 4."  KeyError: 'o'
#
# Only 1,037 of its 2,037,867 entries are Latin, so most model names, ports and
# dates crash it -- and a Navigator reply contains those constantly. Every
# other engine here reads all of it. Without this normalisation the lab would
# report the ONE Apache-2.0 candidate as unusable on his actual text, which is
# a verdict about my harness, not about vosk.
_LAT2CYR = [
    ("shch", "щ"), ("sch", "щ"), ("ch", "ч"), ("sh", "ш"), ("zh", "ж"),
    ("yu", "ю"), ("ya", "я"), ("yo", "ё"), ("ts", "ц"), ("kh", "х"),
    ("ee", "и"), ("oo", "у"), ("ck", "к"), ("ph", "ф"), ("th", "т"),
    ("x", "кс"), ("qu", "кв"), ("q", "к"), ("w", "в"), ("j", "дж"),
    ("a", "а"), ("b", "б"), ("c", "к"), ("d", "д"), ("e", "е"), ("f", "ф"),
    ("g", "г"), ("h", "х"), ("i", "и"), ("k", "к"), ("l", "л"), ("m", "м"),
    ("n", "н"), ("o", "о"), ("p", "п"), ("r", "р"), ("s", "с"), ("t", "т"),
    ("u", "у"), ("v", "в"), ("y", "й"), ("z", "з"),
]


def _translit(word):
    s, out = word.lower(), []
    i = 0
    while i < len(s):
        for lat, cyr in _LAT2CYR:
            if s.startswith(lat, i):
                out.append(cyr)
                i += len(lat)
                break
        else:
            out.append(s[i])
            i += 1
    return "".join(out)


def _spell_numbers(text):
    from num2words import num2words

    def rep(m):
        raw = m.group(0)
        try:
            if "." in raw or "," in raw:
                return num2words(float(raw.replace(",", ".")), lang="ru")
            return num2words(int(raw), lang="ru")
        except Exception:
            return " ".join(num2words(int(d), lang="ru") for d in raw if d.isdigit())

    return re.sub(r"\d+(?:[.,]\d+)?", rep, text)


# vosk tokenizes on whitespace + sentence punctuation. A hyphen, '+', slash,
# apostrophe or an adjacent letter is NOT a word boundary, so "Flash-класс" is
# looked up WHOLE, missed, and char-g2p crashes on the Latin 'a' -- even though
# "flash" alone IS in the dictionary. (MEASURED: 'Flash' OK, 'Flash-класс'
# KeyError('a'), 'Gemini.'/'(Gemini)' OK, 'Gemini+'/'+Gemini'/"Gemini's"
# KeyError.) So a Latin run is kept verbatim ONLY when both neighbours are vosk
# word boundaries; otherwise it is transliterated. Every char in this set
# survives vosk_sanitize unchanged, so a kept run can never be merged with an
# adjacent char after folding -- the rule is provably crash-free. The cost is
# that a dict word glued to a hyphen/quote loses its dictionary pronunciation
# and gets transliterated instead; Pilot's rule applies -- wrong beats silence.
_VOSK_WORD_BOUND = set(" \t\n\r\f\v.,!?:;()")

def vosk_normalize(text):
    """Digits -> Russian words; Latin words unknown to vosk (or glued to a
    non-boundary char) -> transliterated. Returns (text, notes) so the caller
    can SAY what it changed."""
    notes = []
    spelled = _spell_numbers(text)
    if spelled != text:
        notes.append("digits spelled out")
    try:
        dic = _vosk_synth_obj().model.dic
    except Exception:
        dic = {}

    def fix_word(m):
        w = m.group(0)
        before = spelled[m.start() - 1] if m.start() > 0 else " "
        after = spelled[m.end()] if m.end() < len(spelled) else " "
        isolated = before in _VOSK_WORD_BOUND and after in _VOSK_WORD_BOUND
        if dic and isolated and w.lower() in dic:
            return w
        return _translit(w)

    out = re.sub(r"[A-Za-z]+", fix_word, spelled)
    if out != spelled:
        notes.append("latin transliterated")
    return out, notes


def vosk_sanitize(text):
    """Fold typographic characters to what vosk's frontend can take, then drop
    anything still outside its alphabet. Returns (clean_text, dropped_chars) --
    the caller REPORTS the change rather than silently altering his text."""
    text, _ = vosk_normalize(text)
    # '+' MUST be here. vosk honours it as a stress mark (measured), it is what
    # the manual-stress preset types, and it is the entire payload of the
    # RUAccent pairing -- stripping it would silently delete the feature while
    # every test still passed.
    # MEASURED against vosk's own phoneme_id_map: , . ? ! ; : ( ) - space are
    # present; '"' is NOT (it is in the split pattern, which is the trap).
    allowed_punct = set('+,.?!;:() -\n\t')
    out, dropped = [], []
    for ch in text:
        ch = _VOSK_FOLD.get(ch, ch)
        if not ch:
            continue
        for c in ch:
            if (c.isalnum() or c in allowed_punct or
                    "Ѐ" <= c <= "ӿ"):
                out.append(c)
            else:
                dropped.append(c)
    return "".join(out), sorted(set(dropped))


def vosk_accent_readout(text):
    """vosk's stress decision, as PHONEMES with 1=stressed / 0=unstressed.

        "Замок на двери."  ->  "^za1mo0k na0 dvje1rji0.$"

    A different format from Silero's '+' marks, so the GUI must label which is
    which -- two readouts in one box with no labels is a way to misread both.

    MEASURED and load-bearing: the frontend looks each lowercased word up in a
    2,037,867-entry dictionary, so the phonemes for замок are IDENTICAL in
    "Замок на двери" and "Замок на горе" -- vosk has no homograph
    disambiguation. It does honour a manual '+' through its rule-based
    fallback (зам+ок -> za0mo1k, з+амок -> za1mo0k), because a '+'-marked form
    is not in the dictionary and falls through to convert().
    """
    try:
        s = _vosk_synth_obj()
        clean, _ = vosk_sanitize(text)
        inv = {v: k for k, v in s.model.config["phoneme_id_map"].items()}
        return "".join(inv.get(i, "?") for i in s.g2p_noembed(clean) if i != 0)
    except Exception:
        return None


def vosk_synth(voice_id, text, out_path, speech_rate=None):
    s = _vosk_synth_obj()
    clean, dropped = vosk_sanitize(text)
    s.synth(clean, out_path, speaker_id=int(voice_id),
            **({} if speech_rate is None else {"speech_rate": speech_rate}))
    meta = {"accent": vosk_accent_readout(clean)}
    if clean != text:
        meta["sanitized"] = True
        if dropped:
            meta["dropped_chars"] = "".join(dropped)
    return meta


# ------------------------------------------------- vosk + RUAccent (Apache x2)
# The point of this pairing, measured:
#   * vosk HONOURS a manual '+' through its rule-based fallback
#       зам+ок -> za0mo1k   з+амок -> za1mo0k
#     but has NO homograph disambiguation of its own: its 2,037,867-entry
#     dictionary stores ONE reading per spelling, so замок is always за́мок.
#   * RUAccent predicts the stress and emits exactly that '+' notation.
# Both are Apache-2.0, so this is the only combination here with correct
# homograph handling AND no non-commercial term anywhere in the path -- which
# matters because NEXUS is published under AGPL-3.0.
#
# Accuracy on the 14-case fixture (after the fixture's own capitalisation bias
# was found and corrected): RUAccent 12/14, Silero 13/14, bare vosk 8/14.
RUACCENT_VARIANT = "turbo3.1"
_ruacc = {}


def ruaccent_available():
    try:
        import ruaccent  # noqa: F401
        return True, ""
    except Exception as e:
        return False, "import ruaccent: %r" % (e,)


class _FillTokenTypeIds:
    """
    onnxruntime session wrapper that supplies the ONE missing input we know the
    correct value of.

    ruaccent 1.5.8.3 ships models whose char tokenizer emits only
    {input_ids, attention_mask}, while the bundled model.onnx DECLARES
    token_type_ids as required. onnxruntime 1.23.2 then refuses the call:

        ValueError: Required inputs (['token_type_ids']) are missing from
                    input feed (['input_ids', 'attention_mask']).

    The upstream source still carries the commented-out line
        #self.tokenizer.model_input_names = ["input_ids", "attention_mask"]
    in two sibling models, so this is a version skew between the shipped
    weights and the shipped tokenizer, not a usage error on our side.

    MEASURED (2026-10-14, probe_ra_fail.py / probe_ra_variants2.py):
      * It fires in accent_model.put_accent, which is only reached for words
        the 2M-entry dictionary does NOT contain. In-vocabulary sentences
        never touch it -- that is why some lines spoke and others vanished.
      * Slang and coinages hit it immediately ("всплывашек", "херакс",
        "веб-сокет"), so an ordinary colloquial Russian sentence dies whole.
      * IDENTICAL on all six omograph variants (turbo, turbo2, turbo3.1,
        small/medium/big_poetry) -- so picking a different variant is NOT a
        fix, it only moves the homograph accuracy.

    token_type_ids is BERT's segment id; for a single sequence the correct
    value is all zeros. We fill ONLY that name. Any other missing input is
    passed straight through to the original error, because we do not know its
    correct value and a guessed tensor would produce confident wrong output
    instead of a crash.
    """

    def __init__(self, sess):
        self._sess = sess

    def __getattr__(self, name):
        return getattr(self._sess, name)

    def run(self, output_names, input_feed, run_options=None):
        if "token_type_ids" not in input_feed and "input_ids" in input_feed:
            import numpy as np
            required = set()
            try:
                required = {i.name for i in self._sess.get_inputs()}
            except Exception:
                pass
            if "token_type_ids" in required:
                input_feed = dict(input_feed)
                input_feed["token_type_ids"] = np.zeros_like(
                    input_feed["input_ids"])
        return self._sess.run(output_names, input_feed, run_options)


def _patch_ruaccent_sessions(acc):
    """
    Wrap every onnxruntime session reachable from a loaded RUAccent.

    We do not name the submodels (accent_model / omograph_model /
    stress_usage_model / yo_homograph_model): we walk the instance and wrap
    whatever carries a .session, so a submodel added upstream is covered too,
    and one removed upstream does not make this raise. Returns the names
    wrapped so the caller can log what actually happened rather than assume.
    """
    wrapped = []
    for name, sub in list(vars(acc).items()):
        sess = getattr(sub, "session", None)
        if sess is None or isinstance(sess, _FillTokenTypeIds):
            continue
        if not hasattr(sess, "run") or not hasattr(sess, "get_inputs"):
            continue
        try:
            sub.session = _FillTokenTypeIds(sess)
            wrapped.append(name)
        except Exception:
            pass
    return wrapped


def ruaccent_obj():
    if "a" not in _ruacc:
        from ruaccent import RUAccent
        a = RUAccent()
        a.load(omograph_model_size=RUACCENT_VARIANT, use_dictionary=True)
        _ruacc["patched"] = _patch_ruaccent_sessions(a)
        _ruacc["a"] = a
    return _ruacc["a"]


def ruaccent_patched_models():
    """Which submodel sessions got the token_type_ids wrapper. [] before load."""
    return list(_ruacc.get("patched", []))


def ruaccent_mark(text):
    """
    Returns (marked_text, error_string). error_string is "" on success.

    The previous version swallowed the exception and returned None, so the
    caller could only report "RUAccent produced nothing" -- which is how a
    hard ValueError from onnxruntime got logged as emptiness for a whole day.
    A failure that cannot name itself cannot be fixed.
    """
    try:
        out = ruaccent_obj().process_all(text)
    except Exception as e:
        return None, "%s: %s" % (type(e).__name__, e)
    if not out:
        return None, "RUAccent returned an empty string"
    return out, ""


def vosk_ra_list_voices():
    ok, why = vosk_available()
    if not ok:
        return [], []                 # already reported by vosk_list_voices
    ok2, why2 = ruaccent_available()
    if not ok2:
        return [], [why2]
    return ([{"engine": "vosk_ra", "group": "vosk_ra", "id": str(i),
              "label": "vosk %s +RUAccent" % name, "gender": "?",
              "culture": "ru-RU"} for i, name in VOSK_SPEAKERS], [])


def vosk_ra_synth(voice_id, text, out_path, speech_rate=None):
    # If RUAccent cannot mark this text we synthesise it ANYWAY, with bare
    # vosk, and say so in the metadata + the server log.
    #
    # This reverses an earlier decision of mine. I had it raise, reasoning that
    # silently degrading to unaccented vosk would hide a broken accent stage.
    # The accent stage then broke -- and the cost was not a visible wrong
    # accent, it was WHOLE SENTENCES VANISHING from playback with nothing but a
    # 500 in a log nobody was reading. Pilot's own verdict on RUAccent getting
    # a stress wrong: "it is wrong, but it is better than not having it."
    # The same ordering applies one level down: wrong stress beats silence.
    #
    # The part that was right was "not SILENTLY". That is kept: the fallback
    # names the real exception in meta["accent_error"], sets accent_fallback,
    # and the server logs a WARN. Degrade, but never without saying so.
    marked, accent_err = ruaccent_mark(text)
    fallback = marked is None
    s = _vosk_synth_obj()
    clean, dropped = vosk_sanitize(text if fallback else marked)
    s.synth(clean, out_path, speaker_id=int(voice_id),
            **({} if speech_rate is None else {"speech_rate": speech_rate}))
    meta = {"accent": vosk_accent_readout(clean) if fallback else marked}
    if fallback:
        meta["accent_fallback"] = "bare_vosk"
        meta["accent_error"] = accent_err
    if dropped:
        meta["dropped_chars"] = "".join(dropped)
    return meta


# ---------------------------------------------------------------------- piper
# ONNX, very fast. ru voice licences are "Unknown" in the MODEL_CARD (verbatim).


# --------------------------------------------------------------------- info
# Read by nothing in the request path. Kept because the licence line is WHY
# this engine is the one that shipped: it is the only Russian stack measured
# in the lab with homograph stress AND no non-commercial term.
ENGINE_INFO = {
    "vosk":        {"name": "vosk-tts ru-0.9-multi",
                    "licence": "Apache-2.0 (code + model + bundled ruBERT)",
                    "install": "pip + 893.5 MB model",
                    "note": "数字・辞書外のラテン語・《》・– で落ちるので、"
                            "生成前に正規化している（数字→ロシア語、NEXUS→нексус）。"
                            "同形異義語の判別は無い（続りは + で手動指定可）"},
    "vosk_ra":     {"name": "vosk-tts + RUAccent  (Apache-2.0 x2)",
                    "licence": "Apache-2.0 both halves",
                    "install": "pip + 893.5 MB model + RUAccent models (9.6 MB)",
                    "note": "RUAccent が + を付け、vosk がそれを尊重する。"
                            "実測: bare vosk が外す замок を正しく直し、"
                            "当たっていた方を壊さない。⚠ 初回の1本だけ RUAccent のロードで約60秒かかる（以降は x4.5 realtime）"},
}


_SYNTH = {
    "vosk":    vosk_synth,
    "vosk_ra": vosk_ra_synth,
}


def safe_name(s):
    return re.sub(r"[^A-Za-z0-9._-]+", "_", s).strip("_")[:60] or "x"


# ------------------------------------------------------------------- chunking
# MEASURED input ceiling (probe_length.py, 265-char paragraph x1/2/4/8/16):
#
#   vosk    2120 chars OK -> 4240 raises ONNXRuntimeError
#
# A Navigator paragraph is ~265 chars. WITHOUT chunking a long reply would
# fail and get reported as "vosk cannot read your text", which is a false
# negative: the engine is fine, the single call is not. Memorhiza already
# splits Japanese into phrases for TTS, so chunking is the house's existing
# shape, not a new idea.
#
# The limit is set well under the measured failure point: the ceiling depends
# on token count, not characters, and a text denser than my paragraph fails
# sooner.
CHUNK_LIMIT = {
    "vosk": 1200,
    "vosk_ra": 1200,
}

_SENT_SPLIT = re.compile(r"(?<=[.!?…;])\s+")
_SOFT_SPLIT = re.compile(r"(?<=[,:—-])\s+")


def split_for_engine(text, limit):
    """Greedy pack whole sentences into chunks of at most `limit` chars.
    Falls back to clause splits, then to whitespace, then to a hard cut."""
    def pack(parts):
        out, cur = [], ""
        for p in parts:
            if not cur:
                cur = p
            elif len(cur) + 1 + len(p) <= limit:
                cur = cur + " " + p
            else:
                out.append(cur)
                cur = p
        if cur:
            out.append(cur)
        return out

    chunks = []
    for c in pack([s for s in _SENT_SPLIT.split(text.strip()) if s.strip()]):
        if len(c) <= limit:
            chunks.append(c)
            continue
        for c2 in pack([s for s in _SOFT_SPLIT.split(c) if s.strip()]):
            if len(c2) <= limit:
                chunks.append(c2)
                continue
            for c3 in pack(c2.split()):
                while len(c3) > limit:          # a single monstrous token
                    chunks.append(c3[:limit])
                    c3 = c3[limit:]
                if c3:
                    chunks.append(c3)
    return [c for c in chunks if c.strip()] or [text]


def concat_wavs(paths, out_path):
    """Concatenate same-format wavs. Verifies the format actually matches
    rather than assuming it -- a silent rate mismatch would play as a
    chipmunk and look like an engine defect."""
    import wave
    params, frames = None, []
    for p in paths:
        with wave.open(p, "rb") as w:
            pr = w.getparams()
            cmp_ = (pr.nchannels, pr.sampwidth, pr.framerate)
            if params is None:
                params = pr
            elif (params.nchannels, params.sampwidth, params.framerate) != cmp_:
                raise RuntimeError("chunk format mismatch: %s vs %s" % (params, pr))
            frames.append(w.readframes(w.getnframes()))
    with wave.open(out_path, "wb") as w:
        w.setnchannels(params.nchannels)
        w.setsampwidth(params.sampwidth)
        w.setframerate(params.framerate)
        w.writeframes(b"".join(frames))


# Engines whose adapter accepts speech_rate. Passing it to one that does not
# would be a TypeError at synthesis time -- so the capability is declared here
# and the kwarg is only forwarded when it is real. MEASURED for vosk
# (probe_speech_rate.py): multiplier, same direction as VOICEVOX's speedScale.
# Both engines here are rate-capable; the declaration is kept because it is
# the thing a new adapter would have to join.
_RATE_CAPABLE = {"vosk", "vosk_ra"}


def synth(engine, voice_id, text, tag="", speech_rate=None, pitch=None):
    """Synthesize and MEASURE. Returns metadata including wav stats."""
    if engine not in _SYNTH:
        raise ValueError("unknown engine %r" % engine)
    # Pitch is not a parameter of either engine here -- see pitchshift.py for
    # the measurements. It is produced afterwards, from the waveform, and the
    # model is called with exactly the speed the caller asked for. An earlier
    # design asked the model for 1/k the speed instead; probe_07 measured that
    # the duration predictor drags F0 with it (up to +30% error end to end) and
    # it was thrown away.
    pm = pitchshift.ratio_from_pitch_scale(pitch)
    kw = {}
    if speech_rate is not None and engine in _RATE_CAPABLE:
        kw["speech_rate"] = float(speech_rate)
    stem = "%s__%s__%s%s" % (safe_name(engine), safe_name(voice_id),
                             time.strftime("%H%M%S"),
                             ("__" + safe_name(tag)) if tag else "")
    out_path = os.path.join(OUT, stem + ".wav")
    limit = CHUNK_LIMIT.get(engine, 1200)
    chunks = split_for_engine(text, limit) if len(text) > limit else [text]
    t0 = time.time()
    if len(chunks) == 1:
        extra = _SYNTH[engine](voice_id, text, out_path, **kw) or {}
    else:
        parts, extra = [], {}
        try:
            for i, c in enumerate(chunks):
                p = os.path.join(OUT, "%s__part%03d.wav" % (stem, i))
                e = _SYNTH[engine](voice_id, c, p, **kw) or {}
                if i == 0:
                    extra = dict(e)
                elif e.get("accent") and extra.get("accent"):
                    extra["accent"] += " " + e["accent"]
                parts.append(p)
            concat_wavs(parts, out_path)
        finally:
            for p in parts:                      # keep only the joined file
                try:
                    os.remove(p)
                except OSError:
                    pass
        extra["chunks"] = len(chunks)
        extra["chunk_limit"] = limit
        # KNOWN GAP, inherited from the lab and deliberately NOT changed during
        # the move: only chunk 0's accent_fallback survives. If RUAccent fails
        # on chunk 3 alone, that sentence is spoken by bare vosk and the
        # metadata does not say so. Changing it here would mean shipping an
        # untested behaviour change inside a port -- it is a separate job, with
        # its own measurement.
    ms = int((time.time() - t0) * 1000)
    if not os.path.exists(out_path):
        raise RuntimeError("engine reported success but no file at %s" % out_path)
    # After the file exists and after any chunk concatenation, so one shift
    # covers the whole utterance rather than leaving seams between chunks.
    # `ms` keeps its old meaning (synthesis only) because realtime_x is
    # computed from it and that number is in logs going back weeks.
    if abs(pm["k"] - 1.0) > 1e-9:
        t1 = time.time()
        try:
            pm["shift"] = pitchshift.shift_wav_file(out_path, pm["k"])
        except Exception as e:
            # Same ordering as vosk_ra_synth's accent fallback: the caller gets
            # real audio either way, so a pitch that cannot be applied must not
            # take the whole sentence down with it. But never silently --
            # k goes back to 1.0, the reason is carried, and the server turns
            # that into X-Ru-Pitch-Ignored plus a WARN.
            pm["error"] = repr(e)
            pm["k"] = 1.0
        pm["ms"] = int((time.time() - t1) * 1000)
    st = wav_stats(out_path)
    rt = None
    if st.get("seconds"):
        rt = round(st["seconds"] / max(0.001, ms / 1000.0), 1)
    meta = {"engine": engine, "voice": voice_id, "file": os.path.basename(out_path),
            "path": out_path, "ms": ms, "realtime_x": rt, "chars": len(text),
            "stats": st, "pitch": pm}
    meta.update(extra)      # the accent read-out from vosk_ra_synth, chunk counts
    return meta


def warm():
    """
    Load both models, downloading them on first call. Entry point for the
    one-button setup in Preferences.

    WHY THIS FUNCTION EXISTS AT ALL, rather than the caller importing and
    calling the two loaders itself: on 2026-12-19 it did exactly that, with
    the names written from memory --

        import engines; engines.vosk_obj(); engines.ruaccent_obj()

    One of those two was invented. `vosk_obj` has never existed here (the
    loader is `_vosk_synth_obj`, and it is private precisely because it is an
    internal detail), so every press of the button died with AttributeError
    after the 304 MB of dependencies had already been installed -- the one
    stage that cannot be undone by deleting a folder.

    A name typed on the far side of a language boundary is checked by nothing:
    tsc does not read Python, and `node --test` does not import it. So the
    boundary gets ONE public name, and a test in the TypeScript suite asserts
    that every `engines.<name>` appearing in the route is defined in this file.

    Returns a dict rather than printing only, so the caller can distinguish
    "loaded" from "already present" later without parsing prose.

    ⚠ WHY A THIRD, TINY CALL IS HERE (2026-12-20)
    Until today this loaded the two models and said "ready". ふわふわ pressed
    the button on 180W, it finished, Start went green -- and the first four
    characters of Russian came back HTTP 500:

        ModuleNotFoundError: No module named 'num2words'

    `vosk_normalize` spells digits before anything else, and `_spell_numbers`
    imports num2words at its FIRST line, so the import runs whether or not the
    text contains a digit. The package was missing from requirements.txt --
    written from memory when this engine was carved out of the lab on 12-19,
    where no requirements.txt existed to copy. The two loaders were the only
    things warm() touched, so the one package the SYNTHESIS path needs and the
    LOADING path does not was the exact one nothing checked.

    So warm() now walks one step of the synthesis path too. It is three
    characters of work; what it buys is that "ready" means the next press of
    Start produces audio, not a 500.
    """
    out = {}
    t0 = time.time()
    _vosk_synth_obj()
    out["vosk_s"] = round(time.time() - t0, 1)
    t1 = time.time()
    ruaccent_obj()
    out["ruaccent_s"] = round(time.time() - t1, 1)
    out["ruaccent_patched"] = ruaccent_patched_models()
    # Not a loader -- a probe of the synthesis path's own imports.
    out["spell_1"] = _spell_numbers("1")
    print("warm %s" % (out,))
    return out
