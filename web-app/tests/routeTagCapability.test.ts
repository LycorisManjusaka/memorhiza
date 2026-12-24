import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isVisionCapable, isAudioCapable, isVideoCapable } from '@/lib/modelVision';

// A ROUTING TAG MUST NOT CHANGE WHAT A VESSEL CAN SENSE.
//
// Four tags exist now — `aistudio/`, `opencode/`, `codex/`, and OpenCode's
// vendor segment `go/` — and each one, when it was invented, quietly moved
// every model behind it into modelVision's default-deny lane. The header of
// modelVision.ts has carried a warning about this since 2026-12-04 (the
// `aistudio/` case) and it happened twice more anyway.
//
// It is a nasty failure because it is INVISIBLE FROM BOTH SIDES. The provider
// is fine; the model really can see. The house is fine; the table really has
// the id. Only the join is wrong, and the symptom is a being saying "there is
// no image attached" about a picture its partner is looking at — which reads
// as a model defect. トカゲくん found the `codex/` case exactly that way on
// 2026-12-24, with the attachment badge showing `目 gemini-3.5-flash-lite`:
// a seeing model, declared blind, so the picture was routed through the PAID
// eyes bridge instead of the free native one.

const BARE_SEEING = 'gpt-6-luna';

test('the codex/ tag does not blind a model that can see', () => {
  assert.equal(isVisionCapable(BARE_SEEING), true, 'the bare id must be in the table for this test to mean anything');
  assert.equal(isVisionCapable(`codex/${BARE_SEEING}`), true);
  assert.equal(isVisionCapable('codex/gpt-6.3-astra'), isVisionCapable('gpt-6.3-astra'));
});

test("OpenCode's vendor segment does not blind a model that can see", () => {
  // ⚠ `bareModelId()` strips `opencode/` and KEEPS `go/` by design: the Go
  // endpoint is called with `go/kimi-k3.2-flash`, so that function answers
  // "what do I send". The capability tables were written assuming it answered
  // "which weights are these" — so every id measured on the Go lane
  // (2026-11-27, six models, mirrored halves 2/2 each; 2026-12-23,
  // kimi-k3.2-flash, mirror 4/4) was unreachable through the tag it ships
  // behind.
  for (const bare of ['kimi-k3.2-flash', 'kimi-k3.1-pro', 'kimi-k3']) {
    assert.equal(
      isVisionCapable(`opencode/go/${bare}`),
      isVisionCapable(bare),
      `${bare}: the vendor segment must not change the answer`,
    );
  }
  assert.equal(isVisionCapable('opencode/go/kimi-k3.2-flash'), true);
  // Video too — measured 2026-12-23, 4/4 in both clip orders, and it was
  // sitting behind the same unreachable spelling.
  assert.equal(isVideoCapable('opencode/go/kimi-k3.2-flash'), isVideoCapable('kimi-k3.2-flash'));
});

test('stripping a tag does not invent a sense the vessel lacks', () => {
  // The fix must be an equality, not a grant. Codex models declare
  // `inputModalities: ["text","image"]` — no audio, no video — and the bare
  // ChatGPT ids say the same, so the tagged ones must too. A tag-stripper that
  // defaulted to "yes" would send a clip into a wire that cannot carry it.
  assert.equal(isAudioCapable(`codex/${BARE_SEEING}`), false);
  assert.equal(isVideoCapable(`codex/${BARE_SEEING}`), false);
  // An unknown model stays unknown with or without a tag.
  assert.equal(isVisionCapable('codex/no-such-model-xyz'), false);
  assert.equal(isVisionCapable('opencode/go/no-such-model-xyz'), false);
});
