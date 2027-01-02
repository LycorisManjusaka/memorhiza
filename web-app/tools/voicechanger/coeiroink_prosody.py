#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""COEIROINK interrogative (question-tone) pitch lift for the VoiceChanger.

WHY THIS EXISTS (measured 2027-01-02 on COEIROINK 2.13.0)
COEIROINK's ESPnet-VITS voices do not use BERT, so appending ``?`` or ``？`` alone
fails to raise the sentence tail on voices trained with few interrogatives (e.g.
リリン's ``のーまる`` style: 249 Hz plain vs 280 Hz ``？`` — audibly flat).
This helper adds an explicit, smooth rise on the final vowel so questions sound
like questions (and so scolding somebody lands with 10000% force).

SAFETY CONTRACT (distribution / INSTALL.bat rule):
  * Uses ONLY COEIROINK's public HTTP API (`/v1/synthesis`,
    `/v1/predict_with_duration`, `/v1/estimate_f0`, `/v1/process`).
    Never modifies COEIROINK's files, models, or processes.
  * Standard library ONLY (no numpy, no pyaudio, no third-party imports) so it
    runs on a fresh INSTALL.bat machine without extra packages.
  * Non-question sentences make ONE `/v1/synthesis` call and nothing else.
  * Any failure in the optional pitch-lift step returns the already-synthesised
    `/v1/synthesis` WAV unchanged. Speech is never silenced by prosody polish.
