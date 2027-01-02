"""Shared speech-recognition hallucination filter for Memorhiza's ears.

WHY THIS FILE EXISTS
Until now the knowledge of what Whisper invents out of rain, wind and clock
ticks lived in four places that had already drifted apart:

  • voice_service.py        5 hard-coded Japanese words
  • voice_changer.py        4 hard-coded Japanese words
  • ear_service.py          5 hard-coded Japanese words (the [人] channel — so
                            "ご視聴 ご視聴" and "Thanks for watching!" walked
                            straight through into ear_log.txt)
  • voice_service_confirm.py + hallucinations.json (exact + regex, plus a
                            cross-message repeat timer)

hallucinations.json's own README asked for this: "delete it there and read
this file." This module is that single reader. It is stateless per call on
purpose: cross-message suppression ("the same 15-character string twice in
30 s") is unsafe on [人], where ten different people share one transcript and
two different humans can say the same sentence within half a minute.

STANDARD LIBRARY ONLY. Importing this module never opens a socket, an audio
device, or a model.

WHAT IT DOES NOT DROP (MEASURED 2027-01-02, kotoba-whisper-v2.0-faster)
Measured with real COEIROINK speech mixed with background music and quietened
to RMS 700, plus non-speech music-box runs on this model:

  • no_speech_prob OVERLAPS on kotoba-whisper. Music-box hallucinations
    ("ご視聴", "ごちそう") reported no_speech_prob 0.105–0.124 while real
    speech ("おはようございます") reported up to 0.32. A no_speech_prob gate
    alone therefore cannot be the primary defence on kotoba — text patterns
    do the work, and a conservative segment gate (>= 0.90) is only a backstop
    that never touches measured speech (real speech max 0.32, music-on-medium
    hallucination 0.942).
  • Real phrases never on a blocklist: "ごちそうさま", "ごちそうさまでした",
    "ごちそう", "はい はい", "うん うん", "待って待って", "違う違う",
    "Thank you", "Thanks".
"""

import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEFAULT_HALLUCINATIONS_FILE = HERE / "hallucinations.json"

# Sentence-final punctuation only. Commas are NOT stripped (same contract as
# voice_service_confirm.py's PhraseFilter): trimming commas would turn
# "Thank you, for watching" or a Russian clause into a blocklist match.
TRAILING_PUNCT = re.compile(r"[。．.!?！？…\s]+$")

# Legacy hard-coded sets from voice_service.py / ear_service.py. Used ONLY if
# hallucinations.json itself is unreadable, so a damaged JSON never makes a
# machine fail open into pure noise. When the JSON loads, its 'ja' exact block
# already contains all five of these.
FALLBACK_JA_EXACT = ("ごめん", "ありがとうございました", "ご視野", "ご視野の", "ん")

# Core cross-language boilerplate, also kept in code so a missing JSON still
# catches the four specimens reported on 2027-01-02 on [人] loopback.
FALLBACK_COMMON_EXACT = (
    "ご視聴",
    "Thanks for watching!",
    "Thank you for watching!",
)
FALLBACK_COMMON_REGEX = (
    r"^ご視聴(?:[\s、]+ご視聴)*[。．.!！]?$",
    r"^(?:Thanks for watching|Thank you for watching)(?:[\s!！.。]+(?:Thanks for watching|Thank you for watching))*[\s!！.。]*$",
    r"^.{1,6}[\s、]+ご視聴[。．.!！]?$",
)


def _norm(text: str) -> str:
    return TRAILING_PUNCT.sub("", (text or "").strip())


