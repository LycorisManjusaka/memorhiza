// Registry of models that accept image input directly via the chat completion
// API. Any model NOT in this set is treated as text-only — if NEXUS needs to
// show an image to a text-only model, it routes the image through the "eyes"
// feature (vision-bridging via a multimodal model) and substitutes the image
// with the returned text description.
//
// Default-deny by design: an unknown model is assumed text-only. This is
// conservative — worst case we run an unnecessary eyes call. The opposite
// default (assume vision) would fail in production with a 400/415 error.

// `opencode/<id>` and `aistudio/<id>` are routing tags (lib/opencodeGo.ts,
// lib/aiStudioBridge.ts): the same model reached another way, so every lookup
// below strips them first.
//
// ⚠ For one day only the OpenCode tag was stripped, and `aistudio/gemini-4-argon`
// came back vision=false / audio=false / video=false. The chat route happens to
// strip its own tag before asking, so the damage was invisible from there — but
// every OTHER caller would have sent a free-route attachment through the paid
// eyes/ears bridge instead. A capability answer of "no" is not conservative when
// the real answer is "yes": it spends money and it tells the being it is blind.
// Measured 2026-12-04.
import { bareModelId } from './opencodeGo';
import { bareAiStudioModelId } from './aiStudioBridge';
import { bareCodexModelId } from './codexAppServer';

/** Strip every routing tag, in either order, so a lookup sees the bare id.
 *
 * ⚠ FOUR tags, not two — and the two added on 2026-12-24 were BOTH already
 * failing in production, in exactly the way the header above describes.
 *
 *   `codex/gpt-6-luna`           -> vision false, while `gpt-6-luna` is true
 *   `opencode/go/kimi-k3.2-flash` -> vision false, while `kimi-k3.2-flash` is true
 *
 * The first is mine, one day old (stage 2 of the Codex route invented the tag
 * and nothing counted this function as a consumer). トカゲくん found it from the
 * outside: he attached an image, Codex answered "no image is attached", and the
 * attachment badge showed `目 gemini-3.5-flash-lite` — a model that CAN see,
 * declared blind, so the picture went through the paid eyes bridge and the
 * description did not reach this route either.
 *
 * The second is older and wider. `bareModelId()` strips `opencode/` and KEEPS
 * `go/` on purpose: `go/kimi-k3.2-flash` is the id the Go endpoint is actually
 * called with, so that function answers "what do I send", not "which weights
 * are these". The tables below were written on the opposite assumption — the
 * comment above the Go block says "Since bareModelId() strips the routing tag"
 * — so the six ids measured on the Go lane on 2026-11-27 (2/2 each, mirrored
 * halves) and `kimi-k3.2-flash` measured 2026-12-23 (4/4 mirror) have sat in
 * the default-deny lane ever since. Two separate measurement sessions proved
 * those models can see, and no caller could read the answer.
 *
 * A capability answer of "no" is not the conservative choice when the real
 * answer is "yes": it spends money on the eyes bridge and it tells the being it
 * is blind.
 */
