"""Unit tests for transcript_filter.py and ear_service.py's [人] filtering.

Run from tools/voicechanger:
    python -m unittest test_transcript_filter.py -v

Specimens are the exact strings reported by 謡 from VRChat `[人]` loopback on
2027-01-02 (letter L-68a8d447af). Anti-false-positive cases include real speech
measured through kotoba-whisper-v2.0-faster in the same session.
"""

import tempfile
import unittest
from pathlib import Path

from ear_service import EarService
from transcript_filter import TranscriptFilter, filter_segments_by_no_speech

# Measured 2027-01-02 on [人] loopback — all four MUST be dropped.
FIELD_SPECIMENS = [
    "Thanks for watching! Thanks for watching!",
    "ご視聴 ご視聴",
    "ごちそう ご視聴",
    "ご視聴",
]

# Real conversational phrases (several verified through kotoba-whisper on
# clean, RMS-700-quietened, and BGM-mixed COEIROINK speech tonight). MUST be kept.
REAL_SPEECH = [
    "ごちそうさま",
    "ごちそうさまでした",
    "ごちそう",
    "ごちそうだよ",
    "ごちそうになるね",
    "はい",
    "はい はい",
    "うん うん",
    "待って待って",
    "違う違う",
    "ありがとう",
    "ありがとうございます",
    "そうだね",
    "頭、大丈夫？",
    "すごいじゃん",
    "おはようございます",
    "ただいま",
    "Thank you",
    "Thank you!",
    "Thanks",
    "Thanks for the gift!",
    "Can you hear me?",
    "I was watching the rain.",
    "Всем пока!",  # explicitly allowed by hallucinations.json's policy
    # VRChat humans joke these YouTube-outro lines out loud at each other — on
    # [人] (other people around you) they must NOT be blocked by ja regexes:
    "ご視聴ありがとうございました",
    "ご視聴ありがとう",
    "チャンネル登録お願いします",
    "チャンネル登録と高評価よろしくお願いします",
]


class TranscriptFilterTest(unittest.TestCase):
    def setUp(self):
        # Same options [人] uses in production (ear_service.py / ear_engine.py).
        self.f = TranscriptFilter(lang="ja", use_common_boilerplate=True, include_lang_regex=False)

    def test_json_loads_cleanly_and_contains_legacy_ja_set(self):
        self.assertEqual(self.f.load_errors, [])
        self.assertFalse(self.f.from_fallback)
        for legacy in ("ごめん", "ありがとうございました", "ご視野", "ご視野の", "ん"):
            self.assertIsNone(self.f.check(legacy)[0], f"legacy ja word lost: {legacy}")

    def test_all_four_field_specimens_dropped_with_or_without_punctuation(self):
        for s in FIELD_SPECIMENS:
            for variant in (s, s + "。", s + "!", "  " + s + "  "):
                kept, reason = self.f.check(variant)
                self.assertIsNone(kept, f"should drop {variant!r}, kept {kept!r} ({reason})")
                self.assertTrue(reason, "drop must carry a reason")

    def test_real_speech_never_eaten(self):
        for s in REAL_SPEECH:
            for variant in (s, s + "。"):
                kept, reason = self.f.check(variant)
                self.assertEqual(kept, variant, f"false positive on {variant!r} ({reason})")

    def test_boilerplate_off_means_common_boilerplate_off(self):
        f = TranscriptFilter(lang="ja", use_common_boilerplate=False)
        # Common cross-language extras disappear...
        self.assertEqual(f.check("ご視聴 ご視聴")[0], "ご視聴 ご視聴")
        self.assertEqual(f.check("ごちそう ご視聴")[0], "ごちそう ご視聴")
        # ...while language-specific ja exact (legacy set) still works.
        self.assertIsNone(f.check("ごめん")[0])

    def test_language_specific_sets_do_not_leak(self):
        # English outside channel: English boilerplate + common drop, Japanese
        # conversational fragment 'ん' (ja exact only) does NOT leak in.
        f_en = TranscriptFilter(lang="en", use_common_boilerplate=True)
        self.assertIsNone(f_en.check("Thanks for watching!")[0])
        self.assertIsNone(f_en.check("ご視聴")[0])
        self.assertEqual(f_en.check("ん")[0], "ん")
        # And 'ごめん' (ja exact only) is not dropped on an English channel.
        self.assertEqual(f_en.check("ごめん")[0], "ごめん")

    def test_corrupt_or_missing_json_falls_back_and_never_raises(self):
        with tempfile.TemporaryDirectory() as d:
            missing = Path(d) / "does_not_exist.json"
            f = TranscriptFilter(lang="ja", use_common_boilerplate=True, hallucinations_file=missing)
            self.assertTrue(f.from_fallback)
            self.assertTrue(f.load_errors)
            for s in FIELD_SPECIMENS + list(("ごめん", "ん")):
                self.assertIsNone(f.check(s)[0], f"fallback failed to drop {s}")
            self.assertEqual(f.check("ごちそうさま")[0], "ごちそうさま")

            broken = Path(d) / "broken.json"
            broken.write_text("{not valid json", encoding="utf-8")
            f2 = TranscriptFilter(lang="ja", hallucinations_file=broken)
            self.assertTrue(f2.from_fallback)
            self.assertIsNone(f2.check("ご視聴")[0])

    def test_off_on_filter_really_passes_text(self):
        f = TranscriptFilter(lang="en", use_common_boilerplate=False)
        self.assertEqual(f.check("ご視聴")[0], "ご視聴")


