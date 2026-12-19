# pitchshift.py -- give the Russian voice a pitch control it does not have.
#
# WHY THIS FILE EXISTS
# --------------------
# vosk-tts has no pitch parameter. Not "undocumented" -- absent. Synth.synth
# takes (text, oname, speaker_id, noise_level, speech_rate,
# duration_noise_level, scale), and inside synth_audio the only things handed
# to the ONNX graph are scales = [noise_level, 1.0/speech_rate,
# duration_noise_level]. `scale` is a plain output gain (audio = audio *
# scale). This is a classic VITS: there is no F0 input to set.
#
# So pitch has to come from outside the model. Resampling a waveform by a
# factor k multiplies every frequency in it by exactly k -- that is what
# resampling IS, not an approximation. It also divides the duration by k, and
# a control labelled Pitch that silently changes speed is a mislabelled
# control. So the duration is given back with WSOLA before the resample.
#
# ---------------------------------------------------------------------------
# A DESIGN I MEASURED AND THREW AWAY (2026-10-23)
#
# The first version gave the duration back the cheap way: ask the model for
# 1/k the speed (speech_rate, which it does have) and then resample by k.
# No overlap-add, no artefacts, five lines. It rested on one assumption --
# that speech_rate moves duration and leaves F0 alone.
#
# probe_06 said that assumption held. probe_06 was worthless: the model's
# noise_level=0.8 gives a 39.6% run-to-run spread in F0, so the test had no
# power and passed by having nothing to detect. Setting noise_level=0 made
# the model deterministic (verified: byte-identical on repeat) and the real
# number appeared:
#
#     speech_rate   F0 drift      duration law error
#     0.800          +5.85%        -1.33%
#     0.909          +3.07%        +0.00%
#     0.952          -0.62%        -1.32%
#     1.053          -0.23%        -0.00%
#     1.111          +1.89%        -1.24%
#     1.250          +6.84%        +0.00%
#
# F0 drift is U-shaped: departing from the natural rate in EITHER direction
# raises pitch. That is a VITS being asked for durations it was not trained
# on -- the expanded latent goes off-distribution and the decoder's pitch
# goes with it. End to end, asking for +7.79 semitones delivered +12.5
# (ratio 2.045 where 1.568 was requested, +30% error).
#
# So the rate trick is gone. WSOLA costs overlap-add artefacts, and buys:
# the model is called at the user's OWN speed, in distribution, with the
# prosody it would have produced anyway -- and the pitch ratio is exactly k
# rather than k times whatever the duration predictor felt about it.
# ---------------------------------------------------------------------------
#
# WHAT THIS CANNOT DO
# -------------------
# Resampling moves the FORMANTS with the pitch, so a large shift sounds like a
# different speaker rather than the same speaker speaking higher. VOICEVOX's
# pitchScale edits F0 inside a vocoder and leaves formants alone. Matching
# that would need a full analysis/resynthesis vocoder; the honest move is to
# say so rather than to pretend the two engines do the same thing. For the
# small shifts this control exists for, formant drift is part of what makes a
# voice read as "higher" rather than "thinner".
import math
import wave

import numpy as np

# ---------------------------------------------------------------------------
# What does the slider number MEAN?
#
# It is ONE control shared by four engines, so the meaning is not mine to
# invent -- it is already set by the engines that implement it. MEASURED on
# VOICEVOX 0.25.1 (probe_05: the engine's own per-mora log-F0 taken as ground
# truth, an F0 meter validated against it, then pairs of exactly known ratio),
# fitting ln(F0 ratio) against pitchScale over |p| <= 0.15:
#
#     zundamon          slope 3.36   (saturates near 560 Hz, not a clamp)
#     Kuroo Takehiro    slope 2.48
#     Aoyama Ryuusei    slope 2.75
#
# There is no single VOICEVOX law to copy: its own voices disagree by a factor
# of 1.35. 3.0 sits inside that spread, so the same slider position produces a
# comparable amount of pitch change whichever being you are listening to.
# A comparable amount is the whole requirement; an identical law is not on
# offer.
PITCH_LN_SLOPE = 3.0

# An octave either way. Past an octave a resample is not the same speaker any
# more, and the slider's own range (+-0.5) asks for +-4.5x, which no voice
# control wants. The clamp is reported, never silent.
K_MIN, K_MAX = 0.5, 2.0


def ratio_from_pitch_scale(pitch):
    """pitchScale -> the F0 multiplier k, plus what had to be done to honour it.

    Nothing here decides silently: every field is reported up to the HTTP
    headers and the log.
    """
    try:
        p = float(pitch or 0.0)
    except (TypeError, ValueError):
        p = 0.0
    if abs(p) < 1e-9:
        return {"requested_pitch": 0.0, "k": 1.0, "k_requested": 1.0,
                "clamped": False, "semitones": 0.0}
    k_req = math.exp(PITCH_LN_SLOPE * p)
    k = min(max(k_req, K_MIN), K_MAX)
    return {"requested_pitch": p, "k": round(k, 6), "k_requested": round(k_req, 6),
            "clamped": bool(abs(k - k_req) > 1e-9),
            "semitones": round(12.0 * math.log(k, 2.0), 3)}