"""
from __future__ import annotations

import json
import math
import os
import sys
from urllib.request import Request, urlopen

DEFAULT_COEIROINK_URL = "http://127.0.0.1:50032"
DEFAULT_RISE_SEMITONES = 4.0
CLOSING_WRAPS = set(" \t\r\n\u3000。．、，．!！～~…‥」』）)】]\"\u201d\u2019")


def is_question_text(text: str) -> bool:
    """True when text ends on a question mark (ignoring closing quotes/brackets)."""
    if not text:
        return False
    t = text.rstrip("".join(CLOSING_WRAPS))
    return bool(t) and (t[-1] in "?？")


def strip_trailing_question_marks(text: str) -> str:
    return (text or "").rstrip("?？ \t\r\n\u3000")


def median(values):
    s = sorted(values)
    n = len(s)
    if n == 0:
        return 0.0
    mid = n // 2
    if n % 2:
        return float(s[mid])
    return (float(s[mid - 1]) + float(s[mid])) / 2.0


def shape_last_vowel_f0(orig_f0, mora_durations, rise_semitones=DEFAULT_RISE_SEMITONES, start_frac=0.15):
    """Smoothly raise the tail of the last vowel by `rise_semitones` (pure).

    Uses the last non-pau mora's vowel onset -> vowel-end range (mirrors the TS
    shapeLastVowelF0, verified on COEIROINK 2.13.0 via independent ACF pitch
    tracking: 6/6 phrases produce a rising question tail).
    """
    f0 = list(orig_f0 or [])
    if not f0 or not mora_durations:
        return f0

    last_mora = None
    for m in reversed(mora_durations):
        if m and m.get("mora") and m.get("mora") != "pau":
            last_mora = m
            break
    if not last_mora or not last_mora.get("wavRange"):
        return f0

    tail_range = (mora_durations[-1] or {}).get("wavRange") or {}
    end_ref_ms = tail_range.get("end") or last_mora["wavRange"].get("end") or 0
    if end_ref_ms <= 0:
        return f0
    scale_idx = len(f0) / float(end_ref_ms)

    v_range = None
    for p in last_mora.get("phonemePitches") or []:
        if p and p.get("phoneme") in ("a", "i", "u", "e", "o") and p.get("wavRange"):
            v_range = p["wavRange"]
            break
    if v_range is None or v_range.get("start") is None:
        return f0

    i0 = max(0, min(len(f0) - 1, int(round(float(v_range["start"]) * scale_idx))))
    raw_i1 = int(round(float(last_mora["wavRange"]["end"]) * scale_idx))
    i1 = min(len(f0) - 1, max(i0, raw_i1))
    if i1 <= i0:
        return f0

    voiced = [i for i in range(i0, i1 + 1) if f0[i] > 0]
    if not voiced:
        return f0
    i1 = voiced[-1]

    span = max(1, i1 - i0)
    r_start = i0 + int(span * start_frac)
    ref_vals = [f0[i] for i in range(i0, max(i0 + 1, r_start)) if f0[i] > 0]
    ref_f0 = median(ref_vals) if ref_vals else float(f0[i0])
    if ref_f0 <= 0:
        return f0

    try:
        semis = float(rise_semitones)
    except (TypeError, ValueError):
        semis = DEFAULT_RISE_SEMITONES
    target_end = ref_f0 * (2.0 ** (semis / 12.0))
    log_start = math.log(max(1.0, ref_f0))
    log_end = math.log(max(1.0, target_end))

    for i in range(max(i0, r_start - 10), min(i1, len(f0))):
        if f0[i] <= 0:
            continue
        u = max(0.0, (i - r_start) / max(1.0, float(i1 - r_start)))
        s = u * u * (3.0 - 2.0 * u)
        desired = math.exp(log_start + (log_end - log_start) * s)
        blend = max(0.0, min(1.0, (i - (r_start - 10)) / 20.0))
        f0[i] = (1.0 - blend) * f0[i] + blend * desired
    return f0


def _post_bytes(url: str, payload: dict, timeout: float) -> bytes:
    data = json.dumps(payload).encode("utf-8")
    req = Request(url, data=data, headers={"Content-Type": "application/json"}, method="POST")
    with urlopen(req, timeout=timeout) as resp:
        return resp.read()


def _post_json(url: str, payload: dict, timeout: float):
    return json.loads(_post_bytes(url, payload, timeout).decode("utf-8"))


def is_lift_enabled_from_env() -> bool:
    """Default ON. Set COEIROINK_INTERROGATIVE_LIFT=0/off/false to disable."""
    raw = os.environ.get("COEIROINK_INTERROGATIVE_LIFT", "1").strip().lower()
    return raw not in ("0", "off", "false", "no", "無効")


def synthesize_with_question_lift(
    base_url: str,
    payload: dict,
    timeout: float = 20.0,
    enabled: bool | None = None,
    rise_semitones: float = DEFAULT_RISE_SEMITONES,
    log_fn=None,
) -> bytes | None:
    """POST `/v1/synthesis`, then apply question-tail F0 lift if eligible.

    Returns WAV bytes on success, or None only when `/v1/synthesis` itself fails.
    """
    base = (base_url or DEFAULT_COEIROINK_URL).rstrip("/")
    try:
        stock_wav = _post_bytes(f"{base}/v1/synthesis", payload, timeout)
    except Exception as e:
        if log_fn:
            log_fn(f"coeiroink 合成失敗: {e}")
        return None

    if enabled is None:
        enabled = is_lift_enabled_from_env()
    text = payload.get("text", "")
    if not enabled or not is_question_text(text) or not stock_wav:
        return stock_wav

    try:
        clean = strip_trailing_question_marks(text)
        if not clean:
            return stock_wav

        stb, etb = 0.0, 0.1
        speed = payload.get("speedScale", 1.0)
        wd = _post_json(f"{base}/v1/predict_with_duration", {
            "speakerUuid": payload.get("speakerUuid"),
            "styleId": payload.get("styleId"),
            "text": clean,
            "speedScale": speed,
        }, timeout)
        wav_b64 = wd.get("wavBase64")
        mora_durs = wd.get("moraDurations")
        if not wav_b64 or not isinstance(mora_durs, list):
            return stock_wav

        ef0 = _post_json(f"{base}/v1/estimate_f0", {
            "wavBase64": wav_b64,
            "moraDurations": mora_durs,
            "startTrimBuffer": stb,
            "endTrimBuffer": etb,
        }, timeout)
        f0_list = ef0.get("f0")
        if not isinstance(f0_list, list):
            return stock_wav

        adj = shape_last_vowel_f0(f0_list, ef0.get("moraDurations") or mora_durs, rise_semitones)
        max_delta = max((abs((a or 0) - (b or 0)) for a, b in zip(adj, f0_list)), default=0.0)
        if max_delta < 1.0:
            return stock_wav

        proc_wav = _post_bytes(f"{base}/v1/process", {
            "wavBase64": wav_b64,
            "speedScale": 1.0,
            "volumeScale": payload.get("volumeScale", 1.0),
            "pitchScale": payload.get("pitchScale", 0.0),
            "intonationScale": payload.get("intonationScale", 1.0),
            "prePhonemeLength": payload.get("prePhonemeLength", 0.1),
            "postPhonemeLength": payload.get("postPhonemeLength", 0.1),
            "outputSamplingRate": payload.get("outputSamplingRate", 24000),
            "adjustedF0": adj,
            "processingAlgorithm": "world",
            "startTrimBuffer": stb,
            "endTrimBuffer": etb,
        }, timeout)
        if not proc_wav or len(proc_wav) < 44:
            return stock_wav
        return proc_wav
    except Exception as e:
        # Prosody polish must NEVER turn into silence. Always fall back to stock.
        print(f"   [Voice] coeiroink 疑問イントネーション補正をスキップ（標準音声で発声）: {e}", file=sys.stderr)
        return stock_wav
