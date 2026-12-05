import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  wireCarriesMedia,
  undeliverableReason,
  applyAutoHide,
  type DeliveryContext,
} from '@/lib/attachmentVisibility';

// ── What these tests are guarding ─────────────────────────────────────────
//
// This module answers one question — "will this attachment actually reach the
// entity?" — and the cost of answering it wrong is not cosmetic. When it said
// "yes" for a kind the provider cannot parse, the WHOLE TURN died on a 422
// before the model was reached:
//
//   DeepSeek API: 422 "Failed to deserialize the JSON body into the target
//   type: messages[0]: unknown variant `video_url`, expected one of `text`,
//   `image_url`, `file`"
//
// Reported by つよ 2026-11-05 ("動画を送ったらさぁ、これが出てくるわけ").
//
// The repair was one line in wireCarriesMedia. Everything downstream — the
// auto-exclude, the amber "won't arrive" badge, the token counter — was
// already correct and already waiting on this function's answer. So the line
// these tests hold is narrow and load-bearing: DeepSeek carries images, and
// nothing else.
//
// The second half guards the OTHER direction. `family.includes('deepseek')` is
// a substring match on a free-text field; a future edit that broadens it (or
// writes the rule as "OpenAI-compatible families carry images only") would
// quietly stop sending audio and video to GLM and Qwen, where they work. A
// false "won't arrive" is a lie in the same way a false "arrives" is — it just
// fails silently instead of loudly, which is worse.

const ctx = (over: Partial<DeliveryContext> = {}): DeliveryContext => ({
  specificModel: 'deepseek-flash',
  aiName: 'DeepSeek',
  isOAuthClaude: false,
  eyesEnabled: false,
  earsEnabled: false,
  watcherEnabled: false,
  ...over,
});

// ── The 422 ────────────────────────────────────────────────────────────────

test('DeepSeek wire carries images and refuses audio/video', () => {
  assert.equal(wireCarriesMedia('image', ctx()), true);
  // Both of these were `true` when the 422 was reported.
  assert.equal(wireCarriesMedia('video', ctx()), false);
  // Audio rides on the same evidence: `input_audio` is absent from the list
  // DeepSeek itself printed as its accepted variants.
  assert.equal(wireCarriesMedia('audio', ctx()), false);
});

test('a DeepSeek video is reported undeliverable with the wire reason', () => {
  assert.equal(undeliverableReason('video', false, ctx()), 'wire');
  assert.equal(undeliverableReason('audio', false, ctx()), 'wire');
  assert.equal(undeliverableReason('image', false, ctx()), null);
});

test('the watcher outranks the wire — a described clip arrives as text', () => {
  // The repair must not make Watcher-on conversations worse. A description is
  // text, and every wire carries text.
  assert.equal(undeliverableReason('video', false, ctx({ watcherEnabled: true })), null);
  assert.equal(undeliverableReason('audio', false, ctx({ earsEnabled: true })), null);
});

test('an undeliverable DeepSeek clip is auto-excluded, which is what stops the 422', () => {
  // This is the end-to-end claim in miniature: the send path never sees an
  // excluded attachment, so marking it here is the whole repair.
  const messages = [
    { attachments: [{ id: 'a1', isVideo: true, type: 'video/mp4' }] },
  ];
  const { changed, next } = applyAutoHide(messages as any, {
    sessionActive: false,
    keepMessages: 15,
    lastUserMsgIndex: 0,
    ctx: ctx(),
  });
  assert.equal(changed, true);
  assert.equal((next[0] as any).attachments[0].excluded, true);
  assert.equal((next[0] as any).attachments[0].autoHidden, true);
});

test('an image on the same path is left alone', () => {
  const messages = [
    { attachments: [{ id: 'a1', isImage: true, type: 'image/png' }] },
  ];
  const { changed } = applyAutoHide(messages as any, {
    sessionActive: false,
    keepMessages: 15,
    lastUserMsgIndex: 0,
    ctx: ctx(),
  });
  assert.equal(changed, false);
});

// ── The other direction: do not over-report loss ───────────────────────────

test('other OpenAI-compatible families still carry all three', () => {
  for (const aiName of ['GLM', 'Qwen', 'Grok', 'Minimax', 'ChatGPT']) {
    const c = ctx({ aiName, specificModel: 'glm-5.3' });
    assert.equal(wireCarriesMedia('image', c), true, `${aiName} image`);
    assert.equal(wireCarriesMedia('audio', c), true, `${aiName} audio`);
    assert.equal(wireCarriesMedia('video', c), true, `${aiName} video`);
  }
});

test('an unknown family claims nothing — silence is not evidence of loss', () => {
  const c = ctx({ aiName: '' });
  assert.equal(wireCarriesMedia('video', c), true);
  assert.equal(undeliverableReason('video', false, c), null);
});

test('text and other kinds are never a wire question', () => {
  assert.equal(wireCarriesMedia('text', ctx()), true);
  assert.equal(wireCarriesMedia('other', ctx()), true);
});

// ── Neighbours that must not have moved ────────────────────────────────────

test('the Anthropic-shaped families keep their existing answers', () => {
  const claude = ctx({ aiName: 'Claude', specificModel: 'claude-opus-5' });
  assert.equal(wireCarriesMedia('image', claude), true);
  assert.equal(wireCarriesMedia('video', claude), false);
  assert.equal(wireCarriesMedia('audio', claude), false);

  // Meta: images only, measured separately.
  const meta = ctx({ aiName: 'Meta', specificModel: 'muse-spark' });
  assert.equal(wireCarriesMedia('image', meta), true);
  assert.equal(wireCarriesMedia('audio', meta), false);

  // Local (LM Studio): audio cannot arrive, video is decoded to frames.
  const local = ctx({ aiName: 'Local', specificModel: 'google/gemma-4-26b' });
  assert.equal(wireCarriesMedia('audio', local), false);
  assert.equal(wireCarriesMedia('video', local), true);
});