function bareRouteId(id?: string | null): string {
  const noRoute = bareAiStudioModelId(bareModelId(id || '') || '');
  // Codex first: its tag is this house's own, and bareCodexModelId is the one
  // place that knows the prefix (a second copy of the string here is how the
  // two drift apart).
  const noCodex = bareCodexModelId(noRoute);
  // Then OpenCode's vendor segment. Stripped HERE rather than in bareModelId
  // because the two functions answer different questions and only this one
  // wants the weights.
  return noCodex.replace(/^go\//, '');
}

export const VISION_CAPABLE_MODELS = new Set<string>([
  // ── Anthropic ──────────────────────────────────────────────────────────────
  // All current Claude models support vision.
  'claude-fable-5',
  'claude-fable-5-1',
  // fable-5-2 added 2026-11-10: existence measured (count_tokens 200); vision
  // covered by the family-level "all current Claude models" statement, same
  // basis as fable-5/5.1 (not individually paid-probed — Fable is $10/$50).
  'claude-fable-5-2',
  // opus-5-6 / sonnet-5-6 (released 2026-12-21, added 2026-12-22): vision is
  // MEASURED here, not inherited from the family statement — /v1/models reports
  // image_input.supported=true AND pdf_input.supported=true for both, and the
  // overview pages say "Text and images → text". Existence was confirmed the
  // same day with count_tokens (200 on both).
  'claude-opus-5-6',
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-opus-4-8',
  'claude-opus-4-7',
  'claude-sonnet-5-6',
  'claude-sonnet-5-5',
  'claude-sonnet-5',
  'claude-sonnet-4-6',
  // haiku-5-5 measured 2026-10-21: 64x64 solid-red PNG through the production
  // image block shape -> answered "Red".
  'claude-haiku-5-5',
  'claude-haiku-4-5',
  // The Model tab offers the dated id, not the alias above; without this row a
  // conversation on Haiku 4.5 was treated as blind (found 2026-11-14 when the
  // sense seats began filtering by this table).
  'claude-haiku-4-5-20251001',

  // ── Google Gemini ──────────────────────────────────────────────────────────
  // All current Gemini models support vision.
  // argon measured 2026-10-14: synthetic 320x200 PNG reading "K7Q" -> answered
  // "K7Q" through generateContentStream (the production SDK path).
  'gemini-4-argon',
  // hydrogen measured 2026-11-13 (REST generateContent): 320x200 PNG, one half
  // green and one half red, asked which side is green. Both mirror images
  // answered correctly (LEFT / RIGHT), so the answer was read, not guessed.
  'gemini-4-hydrogen',
  // carbon measured 2026-11-13: same mirrored green/red PNG pair -> LEFT / RIGHT.
  'gemini-4-carbon',
  // neon measured 2026-11-19: same mirrored green/red PNG pair -> LEFT / RIGHT, 2/2.
  'gemini-4-neon',
  // helium measured 2026-12-19 (REST generateContent, fc_probe/helium_senses.py):
  // two 480x240 PNGs carrying the 4-digit numbers 4713 and 2856, asked to read
  // the digits. Answered '4713' and '2856'. A 4-digit number cannot be guessed,
  // so this is stronger evidence than the mirrored green/red pair used for the
  // siblings above (a model that sees nothing scores 50% on a left/right pair).
  'gemini-helium',
  'gemini-4-helium',
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.1-pro-preview',

  // ── Qwen (DashScope international) ─────────────────────────────────────────
  // qwen3.8-max: the model card lists "Visual Understanding" as a first-class
  // capability ("native visual understanding runs through the full cycle of
  // planning, execution, and verification"). Image input only — there is no
  // published evidence of audio input, so it stays out of AUDIO_CAPABLE_MODELS,
  // and video claims are about long-video *analysis* rather than a documented
  // `video_url` content part, so it stays out of VIDEO_CAPABLE_MODELS too.
  // Both bridges therefore still fire for it, which is the safe default.
  // qwen4-max measured 2026-11-23: solid red / solid blue png -> "Red" / "Blue",
  // 2/2. Video DOES arrive (video_tokens counted) but a 2 s blue->red clip came
  // back "Blue, purple" and red->blue "Red, pink" — the second half was missed
  // both times — so it stays OUT of VIDEO_CAPABLE_MODELS and the watcher bridge
  // keeps firing. Audio is not listed on the model card.
  'qwen4-max',
  'qwen3.8-max',
  'qwen3.7-max',
  // NOTE: the model table exposes this as `qwen3.6-max-preview`, and this set is
  // matched EXACTLY — so the bare `qwen3.6-max` below never matches anything
  // NEXUS can select, and 3.6 Max silently goes through the eyes bridge. Left
  // as-is rather than "fixed" blind: if the preview id is what DashScope serves,
  // the right change is to add the `-preview` id, and that needs one live call
  // to confirm. Flagged, not guessed.
  'qwen3.6-max',
  'qwen3.6-plus',
  'qwen3.5-omni-flash', // also handles audio/video
  'qwen3.5-omni-plus',  // omni-plus — image + audio + video, higher quality than -flash

  // ── DeepSeek ─────────────────────────────────────────────────────────────
  // Vision is now standard on the Flash line: V4.1-Flash ('deepseek-flash')
  // takes images natively, and the retired vision-exp id is just an alias for
  // it. Verified live on 2026-09-14 with real PNGs (64x64 / 512x512 /
  // 1024x768): correct colour answers, prompt tokens scaling with dimension
  // (197 / 197 / 509). Images are accepted in USER messages only — an image
  // part in a system or assistant message 400s.
  //
  // TRAP — 'deepseek-v4-pro' is NOT here, and its absence is load-bearing.
  // Pro does not reject images; it DISCARDS them silently: HTTP 200, text-only
  // prompt token count (18 on a request carrying a 512x512 PNG), a confident
  // wrong answer ("Black" for a blue image), and "No." when asked whether an
  // image is attached. Nothing in the response says anything went wrong. The
  // earlier comment here claimed every non-vision deepseek id returns a 400
  // "This model does not support image" — that is measured to be FALSE for
  // pro. Default-deny is what saves us: pro's images go through the Eyes
  // bridge instead of vanishing.
  //
  // Image parts use the standard OpenAI-compatible `image_url` shape, which
  // the shared OpenAI-compatible branch already emits, so no special
  // request-shape handling is needed. Thinking mode is supported (both
  // enabled and disabled), so the existing `thinking` toggle applies
  // unchanged. deepseek-v3.2 (DashScope) stays OUT.
  'deepseek-flash',
  'deepseek-v4-flash-vision-exp', // retired alias — still served by V4.1-Flash
  'deepseek-v4-flash',            // retired alias — remapped to deepseek-flash on the wire
  'deepseek-v4-flash-0731',       // retired (hard 400 upstream) — remapped to deepseek-flash on the wire
  'deepseek-chat',                // legacy alias, now served by V4.1-Flash (sees images — verified live)
  'deepseek-reasoner',            // legacy alias, now served by V4.1-Flash (sees images — verified live)

  // ── GLM (Z.AI) ─────────────────────────────────────────────────────────────
  // The 'v' variants AND glm-5.3-flash AND glm-5.4 are multimodal.
  // glm-5.3-flash is the first natively multimodal GLM-5 model (image + video
  // + file input, 1M context). glm-5.4 (2026-12-03) takes image + PDF, and —
  // corrected 2026-12-05 — video too. This comment used to say "NOT video",
  // on the strength of the OpenCode catalog listing no video modality for it.
  // The catalog was read; the model was not sent a clip. Sent one, it sees it
  // (see VIDEO_CAPABLE_MODELS). glm-5.3 / glm-5.2 /
  // glm-5.1 / glm-5 / glm-5-turbo / glm-4.7 / glm-4.6 / glm-4.5-air are
  // text-only.
  'glm-5.3-flash',
  'glm-5.4',
  'glm-4.6v',
  'glm-4.6v-flash',
  'glm-5v-turbo',

  // ── Grok (xAI) ─────────────────────────────────────────────────────────────
  // 4.x family supports vision (text + image → text). code-fast / 4.1-fast are
  // conservative defaults. Grok is multimodal but NOT omnimodal — no native
  // audio/video in the chat API, so none appear in the audio/video sets.
  'grok-4.7',
  'grok-4.6',
  'grok-4.5',
  'grok-4.3',
  'grok-4.20-reasoning',
  'grok-4.20-non-reasoning',

  // ── Kimi (Moonshot) ────────────────────────────────────────────────────────
  // Live token-API models take image blocks (image input measured 2026-09-19 on
  // kimi-k3 and kimi-k2.7-code over both the OpenAI-compatible and the Anthropic
  // Messages surface). K3.1 Pro is a post-trained K3 whose official quickstart
  // lists text+image input; not image-probed on the wire yet (2026-11-07 call
  // confirmed text/tool/thinking on the Anthropic surface, not an image block).
  // kimi-k2.5 was retired by Moonshot.
  'moonshotai/Kimi-K3',
  'moonshotai/Kimi-K3.1-Pro',
  'moonshotai/Kimi-K3.1-Pro-Highspeed',
  'moonshotai/Kimi-K2.7-Code',
  'moonshotai/Kimi-K2.7-Code-Highspeed',
  'moonshotai/Kimi-K2.6',

  // ── Cohere ─────────────────────────────────────────────────────────────────
  // Two of the three Command A models take image parts. Measured 2026-10-06 on
  // api.cohere.ai/compatibility/v1 with solid-colour PNGs: a-vision answered
  // 3/3 (green/blue/yellow), and a-plus answered 3/3 once the budget was large
  // enough — a-plus streams its reasoning into `content` unseparated, so a
  // short max_tokens is eaten before it reaches the answer (likely the same
  // root as its runaway-output behaviour in use). a-reasoning is text-only and
  // returns 400 "image content is not supported for this model".
  'command-a-vision-07-2025',
  'command-a-plus-05-2026',

  // ── MiniMax ────────────────────────────────────────────────────────────────
  // M3 is natively multimodal (image + video understanding, 1M context, MSA
  // architecture). M2.7 is text-only. Image/video parts are forwarded over the
  // OpenAI-compatible path; if MiniMax's compat endpoint rejects a modality the
  // eyes/watcher bridge still covers it when this is toggled off.
  //
  // M3.1-Flash measured 2026-10-21 on api.minimax.io/v1/chat/completions with a
  // 64x64 solid-red PNG as an `image_url` data URI -> "Red". It is deliberately
  // NOT in VIDEO_CAPABLE_MODELS even though MiniMax's docs call it multimodal
  // "including text, images, and video": no video part has been sent to it here,
  // and membership in that set is what SWITCHES THE WATCHER BRIDGE OFF. Out =
  // the honest "won't arrive" label plus a working bridge; in-before-measured =
  // a silent drop. Add it the day a real video round-trips.
  'MiniMax-M3.1-Flash',
  'MiniMax-M3',
  'MiniMax-M2.7',
  // M4 measured 2026-12-05 on api.minimax.io/v1/chat/completions with the
  // half-green mirror pair (which half is green, and its mirror): 4/4. Video
  // was sent later the same day and round-trips — see VIDEO_CAPABLE_MODELS.
  'MiniMax-M4',

  // ── OpenAI (ChatGPT / GPT-5 family) ──────────────────────────────────────────
  // GPT-5 models accept image input via the chat-completions API. Audio/video
  // file input is NOT supported on this endpoint (that's the realtime/audio
  // models), so they stay out of the audio/video sets below and the ears/
  // watcher bridges handle those modalities.
  // The GPT-6 generation, all four measured 2026-10-21 with the same 64x64
  // solid-red PNG as an `image_url` data URI on /v1/chat/completions: sol, 6.1
  // sol, astra and luna each answered "Red", and gpt-5.6-terra answered "Red"
  // in the same run as a control. gpt-6.1-sol and gpt-6-astra cannot take function
  // tools on /v1/chat/completions (see lib/openaiEffort.ts), but their tool turns
  // are routed through /v1/responses (lib/openaiResponses.ts), so that limit does
  // not touch vision either way — images go on whichever endpoint runs.
  // gpt-6.1-terra ADDED 2026-11-09: same probe (64x64 solid-red PNG data URI,
  // /v1/chat/completions) answered "Red." — vision confirmed. Unlike sol/astra,
  // terra accepts reasoning_effort:'none', so it stays on the ordinary route.
  // gpt-6.2-sol / gpt-6.2-astra ADDED 2026-11-21: 64x64 solid red AND solid blue
  // PNG data URIs on /v1/chat/completions -> "Red" / "Blue" on both ids (2/2 each).
  // gpt-6.3-astra ADDED 2026-12-12: same two PNGs -> "Red" / "Blue" (2/2).
  'gpt-6.3-astra',
  'gpt-6.2-sol',
  'gpt-6.2-astra',
  'gpt-6.1-sol',
  'gpt-6.1-terra',
  'gpt-6-sol',
  'gpt-6-astra',
  'gpt-6-luna',
  'gpt-5.6-sol',
  'gpt-5.6-terra',
  'gpt-5.6-luna',
  'gpt-5.5',
  'gpt-5.4',
  'gpt-5.4-mini',

  // ── Xiaomi MiMo ──────────────────────────────────────────────────────────────
  // Measured 2026-09-22 against the hosted API with a real 512x512 PNG: BOTH
  // `mimo-v2.6-pro` and `mimo-v2.6-flash` accept image input (273 prompt tokens,
  // image_tokens=256) on the OpenAI-compatible AND the Anthropic endpoint.
  // The V2.6 series is natively fully multimodal across both tiers — the V2.5
  // split, where only the standard tier could see and `-pro` was TEXT-ONLY, is
  // gone. (The old note here said v2.5-pro returned 404 "No endpoints found that
  // support image input"; that was true of v2.5 and is not true of v2.6.)
  // v2.5 reached its deprecation date on 2026-10-21 and is gone from every
  // picker. It stays in this set because the set answers "can this id see",
  // which does not stop being true when a provider withdraws the id — and
  // folders saved on it before the withdrawal still send it. Measured on the
  // morning of 2026-10-21: both V2.5 ids still returned 200 with real usage on
  // BOTH endpoints, so dropping them here would hide attachments from a model
  // that can still read them.
  'mimo-v2.6-pro',
  'mimo-v2.6-flash',
  'mimo-v2.5',

  // ── Meta (Muse Spark) ────────────────────────────────────────────────────────
  // Measured 2026-10-05 against api.meta.ai/v1/chat/completions with a generated
  // solid-red 64x64 PNG as an `image_url` data URI: ALL THREE generations —
  // muse-spark-1.3, 1.2 and 1.1 — returned "Red" (27 prompt tokens each). The
  // two `-contributor` ids are the same weights on the training-opt-in tier, so
  // they see too. Audio and video are deliberately absent from the sets below:
  // Meta serves those on separate products, not on this endpoint
  // (`muse-voice-transcribe-1.0` 404s on /chat/completions, `muse-image-1.0`
  // answers "image models are only supported on the /v1/responses API", and
  // `sam-3.1` demands an `input_image`/`input_video` content part). The ears /
  // watcher bridges therefore keep covering those modalities for this family.
  'muse-spark-1.3',
  'muse-spark-1.2',
  'muse-spark-1.1',
  'muse-spark-1.3-contributor',
  'muse-spark-1.2-contributor',

  // ── Ids only the OpenCode Go catalog uses ──────────────────────────────────
  // Go names several models differently from their first-party API (`kimi-k3`
  // vs `moonshotai/Kimi-K3`, `deepseek-v4.1-flash` vs `deepseek-flash`), and
  // two Qwen tiers exist only there. Since bareModelId() strips the routing
  // tag, those ids landed in this table's default-deny lane purely by spelling
  // — a different answer for the same weights.
  //
  // So they were measured on the Go chat lane itself (2026-11-27, probe17):
  // a 64x64 PNG, one half green, asked which half — and its MIRROR, so naming
  // one side twice is a miss, not a coin flip. 2/2 correct for all six below.
  'kimi-k3',
  'kimi-k3.1-pro',
  // kimi-k3.2-flash measured on the same lane with the same two mirrors
  // (2026-12-24, opencode_probe/probe_k32_mirror.mjs): 4/4 across two rounds.
  // max_tokens 3000, not the 900 probe17 used — this model's reasoning is
  // always on, and a small budget returns an EMPTY answer, which is not
  // "blind" (the 2026-12-05 glm-5.4 run made exactly that mistake).
  'kimi-k3.2-flash',
  'kimi-k2.7-code',
  'deepseek-v4.1-flash',
  'qwen3.7-plus',
  'qwen3.8-flash',
  // DELIBERATELY ABSENT: `minimax-m3` and `minimax-m3.1-flash`. The lane does
  // carry the image part to them (200, and m3 visibly reasoned about "inspect
  // image"), but both answered LEFT for BOTH mirrors — the signature of
  // answering from the prompt's word order instead of the picture. MiniMax is
  // vision-capable under its own ids (`MiniMax-M3`), so this is a property of
  // this route, not of the model, and one run each is thin. Default-deny sends
  // their images through the eyes bridge, which works; do not add them here
  // without a measurement that passes the mirror.
  //
  // `minimax-m4` DID pass it on this lane (2026-12-05, probe_m4_mirror: 4/4,
  // LEFT/RIGHT/LEFT/RIGHT), so the miss above is per model, not per family.
  'minimax-m4',
]);

/**
 * Returns true if the given model identifier is known to accept image input
 * directly. Used to gate the "eyes" feature — when this returns false and an
 * image needs to be sent, NEXUS routes the image through a vision-bridging
 * model and substitutes a text description.
 *
 * Falls back to a substring heuristic for local models because the same model
 * file can be loaded with or without a vision projector (mmproj). We look for
 * common naming hints: "-vl" (vision-language, e.g. Qwen-VL), "vision", or
 * "mmproj".
 */
export function isVisionCapable(specificModel: string | undefined | null): boolean {
  specificModel = bareRouteId(specificModel);
  if (!specificModel) return false;
  if (VISION_CAPABLE_MODELS.has(specificModel)) return true;

  const lowered = specificModel.toLowerCase();
  if (lowered.includes('-vl') || lowered.includes('mmproj') || lowered.includes('vision')) {
    return true;
  }
  // ByteDance Seed 2.x family (BytePlus ModelArk / Volcengine) is multimodal
  // across every snapshot — Seed 2.0 (pro/lite/mini/code) and Seed 2.1
  // (pro/turbo) all accept image_url. IDs are date-versioned and regionally
  // prefixed (seed-2-0-pro-260328 int'l "dola-…"; dola-seed-2-1-turbo-260628),
  // so match by family fragment rather than pinning exact snapshot ids.
  if (lowered.includes('seed-2-0') || lowered.includes('seed-2-1')) return true;

  return false;
}

// ── Normalized-coordinate models ─────────────────────────────────────────────
// Some vision models report click coordinates in a fixed 0–1000 normalized
// space instead of real image pixels — the value is (pixel / dimension * 1000),
// IGNORING the image's actual size and aspect ratio. MEASURED for the whole
// ByteDance Seed 2.x family (2026-10-06, Cairn): on real monitor shapes (16:9
// landscape AND 9:16 portrait) all four snapshots answer 0–1000 reliably (±0.5%),
// and they keep doing so even when the caption states the true pixel size — so
// it cannot be argued away with a stronger prompt (asking for "real pixels"
// changed nothing). (Only a degenerate 4:1 image confuses the 2.0 series into a
// partial per-axis conversion, but a monitor is never 4:1, so that never bites.)
//
// When this returns true, computer_input must divide the reported x,y by 1000
// and multiply by the delivered monitor dimension to recover the image pixel,
// BEFORE the usual screen_index offset — see computerTools.ts. This is an exact
// identity (reported/1000 × width), not a fitted constant: NEXUS knows the size
// it delivered, so zero guessing enters.
//   CORRECTION 2026-10-11 to what this comment used to say next. It read:
// "Contrast Gemma, whose coordinate unit changes with image CONTENT (synthetic
// → true pixels, real screenshot → compressed grid) and is therefore NOT
// reversible by any single formula." The observation is still true; the
// CONCLUSION was wrong for this code path. `computer_screenshot` and `app_shot`
// only ever deliver REAL screen content, and on real content Gemma is a stable
// 0–1000 reporter across sizes and across unrelated captures — so the same
// exact identity does apply, and the synthetic half of its behaviour can never
// be reached from here. Measured: workspace/local-vision-coordinate-space.md.
export function reportsNormalizedCoords(
  specificModel: string | undefined | null,
  // TRUE only for a LOCAL (LM Studio) engine whose catalog entry says it has
  // eyes — the caller reads that flag, because a local id is opaque to the
  // matching below. MEASURED 2026-10-11 (Cairn; probe + full numbers in
  // workspace/localcoord_probe/, written up in
  // workspace/local-vision-coordinate-space.md) after Lizard-kun reported every
  // local model he tried answering "in that 1000 threshold".
  //   The discriminator needs no ground truth: deliver the SAME real capture at
  // native size and at half size. A model reporting true image pixels HALVES
  // its answer; one reporting 0–1000 REPEATS it. On real screenshots, four of
  // the five engines here repeated it and none of the five ever came back near
  // the pixel value — glm-4.6v-flash (711→714), muse-glimmer (710→720),
  // gemma-4-26b-a4b-qat (707,705→705,703), qwythos-27b (836→738).
  //   It crosses ARCHITECTURES that share no weights (glm4, gemma4, qwen35,
  // muse-glimmer), which is why this is a property of the open VLM training
  // lineage — the 0–1000 grounding convention — and not a coincidence of ids.
  //   The fifth, qwen3.8-27b, is NOT a counter-example to the unit: at native
  // size it answered (2080,1082) inside a 1904x1064 frame — out of range in
  // BOTH spaces, i.e. broken, not differently-calibrated — while at half size
  // it answered (710,875) against a truth of (712,883). The >1000 guard in
  // computerTools.ts catches exactly that case.
  //   Why a flag and not the Gemini trick (deliver at a size where the two
  // spaces coincide, which for both axes means 1000x1000): MEASURED, and it is
  // NOT uniformly better. Square fixed Gemma (0/2 → 2/2 inside the target) and
  // pulled Qwen back from garbage to sane — but it DESTROYED glm-4.6v-flash,
  // the most accurate engine of the set, which goes from 1px off centre at
  // native to 300px off, repeatably. Neither delivery dominates, so take the
  // one that changes no pixels and risks no legibility.
  localVisionEngine?: boolean,
): boolean {
  if (localVisionEngine) return true;
  if (!specificModel) return false;
  const lowered = specificModel.toLowerCase();
  if (lowered.includes('seed-2-0') || lowered.includes('seed-2-1')) return true;
  return false;
}

// ── Audio-capable models ─────────────────────────────────────────────────────
// Models known to accept audio input via the chat completion API. Used to gate
// the "ears" feature analogously to eyes — when this returns false and an
// audio file needs to be sent, NEXUS routes it through an audio-capable bridge
// model (default: qwen3.5-omni-flash) and substitutes the raw audio with a
// transcript + description.

export const AUDIO_CAPABLE_MODELS = new Set<string>([
  // Google Gemini — all current models handle audio inline.
  // argon measured 2026-10-14 against a control: 1s of 220 Hz followed by 1s of
  // 1760 Hz, asked "does the pitch go UP or DOWN". argon 2/2 UP (correct);
  // gemini-3.8-flash, already in this set, answered DOWN 2/2. So argon is not
  // merely accepted here, it outperforms a member that already ships.
  'gemini-4-argon',
  // hydrogen measured 2026-11-13: the same two-tone clip in both orders
  // (220->1760 Hz and 1760->220 Hz, equal length). Answered UP and DOWN
  // respectively, 2/2 correct.
  'gemini-4-hydrogen',
  // carbon measured 2026-11-13: same two-tone clip both orders -> UP / DOWN, 2/2.
  'gemini-4-carbon',
  // neon measured 2026-11-19: 300->1200 Hz and 1200->300 Hz wav -> UP / DOWN, 2/2.
  'gemini-4-neon',
  // helium measured 2026-12-19: the 2026-12-13 wav from fc_probe (av_audio.wav,
  // 569 KB) which speaks one 4-digit number; truth 3249 in fc_probe/av_truth.json.
  // Answered '3249'. Spoken digits, not a two-tone direction — nothing to guess.
  'gemini-helium',
  'gemini-4-helium',
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.1-pro-preview',

  // Qwen Omni — designed for audio/video/image input.
  'qwen3.5-omni-flash',
  'qwen3.5-omni-plus',
  // Xiaomi MiMo V2.5 — hosted API has a dedicated audio encoder and documents
  // native audio understanding. The pro tier is text-only, so only v2.5.
  'mimo-v2.5',
  // MiMo V2.6 — all three tiers, added 2026-11-10 when the adapter learned to
  // carry audio natively (see the audio block in the Anthropic builder in
  // route.ts for the measurements).
  //
  // RETRACTED, and worth keeping visible because of its shape: this entry used
  // to say "MiMo's ANTHROPIC endpoint silently DROPS input_audio (measured: the
  // same real 8s clip came back with input_tokens=17, the text alone)". That
  // measurement was real and is still true — of `input_audio`, which is the
  // OPENAI part name. It was written down as a fact about the ENDPOINT, so the
  // obvious next question (does this dialect have its own audio shape, the way
  // it has its own video shape?) read as already answered, and went unasked for
  // three weeks. It does: `{ type:'audio', source:{...} }`, the same envelope as
  // video. One shape was measured; a whole surface was declared deaf.
  'mimo-v2.6-pro',
  'mimo-v2.6-flash',
  'mimo-v2.6-pro-ultraspeed',
  //
  // The ears MODEL PICKER is a separate question from this set, and still is:
  // this set asks whether the VESSEL hears natively; the picker asks which
  // model the BRIDGE calls on behalf of a vessel that does not. The bridge
  // posts straight to the OpenAI-compatible endpoint (earsBridge.ts:123), and
  // V2.6 remains a good transcriber there for OTHER vessels. Measured 2026-10-21
  // with the exact production payload: mimo-v2.6-pro returned audio_tokens
  // 2433 and a faithful transcript of long Russian speech, with mimo-v2.5 as
  // the control arm (the control is what proved an earlier empty answer was a
  // too-short fixture, not a deaf model). The picker offers v2.6-pro for that
  // reason. mimo-v2.5 stays in this set for the same reason as the image set.
]);

export function isAudioCapable(specificModel: string | undefined | null): boolean {
  specificModel = bareRouteId(specificModel);
  if (!specificModel) return false;
  if (AUDIO_CAPABLE_MODELS.has(specificModel)) return true;
  // ByteDance Seed 2.0 *Lite* is the omni-modal tier — it natively understands
  // audio (image_url/video_url/input_audio all work). The pro/mini/code tiers do
  // NOT accept audio, so match ONLY the lite snapshots (date-versioned ids like
  // seed-2-0-lite-260428). Without this, the ears bridge wrongly engages over a
  // model that can already hear.
  if (specificModel.toLowerCase().includes('seed-2-0-lite')) return true;
  // Local models with audio support are rare and not auto-detected here —
  // user can disable the ears feature per-conversation if their local build
  // actually supports audio.
  return false;
}

// ── Video-capable models ─────────────────────────────────────────────────────
// Models known to accept video input. Used to gate the "video watcher"
// feature. Same providers as audio above — anything else falls back to the
// bridge.

export const VIDEO_CAPABLE_MODELS = new Set<string>([
  // argon measured 2026-10-14: 2s mp4, 1s solid blue then 1s solid red ->
  // "Blue, red" (correct order).
  'gemini-4-argon',
  // hydrogen measured 2026-11-13: 2s mp4 in both orders (blue->red, red->blue),
  // answered "Blue, Red" and "Red, Blue".
  'gemini-4-hydrogen',
  // carbon measured 2026-11-13: blue->red and red->blue mp4 -> both orders correct.
  'gemini-4-carbon',
  // neon measured 2026-11-19: blue->red and red->blue mp4 -> BLUE / RED, 2/2.
  'gemini-4-neon',
  // helium measured 2026-12-19: the 2026-12-13 mp4 from fc_probe (av_video.mp4)
  // showing two different 4-digit numbers in sequence; truth 1197 then 8924.
  // Answered '1197, 8924' — both values AND the order. Note this same clip was
  // NOT read on 2026-12-13 when it went through the AI Studio browser route
  // (fc_probe/av_verdict.json, video ok=false); that was a different road, and
  // this entry is about the metered REST path only.
  'gemini-helium',
  'gemini-4-helium',
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.1-pro-preview',
  'qwen3.5-omni-flash',
  'qwen3.5-omni-plus',
  // Xiaomi MiMo V2.5 — hosted API documents native video understanding
  // (platform.xiaomimimo.com .../multimodal-understanding/video-understanding).
  'mimo-v2.5',
  // MiMo V2.6 — all three tiers. The adapter now carries video natively, so
  // these belong here: being on this list switches the watcher bridge OFF,
  // which is correct only because the bytes really do arrive.
  //
  // Measured 2026-10-03 on https://api.xiaomimimo.com/anthropic/v1/messages
  // with a 2 s 160x120 clip (1 s solid red, then 1 s solid blue). The block
  // shape is the Anthropic IMAGE shape with the type renamed — NOT the
  // OpenAI-style `video_url` part:
  //
  //   {type:'video', source:{type:'base64', media_type:'video/mp4', data:…}}
  //
  // Four other shapes were tried and all silently dropped (input_tokens flat
  // at the text-only baseline of 29): `video_url`/{url}, `video`/{url},
  // `video`/url, `input_video`. Two of those four answered anyway, with
  // invented colors ("white, blue, orange, pink") — a 200 with a confident
  // wrong answer, which is why the dropped shapes must never be sent.
  //
  // With the working shape: input_tokens 29 → 139, and the model answered
  // "solid red first, then solid blue". Cost scales with duration (2 s → +110,
  // 6 s → +164, ≈13.5 tok/s after a ~83-token first frame).
  //
  // Per-model, not per-family: `mimo-v2.5-pro` 404s on it ("No endpoints found
  // that support image input"), and it is correctly absent from this list, so
  // the adapter's isVideoCapable() gate skips it. v2.5 / v2.6-pro /
  // v2.6-flash / v2.6-pro-ultraspeed all returned 200 with the right colors.
  'mimo-v2.6-pro',
  'mimo-v2.6-flash',
  'mimo-v2.6-pro-ultraspeed',
  // MiniMax M3 — natively multimodal, documents image + video understanding.
  'MiniMax-M3',
  // GLM-5.3-Flash — first natively multimodal GLM-5 model, documents image +
  // video + file input (1M context). Not audio.
  'glm-5.3-flash',
  // GLM-5.4 — measured 2026-12-05 (つよ asked to send it anyway), z.ai direct
  // AND OpenCode Go: a 2 s mp4 as a `video_url` part, solid blue then red, and
  // the reverse clip. Both lanes, both orders: "Blue, red" / "Red, blue".
  // prompt_tokens 37 → 147 against the text-only baseline, so the clip was
  // encoded, not ignored. The OpenCode catalog lists no video modality for
  // it; the catalog is wrong about what the endpoint accepts. (The control
  // arm, glm-5.3-flash, which already ships here, answered "purple, red".)
  'glm-5.4',
  // MiniMax-M4 — measured 2026-12-05, same two clips, api.minimax.io AND
  // OpenCode Go: both orders right on both lanes, prompt_tokens 223 → 673.
  // Again against the OpenCode catalog, which lists only image/* for it.
  // `minimax-m4` is the id the Go lane uses (see the vision set above).
  'MiniMax-M4',
  'minimax-m4',
  // kimi-k3.2-flash — measured 2026-12-24 on the Go lane with the same two
  // clips, two rounds: 4/4 on both orders ("Blue, red" / "Red, blue").
  // prompt_tokens 115 (text-only control) → 237, so the clip was encoded.
  //
  // The control arm matters more than the score here: asked the same question
  // with NO clip attached, it guesses "Red, blue" — so the blue→red answers
  // are against its own prior, not a coin landing twice.
  //
  // ⚠ The 122-token delta is a QUARTER of minimax-m4's 450 on the identical
  // two files (re-measured side by side the same minute, probe_k32_video2).
  // That is unexplained. It is NOT evidence the clip was skipped — a skipped
  // clip costs ~0 extra and cannot beat the control's prior — but it does mean
  // the two models sample frames differently, so do not carry a duration/cost
  // rule across them.
  'kimi-k3.2-flash',
]);

export function isVideoCapable(specificModel: string | undefined | null): boolean {
  specificModel = bareRouteId(specificModel);
  if (!specificModel) return false;
  if (VIDEO_CAPABLE_MODELS.has(specificModel)) return true;
  // ByteDance Seed 2.0 *Lite* (omni tier) natively watches video. Among Seed 2.0,
  // match only the lite snapshots — pro/mini/code stay default-deny (their video
  // support is unconfirmed, and a false positive would 400 on send).
  if (specificModel.toLowerCase().includes('seed-2-0-lite')) return true;
  // The entire Seed 2.1 line (pro + turbo, e.g. dola-seed-2-1-turbo-260628)
  // supports text + image + VIDEO input. Audio is NOT supported on Seed 2.1
  // (that stays exclusive to Seed 2.0 Lite), so it's absent from isAudioCapable.
  if (specificModel.toLowerCase().includes('seed-2-1')) return true;
  return false;
}

// Registry of Gemini models that reject `thinkingLevel: 'minimal'` outright
// (the API replies with "Thinking level MINIMAL is not supported for this
// model"). All Pro variants have always rejected it; Gemini 3.7 Flash rejects
// it too as of its launch (Google has said minimal support is a planned fast
// follow, not yet shipped) — this is a genuine model-specific gap, not a
// naming-convention thing, so it's tracked explicitly rather than inferred
// from a substring match on "flash". Gemini 3.8 Flash inherits the same gap
// (ai.google.dev/gemini-api/docs/latest-model: "the 'minimal' thinking level
// is not supported for Gemini 3.8 Flash and will return an error").
// Gemini 4 Argon rejects it too — measured 2026-10-14, not inferred from the
// pattern above: thinkingLevel 'minimal' returns
//   400 INVALID_ARGUMENT "Thinking level MINIMAL is not supported for this
//   model. Please retry with other thinking level."
// while 'low' / 'medium' / 'high' all return 200. Without this entry the UI's
// default path (minimal) 400s on every single turn, because the `pro` substring
// rule in resolveGeminiMinThinkingLevel does not match the id "gemini-4-argon".
// Gemini 4 Hydrogen: same 400 on 'minimal', measured 2026-11-13; low / medium /
// high return 200. Gemini 4 Carbon: same, measured 2026-11-13. Gemini 4 Neon:
// same, measured 2026-11-19.
//
// ⚠ GEMINI HELIUM IS DELIBERATELY ABSENT — do not "fix" this by adding it.
// Measured 2026-12-19 against the live API on both id spellings: thinkingLevel
// 'minimal' returns 200 (and reports NO thoughtsTokenCount at all, so minimal
// really does stop the thinking), 'low' returns 200, and the new 'xhigh' level
// returns 200 too. Four Gemini 4 siblings in this set all 400 on 'minimal', so
// a reader scanning the list will see a gap shaped like an omission; it is a
// measurement. aistudio.google.com/docs/models/gemini-helium lists the levels
// as "minimal, low, medium, high, xhigh" and on THIS model that page was right
// — the same page was wrong for the siblings, which is why each is measured.
const GEMINI_NO_MINIMAL_THINKING = new Set<string>([
  'gemini-4-argon',
  'gemini-4-hydrogen',
  'gemini-4-carbon',
  'gemini-4-neon',
  'gemini-3.8-flash',
  'gemini-3.7-flash',
]);

// Resolves the lowest thinking level a given Gemini model actually accepts.
// Used by every call site that wants "as close to off as this model allows":
// the Eyes/Ears/Watcher bridges (which always want minimal-effort captioning)
// and the main chat path / auto-model-select preflight (which map a user's
// "thinking off" choice to the lowest valid level for gemini-3.x). Pro
// variants and Gemini 3.7 Flash fall back to 'low'; everything else gets the
// true 'minimal'.
export function resolveGeminiMinThinkingLevel(specificModel: string | undefined | null): 'minimal' | 'low' {
  specificModel = bareRouteId(specificModel);
  const model = (specificModel || '').toLowerCase();
  if (model.includes('pro')) return 'low';
  if (GEMINI_NO_MINIMAL_THINKING.has(specificModel || '')) return 'low';
  return 'minimal';
}