# ---------------------------------------------------------------------------
# Resampling.
#
# Kaiser-windowed sinc, evaluated per output sample. Two things it must get
# right or it is a quiet distortion rather than a pitch change:
#
#   1. Anti-aliasing. Raising the pitch means producing FEWER samples for the
#      same material, so content above the new Nyquist has to go before it
#      folds back as noise. cutoff = min(1, 1/k) does that: for k > 1 the
#      sinc's own band limit becomes the lowpass.
#   2. DC gain. Each output sample's taps are normalised to sum to 1, so a
#      constant stays constant and loudness does not drift with k.
#
# Blocked, because the naive form builds an (output x taps) index matrix --
# 336 MB for a minute of speech. A VRChat session calls this once per
# sentence, for hours.
#
# POLYPHASE TABLE, and why (MEASURED, probe_09):
# The first version evaluated the sinc and the Kaiser window per output
# sample. That is ~2 million np.i0 and np.sinc calls per block, and it cost
# 2073-2144 ms of the 2577-2829 ms needed to shift 11.5 s of audio -- 80% of
# the work, on top of 2912 ms of synthesis. But the taps depend only on the
# FRACTIONAL part of the input position, so there are only ever PHASES
# distinct tap sets. Build them once per call (PHASES+1 rows, not one per
# sample) and the inner loop is a gather and a dot product.
# Phase quantisation is 1/(2*PHASES) of a sample = 0.0001 ms at 22 kHz.
#
# After: 84-90 ms for the same work, and probe_09's 26 exactness rows came
# back with IDENTICAL digits (ratio 1.34947, 1.56873, 2.00068 before and
# after) -- the table is numerically equivalent, not merely close. Shifting
# 11.5 s of audio now costs 510-851 ms total, of which the overlap-add is the
# expensive half. An optimisation whose exactness test was not re-run is a
# claim, not a measurement.
TAPS = 16
KAISER_BETA = 8.6
BLOCK = 65536
PHASES = 4096


def _sinc_table(cutoff, taps, beta, phases):
    """(phases+1, 2*taps) windowed-sinc taps, one row per fractional offset.

    Rows are normalised to sum to 1 so DC gain is exactly 1 -- done here,
    once, instead of per output sample.
    """
    off = np.arange(-taps + 1, taps + 1, dtype=np.float64)
    phi = (np.arange(phases + 1, dtype=np.float64) / phases)[:, None]
    frac = phi - off[None, :]
    h = cutoff * np.sinc(cutoff * frac)
    r = np.clip(np.abs(frac) / taps, 0.0, 1.0)
    h = h * (np.i0(beta * np.sqrt(np.maximum(0.0, 1.0 - r * r))) / np.i0(beta))
    s = h.sum(axis=1, keepdims=True)
    return np.divide(h, s, out=np.zeros_like(h), where=(np.abs(s) > 1e-12))


def resample_ratio(x, k, taps=TAPS, beta=KAISER_BETA, phases=PHASES, out_len=None):
    """Return x resampled so that every frequency is multiplied by exactly k.

    Length becomes round(len(x)/k), or exactly out_len when given. out_len
    exists because shift_pitch rounds twice -- round(n*k) samples out of the
    stretch, then round(L/k) out of the resample -- and the two roundings do
    not always cancel. MEASURED: one request in six came back one frame short
    (92415 vs 92416, 0.004%). Harmless, and still a duration this control
    promised not to change; asking for the length outright makes it exact by
    construction instead of by luck."""
    x = np.asarray(x, dtype=np.float64)
    n = len(x)
    if n == 0:
        return x.copy()
    if abs(k - 1.0) < 1e-12 and out_len is None:
        return x.copy()
    m_total = int(out_len) if out_len is not None else int(round(n / k))
    if m_total <= 0:
        return np.zeros(0, dtype=np.float64)

    tbl = _sinc_table(min(1.0, 1.0 / k), taps, beta, phases)
    # Zero-pad instead of renormalising the surviving taps at the edges: the
    # gather then never leaves the array and the table stays valid everywhere.
    pad = taps + 2
    # The trailing pad is sized from the LAST position actually read, so an
    # explicit out_len that reaches past the input reads zeros rather than
    # walking off the array.
    base_max = int(np.floor((m_total - 1) * k))
    trailing = max(pad + int(np.ceil(k)) + 1, base_max - n + taps + 2)
    xp = np.concatenate((np.zeros(pad), x, np.zeros(trailing)))
    gather = np.arange(0, 2 * taps, dtype=np.int64) + (pad - taps + 1)
    out = np.empty(m_total, dtype=np.float64)

    for start in range(0, m_total, BLOCK):
        stop = min(start + BLOCK, m_total)
        t = np.arange(start, stop, dtype=np.float64) * k
        base = np.floor(t).astype(np.int64)
        p = np.rint((t - base) * phases).astype(np.int64)
        idx = base[:, None] + gather[None, :]
        out[start:stop] = np.einsum("ij,ij->i", xp[idx], tbl[p])
    return out