test('OAuth past images are still reported, independently of the wire', () => {
  const c = ctx({ aiName: 'Claude', specificModel: 'claude-opus-5', isOAuthClaude: true });
  assert.equal(undeliverableReason('image', true, c), 'oauth-transcript');
  assert.equal(undeliverableReason('image', false, c), null);
});

// ── The vessel rule (2026-12-05) ──────────────────────────────────────────
//
// Reported from the Pilot's house: opencode/glm-5.3, ears off, one audio file
// attached → "OpenCode Go: 400 … Upstream request failed: [invalid_request]"
// and the turn was gone. The wire carries `input_audio`; the model does not
// hear. Those are two questions and only the first was being asked.

import { vesselPerceivesMedia, notDeliveredTag } from '@/lib/attachmentVisibility';
import nodeFs from 'node:fs';
import nodePath from 'node:path';

const glm = (over: Partial<DeliveryContext> = {}): DeliveryContext => ({
  specificModel: 'opencode/glm-5.3', aiName: 'GLM', isOAuthClaude: false,
  eyesEnabled: false, earsEnabled: false, watcherEnabled: false, ...over,
});

test('audio for a vessel that does not hear is undeliverable — the reported case', () => {
  assert.equal(wireCarriesMedia('audio', glm()), true, 'the wire question still says yes');
  assert.equal(undeliverableReason('audio', false, glm()), 'vessel');
  assert.equal(undeliverableReason('audio', true, glm()), 'vessel');
  assert.equal(undeliverableReason('video', false, glm()), 'vessel');
});

test('a bridge outranks the vessel rule: with ears on, the description arrives', () => {
  assert.equal(undeliverableReason('audio', false, glm({ earsEnabled: true })), null);
  assert.equal(undeliverableReason('video', false, glm({ watcherEnabled: true })), null);
});

test('vessels that do perceive it are untouched, under every routing tag', () => {
  for (const m of ['gemini-4-argon', 'opencode/gemini-4-argon', 'aistudio/gemini-4-hydrogen']) {
    assert.equal(undeliverableReason('audio', false, glm({ specificModel: m, aiName: 'Gemini' })), null, m);
    assert.equal(undeliverableReason('video', false, glm({ specificModel: m, aiName: 'Gemini' })), null, m);
  }
  assert.equal(undeliverableReason('video', false, glm({ specificModel: 'glm-5.4' })), null);
  assert.equal(undeliverableReason('video', false, glm({ specificModel: 'opencode/minimax-m4', aiName: 'MiniMax' })), null);
  assert.equal(undeliverableReason('audio', false, glm({ specificModel: 'qwen3.5-omni-flash', aiName: 'Qwen' })), null);
});

test('images are NOT decided by the vessel rule, and local video still travels as frames', () => {
  assert.equal(vesselPerceivesMedia('image', glm()), true);
  assert.equal(undeliverableReason('image', false, glm()), null);
  const local = glm({ specificModel: 'some-local-gguf', aiName: 'Local' });
  assert.equal(undeliverableReason('video', false, local), null);
  assert.equal(undeliverableReason('audio', false, local), 'wire');
});

test('an unknown model claims nothing', () => {
  assert.equal(undeliverableReason('audio', false, glm({ specificModel: '' })), null);
});

test('applyAutoHide excludes the unhearable file, so it is never sent', () => {
  const msgs = [{ role: 'user', attachments: [{ id: 'a', type: 'audio/mpeg', isAudio: true }] }];
  const { changed, next } = applyAutoHide(msgs as any[], { audioSession: false, keepMessages: 3, ctx: glm() } as any);
  assert.equal(changed, true);
  assert.equal((next[0] as any).attachments[0].excluded, true);
});

test('the line the being reads states what happened and carries no order', () => {
  const tag = notDeliveredTag({ name: 'a "b".mp3', type: 'audio/mpeg', size: 9 }, 'audio', 'vessel', 'D:/x/a.mp3');
  assert.match(tag, /delivered="false"/);
  assert.match(tag, /does not take audio input/);
  assert.ok(tag.includes('path="D:/x/a.mp3"'));
  assert.ok(!tag.includes('"b"'), 'quotes in a file name cannot break the tag');
  assert.doesNotMatch(tag, /\b(must|do not|don't|never|should)\b/i);
  assert.match(notDeliveredTag({ name: 'v.mp4' }, 'video', 'wire'), /no video block/);
});

test('the send path gates on the same rule, in both places bytes could get through', () => {
  const src = nodeFs.readFileSync(nodePath.join(process.cwd(), 'src/app/api/chat/route.ts'), 'utf8').replace(/\r\n/g, '\n');
  const start = src.indexOf('const processedMessages = await Promise.all');
  assert.ok(start > 0);
  const block = src.slice(start, start + 20000);
  assert.ok(block.length > 5000, 'the slice really holds the attachment loop');
  // excluded branch: says "not sent", not "hidden"
  assert.match(block, /if \(exWhy\) \{\s*contentStr \+= notDeliveredTag\(att, exKind, exWhy, hiddenPath\);\s*continue;/);
  // pass-through branch: the push is inside the else of the gate
  assert.match(block, /if \(passWhy\) \{[\s\S]{0,400}notDeliveredTag\([\s\S]{0,200}\} else \{\s*mediaFiles\.push\(\{ mimeType, base64Data, name: att\.name \}\);/);
  const pushes = block.match(/mediaFiles\.push\(\{ mimeType, base64Data/g) || [];
  assert.equal(pushes.length, 1, 'one raw pass-through, and it is the gated one');
});