class TranscriptFilter:
    """Decides whether one recognized utterance is speech or recognizer noise.

    Stateless: check(text) depends only on `text` and the loaded rules, so it
    is safe to call from BOTH the recognizer (ear_engine.py) and the websocket
    sink (ear_service.py) without double-counting a time window.
    """

    def __init__(self, lang: str = "ja", use_common_boilerplate: bool = True,
                 include_lang_regex: bool = True, hallucinations_file=None) -> None:
        self.lang = (lang or "ja").strip() or "ja"
        self.use_common_boilerplate = bool(use_common_boilerplate)
        self.include_lang_regex = bool(include_lang_regex)
        self.path = Path(hallucinations_file) if hallucinations_file else DEFAULT_HALLUCINATIONS_FILE
        self.exact = set()
        self.patterns = []
        self.load_errors = []
        self.from_fallback = False
        self._load()

    def _add_block(self, block, allow_regex: bool = True) -> None:
        if not isinstance(block, dict):
            return
        for s in block.get("exact") or []:
            if isinstance(s, str) and s.strip():
                self.exact.add(_norm(s))
        if not allow_regex:
            return
        for p in block.get("regex") or []:
            if isinstance(p, str) and p:
                try:
                    self.patterns.append(re.compile(p))
                except Exception as e:
                    self.load_errors.append(f"bad regex {p!r}: {e!r}")

    def _load(self) -> None:
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
        except Exception as e:
            self.load_errors.append(f"{self.path.name} unreadable: {type(e).__name__}: {e}")
            self._load_fallback()
            return

        if not isinstance(raw, dict):
            self.load_errors.append(f"{self.path.name} top level is not an object")
            self._load_fallback()
            return

        found_lang = False
        block = raw.get(self.lang)
        if isinstance(block, dict):
            found_lang = True
            self._add_block(block, allow_regex=self.include_lang_regex)
        if self.lang == "ja" and not found_lang:
            # A ja-configured ear without its ja block must still drop the
            # legacy ja noise set rather than silently filtering nothing.
            self.load_errors.append("no 'ja' block in JSON; applying fallback ja set")
            for s in FALLBACK_JA_EXACT:
                self.exact.add(_norm(s))

        if self.use_common_boilerplate:
            common = raw.get("boilerplate_common")
            if isinstance(common, dict):
                self._add_block(common, allow_regex=True)
            else:
                self.load_errors.append("no 'boilerplate_common' block; applying built-in common boilerplate")
                for s in FALLBACK_COMMON_EXACT:
                    self.exact.add(_norm(s))
                for p in FALLBACK_COMMON_REGEX:
                    self.patterns.append(re.compile(p))

    def _load_fallback(self) -> None:
        self.from_fallback = True
        if self.lang == "ja":
            for s in FALLBACK_JA_EXACT:
                self.exact.add(_norm(s))
        if self.use_common_boilerplate:
            for s in FALLBACK_COMMON_EXACT:
                self.exact.add(_norm(s))
            for p in FALLBACK_COMMON_REGEX:
                self.patterns.append(re.compile(p))

    def check(self, raw_text: str):
        """Returns (text_to_keep or None, reason_when_dropped)."""
        text = (raw_text or "").strip()
        if not text:
            return None, "empty"

        norm = _norm(text)
        if not norm:
            return None, "punctuation only"

        if norm in self.exact:
            return None, "hallucination (exact)"
        for pat in self.patterns:
            if pat.match(norm):
                return None, f"hallucination (pattern {pat.pattern})"

        return text, None


def _seg_field(seg, name: str):
    if isinstance(seg, dict):
        return seg.get(name)
    return getattr(seg, name, None)


def filter_segments_by_no_speech(segments, threshold: float = 0.90):
    """Drop segments whose Whisper no_speech_prob is >= threshold.

    WHY THIS EXISTS AT ALL (AND WHY ITS DEFAULT IS 0.90, NOT WHISPER'S 0.6)
    faster-whisper's built-in `no_speech_threshold=0.6` is vetoed whenever
    `avg_logprob > log_prob_threshold (-1.0)`. Subtitle boilerplate like
    "ご視聴ありがとうございました" is produced with very high token confidence —
    measured 2027-01-02 on faster-whisper-medium with music-box audio:
        text = "ご視聴ありがとうございました!"  no_speech_prob = 0.942  avg_logprob = -0.766
    faster-whisper KEPT that segment because -0.766 > -1.0.

    And on kotoba-whisper the opposite holds: measured non-speech hallucinations
    had no_speech_prob 0.105–0.124 while quiet real speech reached 0.32, so a
    0.6-style gate without a logprob veto would eat speech on kotoba. At 0.90
    this backstop sits above every measured real-speech value and catches the
    high-no_speech_prob medium-model hallucinations; the text rules in
    TranscriptFilter carry the main load for both models.

    Returns (kept_segments_list, dropped_segments_list). `threshold <= 0`
    disables the rule completely and keeps every segment (OFF really is OFF).
    """
    segs = list(segments or [])
    if threshold is None or float(threshold) <= 0:
        return segs, []
    limit = float(threshold)
    kept, dropped = [], []
    for seg in segs:
        nsp = _seg_field(seg, "no_speech_prob")
        try:
            is_silent = nsp is not None and float(nsp) >= limit
        except (TypeError, ValueError):
            is_silent = False
        if is_silent:
            dropped.append(seg)
        else:
            kept.append(seg)
    return kept, dropped