# ---------------------------------------------------------------------------
# Time stretching (WSOLA).
#
# Overlap-add with a correlation search: each output frame is taken from near
# its nominal place in the input, but shifted by up to +-SEARCH_MS to the
# offset that best continues the waveform already written. Plain OLA without
# that search cuts across pitch periods and the result buzzes.
#
# The overlap-add is divided by the actual summed window rather than assuming
# the window tiles to unity, so the gain is correct even where frames are
# missing at the edges.
FRAME_MS = 30.0
SEARCH_MS = 10.0


def time_stretch(x, s, sr, frame_ms=FRAME_MS, search_ms=SEARCH_MS):
    """Return x made s times longer, leaving every frequency where it was."""
    x = np.asarray(x, dtype=np.float64)
    n = len(x)
    if n == 0 or abs(s - 1.0) < 1e-12:
        return x.copy()
    N = max(64, int(frame_ms * 1e-3 * sr))
    if n <= 2 * N:
        return x.copy()                       # too short to overlap-add safely
    Hs = N // 2
    Ha = Hs / float(s)
    D = max(1, int(search_ms * 1e-3 * sr))
    w = np.hanning(N)
    L = int(round(n * s))
    out = np.zeros(L + N, dtype=np.float64)
    norm = np.zeros(L + N, dtype=np.float64)

    windows = np.lib.stride_tricks.sliding_window_view(x, Hs)   # view, not a copy
    tail = None
    i = 0
    while i * Hs < L:
        a = int(round(i * Ha))
        a = max(0, min(a, n - N))
        if tail is not None:
            lo = max(0, a - D)
            hi = min(n - N, a + D)
            if hi > lo:
                seg = windows[lo:hi + 1]
                num = seg @ tail
                den = np.sqrt((seg * seg).sum(axis=1) * float(tail @ tail)) + 1e-12
                a = lo + int(np.argmax(num / den))
        o = i * Hs
        out[o:o + N] += w * x[a:a + N]
        norm[o:o + N] += w
        tail = x[a + Hs:a + 2 * Hs] if a + 2 * Hs <= n else None
        i += 1

    good = norm > 1e-6
    out[good] /= norm[good]
    return out[:L]


def shift_pitch(x, k, sr):
    """Pitch x by exactly k with the duration left alone.

    Stretch by k first (same pitch, k times longer), then resample by k
    (pitch x k, length back where it started). Done in that order so the
    correlation search runs on the model's own clean output.
    """
    if abs(k - 1.0) < 1e-12 or len(x) == 0:
        return np.asarray(x, dtype=np.float64).copy()
    n = len(x)
    return resample_ratio(time_stretch(x, k, sr), k, out_len=n)


def shift_wav_file(path, k):
    """Pitch a wav in place by k, keeping its samplerate, format and duration.

    Returns a dict of what happened, including any clipping. Overlap-add and
    sinc interpolation can both overshoot on transients; clipping that
    silently would be a distortion nobody logged, so the count comes back.
    """
    with wave.open(path, "rb") as w:
        nch, sw, sr, nframes = (w.getnchannels(), w.getsampwidth(),
                                w.getframerate(), w.getnframes())
        raw = w.readframes(nframes)
    if sw != 2:
        raise RuntimeError("pitch shift expects 16-bit PCM, got sampwidth=%d" % sw)

    a = np.frombuffer(raw, dtype="<i2").astype(np.float64) / 32768.0
    if nch > 1:
        a = a.reshape(-1, nch)
        chans = [shift_pitch(a[:, c], k, sr) for c in range(nch)]
        m = min(len(c) for c in chans)
        y = np.stack([c[:m] for c in chans], axis=1).reshape(-1)
    else:
        y = shift_pitch(a, k, sr)

    clipped = int((np.abs(y) >= 1.0).sum())
    y = np.clip(y, -1.0, 32767.0 / 32768.0)
    pcm = np.round(y * 32768.0).astype("<i2")

    with wave.open(path, "wb") as w:
        w.setnchannels(nch)
        w.setsampwidth(sw)
        w.setframerate(sr)
        w.writeframes(pcm.tobytes())

    return {"k": k, "samplerate": sr, "channels": nch,
            "frames_in": nframes, "frames_out": len(pcm) // nch,
            "duration_error_pct": (round(100.0 * ((len(pcm) // nch) - nframes) / nframes, 4)
                                   if nframes else None),
            "clipped_samples": clipped}