class SegmentNoSpeechGateTest(unittest.TestCase):
    """Thresholds pinned to numbers actually measured 2027-01-02."""

    def test_threshold_zero_is_completely_off(self):
        segs = [{"text": "noise", "no_speech_prob": 0.999}]
        kept, dropped = filter_segments_by_no_speech(segs, 0)
        self.assertEqual(kept, segs)
        self.assertEqual(dropped, [])

    def test_backstop_catches_high_no_speech_keeps_measured_speech(self):
        # Measured: music on medium -> no_speech_prob 0.942; real speech max
        # measured on kotoba (quiet/BGM) -> 0.32 (ordinary speech 0.01–0.08).
        segs = [
            {"text": "ご視聴ありがとうございました!", "no_speech_prob": 0.942},
            {"text": "おはようございます", "no_speech_prob": 0.32},
            {"text": "はい", "no_speech_prob": 0.03},
        ]
        kept, dropped = filter_segments_by_no_speech(segs, 0.90)
        self.assertEqual([s["text"] for s in kept], ["おはようございます", "はい"])
        self.assertEqual(len(dropped), 1)

    def test_kotoba_low_no_speech_hallucination_is_not_eaten_from_speech_by_gate(self):
        # Measured kotoba non-speech had no_speech_prob 0.105 and real speech up
        # to 0.32 — the gate at 0.90 leaves text rules to handle these, rather
        # than guessing with a 0.6 threshold that would eat real speech (0.32).
        segs = [{"text": "おはようございます", "no_speech_prob": 0.3206}]
        kept, dropped = filter_segments_by_no_speech(segs, 0.90)
        self.assertEqual(len(kept), 1)
        self.assertEqual(dropped, [])


class EarServiceFilterTest(unittest.TestCase):
    def make_service(self, **kw):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        return EarService(
            log_path=root / "ear_log.txt",
            drop_log_path=root / "drops.log",
            **kw,
        ), root

    def test_ear_service_drops_specimens_keeps_speech_and_logs_drops(self):
        svc, root = self.make_service()
        for s in FIELD_SPECIMENS:
            self.assertIsNone(svc.process_text(s), f"ear_service kept {s!r}")
        for s in ("ごちそうさま", "頭、大丈夫？", "はい はい"):
            self.assertEqual(svc.process_text(s), s)
        drop_file = root / "drops.log"
        self.assertTrue(drop_file.exists(), "dropped phrases must be recorded for audit")
        lines = drop_file.read_text(encoding="utf-8").splitlines()
        self.assertEqual(len(lines), len(FIELD_SPECIMENS))
        self.assertEqual(svc.dropped, len(FIELD_SPECIMENS))
        self.assertEqual(svc.kept, 0)  # kept increments only when written in handle_websocket

    def test_ear_service_off_switch_lets_boilerplate_through(self):
        svc, _ = self.make_service(lang="en", boilerplate_filter=False)
        self.assertEqual(svc.process_text("ご視聴 ご視聴"), "ご視聴 ご視聴")


if __name__ == "__main__":
    unittest.main()
