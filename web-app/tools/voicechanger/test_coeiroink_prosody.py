#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Unit tests for coeiroink_prosody (standard library only — runs anywhere).

Run:
    python test_coeiroink_prosody.py
"""
import ast
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import coeiroink_prosody as cp


def synth_payload(text="そうなの？", style_id=90):
    return {
        "speakerUuid": "cb11bdbd-78fc-4f16-b528-a400bae1782d",
        "styleId": style_id,
        "text": text,
        "speedScale": 1.0, "volumeScale": 1.0, "pitchScale": 0.0,
        "intonationScale": 1.0, "prePhonemeLength": 0.1, "postPhonemeLength": 0.1,
        "outputSamplingRate": 24000,
    }


STOCK_WAV = b"RIFF" + b"\x24\x00\x00\x00WAVEfmt " + b"\x00" * 28 + b"S" * 400


def fake_wd():
    return {
        "wavBase64": "QUJD",
        "moraDurations": [
            {"mora": "so", "wavRange": {"start": 0, "end": 100},
             "phonemePitches": [{"phoneme": "o", "wavRange": {"start": 20, "end": 100}}]},
            {"mora": "na", "wavRange": {"start": 100, "end": 200},
             "phonemePitches": [{"phoneme": "a", "wavRange": {"start": 110, "end": 200}}]},
            {"mora": "no", "wavRange": {"start": 200, "end": 300},
             "phonemePitches": [{"phoneme": "o", "wavRange": {"start": 210, "end": 300}}]},
        ],
    }


def fake_ef0():
    # last vowel o spans 210..300ms; ref region 210..232.5 -> mean 260 Hz
    f0 = [0.0] * 320
    for i in range(210, 301):
        f0[i] = 260.0 if i < 233 else 230.0
    moras = fake_wd()["moraDurations"]
    # make f0 length proportional to mora end
    f0 = f0[:300]
    return {"f0": f0, "moraDurations": moras}


class QuestionDetectionTest(unittest.TestCase):
    def test_questions(self):
        for t in ["そうなの？", "そうなの?", "本当か！？", "そうなの？！", "（えっ、そうなの？）", "「そうなの？」"]:
            self.assertTrue(cp.is_question_text(t), t)

    def test_non_questions(self):
        for t in ["そうなの", "そうなの。", "ほんとにすごい！", "はてなは入っていない", ""]:
            self.assertFalse(cp.is_question_text(t), t)


class F0ShapeTest(unittest.TestCase):
    def test_raises_tail_by_semitones_without_mutating_input(self):
        orig = fake_ef0()["f0"]
        before = list(orig)
        adj = cp.shape_last_vowel_f0(orig, fake_ef0()["moraDurations"], rise_semitones=4.0)
        self.assertEqual(orig, before, "input f0 array was mutated")
        # Early part of vowel unchanged (before r_start - 10)
        self.assertEqual(adj[210], orig[210])
        # Peak reaches ref * 2^(4/12) ~= 327.6 Hz (vs unlifted declining tail of 230)
        self.assertAlmostEqual(max(adj), 260.0 * (2.0 ** (4.0 / 12.0)), delta=4.0)
        self.assertGreater(max(adj[290:]), 300.0)

    def test_handles_unvoiced_or_empty_gracefully(self):
        self.assertEqual(cp.shape_last_vowel_f0([], [], 4.0), [])
        f0 = [0.0] * 300
        out = cp.shape_last_vowel_f0(f0, fake_wd()["moraDurations"], 4.0)
        self.assertEqual(out, f0)


class FallbackContractTest(unittest.TestCase):
    def _run_with_mocks(self, text, side_effect_map):
        calls = []

        def fake_post_bytes(url, payload, timeout):
            calls.append(url.rsplit("/", 1)[-1])
            return side_effect_map[url.rsplit("/", 1)[-1]]

        with patch.object(cp, "_post_bytes", side_effect=fake_post_bytes), \
             patch.object(cp, "_post_json", side_effect=lambda url, payload, timeout: fake_post_bytes(url, payload, timeout)):
            out = cp.synthesize_with_question_lift("http://x", synth_payload(text), enabled=True)
        return out, calls

    def test_plain_text_makes_exactly_one_call_and_skips_lift(self):
        out, calls = self._run_with_mocks("そうなの", {"synthesis": STOCK_WAV})
        self.assertEqual(out, STOCK_WAV)
        self.assertEqual(calls, ["synthesis"], "non-question must not call extra endpoints")

    def test_question_success_calls_pipeline(self):
        out, calls = self._run_with_mocks("そうなの？", {
            "synthesis": STOCK_WAV,
            "predict_with_duration": fake_wd(),
            "estimate_f0": fake_ef0(),
            "process": STOCK_WAV + b"LIFT",
        })
        self.assertEqual(out, STOCK_WAV + b"LIFT")
        self.assertEqual(calls, ["synthesis", "predict_with_duration", "estimate_f0", "process"])

    def test_failure_at_each_stage_falls_back_to_stock_wav(self):
        for fail_stage in ("predict_with_duration", "estimate_f0", "process"):
            def fake_post_bytes(url, payload, timeout):
                name = url.rsplit("/", 1)[-1]
                if name == fail_stage:
                    raise RuntimeError(f"boom {fail_stage}")
                return {"predict_with_duration": None, "estimate_f0": None, "process": b"OK"}.get(name, STOCK_WAV)

            with patch.object(cp, "_post_bytes", side_effect=fake_post_bytes), \
                 patch.object(cp, "_post_json", side_effect=lambda url, payload, timeout: {
                     "predict_with_duration": fake_wd(), "estimate_f0": fake_ef0(),
                 }[url.rsplit("/", 1)[-1]]):
                out = cp.synthesize_with_question_lift("http://x", synth_payload(), enabled=True)
            self.assertEqual(out, STOCK_WAV, f"fallback failed when {fail_stage} raised")

    def test_empty_process_output_falls_back_to_stock_wav(self):
        out, _ = self._run_with_mocks("そうなの？", {
            "synthesis": STOCK_WAV,
            "predict_with_duration": fake_wd(),
            "estimate_f0": fake_ef0(),
            "process": b"",
        })
        self.assertEqual(out, STOCK_WAV)

    def test_pure_punctuation_question_falls_back_to_stock(self):
        out, calls = self._run_with_mocks("？？？", {"synthesis": STOCK_WAV})
        self.assertEqual(out, STOCK_WAV)
        self.assertEqual(calls, ["synthesis"])

    def test_disabled_lift_returns_stock(self):
        out, calls = self._run_with_mocks("そうなの？", {"synthesis": STOCK_WAV})
        self.assertEqual(out, STOCK_WAV)
        with patch.object(cp, "_post_bytes", return_value=STOCK_WAV) as m:
            res = cp.synthesize_with_question_lift("http://x", synth_payload(), enabled=False)
        self.assertEqual(res, STOCK_WAV)
        self.assertEqual(m.call_count, 1)

    def test_stock_synthesis_failure_returns_none(self):
        with patch.object(cp, "_post_bytes", side_effect=RuntimeError("engine down")):
            self.assertIsNone(cp.synthesize_with_question_lift("http://x", synth_payload(), enabled=True))


class CodeStructureTest(unittest.TestCase):
    def test_no_third_party_imports_in_helper(self):
        src = Path(cp.__file__).read_text(encoding="utf-8")
        tree = ast.parse(src)
        allowed = {"__future__", "json", "math", "os", "sys", "urllib"}
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    self.assertIn(alias.name.split(".")[0], allowed, f"forbidden import: {alias.name}")
            elif isinstance(node, ast.ImportFrom):
                self.assertIsNotNone(node.module)
                self.assertIn(node.module.split(".")[0], allowed, f"forbidden import: {node.module}")

    def test_voice_changer_routes_coeiroink_through_helper(self):
        p = Path(__file__).resolve().parent / "voice_changer.py"
        tree = ast.parse(p.read_text(encoding="utf-8"))
        found = False
        for node in ast.walk(tree):
            if isinstance(node, ast.FunctionDef) and node.name == "_synthesize_coeiroink":
                found = True
                calls = [
                    n.func.attr
                    for n in ast.walk(node)
                    if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
                ]
                self.assertIn("synthesize_with_question_lift", calls)
        self.assertTrue(found, "_synthesize_coeiroink missing")


if __name__ == "__main__":
    unittest.main(verbosity=2)
