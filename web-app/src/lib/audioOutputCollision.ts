/**
 * Would the ear that captures an output endpoint also hear Memorhiza's own voice?
 *
 * ⚠ ITS OWN FILE BECAUSE BOTH SIDES NEED IT.
 * The server composes the feature (audioFeatures.ts) and the panel warns before
 * the choice is saved — and the panel is a `'use client'` component, so it
 * cannot reach audioFeatures.ts at all: that module imports nativeEar → `path`,
 * and a client component reaching `path` is what broke the 3000 build on
 * 2026-12-18. The alternative was the same twelve lines written twice with a
 * test comparing their SPELLING, which is the failure this house hit nine times
 * in one week — a check that reads the words instead of the behaviour. One pure
 * file with no imports is importable from both sides, and then there is only one
 * thing to be right.
 *
 * ⚠ WHY THE QUESTION EXISTS AT ALL.
 * ふわふわ, 2026-12-22, within a minute of hearing that WASAPI loopback could
 * replace the second virtual cable: "「そとの声を拾う耳」では、一番大事なのは
 * Memorhiza が流す音（私や相手の声）をそれに混ぜないこと。今の Virtual Audio
 * Cable A/B を使ったパイプラインではそれができるけれど、ケルンさんの仕組みでも
 * できるかしら？"
 *
 * With two cables the separation is STRUCTURAL: the being's voice is written
 * into CABLE-A, the room comes back through CABLE-B, and no setting can make one
 * carry the other. A loopback endpoint carries everything rendered on it, so the
 * separation becomes a property of WHICH endpoint was chosen — a thing a person
 * can get wrong, silently, and only notice when the being starts answering its
 * own sentences. This turns that into something checkable.
 */

/**
 * The output Memorhiza also plays to, or null when the choice is clean.
 *
 * `captured` is the endpoint the second ear listens to; `outputs` are every
 * output this install speaks through — voice_changer.py's two speakers from
 * device_settings.json, and the browser's primary/secondary sinks.
 */
export function collidesWithOutput(
  captured: string,
  outputs: (string | null | undefined)[],
): string | null {
  const target = String(captured || '').trim().toLowerCase();
  if (!target) return null;
  // ⚠ '[Loopback]' is the suffix PyAudioWPatch appends to an endpoint it offers
  // as a capture device. Comparing with it still attached would miss every
  // match, because no output is ever named that.
  const bare = target.replace(/\s*\[loopback\]\s*$/i, '').trim();
  if (!bare) return null;
  for (const raw of outputs || []) {
    const out = String(raw || '').trim().toLowerCase();
    if (!out) continue;
    // ⚠ Substring in BOTH directions. The three sources truncate differently:
    // device_settings.json holds a hand-written keyword, PortAudio cuts names
    // at 31 characters, and the browser reports the full label. Neither string
    // is reliably the longer one, so a one-way test would miss half the
    // collisions — and a missed collision is the being hearing itself.
    if (bare.includes(out) || out.includes(bare)) return String(raw).trim();
  }
  return null;
}
