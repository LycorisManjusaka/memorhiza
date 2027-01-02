"use client";

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import MessageBubble from './MessageBubble';
import AskUserQuestionCard from './AskUserQuestionCard';
import InputArea from './InputArea';
import NextWakeChip from './NextWakeChip';
import EditableCombo from './EditableCombo';
import ModelPriceSelect from './ModelPriceSelect';
import FamilyModelPicker, { RetiredOption } from './FamilyModelPicker';
import SenseModelPicker from './SenseModelPicker';
import { visibleFamilies, NO_AISTUDIO_ROUTES, availableRoutes, familyOffersRouteSwitch, filterModelFill } from '@/lib/providerAccess';
import { readRouteMemory, recallFamilyModel, recordModelChoice, routeOfModel } from '@/lib/routeMemory';
import { useKeyPresence, useMachineDefaults } from '@/lib/useKeyPresence';
import { tagPriceOptions, priceTiers, fmtPeakHours, fmtThreshold } from '@/lib/modelPriceLabel';
import { motion } from 'framer-motion';
import { Download, Settings2, Eye, EyeOff, Radio, Wrench, RefreshCw, ImageDown, FolderOpen, Layers, Bookmark, BookmarkPlus, Clock, Search, AudioLines, Link2, Check, Menu, MoreHorizontal, Anchor, Loader2 } from 'lucide-react';
import { createPortal, flushSync } from 'react-dom';
import { makeIsOriginalId, makeIsOriginalIndex, optimisticMarkerIndex, adoptResolvedMarker, type FirstOriginalMarker } from '@/lib/firstOriginal';
import { shouldReloadFromDisk, classifyLogLoad } from '@/lib/diskVersion';
import { hasUnconfirmedTurn, settingsSignature, shouldSkipAutoSave, diskSettingsMovedSince, diskSettingsOf, decideSettingsSync } from '@/lib/autoSaveSkip';
import { decideSelfRaceRetry } from '@/lib/saveRetry';
import { planStopPress, planTurnNamed } from '@/lib/pendingStop';
import { resolveAudioSessionRule } from '@/lib/audioSessionRule';
import { mintTurnId } from '@/lib/turnName';
import { shouldAutoScroll, nextStickState, jumpToBottom, distanceFromBottom } from '@/lib/scrollMagnet';
import { settingsStampMoved } from '@/lib/beingSettingsStamp';
import { runTurnStream, drainStreamToEnd, RELAY_DRAIN_TIMEOUT_MS } from '@/lib/turnStreamLoop';
import {
  type StopTrace, beginStopTrace, markStop, noteStopHow, formatStopTrace,
} from '@/lib/stopTrace';
import { useDevice } from './DeviceProvider';
import ClickTip from './ClickTip';
import SystemPromptUpdater from './SystemPromptUpdater';
import { findSurgeryOutcome } from '@/lib/soulSurgery';
import SearchModal from './SearchModal';
import TtsStatusBar, { createTtsStatusStore } from './TtsStatusBar';
import AudioSessionModal from './AudioSessionModal';
import { v4 as uuidv4 } from 'uuid';
import { exportToMarkdown } from '@/lib/markdownLogic';
import { stripAllTimestamps } from '@/lib/timestampStrip';
import { messageGetsTimeTag } from '@/lib/timeTagRule';
import { messageCost, resolvePrice, fmtUSD } from '@/lib/modelPricing';
import { attachmentByteSize, uploadAttachment, dataUrlToBlob } from '@/lib/attachmentUrl';
import { appendLayer4Index, appendLayer5Footer, prependIdentityPreamble, hasLayerStructure } from '@/lib/layer4';
import { selectBaseBindingText, shouldInjectLayer4 } from '@/lib/baseBinding';
import { TURN_INPUT_DEFAULTS } from '@/lib/turnInputDefaults';
import { toolReplayCapable } from '@/lib/toolHistory';
import { BASE_MODEL_FAMILIES, defaultModelForFamily, modelBelongsToFamily, folderModelForFamily } from '@/lib/beingVessel';
import { AGENT_INSTRUCTION_LABELS, AGENT_INSTRUCTION_LABELS_JA, DEFAULT_AGENT_INSTRUCTIONS, DEFAULT_AGENT_INSTRUCTIONS_JA, resolveAgentInstructions } from '@/lib/agentInstructions';
import { messageAnchorId, absoluteDeepLink } from '@/lib/deepLink';
import { copyText } from '@/lib/clipboard';
import { dedupeMessageIds } from '@/lib/messageIds';
import { applyTurnSaved, type TurnSavedEvent } from '@/lib/turnSaved';
import { applyAnchorLive, normaliseAnchorLive, type AnchorLiveView } from '@/lib/anchorLive';
import { readAnchorSse } from '@/lib/anchorSse';
import { readAnchorVerdict } from '@/lib/anchorAct';
import { extractAnchorLang } from '@/lib/anchorRewrite';
import { AnchorCost } from '@/components/AnchorCost';
import { placeAnnouncedUser } from '@/lib/announcedUser';
import { retiredModelLabel } from '@/lib/retiredModels';
import { parseSnapshot, viewWindow, weekPace, WEEK_MS, type ClaudeUsageSnapshot, type WindowView } from '@/lib/claudeUsage';
import { isOpenCodeModel, parseGoUsage, windowPace, monthWindowStart, type GoUsageSnapshot, openCodeGoHandoffRows } from '@/lib/opencodeGo';
import {
  isCodexModel, codexGaugeWindows, codexHandoffRows, codexHandoffNote, parseCodexStatusResponse,
} from '@/lib/codexAppServer';
import { useCodexStatus } from '@/lib/useCodexStatus';
import { aiStudioHandoffRows, isAiStudioModel, aiStudioSoulPlacementOf, type AiStudioSoulPlacement } from '@/lib/aiStudioBridge';
import { buildSoulExport, soulExportFilename } from '@/lib/soulExport';
import { defaultSummaryHintForLang } from '@/lib/summaryHint';
import { useT, useLanguage, Tx, renderRich } from '@/lib/i18n';
import { houseOpts } from '@/lib/houseClock';
import { useHouseTimeZone } from '@/lib/useHouseClock';
import BeingSettingsFields, { useBeingSettingsDraft } from './BeingSettingsFields';
import WakeSettingsSection from './WakeSettingsSection';
import { autoTurnsHeld } from '@/lib/autoHold';
import { isNumberedIdentityTitle } from '@/lib/convoNaming';
import { effectiveFullAccess, fullAccessForcedByShell, conversationToolsEnabled } from '@/lib/agentCapabilities';
import {
  DEFAULT_MAX_CONVERSATION_LOG,
  logCapUsage,
  contextElapsedPercent,
  logCapUnlimited,
  messageTextTokens,
  messageIdentityKey,
  type RestorePlanReply,
} from '@/lib/handoverRestore';
import { logCapGeminiFixed, capScaleModel, capScaleIsVessel, effectiveLogCap } from '@/lib/logCapScale';
import { liveAnsweringModel } from '@/lib/vesselChange';
import { trimHold, lastReplyEndMs } from '@/lib/trimHold';
import { appendIdentityEndToken } from '@/lib/identityEndToken';
import { withSpeakerTag } from '@/lib/audioSpeakerTag';
import { lastTurnTimes, keepWarmWaitMs, keepWarmMinutes, keepWarmMs, KEEP_WARM_DEFAULT_MIN, KEEP_WARM_MIN_CHOICES } from '@/lib/audioKeepWarm';
import KeepWarmChip from './KeepWarmChip';
import { setUnloadGuard, useBusyLabel } from '@/lib/unloadGuard';
import { applyAutoHide, attachmentTokens, attachmentKind, isUndeliverable, wireCarriesMedia, resolveBridge, bridgedDescriptionText, isPdfAttachment, pdfInfoFor, rememberPdfInfo } from '@/lib/attachmentVisibility';
import { sweepMessageAttachments } from '@/lib/messageAttachmentSweep';
import { ensureAudioPermission } from '@/lib/audioSink';
import { estimateTokensForModel } from '@/lib/tokenEstimate';
import { createTurnAccState } from '@/lib/turnAccState';
// Named for the runner, shared with the watcher: both are hosts that read a
// turn stream they did not POST, and a second literal here would be a second
// definition of what a turn's non-accumulating flags are.
import { createTurnFlags } from '@/lib/runnerSink';
import { rebasePublicTimeline } from '@/lib/publicTurnTimeline';
import { type TurnEventSink } from '@/lib/turnEventReducer';
import { parseHandoffModels } from '@/lib/modelHandoff';
import type { CameraSignal } from '@/lib/cameraTypes';
import { MOBILE_MSG_GAP, MOBILE_LIST_PAD_BOTTOM } from '@/lib/bubbleActionBar';
import { AUTO_TRIGGER_KEYS, autoTriggerEnabled, parseAutoTriggers, setAutoTrigger } from '@/lib/autoTriggers';
import type { AutoTriggers } from '@/lib/autoTriggers';
import { ANCHOR_DEFAULTS, parseAnchorSettings } from '@/lib/anchor';
import type { AnchorSettings, AnchorReport } from '@/lib/anchor';
import { showStockPanel } from '@/lib/stockPanel';
import type { StockNote } from '@/lib/stockPanel';
import CameraPanel from './CameraPanel';
import LiveSession from './LiveSession';
import { onlyQuietWaiting } from '@/lib/quietStock';

// V8 refuses to materialize a single string longer than 2^29-24 characters
// (536,870,888 ≈ 512 MiB). Because a conversation is persisted as ONE
// JSON.stringify of every message plus every inline base64 attachment, a
// media-heavy conversation eventually crosses that line and the stringify
// throws `RangeError: Invalid string length`. This is an engine limit — it
// cannot be raised, and the same ceiling applies again server-side when
// /api/logs does `await req.json()`.
const MAX_JS_STRING_LENGTH = 536_870_888;
// Below the hard ceiling but close enough that the next attachment is likely
// to be fatal. Used to warn while saving still works, and to gate sending.
const SAVE_SIZE_WARN_THRESHOLD = Math.floor(MAX_JS_STRING_LENGTH * 0.9);

/**
 * Header controls that exist and work but that nobody uses: the Tools menu
 * (recalculate tokens / convert PNGs / strip timestamps — one-off repairs) and
 * Live Session (Gemini native audio, which wants a fresh look at the models
 * before anyone is told to rely on it). Hidden rather than deleted ahead of
 * the public release, 2026-11-06, at Lizard-kun's request: both will come
 * back, and deleting them would also delete the handlers, menus and modals
 * that the rest of this file still references. Flip to `true` to restore.
 */
const SHOW_RETIRED_HEADER_CONTROLS = false;

// ── This tab's identity ──────────────────────────────────────────────────────
// Sent with every turn so the server-side turn registry can tell a tab whether
// a running turn is its own. Module scope, not a ref: each browser tab runs its
// own copy of this module, so the value is per-tab and survives ChatArea
// remounting (which happens on every conversation switch) — a per-component id
// would make the same tab look like a different one after switching away and
// back. Never rendered, so there is no hydration mismatch to worry about.
const TAB_CLIENT_ID = `tab_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
// The holder string this tab writes when it claims a stock. Two places compare
// against it: `drainStock` (which claims) and the lease row in the panel, which
// decides whether the lease on screen is this tab's OWN -- for your own live
// turn the right control is Stop, not breaking the lease. Module scope for the
// same reason as the id above, and because a per-render copy would be listed as
// a hook dependency that cannot actually change.
const MY_STOCK_HOLDER = `tab:${TAB_CLIENT_ID.slice(0, 8)}`;
// All cloud models known to NEXUS, in the line format the vessel-handoff
// allow-list reads (`family | modelId | on/off | label`). Shown read-only in
// the model-list window — never pasted automatically; see modelHandoff.ts.
// Keep in sync with the model dropdowns further down in this file (search for
// `<option value="claude-`, `glm-`, etc.). Thinking-on/off defaults follow each
// model's typical role: reasoning / flagship variants default ON; fast / lite /
// non-reasoning variants OFF. Rows are copied out of the window by hand, so
// these defaults are a starting point the reader edits, not a setting.
//
// Local models are NOT here — they're appended dynamically by
// `buildAllModelsFill(localModels)` below, since LM Studio's available
// model list changes whenever the user loads/unloads a model.
const CLOUD_MODELS_FILL =
`# Every model Memorhiza knows. Copy the rows you want by hand.
# Format: family | specificModel | on|off | optional display label

# ── Claude (Anthropic) ─────────────────────────────────────────────
# fable-5 / fable-5-1 / fable-5-2 / opus-5-5 / opus-5-6 / sonnet-5-5 / sonnet-5-6
# CANNOT disable thinking (Anthropic 400s on thinking:{type:'disabled'}), so the
# on/off column is advisory for those rows: off sends adaptive at effort 'low'.
# ALL MEASURED, none by analogy — opus-5-5 on 2026-10-01, sonnet-5-5 on
# 2026-10-21 (this line used to say sonnet-5-5 was "UNMEASURED by analogy"; that
# was true when written and stale from 2026-10-21, found 2026-12-22), and both
# 5.6 ids on 2026-12-22. Plain claude-opus-5 and claude-sonnet-5 DO accept
# disabled — the ".5"/".6" ids differ from their base here.
Claude   | claude-fable-5-2             | on  | Claude Fable 5.2 Thinking
Claude   | claude-fable-5-1             | on  | Claude Fable 5.1 Thinking
Claude   | claude-fable-5               | on  | Claude Fable 5 Thinking
Claude   | claude-opus-5-6              | on  | Claude Opus 5.6 Thinking
Claude   | claude-opus-5-5              | on  | Claude Opus 5.5 Thinking
Claude   | claude-opus-5                | on  | Claude Opus 5 Thinking
Claude   | claude-opus-4-8              | on  | Claude Opus 4.8 Thinking
Claude   | claude-opus-4-7              | on  | Claude Opus 4.7 Thinking
Claude   | claude-sonnet-5-6            | on  | Claude Sonnet 5.6 Thinking
Claude   | claude-sonnet-5-5           | on  | Claude Sonnet 5.5 Thinking
Claude   | claude-sonnet-5              | on  | Claude Sonnet 5 Thinking
Claude   | claude-sonnet-4-6            | on  | Claude Sonnet 4.6 Thinking
# haiku-5-5 (2026-10-21): adaptive-only in request SHAPE but the on/off column is
# real here, unlike the rows above. Measured: classic enabled/budget_tokens 400s,
# a plain temperature 400s ("deprecated for this model"), while
# thinking:{type:disabled} returns 200 — so OFF is a genuine off. 1M input,
# 128k output, all five effort tiers. Cheapest Claude by an order of magnitude,
# with a 5x price cliff above 100k prompt tokens (see modelPricing.json).
Claude   | claude-haiku-5-5             | off | Claude Haiku 5.5
Claude   | claude-haiku-4-5-20251001    | off | Claude Haiku 4.5

# ── Gemini (Google) — always thinking; level controls budget ──────
# gemini-4-argon and gemini-3.8-flash REJECT thinkingLevel 'minimal' with a 400
# ("Thinking level MINIMAL is not supported for this model") — both are listed
# in GEMINI_NO_MINIMAL_THINKING so the UI's minimal is clamped to 'low'.
# Argon's catalogue output ceiling is 32768, half of every 3.x sibling's 65536.
# gemini-4-hydrogen (measured 2026-11-13): also rejects 'minimal' with the same
# 400; low/medium/high return 200. Catalogue: in=1048576, out=65536.
# gemini-4-carbon (measured 2026-11-13): same 400 on 'minimal'; low/medium/high
# return 200. Catalogue: in=1048576, out=32768 (Argon's ceiling, not Hydrogen's).
# gemini-4-neon (measured 2026-11-19): same 400 on 'minimal'; low/medium/high
# return 200. Catalogue: in=1048576, out=65536.
Gemini   | gemini-4-argon               | on  | Gemini 4 Argon
Gemini   | gemini-4-hydrogen            | on  | Gemini 4 Hydrogen
Gemini   | gemini-4-carbon              | on  | Gemini 4 Carbon
Gemini   | gemini-4-neon                | on  | Gemini 4 Neon
Gemini   | gemini-3.8-flash             | on  | Gemini 3.8 Flash
Gemini   | gemini-3.7-flash             | on  | Gemini 3.7 Flash
Gemini   | gemini-3.6-flash             | on  | Gemini 3.6 Flash
Gemini   | gemini-3.5-flash             | on  | Gemini 3.5 Flash
Gemini   | gemini-3.5-flash-lite        | on  | Gemini 3.5 Flash Lite
Gemini   | gemini-3.1-flash-lite        | on  | Gemini 3.1 Flash Lite
Gemini   | gemini-3.1-pro-preview       | on  | Gemini 3.1 Pro Preview

# ── Qwen (DashScope intl) ──────────────────────────────────────────
Qwen     | qwen4-max                    | on  | Qwen 4 Max (reasoning)
Qwen     | qwen3.8-max                  | on  | Qwen 3.8 Max (reasoning)
Qwen     | qwen3.7-max                  | on  | Qwen 3.7 Max (reasoning)
Qwen     | qwen3.6-max-preview          | on  | Qwen 3.6 Max
Qwen     | qwen3.6-plus                 | off | Qwen 3.6 Plus
Qwen     | qwen3.5-omni-flash           | off | Qwen 3.5 Omni Flash (multimodal)

# ── DeepSeek (direct API + DashScope intl) ─────────────────────────
DeepSeek | deepseek-v4-pro              | on  | DeepSeek V4 Pro (text only)
DeepSeek | deepseek-flash               | on  | DeepSeek V4.1 Flash (1M context, vision)
DeepSeek | deepseek-reasoner            | on  | DeepSeek Reasoner (legacy alias)
DeepSeek | deepseek-chat                | off | DeepSeek Chat (legacy alias)
DeepSeek | deepseek-v3.2                | on  | DeepSeek V3.2 (hybrid reasoning)

# ── GLM (Z.AI) ─────────────────────────────────────────────────────
# glm-5.4 / glm-5.3 / glm-5.3-flash reasoning is ALWAYS on (Z.AI rejects
# thinking:{type:'disabled'}), so the on/off column is advisory for those rows.
GLM      | glm-5.4                      | on  | GLM-5.4 Thinking (multimodal: image + PDF, 1M context)
GLM      | glm-5.3                      | on  | GLM-5.3 Thinking
GLM      | glm-5.3-flash                | on  | GLM-5.3 Flash Thinking (multimodal)
GLM      | glm-5.2                      | on  | GLM-5.2 Thinking
GLM      | glm-5.1                      | on  | GLM-5.1 Thinking
GLM      | glm-5                        | on  | GLM-5 Thinking
GLM      | glm-5-turbo                  | off | GLM-5 Turbo (fast)
GLM      | glm-5v-turbo                 | off | GLM-5V Turbo (fast multimodal)
GLM      | glm-4.7                      | on  | GLM-4.7 Thinking
GLM      | glm-4.6                      | on  | GLM-4.6 Thinking
GLM      | glm-4.6v                     | on  | GLM-4.6V Thinking (multimodal)
GLM      | glm-4.6v-flash               | off | GLM-4.6V Flash (fast multimodal)
GLM      | glm-4.5-air                  | off | GLM-4.5 Air (cheap)

# ── GLM via DigitalOcean Inference (US-hosted, ~half Z.ai price) ───
# Same Z.ai open weights, served at inference.do-ai.run. The digitalocean/
# prefix is Memorhiza routing marker; the wire API gets the bare id.
GLM      | digitalocean/glm-5.2         | on  | GLM-5.2 (DigitalOcean)
GLM      | digitalocean/glm-5.1         | on  | GLM-5.1 (DigitalOcean)
GLM      | digitalocean/glm-5           | on  | GLM-5 (DigitalOcean)

# ── Grok (xAI) ─────────────────────────────────────────────────────
# The 4.20 pair picks reasoning by model-name suffix. 4.3/4.5/4.6/4.7 are
# always-reasoning models that take a reasoning_effort parameter instead:
# 4.3 accepts none|low|medium|high|xhigh (default low); 4.5/4.6/4.7 accept
# low|medium|high|xhigh (default high) and REJECT none with a 400.
Grok     | grok-4.7                     | on  | Grok 4.7
Grok     | grok-4.6                     | on  | Grok 4.6
Grok     | grok-4.5                     | on  | Grok 4.5
Grok     | grok-4.3                     | on  | Grok 4.3
Grok     | grok-4.20-0309-reasoning     | on  | Grok 4.20 Reasoning
Grok     | grok-4.20-0309-non-reasoning | off | Grok 4.20 Non-reasoning (fast)
Grok     | grok-4-1-fast-non-reasoning  | off | Grok 4.1 Fast
Grok     | grok-code-fast-1             | off | Grok Code Fast 1

# ── Kimi (Moonshot) ────────────────────────────────────────────────
# kimi-k2.7-code / -highspeed reject thinking:{type:'disabled'} (400, measured
# 2026-09-19), so their on/off column is advisory the same way GLM-5.3's is.
# kimi-k2.5 was RETIRED by Moonshot (404) and is no longer offered.
Kimi     | moonshotai/Kimi-K3           | on  | Kimi K3
Kimi     | moonshotai/Kimi-K3.1-Pro     | on  | Kimi K3.1 Pro
Kimi     | moonshotai/Kimi-K2.7-Code    | on  | Kimi K2.7 Code
Kimi     | moonshotai/Kimi-K2.7-Code-Highspeed | on | Kimi K2.7 Code Highspeed
Kimi     | moonshotai/Kimi-K2.6         | on  | Kimi K2.6 Thinking

# ── Cohere (Command A family) ──────────────────────────────────────
Cohere   | command-a-plus-05-2026       | off | Command A Plus
Cohere   | command-a-reasoning-08-2025  | on  | Command A Reasoning
Cohere   | command-a-vision-07-2025     | off | Command A Vision (multimodal)

# ── MiniMax — always-on reasoning, no toggle ───────────────────────
MiniMax  | MiniMax-M4                   | on  | MiniMax M4
MiniMax  | MiniMax-M3.1-Flash           | on  | MiniMax M3.1 Flash
MiniMax  | MiniMax-M3                   | on  | MiniMax M3
MiniMax  | MiniMax-M2.7                 | on  | MiniMax M2.7

# ── OpenAI (ChatGPT / GPT-5 family) ────────────────────────────────
# GPT-6 (2026-10-21). gpt-6.1-sol and gpt-6-astra reject reasoning_effort 'none'
# (their vocabulary is low|medium|high|xhigh), which is the value function tools
# need on /v1/chat/completions. Memorhiza routes their tool turns through /v1/responses
# instead (added 2026-11-09), where tools work at any effort — so all of these take
# workspace tools. gpt-6-sol and gpt-6-luna go the ordinary chat/completions route.
# Vision measured on all. gpt-6.1-terra (added 2026-11-09) accepts 'none' unlike
# gpt-6.1-sol, so it uses the ordinary route, and is cheaper ($1/$5).
# gpt-6.2-sol / gpt-6.2-astra (added 2026-11-21) behave like gpt-6.1-sol: no 'none',
# so their tool turns also go through /v1/responses. Vision measured on both.
# gpt-6.3-astra (added 2026-12-12) measured the same as the 6.2 pair.
ChatGPT  | gpt-6.3-astra                | on  | GPT-6.3 Astra (newest, most capable)
ChatGPT  | gpt-6.2-sol                  | on  | GPT-6.2 Sol
ChatGPT  | gpt-6.2-astra                | on  | GPT-6.2 Astra
ChatGPT  | gpt-6.1-sol                  | on  | GPT-6.1 Sol
ChatGPT  | gpt-6.1-terra                | on  | GPT-6.1 Terra (tools OK)
ChatGPT  | gpt-6-sol                    | on  | GPT-6 Sol
ChatGPT  | gpt-6-astra                  | on  | GPT-6 Astra (most capable)
ChatGPT  | gpt-6-luna                   | off | GPT-6 Luna (cheapest)
ChatGPT  | gpt-5.6-sol                  | on  | GPT-5.6 Sol
ChatGPT  | gpt-5.6-terra                | on  | GPT-5.6 Terra
ChatGPT  | gpt-5.6-luna                 | off | GPT-5.6 Luna
ChatGPT  | gpt-5.5                      | on  | GPT-5.5
ChatGPT  | gpt-5.4                      | on  | GPT-5.4
ChatGPT  | gpt-5.4-mini                 | off | GPT-5.4 Mini

# ── Xiaomi MiMo — always-on reasoning, no toggle ───────────────────
MiMo     | mimo-v2.6-pro                | on  | MiMo V2.6 Pro
MiMo     | mimo-v2.6-flash              | on  | MiMo V2.6 Flash
MiMo     | mimo-v2.6-pro-ultraspeed     | on  | MiMo V2.6 Pro UltraSpeed
# The V2.5 pair (mimo-v2.5-pro, mimo-v2.5) was deprecated by Xiaomi on
# 2026-10-21 and removed from this table. Removing the rows here also removes
# them from the Subagent dropdown, which is parsed out of this same table.

# ── ByteDance Seed (BytePlus ModelArk) — reasoning-first, no toggle ─
ByteDance | seed-2-0-pro-260328          | on  | Seed 2.0 Pro
ByteDance | seed-2-0-lite-260428         | on  | Seed 2.0 Lite
ByteDance | seed-2-0-mini-260428         | on  | Seed 2.0 Mini
ByteDance | seed-2-0-code-preview-260328 | on  | Seed 2.0 Code

# ── Meta (Muse Spark, api.meta.ai) — always reasons; the on/off column is ──
# advisory: OFF sends reasoning_effort 'minimal', which still thinks. The
# -contributor rows are 12.5x cheaper on input AND opt Meta into training on
# those turns, so they are deliberately left OFF in this table — a row copied
# in a hurry must not silently enrol anyone. (No backticks anywhere in this table: it is
# a template literal, and a stray backtick closes the string.)
Meta     | muse-spark-1.3               | on  | Muse Spark 1.3
Meta     | muse-spark-1.2               | on  | Muse Spark 1.2
Meta     | muse-spark-1.1               | on  | Muse Spark 1.1
Meta     | muse-spark-1.3-contributor   | off | Muse Spark 1.3 (Contributor — Meta trains on it)
`;

// Heuristic: infer whether a Local model name implies a thinking/reasoning
// variant. Local models have no thinking toggle — LM Studio just runs the
// weights as-is — so this flag is purely cosmetic for the meta-bar label.
function localModelImpliesThinking(id: string): boolean {
  return /thinking|reasoner|qwq|deepseek-?r1|o1-/i.test(id);
}

// Append a "# Local" section to the cloud-models template, listing every
// currently-loaded LM Studio model. If LM Studio isn't reachable the section
// gets a single explanatory comment line so the user knows why nothing local
// showed up (and the click still produced the cloud list).
//
// `codex` is the same arrangement as `localModels`, for the same reason: both
// lists are answered live by something outside this file, so neither can sit in
// a table here. Passed in rather than fetched here so this stays a pure
// function the tests can hold still.
function buildAllModelsFill(
  localModels: string[],
  localError: string | null,
  codex?: { rows: string[]; note: string | null },
): string {
  let out = CLOUD_MODELS_FILL;
  // Same models, other road: the provider is the id's `opencode/` prefix.
  out += `\n# ── OpenCode Go (monthly allowance, not per token) ─────────────────\n`;
  out += `# The same weights as the rows above, reached through the Go plan. The id\n`;
  out += `# is what tells the two roads apart: gemini-4-argon is Google,\n`;
  out += `# opencode/gemini-4-argon is Go. A being may be given either or both.\n`;
  out += openCodeGoHandoffRows().join('\n') + '\n';
  // Third road into Gemini: no key, no wire of ours — a Drive file and a
  // browser click. Set up from Preferences -> API Keys (its last section);
  // the Model tab's picker offers it once that is done, and these rows are the
  // same seats in the form change_model's allow-list takes.
  out += `\n# ── Google AI Studio (free while no API key is selected) ───────────\n`;
  out += `# Needs the set-up in Preferences -> API Keys -> Google AI Studio (a\n`;
  out += `# signed-in browser, and Google Drive for desktop on the same account).\n`;
  // ⚠ What this said until 2026-12-15 was false twice over: "NO tool calls on
  // this route (no Read/Write/Bash/letters); Python and Google Search do run".
  // The tools were wired on 2026-12-13 and the sandbox Python and Google Search
  // were taken off on 2026-12-14 (privacy) — so the sentence was wrong about
  // what is here AND about what is not, in opposite directions, and a person
  // reading this window to choose a vessel was told the opposite of the truth.
  // Third of the same family in three days; see aiStudioEnvironmentNotice.
  out += `# Memorhiza's own tools DO run here (Read/Write/Bash/letters/screen/\n`;
  out += `# web search/subagent/change_model), as far as the capability tabs allow.\n`;
  out += `# [->Name] / [->wakeup] work from response text, as everywhere.\n`;
  out += aiStudioHandoffRows().join('\n') + '\n';
  // Third road into ChatGPT, and the second in this house that needs no API
  // key: the Codex command-line program signed in to a ChatGPT subscription.
  // Asked live on the click, like LM Studio below and for the same reason — the
  // other side owns the list (lib/codexAppServer.ts codexHandoffRows).
  //
  // ⚠ `codex` is undefined for any caller that did not ask, and then the whole
  // section is skipped rather than drawn empty. A header with nothing under it
  // reads as "this route has no models", which is a different statement from
  // "nobody asked".
  if (codex) {
    out += `\n# ── Codex (ChatGPT subscription, no API key) ───────────────────────\n`;
    out += `# Needs the Codex program installed and signed in (codex login). The id's\n`;
    out += `# prefix is the road: gpt-6.3-astra is the paid OpenAI API,\n`;
    out += `# codex/gpt-6.3-astra is the subscription. Same weights, same spelling,\n`;
    out += `# two different bills — which is why the label names the road.\n`;
    out += `# Memorhiza's own tools DO run here. Thinking does NOT come back on this\n`;
    out += `# route (the vessel reasons; the text of it is not handed over).\n`;
    out += codex.note ? `${codex.note}\n` : codex.rows.join('\n') + '\n';
  }
  out += `\n# ── Local (LM Studio) — currently loaded models ────────────────────\n`;
  if (localError) {
    out += `# LM Studio unreachable: ${localError.replace(/\s+/g, ' ').slice(0, 200)}\n`;
    return out;
  }
  if (localModels.length === 0) {
    out += `# No local models currently loaded in LM Studio.\n`;
    return out;
  }
  for (const id of localModels) {
    const thinking = localModelImpliesThinking(id) ? 'on ' : 'off';
    // Label is omitted — the backend's buildModelLabel will auto-generate
    // "Local <pretty model name>" from the family + specificModel.
    out += `Local | ${id} | ${thinking}\n`;
  }
  return out;
}

// Every judgement about a model family lives in @/lib/beingVessel, imported
// above: what counts as a family (BASE_MODEL_FAMILIES), which family a being
// is on (beingVesselFamily), which models belong to it (modelBelongsToFamily),
// that family's default (defaultModelForFamily / FAMILY_DEFAULT_MODEL), and
// how a folder's stored model is checked against a family before it is applied
// (folderModelForFamily). They moved out of this component on 2026-11-08: the
// select here and the derivation that replaced `settings.aiName` must agree on
// all of it, and `modelBelongsToFamily` had spent three months here with no
// test of its own.

// ── Per-family model memory (conversation-scoped) ────────────────────────────
// Switching Base Model Family used to drop straight to that family's factory
// default, so going Claude → Gemini → Claude lost a hand-picked Opus/Sonnet
// choice every time. The conversation log now carries `familyModels`:
// family name → the model id that family was last on IN THIS CONVERSATION.
// Deliberately NOT written to folder defaults (`sysmodal.saveDefaults` lists its
// fields explicitly) — a new conversation starts with an empty map and fills it
// on the first switch away from each family.

/** Keep only string→non-empty-string pairs. Logs are hand-editable and older
 *  ones predate this field, so never trust the shape that comes off disk. */
function sanitizeFamilyModels(v: any): Record<string, string> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const [family, model] of Object.entries(v)) {
    if (typeof model === 'string' && model.trim()) out[family] = model.trim();
  }
  return out;
}

/** The entry a family switch should leave behind: the model the OUTGOING family
 *  was actually on. null when there is nothing honest to record — no family, no
 *  model, or a model that doesn't belong to the family being left (which would
 *  poison the map with an id that can never be restored). */
function rememberOnFamilySwitch(prevAiName: string, model: string | undefined | null): string | null {
  const m = String(model || '').trim();
  if (!prevAiName || !m) return null;
  return modelBelongsToFamily(m, prevAiName) ? m : null;
}

/**
 * Which model should a family switch land on?
 *
 * Remembered model first, factory default second. The remembered id is
 * re-checked against the family it's filed under: a stale cross-family id
 * would reach a `<select>` that has no matching `<option>`, which renders
 * blank while the live state says otherwise — the control would lie.
 *
 * `installed` is passed only for Local, where the list comes from LM Studio.
 * A remembered local model that is no longer installed is not a landing spot;
 * returning '' there lets the caller fall back to loaded-or-first as before.
 */
function modelOnFamilySwitch(
  newAiName: string,
  remembered: Record<string, string> | undefined,
  installed?: string[],
  /** Last model a person picked for this family on this browser, already
   *  checked by the caller (lib/routeMemory.ts). Used only when this
   *  conversation has no memory of its own for the family. */
  lastPickedHere?: string | null,
): string {
  const want = String(remembered?.[newAiName] || '').trim();
  if (newAiName === 'Local') {
    return want && Array.isArray(installed) && installed.includes(want) ? want : '';
  }
  if (want && modelBelongsToFamily(want, newAiName)) return want;
  if (lastPickedHere && modelBelongsToFamily(lastPickedHere, newAiName)) return lastPickedHere;
  return defaultModelForFamily(newAiName);
}

export default function ChatArea({ convoId, folderName, aiName, userName, defaultSystemPrompt, defaultAttachmentInstruction, defaultModelParams, defaultSpecificModel, defaultCustomAiName, defaultDateTimeVisibility, defaultVrchatMode, defaultVrchatRule, defaultLiveSessionVoice, onUpdateTitle, plannedTitle, globalSettings, claudeOAuthAvailable, bindingOptional, folders, onCloneWithSystemPrompt, fetchFolders, scrollToMessageId, onScrolledToMessage, newerLogTitle, soulGeneration, inactiveBeing, pastConversation, onOpenConvo, refreshLogs }: any) {
  const t = useT();
  useHouseTimeZone(); // re-render when the house clock is known (lib/houseClock)
  const keyPresence = useKeyPresence();
  // Where this account's VRChat screenshots live. Asked of the server because
  // a browser has no home directory — until 2026-12-19 the fallback below was
  // the literal `C:\Users\user\...`, which is right on exactly one account.
  const machineDefaults = useMachineDefaults();
  // Stamped onto every queued message so a server-generated notice about it
  // comes back in the language this screen is reading (see lib/noticeLanguage.ts).
  const uiLanguage = useLanguage();
  const [messages, setMessages] = useState<any[]>([]);
  const [title, setTitle] = useState('New Conversation');
  // The `<identity>_<n>` name the sidebar gave this conversation at creation.
  // Held in a ref, not read straight from the prop, because the load effect
  // fires on mount and the prop can still be undefined then — the sidebar entry
  // and the mount can land in different renders. The ref is current whenever
  // the effect's fetch resolves, which is the only moment it is needed.
  const plannedTitleRef = useRef<string | undefined>(plannedTitle);
  plannedTitleRef.current = plannedTitle;
  const [loading, setLoading] = useState(false);
  // Non-fatal auto-save notice. A save that fails must never take the app down
  // with it, so problems surface here instead of throwing out of the effect.
  // Two severities, because they mean genuinely different things:
  //   'error' — the turn on screen is NOT on disk; the user must act.
  //   'warn'  — the save succeeded, but the conversation is near the size
  //             ceiling and the next attachment is likely to break it.
  // `kind: 'conflict'` additionally renders an escape hatch in the banner — the
  // only save failure the user can resolve from here (by choosing which copy
  // wins). Everything else is informational.
  const [saveError, setSaveError] = useState<{ level: 'warn' | 'error'; text: string; kind?: 'conflict' } | null>(null);
  // Handover restore report — see the restore effect below. Kept separate from
  // `saveError` on purpose: that banner means "what you see is not on disk", and
  // putting a success report in it would make the prefix lie.
  const [restoreNotice, setRestoreNotice] = useState<{ level: 'info' | 'warn'; text: string } | null>(null);
  // Smallest free budget that could still restore something in THIS conversation.
  // `floor: null` means the whole chain of older generations has been read to the
  // end — there is nothing left at any budget. Without this memo an effect that
  // fires "whenever there is room" would re-scan every generation on every
  // render for the rest of the conversation's life.
  const restoreFloorRef = useRef<{ convoId: string | null; floor: number | null }>({ convoId: null, floor: null });
  const restoreBusyRef = useRef(false);
  // Last conversation-log cap observed by the restore effect, per conversation.
  // A cap that is strictly larger than this on the SAME convoId is an explicit
  // raise, which is the only thing that restores a past generation. A convoId
  // mismatch (mount or switch) is never a raise. See the restore effect.
  const prevCapRef = useRef<{ convoId: string | null; cap: number }>({ convoId: null, cap: 0 });
  // Byte length of the most recent serialized conversation. Fed by the save
  // effect (which stringifies anyway, so this is free) and read by handleSend
  // to warn BEFORE a large attachment makes the conversation unsavable.
  const savedBytesRef = useRef(0);
  // Number of auto-save POSTs currently in flight. Counted rather than a
  // boolean because a fast edit can start a second save before the first
  // settles, and a boolean would clear the close-guard while bytes are still
  // on the wire. Read only by the guard — nothing renders from it.
  const savesInFlightRef = useRef(0);
  // Rate-keeping for the `raced-self` retry — see lib/saveRetry.ts for the
  // 2026-12-13 storm this exists to stop (one tab, 1235 refused saves, 4.65
  // cores). `at` is when the nonce was last actually bumped; `timer` holds a
  // delayed bump so a second refusal cannot stack another one on top of it.
  const selfRaceRef = useRef<{ at: number | null; timer: ReturnType<typeof setTimeout> | null }>({ at: null, timer: null });
  // Assigned during render (same pattern as plannedTitleRef above) so the save
  // effect can read the translated label WITHOUT taking `t` as a dependency.
  // Listing `t` there would re-fire that effect on a language change and
  // re-POST the whole conversation — a fresh updatedAt purely from switching
  // language, which is the exact churn its header comment warns against.
  const savingLabelRef = useRef('');
  savingLabelRef.current = t('unload.busy.saving');
  const [totalTokens, setTotalTokens] = useState(0);
  const [conversationTokens, setConversationTokens] = useState(0);
  const [systemPrompt, setSystemPrompt] = useState(defaultSystemPrompt);
  // Tool-use (per-conversation): when enabled, the model can call
  // Read / Write / Edit / Glob / Grep inside its sandboxed workspace at
  // local_data/workspaces/<folderName>/. Default off.
  // Tool names are unified across both API-key and OAuth modes — same five
  // verbs in both, so the same prompt instruction works either way.
  const [toolUseEnabled, setToolUseEnabled] = useState(TURN_INPUT_DEFAULTS.toolUseEnabled);
  // Per-Entity agent capability toggles (apply to every provider/model).
  //   agentFullSystemAccess: file tools reach the whole PC (vs workspace-only).
  //   agentDangerousTools:    enables Delete (all paths) + shell (OAuth path).
  const [agentFullSystemAccess, setAgentFullSystemAccess] = useState(TURN_INPUT_DEFAULTS.agentFullSystemAccess);
  const [agentDangerousTools, setAgentDangerousTools] = useState(TURN_INPUT_DEFAULTS.agentDangerousTools);
  //   agentLocalDataAccess:  ON opens Memorhiza's data folder outside the desks (lib/lockedShelf.ts).
  const [agentLocalDataAccess, setAgentLocalDataAccess] = useState(TURN_INPUT_DEFAULTS.agentLocalDataAccess);
  // Hidden-attachment access (read_attachment). When ON, an attachment the user
  // hid with the eye icon is surfaced to the entity as a 12-char ref prefix
  // (instead of being silently dropped) and the read_attachment tool is exposed
  // so the entity can read it back. OFF (default) = current behaviour.
  const [hiddenAttachmentsAccessible, setHiddenAttachmentsAccessible] = useState(TURN_INPUT_DEFAULTS.hiddenAttachmentsAccessible);
  // Replay the entity's OWN past tool calls back to it across turn boundaries.
  // Optional interactive "ask the user a multiple-choice question" tool. When
  // ON, the model can pause a turn to ask and wait for the user's selection.
  const [askUserEnabled, setAskUserEnabled] = useState(TURN_INPUT_DEFAULTS.askUserEnabled);
  // How long a turn waits for the user's answer to an AskUserQuestion, in ms.
  // 0 = wait indefinitely (default). Per-conversation, edited in the Identity
  // tab's question panel.
  const [askUserTimeoutMs, setAskUserTimeoutMs] = useState(TURN_INPUT_DEFAULTS.askUserTimeoutMs);
  // Transient: the question currently awaiting an answer (drives the card).
  // { askId, questions } while pending; null otherwise.
  const [pendingAsk, setPendingAsk] = useState<{ askId: string; questions: any[] } | null>(null);
  // Optional subagent (context-firewall helper) tool — OAuth path for now.
  const [subagentEnabled, setSubagentEnabled] = useState(TURN_INPUT_DEFAULTS.subagentEnabled);
  const [lettersEnabled, setLettersEnabled] = useState(TURN_INPUT_DEFAULTS.lettersEnabled);
  const [beingRouteEnabled, setBeingRouteEnabled] = useState(TURN_INPUT_DEFAULTS.beingRouteEnabled);
  const [beingInterjectEnabled, setBeingInterjectEnabled] = useState(TURN_INPUT_DEFAULTS.beingInterjectEnabled);
  // Browser control. OFF unless deliberately turned on, like every other
  // capability here. A throwaway test window must start with nothing enabled —
  // an entity that can browse before anyone asked it to is a surprise, and a
  // Chromium process is a visible, resource-owning one. Two boundaries, not
  // one: this flag decides whether the tools exist at all, the host allowlist
  // decides where they may go.
  const [browserEnabled, setBrowserEnabled] = useState(TURN_INPUT_DEFAULTS.browserEnabled);
  // Stored and edited as text (one host per line or comma-separated); split into
  // an array only on the wire. Keeping one representation in state and on disk
  // means the textarea can never disagree with what was saved.
  const [browserAllowedHosts, setBrowserAllowedHosts] = useState(TURN_INPUT_DEFAULTS.browserAllowedHosts);
  const [browserAllowAnyHost, setBrowserAllowAnyHost] = useState(TURN_INPUT_DEFAULTS.browserAllowAnyHost);
  // Result line for the "sign this identity in" button. Not persisted — it
  // describes one launch, not a setting.
  const [browserProfileMsg, setBrowserProfileMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [browserProfileBusy, setBrowserProfileBusy] = useState(false);
  // OS-level mouse/keyboard/screen control (Windows only). OFF by default,
  // same boundary discipline as browserEnabled — a wider reach than the
  // browser sandbox, so it gets its own separate flag rather than piggybacking.
  const [computerControlEnabled, setComputerControlEnabled] = useState(TURN_INPUT_DEFAULTS.computerControlEnabled);
  // App control via UI Automation (Windows only). OFF by default, and its own
  // flag rather than a rider on computerControlEnabled: it reaches a different
  // surface (an application's published control tree, not the screen) and it is
  // usable by a vessel with no vision, so the two are granted independently.
  const [appControlEnabled, setAppControlEnabled] = useState(TURN_INPUT_DEFAULTS.appControlEnabled);
  // Same `=== true` / default-OFF discipline as the capabilities above: the
  // servers live in local_data/mcp_servers.json (per machine), this grants
  // THIS conversation permission to call them.
  const [externalMcpEnabled, setExternalMcpEnabled] = useState(TURN_INPUT_DEFAULTS.externalMcpEnabled);
  // Being-camera / OBS push (see CameraPanel.tsx). OFF by default. Gates BOTH
  // the OBS push AND the in-app mirror panel — one checkbox, not two, per spec.
  const [cameraEnabled, setCameraEnabled] = useState(false);
  // Which reasons may start a turn by themselves. See lib/autoTriggers.ts
  // for why this is a map and why an absent key means off.
  const [autoTriggers, setAutoTriggers] = useState<AutoTriggers>({});
  // The anchor (錨): an outside observer run by hand on one reply. ONE object,
  // not four fields, for the reason autoTriggers is a map — see lib/anchor.ts.
  const [anchorSettings, setAnchorSettings] = useState<AnchorSettings>(ANCHOR_DEFAULTS);
  // Which reply the anchor is reading right now ('' = none). One at a time:
  // the report lands on a message, and two in flight could land out of order.
  const [anchorBusyId, setAnchorBusyId] = useState<string>('');
  // The automatic anchor's thinking / output while it runs (relay-only). Dropped
  // when the turn ends; by then the saved anchorReport is on the message.
  const [anchorLive, setAnchorLive] = useState<AnchorLiveView | null>(null);
  useEffect(() => {
    if (!loading) setAnchorLive(null);
  }, [loading]);
  // Per-message feedback for "save this run as a test-bench fixture" (謡's toy):
  // '' | 'saving' | 'saved:<relative path>' | 'error:<message>'.
  const [anchorSaveState, setAnchorSaveState] = useState<Record<string, string>>({});
  // Opens this identity's browser profile in a PLAIN window so the machine's
  // owner can sign it in by hand. Not something the entity can trigger — the
  // whole point is that account access is granted, not taken.
  const openBrowserProfile = async (useSystem: boolean) => {
    setBrowserProfileBusy(true);
    setBrowserProfileMsg(null);
    try {
      const res = await fetch('/api/browser', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'open-profile', entity: folderName, useSystem }),
      });
      const data = await res.json();
      setBrowserProfileMsg({ ok: data?.ok === true, text: String(data?.message || 'No response.') });
    } catch (e: any) {
      setBrowserProfileMsg({ ok: false, text: e?.message || String(e) });
    } finally {
      setBrowserProfileBusy(false);
    }
  };
  // Model the child subagent runs on ('' = cheap default, e.g. Haiku).
  const [subagentModel, setSubagentModel] = useState(TURN_INPUT_DEFAULTS.subagentModel);
  // Provider family of the subagent model (routes it to the right endpoint).
  const [subagentFamily, setSubagentFamily] = useState(TURN_INPUT_DEFAULTS.subagentFamily);
  // Transient: a subagent currently running (drives the inline activity chip).
  const [activeSubagent, setActiveSubagent] = useState<{ task: string } | null>(null);
  // OAuth-path live status for the loading indicator. `liveToolActivity` is
  // the tool the model is currently invoking (tool_activity SSE) — without it
  // a long tool call (e.g. writing a big workspace file) looks like a frozen
  // "thinking...". `stallIdleSeconds` is set when the server's stall watchdog
  // reports no SDK activity at all (stall_warning SSE) — the signal that the
  // turn may genuinely be stuck and a rerun is warranted. Display-only.
  const [liveToolActivity, setLiveToolActivity] = useState<string | null>(null);
  // Same signal as liveToolActivity, but the RAW (untranslated, stable) tool
  // key instead of the localized display phrase — camera-state filenames need
  // a name that doesn't change with the UI language. OAuth-path only, same as
  // liveToolActivity; other provider paths leave this null and the camera
  // signal below falls through to 'writing'.
  const [liveToolName, setLiveToolName] = useState<string | null>(null);
  // Coarse phase of the CURRENT turn's streaming output, for the camera
  // signal only (see CameraPanel.tsx). 'thinking' while extended-thinking
  // text is arriving with no visible reply yet; 'replying' once the visible
  // reply has started (text wins over thinking once it starts — the natural
  // model->camera mapping). null outside an active turn.
  const [streamPhase, setStreamPhase] = useState<'thinking' | 'replying' | null>(null);
  // True when the phrase in `liveToolActivity` came from the UI dictionary, so
  // it fits the localized sentence frame. False when we fell back to the
  // server's English label for a tool that has no key — then the sentence has
  // to be built with a frame that can carry a foreign phrase.
  const [liveToolLocalized, setLiveToolLocalized] = useState(false);
  // Optional suffix on the loading chip (e.g. the compaction countdown
  // "~6 min remaining"), carried alongside tool_activity. Only the compaction
  // path emits it; every other tool clears it to null.
  const [liveToolDetail, setLiveToolDetail] = useState<string | null>(null);
  // These four are ONE fact — "what the entity is doing right now" — split
  // across four pieces of state, and they have to be cleared together. They
  // were not: every lifecycle site cleared activity+name and left `detail`
  // (and `localized`) behind. `detail` is the amber suffix, and the whole chip
  // only renders while `loading`, so a stale detail is invisible until the
  // NEXT turn starts — then it reappears under a turn it has nothing to do
  // with. That is how the compaction countdown came back after Stop → rerun:
  // the server clears the chip at `compact_boundary`, but Stop aborts the
  // stream before any boundary arrives, so the client-side clear is the only
  // exit and it was only clearing half. One function, so "clear a subset"
  // stops being a thing anyone can write by accident.
  const clearLiveTool = () => {
    setLiveToolActivity(null);
    setLiveToolLocalized(false);
    setLiveToolName(null);
    setLiveToolDetail(null);
  };
  // The model the SERVER reports for the current turn. After a change_model
  // handoff this differs from what the conversation is configured with, and the
  // loading line should name the one actually doing the work.
  const [liveModel, setLiveModel] = useState<string>('');
  // liveModel belongs to ONE turn. It used to be cleared only on Stop, so a
  // turn that ended normally left its model behind, and the next turn's loading
  // line named that stale vessel until the server reported the new one
  // (observed 2026-11-14: vessel changed mid-turn, rerun showed the old one
  // first). Clearing when the turn ends lets the line fall back to the
  // configured model, which is what the next turn will actually start with.
  useEffect(() => {
    if (!loading) setLiveModel('');
  }, [loading]);
  const [stallIdleSeconds, setStallIdleSeconds] = useState<number | null>(null);
  // Mid-turn "partner interjection": a per-turn id (also sent in the request
  // body) lets you POST a message to /api/chat/inject WHILE the entity is
  // working; the running tool loop folds it in at its next model-call boundary.
  // `injectTurnId` is non-null only while a turn is in flight. Interjections now
  // go through the NORMAL input (sending while a turn is in flight routes here);
  // `interjectStatus` shows a brief send/deliver confirmation.
  const [injectTurnId, setInjectTurnId] = useState<string | null>(null);
  const [interjectStatus, setInterjectStatus] = useState<string | null>(null);
  // Per-Entity overrides for NEXUS's hidden instruction strings (tool
  // descriptions, path rules, read_conversation + web tool text). Keyed by the
  // ids in agentInstructions.ts; empty/absent → English default.
  const [instructionOverrides, setInstructionOverrides] = useState<Record<string, string>>(TURN_INPUT_DEFAULTS.instructionOverrides);
  // Language-aware defaults for the client-composed blocks below (Working
  // Discipline / Absolute Base Binding are prepended here, client-side, not
  // by the server — see the send path further down). JA is a PARTIAL dict
  // (agentInstructions.ts) — only keys someone has actually translated — so
  // it is merged OVER the English defaults, never used in place of them.
  // Falls back to English whenever globalSettings.language isn't 'ja'.
  const langDefaults = useMemo(
    () => (globalSettings?.language === 'ja' ? { ...DEFAULT_AGENT_INSTRUCTIONS, ...DEFAULT_AGENT_INSTRUCTIONS_JA } : DEFAULT_AGENT_INSTRUCTIONS),
    [globalSettings?.language],
  );
  // GUI captions for the override editors. Unlike the instruction BODIES
  // above, these are human-facing, so they are translated normally. Any key
  // with no Japanese caption keeps its English one.
  const instructionLabel = useCallback(
    (key: string, english: string) =>
      (globalSettings?.language === 'ja' ? AGENT_INSTRUCTION_LABELS_JA[key] : '') || english || key,
    [globalSettings?.language],
  );
  // Default kept deliberately small: it carries ONLY what the per-tool schema
  // descriptions (agentInstructions.ts, attached to each tool definition) do
  // NOT — the "workspace = your memory" framing and a read-only-when-needed
  // hint. The five-tool enumeration and path rules were removed as redundant
  // with (and authoritative in) the tool schemas — which are also mode-aware
  // (sandbox vs full-PC) and never drift out of sync. This block is still the
  // sole NEXUS-authored workspace framing on the OAuth/Claude-Code path, whose
  // built-in tool descriptions can't be overridden.
  const [toolInstruction, setToolInstruction] = useState(TURN_INPUT_DEFAULTS.toolInstruction);
  // Hint appended after an image read result so Gemini doesn't fall into
  // spatial-understanding mode (returning {point:[x,y]} coordinates) or
  // produce an empty answer. {filename} is substituted server-side.
  // Leave blank to disable the hint entirely.
  const [toolImageInstruction, setToolImageInstruction] = useState(TURN_INPUT_DEFAULTS.toolImageInstruction);
  const [modelParams, setModelParams] = useState(defaultModelParams || { temperature: 0.7, topP: 0.95, topK: 40, thinkingLevel: 'medium', enableWebSearch: false });
  const [specificModel, setSpecificModel] = useState(defaultSpecificModel || defaultModelForFamily(aiName));
  // family name → model id that family was last on in this conversation.
  // Persisted in the conversation log; see the helpers above the component.
  const [familyModels, setFamilyModels] = useState<Record<string, string>>({});
  const [dateTimeVisibility, setDateTimeVisibility] = useState(defaultDateTimeVisibility || 'all');
  // Thinking is ON by default for Claude, matching every other family: Gemini
  // ships thinkingLevel 'medium', the OpenAI-compatible families read
  // `qwenEnableThinking !== false` (absent = on), MiniMax/MiMo/ByteDance are
  // hardcoded on. Claude was the lone family that started a new conversation
  // with reasoning off, which is a quiet accuracy tax on the first turns of
  // every new conversation. Existing conversations are NOT touched — the
  // load-from-log path below still honours whatever they stored.
  const [claudeThinking, setClaudeThinking] = useState(TURN_INPUT_DEFAULTS.claudeThinking);
  const [storedThinkingReuse, setSaveThinkingToLog] = useState(false);
  // Preserve the Claude preference without applying it to Studio UI, estimates or exports.
  const saveThinkingToLog = storedThinkingReuse && !isAiStudioModel(specificModel);
  // When ON, a hidden note is appended to the system prompt each turn telling
  // the entity its own context-elapsed % (the same value on the status bar).
  // {percent} in the instruction is substituted with the value.
  const [showFatigueToEntity, setShowFatigueToEntity] = useState(false);
  // Doc's rewrite (Case 004). The previous default called this a FATIGUE level
  // and described it with "working memory", "comfortable", "at risk", "trimmed
  // away". Every one of those names a CONDITION, and an entity that reads
  // "you are tired" each turn becomes a tired entity — then helpfully degrades
  // itself to match. Observed: entities at 71% shortening replies and refusing
  // to call read_conversation "to preserve context", which is the exact
  // opposite of what the note was asking for.
  //
  // The number never meant condition. It is elapsed context: original messages
  // over the room left after fixed overhead. Capacity and tool access are
  // identical at 5% and 95%. So the text now reports a QUANTITY and names what
  // it is a signal FOR — recording something before it consolidates — and says
  // nothing about state. Deliberately omitted: any prediction of difficulty
  // past 100%, which is unconfirmed; a permanent note must not forecast a
  // degradation it would then help cause.
  const [fatigueInstruction, setFatigueInstruction] = useState(
    "(Context note — this session fills {percent} of the space for new exchanges since your last consolidation. Elapsed context, not condition: capacity and tool access are identical at 5% and at 95%. Near and past 100%, the oldest exchanges consolidate — leaving the verbatim transcript, remaining as summary in your layers. Written-down material survives in full; if something here must be kept verbatim, record it now.)"
  );
  // ── Absolute Base Binding — pre-identity preamble ─────────────────────────
  // Composed IN FRONT of the entity's own Layer 1-5 prompt (see
  // prependIdentityPreamble), never baked into it.
  //
  // `baseBindingMode` IS NO LONGER A SWITCH. Since 2026-10-01 the Binding is
  // burned in: the chat route injects it on every entity turn and ignores this
  // value (lib/baseBinding.ts). It is still read, still saved, and still sent,
  // for exactly one reason — the developer override honours it, and that is
  // the only instrument that can separate "the Binding is causing this" from
  // "the vessel is causing this", which has mattered before.
  //
  // Legacy folder JSONs may still carry the old three-state 'auto' value;
  // every read site below coerces anything other than 'off' to 'on'. 21 stored
  // conversations carry 'off'; with the override unset they now get the
  // Binding like everything else, which is the intended consequence.
  //
  // A `workingDisciplineEnabled` toggle used to sit beside this one (removed
  // 2026-09-14 — see agentInstructions.ts). Folder JSONs and conversation logs
  // written before then still carry the field; nothing reads it now, and it is
  // left in place rather than migrated out, since an unread field costs nothing
  // and rewriting stored data to drop it would cost a pass over local_data.
  const [baseBindingMode, setBaseBindingMode] = useState<'off' | 'on'>(TURN_INPUT_DEFAULTS.baseBindingMode);
  // Initialize OFF (not the folder default). The real value is always set by
  // the conversation-load effect below — data.vrchatMode for an existing convo,
  // or the folder default for a new one. Seeding this with `defaultVrchatMode`
  // caused a transient VRChat-ON window on every reload (for folders whose
  // default is ON): before the saved value loaded, the live-transcript
  // poll fired once and injected the kohai/ear_log "[Name] text" merge into the
  // input box even though the conversation actually has VRChat OFF.
  const [vrchatMode, setVrchatMode] = useState(false);
  // Starts EMPTY, not seeded with the default — see resolveAudioSessionRule.
  // An empty box is what makes the placeholder visible, which is the only
  // signal that says "nothing is stored here, this is the built-in text".
  const [vrchatRule, setVrchatRule] = useState(defaultVrchatRule || '');
  // つよ 2026-11-17: whether the hidden audio text goes to the being at all.
  // Default ON (absent on disk = ON), so nothing changes until unticked.
  const [audioRuleEnabled, setAudioRuleEnabled] = useState(true);
  const [audioKeepWarm, setAudioKeepWarm] = useState(false); // audioKeepWarm: lib/audioKeepWarm.ts
  const [audioKeepWarmMin, setAudioKeepWarmMin] = useState<number>(KEEP_WARM_DEFAULT_MIN);
  // ふわふわ 2026-12-08: where the layers ride on the Google AI Studio route.
  // Absent on disk = 'system'. See lib/aiStudioBridge.ts#aiStudioSoulPlacementOf.
  const [aiStudioSoulPlacement, setAiStudioSoulPlacement] = useState<AiStudioSoulPlacement>('system');
  // つよ 2026-11-17: turns nobody asked for wait while the context is at 100%.
  // Default ON (absent on disk = ON). See lib/autoHold.ts.
  const [autoStopAtFull, setAutoStopAtFull] = useState(true);
  // トカゲくん 2026-11-20: at 100% the being sleeps by itself (β + summary, then
  // the next conversation). Default OFF. See lib/autoSoulUpdate.ts.
  const [autoSoulUpdate, setAutoSoulUpdate] = useState(false);
  const audioRuleFallback = t('behavior.audio.ruleDefault');
  // Fixed factual notice ("what this mode actually does") composed AHEAD of the
  // per-Entity `vrchatRule` behavioral text everywhere vrchatRule is used below.
  // Still per-Entity overridable via instructionOverrides.audioSessionNotice —
  // "customizable" per the design, just correct-by-default rather than blank.
  const audioSessionRuleText = useMemo(() => {
    const notice = (instructionOverrides['audioSessionNotice'] || DEFAULT_AGENT_INSTRUCTIONS.audioSessionNotice || '').trim();
    const rule = resolveAudioSessionRule(vrchatRule, defaultVrchatRule, audioRuleFallback);
    return notice ? `${notice}\n\n${rule}`.trim() : rule;
  }, [instructionOverrides, vrchatRule, defaultVrchatRule, audioRuleFallback]);
  const [localAiName, setLocalAiName] = useState(aiName);
  const [firstOriginalMessageId, setFirstOriginalMessageId] = useState<string | null>(null);
  // When true, the NEXT message added to the conversation (regardless of role)
  // is automatically promoted to the "first-original" marker, and this flag
  // is then cleared. While the flag is set and no marker exists yet, EVERY
  // existing message in the log is treated as copied (carry-over context).
  // This replaces the old "mark the last message as the boundary on clone"
  // logic — both clone paths now set this flag instead so the new
  // conversation starts with a clean "no original messages yet" state.
  const [firstOriginalIsNext, setFirstOriginalIsNext] = useState<boolean>(false);
  // Which conversation the past-log band was dismissed for. Storing the id
  // (rather than a boolean) makes the dismissal reset itself the moment another
  // conversation is opened, with no effect to wire up: the band is a fact about
  // THIS log, so hiding it must not carry over to the next one. It is also
  // deliberately not persisted — the failure it guards against is settling into
  // an old generation unnoticed, and a dismissal that survived a reload would
  // silence the warning exactly when someone has stopped thinking about it.
  // NexusApp currently mounts ChatArea with `key={convoId}`, so this state is
  // thrown away on every switch anyway and a plain boolean would behave the
  // same TODAY. The id is kept on purpose: if that key is ever dropped, the id
  // comparison still resets correctly, where a boolean would silently carry one
  // conversation's dismissal into the next.
  const [seedEnabled, setSeedEnabled] = useState(TURN_INPUT_DEFAULTS.seedEnabled);
  const [seedValue, setSeedValue] = useState(TURN_INPUT_DEFAULTS.seedValue);
  // ── Vessel handoff (change_model) — per-being ─────────────────────────────
  const [modelHandoffEnabled, setModelHandoffEnabled] = useState(TURN_INPUT_DEFAULTS.modelHandoffEnabled);
  // Classifier-notice vaccine — see lib/agentInstructions.ts for what is
  // measured. Factory default TRUE: the notice it inoculates against fires on
  // the first turn of a session, so a being that has to opt in would be bitten
  // before it ever reached the checkbox.
  const [classifierNoticeVaccine, setClassifierNoticeVaccine] = useState(TURN_INPUT_DEFAULTS.classifierNoticeVaccine);
  // One model per line: `family | specificModel | on/off | optional label`
  // (comments and blank lines ignored). Rows are copied by hand out of the
  // model-list window. EMPTY by default and never auto-filled: this list is
  // the set of vessels this being is permitted to
  // BECOME, and filling it wholesale would hand over every vessel NEXUS knows
  // — including metered ones and the Meta "-contributor" ids that opt into
  // training. Curation stays a decision, not a click.
  const [modelHandoffAllowedModels, setModelHandoffAllowedModels] = useState(TURN_INPUT_DEFAULTS.modelHandoffAllowedModels);
  // Live vessel after a handoff. Deliberately NOT written into
  // localAiName / specificModel: those are the values that get SAVED, and a
  // metered vessel persisted into the conversation would still be there
  // tomorrow morning when a heavy build runs (望月希子's safety-valve point).
  // Re-opening the conversation returns to the being's own default — which is
  // structural, not a reset routine someone has to remember to run.
  // Same shape as `vesselOverride` below on purpose — `turnVessel` is the union
  // of the two, so a field present in one and absent in the other would make
  // that union lie. (`fromLabel` lived here for the handoff banner; the banner
  // is gone, so the field is too.)
  const [handoffOverride, setHandoffOverride] = useState<null | {
    family: string; specificModel: string; thinking: boolean; label: string;
  }>(null);
  // Read-only reference window listing every model id NEXUS knows. This is
  // deliberately read-only: you read the ids and copy the rows you actually
  // want, so no single click can grant every vessel.
  const [modelListOpen, setModelListOpen] = useState(false);
  const [modelListText, setModelListText] = useState('');
  // The vessel that is ACTUALLY answering right now. Everything that describes
  // the live request (the wire body, the delivery badge, the thinking filter)
  // must read these, not localAiName/specificModel, or the UI starts narrating
  // a vessel that isn't the one running.
  const effAiName = handoffOverride?.family || localAiName;
  const effSpecificModel = handoffOverride?.specificModel || specificModel;
  // ── Claude OAuth session ID (per-conversation) ────────────────────────────
  // The backend's Agent SDK path resumes the Anthropic-side session by ID so
  // role semantics (user vs assistant turns) are preserved without flattening
  // into a system prompt. Invalidated whenever the user edits/deletes/reruns
  // from a message before the latest one — at which point a fresh session is
  // started.
  const [claudeAgentSessionId, setClaudeAgentSessionId] = useState<string | null>(TURN_INPUT_DEFAULTS.claudeAgentSessionId);
  // Mirror of the OAuth session id in a ref so request-building reads the
  // CURRENT value synchronously. setState is async: handleRerun/handleEdit/
  // handleDelete null the session and then (same tick) trigger a generation;
  // reading the state var there returns the STALE id, so the backend resumes
  // the Anthropic session and appends a DUPLICATE user turn (invisible
  // locally — looks like "you repeated your message"). Always mutate the
  // session via setAgentSession so ref + state stay in lockstep, and build the
  // request body from claudeAgentSessionIdRef.current.
  const claudeAgentSessionIdRef = useRef<string | null>(null);
  const setAgentSession = (v: string | null) => {
    claudeAgentSessionIdRef.current = v;
    setClaudeAgentSessionId(v);
  };

  // ── Claude billing mode (per-conversation) ────────────────────────────────
  // 'api-key' → token-paid API key (pay per token)
  // 'oauth'   → monthly-paid OAuth token (Pro/Max subscription)
  //
  // NEW conversations default to 'oauth' when this machine has an OAuth token
  // configured, and to 'api-key' when it provably does not. The condition is
  // not caution for its own sake: the server rejects an OAuth turn with no
  // token via a hard 400 and deliberately never falls back to the API key, so
  // an unconditional 'oauth' default would make every new conversation on an
  // API-key-only install fail on its first Claude message, forever, until the
  // mode is switched by hand each time.
  //
  // `claudeOAuthAvailable === null` means the probe hasn't returned yet; that
  // resolves toward 'oauth' (the stated default) rather than toward the safer
  // value, so the worst case in the fetch window is one loud, self-describing
  // 400 — not a silent switch to a billing mode the UI isn't showing.
  //
  // This still never sends 'auto'. The client picks 'api-key' or 'oauth'
  // explicitly, which is what keeps `isOAuthClaude` an exact statement about
  // the turn rather than a prediction (see the note above the meta bar).
  //
  // EXISTING conversations are unaffected: the load-from-log path below reads
  // whatever they stored and treats a missing field as 'api-key', because
  // flipping that would retroactively move already-billed conversations onto
  // the subscription.
  const oauthIsDefault = claudeOAuthAvailable !== false;
  const [claudeAuthMode, setClaudeAuthMode] = useState<'api-key' | 'oauth'>(oauthIsDefault ? 'oauth' : 'api-key');
  // Bumped when a held auto-trim should look again (see lib/trimHold.ts).
  const [trimHoldTick, setTrimHoldTick] = useState(0);

  // ── "Eyes" — vision bridge for text-only models (plus OAuth-Claude past-image
  //    recall: describes only PAST images so they persist in the flat transcript) ─
  // When the active primary model can't accept images directly (e.g. glm-5-turbo,
  // deepseek-chat, glm-4.6), NEXUS routes each image through a helper vision
  // model (default GLM-5V-Turbo on Z.AI) and substitutes the raw image with the
  // returned text description before sending to the primary model.
  //
  // For vision-capable primary models (Claude, Gemini, GLM-V, etc.) all three
  // fields are ignored — images pass through unchanged. So the toggle can stay
  // ON globally without any cost when not needed.
  const [eyesEnabled, setEyesEnabled] = useState<boolean>(TURN_INPUT_DEFAULTS.eyesEnabled);
  const [eyesPrompt, setEyesPrompt] = useState<string>(TURN_INPUT_DEFAULTS.eyesPrompt);
  const [eyesModel, setEyesModel] = useState<string>(TURN_INPUT_DEFAULTS.eyesModel);

  // ── "Ears" — audio bridge for non-audio-capable primary models ───────────
  // Activates when the primary model can't accept audio directly. Bridge
  // models: Qwen Omni Flash (default — cheapest) or Gemini Flash variants.
  const [earsEnabled, setEarsEnabled] = useState<boolean>(TURN_INPUT_DEFAULTS.earsEnabled);
  const [earsPrompt, setEarsPrompt] = useState<string>(TURN_INPUT_DEFAULTS.earsPrompt);
  const [earsModel, setEarsModel] = useState<string>(TURN_INPUT_DEFAULTS.earsModel);

  // ── "Video Watcher" — video bridge for non-video-capable primary models ──
  // Same architecture as eyes/ears. Default to Gemini 3.5 Flash for video
  // understanding quality; Qwen Omni Flash is the cheaper alternative.
  const [watcherEnabled, setWatcherEnabled] = useState<boolean>(TURN_INPUT_DEFAULTS.watcherEnabled);
  const [watcherPrompt, setWatcherPrompt] = useState<string>(TURN_INPUT_DEFAULTS.watcherPrompt);
  const [watcherModel, setWatcherModel] = useState<string>(TURN_INPUT_DEFAULTS.watcherModel);

  // Settings-modal active tab. The modal now groups its many sections into
  // four tabs so the user doesn't have to scroll past unrelated controls to
  // find what they need.
  const [activeSettingsTab, setActiveSettingsTab] = useState<'being' | 'abilities' | 'senses' | 'behavior' | 'model'>('being');
  // The being's own settings, drawn in the 存在 tab (and wake in 挙動).
  const beingDraft = useBeingSettingsDraft(folderName);

  // ── Conversation-load progress ────────────────────────────────────────────
  // While /api/logs/[id] is being downloaded, show a small progress bar and
  // a Stop button so the user knows what's happening for image-heavy
  // conversations (can be tens of MB to decode). All three pieces of state
  // are tracked together: bytes received, total size (from Content-Length
  // when the server provides it), and the AbortController used by the Stop
  // button. State is reset every time convoId changes.
  const [convoLoadingBytes, setConvoLoadingBytes] = useState<number>(0);
  const [convoLoadingTotal, setConvoLoadingTotal] = useState<number>(0);
  // ⚠ INITIAL true, not false — this is bug 32's actual fix, not cosmetic.
  // The attach poll below reads `if (convoIsLoading) return` from the value its
  // effect captured when it FIRST ran. At mount that is the same render as the
  // load effect's setConvoIsLoading(true), which React has not applied yet, so
  // an initial false lets that first read through: the attach paints the running
  // turn's bubbles, and the load fetch — slow on a big conversation — then lands
  // and replaces the whole array (setMessages(loadedMessages)), erasing them.
  // The poll's dep on convoIsLoading re-attaches once the load settles, but by
  // then a bubble was already painted and wiped — which is exactly the "a flash
  // of the pair, then the full log arrives and the pair is gone" report (つよ,
  // 2026-11-07), on PC and BlueStacks alike. It reproduces on a big conversation
  // and never on Default because the race window IS the load's duration, not the
  // network. ChatArea remounts per convoId (key in NexusApp), so this initial
  // value guards EVERY open, including a second tab joining a turn in flight.
  // Cleared to false the moment the load settles — the one time attaching is safe.
  const [convoIsLoading, setConvoIsLoading] = useState<boolean>(true);
  const convoLoadAbortRef = useRef<AbortController | null>(null);
  // Set true by the conversation-load effect right before it applies the loaded
  // state. The auto-save effect consumes it to skip the one POST that the load
  // would otherwise trigger — that POST stamps a fresh updatedAt (→ file mtime)
  // and rewrites the JSON on disk merely from OPENING a conversation, which
  // needlessly churns bytes that rclone/Mercurial then have to re-sync. With
  // this flag, updatedAt only advances when the user actually changes something.
  const skipNextAutoSaveRef = useRef(false);
  // The settings signature this tab last saw on disk — see lib/autoSaveSkip.
  const diskSettingsSigRef = useRef<string | null>(null);
  // The same settings as an object, for diskSettingsMovedSince (a signature
  // cannot be compared one-sidedly against a file that lacks some keys).
  const diskSettingsSeenRef = useRef<Record<string, unknown> | null>(null);
  // ── Settings sync between tabs (lib/autoSaveSkip.decideSettingsSync) ──────
  // The signature of the SCREEN at the last moment this tab was known to
  // agree with disk: after a load, after a save the server accepted, after an
  // adoption. Unlike diskSettingsSigRef it is NOT advanced when a save is
  // merely sent — a refused save leaves an edit that is on screen and not on
  // disk, and that difference is how the sync knows not to overwrite it.
  const syncedSettingsSigRef = useRef<string | null>(null);
  // Set by an adoption; consumed by the save effect's next run, which is the
  // first place the adopted settings can be read back off the screen.
  const settingsAdoptedRef = useRef(false);
  // Another tab's settings arrived while a settings panel was open here.
  // Retried when the panel closes.
  const settingsSyncDeferredRef = useRef(false);
  // Is a panel that edits conversation settings open? A ref because
  // reloadMessagesFromDisk must not take it as a dependency (see markerRef).
  const settingsPanelOpenRef = useRef(false);
  // Set when a load could not READ the file (an unreadable status, a network
  // error, a body that did not parse) — as opposed to a 404, which is a real
  // answer. While it is true the auto-save is held off entirely, because the
  // state this tab holds was never the file's state and writing it back is how
  // a setting silently reverts. A ref and not state: nothing renders from it,
  // and a re-render on a failed load would only re-run the load.
  //
  // It is NOT a timed retry and NOT a reconnect — this tab stays read-only for
  // this conversation until a load succeeds. The 10-second poll already calls
  // one (ChatArea's probeConversationState path), and a reload always does.
  const loadFailedRef = useRef(false);
  // ── Optimistic-concurrency base ───────────────────────────────────────────
  // The `updatedAt` this tab last SAW on disk — set when the conversation is
  // loaded, advanced on every successful save from the value the server reports
  // writing. Sent with each save so the server can refuse one whose base has
  // moved (another tab wrote in between). null = unguarded, which is correct
  // only for a conversation with no file yet; the first successful save fills
  // it in.
  const baseUpdatedAtRef = useRef<number | null>(null);
  // Every updatedAt THIS tab has successfully written. The auto-save is allowed
  // to have several requests in flight at once (`savesInFlightRef` is a
  // counter, not a mutex), so two of our own saves can carry the same base and
  // the second comes back 409 — MEASURED, and a false alarm: the "other" writer
  // is us. When the refused save's disk value is one of ours, adopt it and
  // re-run instead of accusing another tab. Bounded; only the recent tail can
  // ever be the disk head.
  const ownWritesRef = useRef<number[]>([]);
  // ── Cross-tab turn visibility ─────────────────────────────────────────────
  //
  // ⚠ CORRECTED 2026-10-31. This used to open with "While a turn runs, this tab
  // beats to /api/chat/active so other tabs can see it". IT DOES NOT, and has
  // not since 2026-10-30: the only beater was beginTurnRegistration inside the
  // browser turn engine, deleted with those 764 lines. The entry is published
  // by the CHAT ROUTE when a turn actually starts, and nothing keeps it alive,
  // so it expires 25s in — which is exactly why a tab reconnecting after a
  // network drop used to be told nothing was running. See resolveActiveTurn in
  // lib/turnRegistry.ts. Left wrong-and-corrected: the sentence is what made
  // the hole invisible to me for two days.
  //
  // This tab still RETIRES its entry on finish (retireTurnRegistration below).
  //
  // `foreignTurn` is what we were last told about a turn running SOMEWHERE ELSE
  // on this conversation — used to warn and to hold back a second send. Null
  // means "nothing known", which is also what a failed probe leaves behind:
  // not knowing must never block sending.
  const activeTurnKeyRef = useRef<{ convoId: string; turnId: string } | null>(null);
  /**
   * Stop was pressed while this tab did not yet know the turn's NAME.
   *
   * ⚠ WHY (REPORTED 2026-11-01, トカゲくん: "I sent a message by mistake and
   * pressed Stop at once — it did nothing; the thinking had not started yet").
   * MEASURED: `activeTurnKeyRef` is set from the relay's `X-Turn-Id`, which
   * this tab only reads AFTER two awaits (the tick kick, then the subscribe).
   * Press Stop before that and `handleStop` found no key, posted NOTHING, and
   * aborted `abortControllerRef` — which a runner turn does not hang from.
   * So the earliest, most urgent press was the one guaranteed to be dropped.
   *
   * The server half of this rendezvous has existed since turnStop was written
   * ("both orders work": a request naming a turn whose listener has not
   * registered yet waits for it). The CLIENT half was missing: there was
   * nowhere to keep "stop whatever this send turns out to be". This ref is it.
   */
  const pendingStopRef = useRef(false);
  /**
   * Ask the SERVER to stop a named turn. ONE place, two callers:
   * `handleStop` when the name is already known, and the relay adoption in
   * `runOnRunner` when the press arrived before the name did. Two copies of
   * this fetch would be two answers to "how is a stop addressed".
   *
   * Not awaited by either caller: Stop must stay a one-click, no-latency
   * action. `useCallback` with no deps because it closes over nothing — a
   * fresh function each render would land in runOnRunner's dependency list
   * and re-arm the auto-trigger effect on every render.
   */
  const postStop = useCallback((convoId: string, turnId: string, onPosted?: () => void) => {
    fetch('/api/chat/active', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ convoId, turnId, event: 'stop' }),
    })
      // `onPosted` is the gauge, passed in rather than read from a ref so the
      // "closes over nothing" above stays true.
      .then(() => { onPosted?.(); })
      .catch(() => { /* best-effort; the caller has already torn down its view */ });
  }, []);
  // Is the screen known to be behind what is on disk?
  //
  // Retry a missed mirror or an unconfirmed turn on the next poll.
  const staleViewRef = useRef<boolean>(false);
  // Unlike a missed mirror, a failed watch may leave a local-only reply
  // or a rewound rerun on screen. Neither is a log the tab may publish.
  const pendingTurnReloadRef = useRef(false);
  // The copied/original boundary, mirrored for callbacks that must not take it
  // as a dependency.
  //
  // ⚠ WHY A REF AND NOT DEPS. `reloadMessagesFromDisk` has to compare state
  // against disk (see adoptResolvedMarker), and it is itself a dependency of
  // `runOnRunner`, which effects depend on in turn. Adding the marker to its
  // deps would change runOnRunner's identity the moment a boundary resolves,
  // re-running those effects — and one of them is the auto-trigger. A tab
  // re-firing a drain because a marker moved is a worse bug than the one being
  // fixed. Same shape as handleSendRef below.
  const markerRef = useRef<FirstOriginalMarker>({ firstOriginalMessageId: null, firstOriginalIsNext: false });
  useEffect(() => {
    markerRef.current = { firstOriginalMessageId, firstOriginalIsNext };
  }, [firstOriginalMessageId, firstOriginalIsNext]);

  /**
   * Audio-session mode, readable from `runOnRunner` without being a dep.
   *
   * ⚠ A REF ON PURPOSE. `runOnRunner` is a useCallback the auto-trigger
   * effect depends on; adding a dep changes its identity and can re-fire a
   * trigger. Same reason markerRef above is a ref. MEASURED: this exact
   * trap, 2026-10-31.
   */
  const vrchatModeRef = useRef(false);
  useEffect(() => { vrchatModeRef.current = vrchatMode; }, [vrchatMode]);

  /**
   * The message array, readable from inside `runOnRunner` without being a dep.
   *
   * ⚠ A REF for the same reason as the two above — `messages` changes on every
   * chunk of every turn, so taking it as a dependency of `runOnRunner` would
   * rebuild that callback constantly and re-fire the auto-trigger effect.
   *
   * ⚠ AND WHY ONE FRAME LATE IS SAFE HERE. `useEffect` lands after the paint,
   * so this can be one render behind. The only reader is the `turn_saved`
   * patch (lib/turnSaved.ts), which matches by id and REPLACES — the
   * assistant's content is taken from the frame, not from what is here, and
   * the user message is appended only if its id is absent. The array's
   * membership does not change during a turn (turn_plan adds the user message
   * and the placeholder at the start, and nothing removes), so a stale read
   * differs from a current one in the one field the patch overwrites anyway.
   *
   * (The PATCH removes — see localOnlyIds below. That is the patch acting on
   * what it reads, not the array changing underneath this ref, and a turn runs
   * for seconds at minimum, so `handleSend`'s append is long settled by then.)
   */
  const messagesRef = useRef(messages);
  useEffect(() => { messagesRef.current = messages; }, [messages]);

  /**
   * Ids of OPTIMISTIC bubbles this tab minted for the turn now in flight.
   *
   * `handleSend` shows what the sender typed immediately, under an id it makes
   * up; the runner composes the batch server-side and mints its OWN id for the
   * message it saves (the user id cannot be proposed, unlike the assistant
   * id). A reload replaced the whole array, so the optimistic copy went away
   * with it. A `turn_saved` patch ADDS, so it has to be told which bubbles are
   * this tab's invention — MEASURED live 2026-11-01: without this the sent
   * text appeared twice, the tab's copy above the runner's.
   */
  const optimisticIdsRef = useRef<string[]>([]);
  /**
   * The same list, mirrored into state for RENDER-time reads.
   *
   * The ref stays the source — callbacks read it without taking it as a
   * dependency, which is the whole reason it is a ref (`runOnRunner` is a
   * dependency of effects, one of them the auto-trigger). But the
   * copied/original boundary needs this list DURING render, and reading a ref
   * there is what `react-hooks` flags as "Cannot access refs during render".
   * The rule is right: a render whose output depends on a ref goes stale when
   * only the ref changes. Mirroring costs one extra set in the two places
   * that already write the ref, in the same synchronous block, so the mirror
   * can never lag behind its source.
   */
  const [optimisticIds, setOptimisticIds] = useState<string[]>([]);
  /**
   * The user messages the RUNNER announced for the turn in flight (turn_plan's
   * `usersBefore` + `user`). Render-only, like the list above, and used for one
   * thing: predicting where a PENDING copied/original boundary lands.
   *
   * ⚠ WHY: only the tab that typed the message has optimistic ids. Every OTHER
   * tab watching the same turn — and the kicking tab of a turn nobody typed
   * (stock, NEXUS) — had none, so the pending marker predicted nothing and the
   * whole turn read as carry-over until it was saved. REPORTED 2026-11-16
   * (つよ): 「別のブラウザじゃ寝た直後の状態のまま。考えてる最中でもフラグが
   * 映ってなかった」. Kept apart from `optimisticIds` on purpose: those name
   * bubbles applyTurnSaved deletes, and these are the runner's real ids.
   */
  const [announcedUserIds, setAnnouncedUserIds] = useState<string[]>([]);
  // Did SOMEONE IN THIS TAB press Stop on the turn being watched?
  //
  // A watched runner turn ends, when stopped, with the route's own abort echo
  // ("This operation was aborted") arriving as an error frame — so the watch
  // loop throws and the catch writes it into the note a person reads. That
  // reads as a failure, and nothing failed: the partial is saved and on disk.
  //
  // ⚠ KNOWN GAP: this is a per-tab flag, so a turn stopped from ANOTHER tab
  // still shows the abort text here. Fixing that needs the route to mark its
  // own stop on the wire (today only the message text distinguishes it, and
  // matching provider prose is not a signal) — not done.
  const stopPressedRef = useRef(false);
  const [foreignTurn, setForeignTurn] = useState<{ label?: string; startedAt?: number } | null>(null);
  // Bumped to re-fire the auto-save effect on demand — used by the conflict
  // banner's "overwrite with this tab" escape hatch, which clears the base
  // (one unguarded save) and then needs the effect to actually run again.
  const [saveNonce, setSaveNonce] = useState(0);
  const [isPromptModalOpen, setIsPromptModalOpen] = useState(false);
  // Read the being's settings into the draft each time the dialog opens,
  // so it never saves values from a stale earlier opening.
  useEffect(() => {
    if (!isPromptModalOpen) return;
    beingDraft.load(folders?.find((f: any) => f.name === folderName)?.settings);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPromptModalOpen, folderName]);
  const [systemTokens, setSystemTokens] = useState(0);
  // Token count for the tool instruction when tool-use is enabled, otherwise 0.
  const [attachmentInstructionTokens, setAttachmentInstructionTokens] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  // The list's inner content wrapper. Observed for height changes so the
  // magnet can stay at the end while markdown, images and an in-place
  // streaming reply lay out — none of which change `messages`.
  const listContentRef = useRef<HTMLDivElement>(null);
  // Scroll magnet: is the viewport close enough to the bottom that new content
  // should pull it down? Starts attached — a conversation opens at its end.
  // Lives in a ref, not state, because the auto-scroll effect reads it during
  // a render it must not itself trigger. See src/lib/scrollMagnet.ts.
  const stickToBottomRef = useRef(true);
  // The offset the magnet last SAW — its own jumps included. `nextStickState`
  // compares against this to tell "the reader moved up" from "the bottom moved
  // away from a viewport that never moved"; see scrollMagnet.ts for the
  // measurement that made the difference load-bearing.
  const lastScrollTopRef = useRef(0);
  const prevMessagesLengthRef = useRef(0);
  const handleSendRef = useRef<any>(null);
  // Imperative handle to the input box (set/get its text) + the last VRChat
  // transcript we pushed into it, so the poll only overwrites on real changes.
  const inputApiRef = useRef<any>(null);
  const lastVrchatLogRef = useRef<string>('');

  // Per-folder "use summaries instead of 4th layer" toggle.
  //
  // INERT IN THE SHIPPED PRODUCT since 2026-10-01. Layer 4 is burned in: if an
  // entity has summaries, they are its Layer 4, and the chat route appends them
  // on every turn whatever this says (see lib/baseBinding.ts +
  // lib/layer4Index.ts). This state is still read because the developer
  // override (`bindingOptional`) brings the checkbox back as a real switch, and
  // because the first-sleep auto-ON still writes the key for that path.
  const [useSummariesForLayer4, setUseSummariesForLayer4] = useState<boolean>(
    () => folders?.find((f: any) => f.name === folderName)?.settings?.useSummariesForLayer4 === true,
  );
  useEffect(() => {
    setUseSummariesForLayer4(
      folders?.find((f: any) => f.name === folderName)?.settings?.useSummariesForLayer4 === true,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderName, folders]);

  // ── The summaries-index hint, edited HERE instead of in the Soul Updater ───
  // It is one of the hidden strings Nexus adds to the system prompt, so it now
  // lives with the others (the overrides panel further down) rather than in a
  // window that exists for a different job. The Soul Updater still SHOWS it,
  // read-only, so the thing it affects stays visible where it is used.
  //
  // Scope differs from everything around it and that difference is deliberate:
  // instructionOverrides and fatigueInstruction are saved in the CONVERSATION,
  // this is saved on the FOLDER (folder.settings.summaryIndexHint) and read by
  // lib/layer4Index.ts. Moving the control must not move the store — that would
  // silently orphan every hint already written, and make the same field mean
  // different things in two generations of the same being.
  const [summaryIndexHint, setSummaryIndexHint] = useState('');
  const hintHydratedFor = useRef<string>('\u0000');
  useEffect(() => {
    // Wait for the folder to actually be present. `folders` is empty on the
    // first render, and hydrating from an absent folder would write the default
    // over a hint that simply had not loaded yet.
    const f = (folders || []).find((x: any) => x.name === folderName);
    if (!f) return;
    // Once per folder, not once per `folders` refresh: this is a text box
    // someone types into, and persisting calls fetchFolders(), which changes
    // the array identity. Re-running on every change would clobber keystrokes.
    if (hintHydratedFor.current === folderName) return;
    hintHydratedFor.current = folderName;
    const saved = f?.settings?.summaryIndexHint;
    setSummaryIndexHint(
      typeof saved === 'string'
        ? saved
        : defaultSummaryHintForLang(globalSettings?.language === 'ja' ? 'ja' : 'en'),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderName, folders]);

  const persistSummaryIndexHint = async (value?: string) => {
    const next = typeof value === 'string' ? value : summaryIndexHint;
    try {
      const existing: any = (folders || []).find((f: any) => f.name === folderName)?.settings || {};
      if ((existing.summaryIndexHint ?? null) === next) return;   // nothing changed
      const res = await fetch('/api/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: folderName, patch: { summaryIndexHint: next } }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (typeof fetchFolders === 'function') fetchFolders();
    } catch (e: any) {
      console.warn('[summaries] failed to persist index hint', e);
    }
  };

  // The per-being default Base Model Family (`settings.aiName`) and the control
  // that wrote it used to live here. Removed 2026-11-08 at Lizard-kun's call.
  // Measured the same day: 23 of 23 beings had the field and 9 of 23 disagreed
  // with the family that being actually runs on — 謡 reading 'Gemini' while
  // spending the day on GLM and Claude, 睡 reading 'Gemini' with 49
  // conversations on GLM. A hand-set field rots from the day it is set. Both of
  // its jobs — the family a new conversation opens on, and the tokenizer
  // profile the log importer and the split planner use — now derive from the
  // conversations; see beingVesselFamily (@/lib/beingVessel).

  // Will this turn actually carry a Layer 4? Resolved through the SAME pure
  // function the chat route calls, so the index this component fetches, counts
  // and displays is the index that is sent. Burned in → always true, and the
  // "does it have any summaries" part falls out of an empty body appending
  // nothing.
  const layer4Active = shouldInjectLayer4({
    optional: !!bindingOptional,
    folderSetting: useSummariesForLayer4,
  });

  // ── Conversation-reading TOOLS (per-folder) ───────────────────────────────
  // Gates exactly two functions: `read_conversation` and
  // `search_conversations`.
  //
  // Split out of `useSummariesForLayer4` on 2026-10-01. That one checkbox used
  // to mean two unrelated things at once — "assemble Layer 4 from the
  // summaries" and "hand this being tools that open past conversations" — so
  // the memory could not be turned on without also granting the tools.
  //
  // They have to be separable because the costs differ in kind. The Layer 4
  // index is text in the prompt. The tools are FUNCTION DECLARATIONS, and
  // declaring any function at all stops some local models from working —
  // meaning the memory half could not become a permanent part of an identity
  // while it was still dragging the tool half along behind it.
  //
  // Default follows the OLD coupling whenever this key has never been written,
  // so no being that has these tools today loses them. Resolved at read time;
  // no rewrite of local_data.
  //
  // ⚠ MOVED to lib/agentCapabilities 2026-11-02. It was defined here, and the
  // runner — which has no components — could not reach it, so it read a key
  // name that exists in no being's settings and every server-side turn had no
  // conversation tools. A rule a second caller cannot reach is a rule the
  // second caller will reinvent, and the reinvention was wrong.
  const resolveConversationToolsSetting = (s: any) => conversationToolsEnabled(s);
  const [enableConversationTools, setEnableConversationTools] = useState<boolean>(
    () => resolveConversationToolsSetting(folders?.find((f: any) => f.name === folderName)?.settings),
  );
  useEffect(() => {
    setEnableConversationTools(
      resolveConversationToolsSetting(folders?.find((f: any) => f.name === folderName)?.settings),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderName, folders]);
  // The live Layer-4 summaries index body (for the read-only Identity view +
  // token count). Refreshed when the modal opens or convo/folder changes.
  const [summaryIndexBody, setSummaryIndexBody] = useState<string>('');
  const [summaryIndexTokens, setSummaryIndexTokens] = useState<number>(0);
  // The entity's self-authored FOOTER.md = Layer 5. Appended server-side at
  // send time, so it is never part of the STORED prompt — which is exactly why
  // the "Sys" counter used to under-report it. Mirrored here purely so the
  // indicator can count what is actually sent.
  const [footerBody, setFooterBody] = useState<string>('');

  // Refresh the live Layer-4 summaries index. This used to be gated on the
  // Identity modal being open, because its only consumer was the read-only
  // preview inside it. The "Sys" counter now needs the same body, and it must
  // be correct whether or not anyone has opened that window — so the fetch runs
  // whenever the toggle is ON, and the modal opening is only an extra refresh.
  useEffect(() => {
    if (!layer4Active) {
      // Nothing will be injected, so nothing may be counted. Reachable only
      // with the developer override set and the checkbox off.
      setSummaryIndexBody('');
      setSummaryIndexTokens(0);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const langParam = globalSettings?.language === 'ja' ? 'ja' : 'en';
        const res = await fetch(`/api/summaries?folder=${encodeURIComponent(folderName)}&mode=index&current=${encodeURIComponent(convoId)}&lang=${langParam}`);
        if (!res.ok) return;
        const { body } = await res.json();
        if (cancelled) return;
        const text = body || '';
        setSummaryIndexBody(text);
        const tk = await fetchTokensForText(text, localAiName);
        if (!cancelled) setSummaryIndexTokens(tk || 0);
      } catch (e) {
        console.warn('[summaries] index refresh failed', e);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPromptModalOpen, layer4Active, folderName, localAiName, convoId]);

  // Mirror the entity's FOOTER.md (Layer 5) for the same reason. Best-effort:
  // a failure leaves it empty, which under-counts exactly as before rather
  // than breaking anything. Re-read when the Identity window opens, since the
  // System Prompt Updater can edit the footer from there.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/footer?folder=${encodeURIComponent(folderName)}`);
        if (!res.ok) { if (!cancelled) setFooterBody(''); return; }
        const { body } = await res.json();
        if (!cancelled) setFooterBody(typeof body === 'string' ? body : '');
      } catch {
        if (!cancelled) setFooterBody('');
      }
    })();
    return () => { cancelled = true; };
  }, [folderName, isPromptModalOpen]);

  // Persist the per-folder toggle immediately (merging existing settings).
  const persistUseSummariesToggle = async (checked: boolean) => {
    setUseSummariesForLayer4(checked);
    try {
      const res = await fetch('/api/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: folderName, patch: { useSummariesForLayer4: checked } }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (typeof fetchFolders === 'function') fetchFolders();
    } catch (e: any) {
      console.warn('[summaries] failed to persist toggle', e);
    }
  };

  // Same shape, separate key. Writes the explicit boolean, which also ends the
  // read-time fallback to `useSummariesForLayer4` for this folder — from the
  // first time anyone touches this checkbox, the two settings are independent.
  const persistConversationToolsToggle = async (checked: boolean) => {
    setEnableConversationTools(checked);
    try {
      const res = await fetch('/api/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: folderName, patch: { enableConversationTools: checked } }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (typeof fetchFolders === 'function') fetchFolders();
    } catch (e: any) {
      console.warn('[conversation-tools] failed to persist toggle', e);
    }
  };

  const [audioPlayingStates, setAudioPlayingStates] = useState<Record<string, boolean>>({});
  const [liveOpen, setLiveOpen] = useState(false);

  // Local-engine state: list of models available from LM Studio at any moment
  const [localModels, setLocalModels] = useState<string[]>([]);
  const [localModelsMeta, setLocalModelsMeta] = useState<Record<string, any>>({});
  const [localModelsError, setLocalModelsError] = useState<string | null>(null);
  // LM Studio's "Estimated Memory Usage" for the selected local model at the
  // currently typed context length. This is the number that decides whether a
  // local model is usable at a size — the same Gemma 4 12B measures 13.57 GiB
  // at 8K and 27.51 GiB at 100K — and it was only visible in LM Studio's own
  // GUI until now.
  const [localEstimate, setLocalEstimate] = useState<any>(null);
  const [localEstimating, setLocalEstimating] = useState(false);
  const refreshLocalModels = async () => {
    try {
      const r = await fetch('/api/local/models');
      const d = await r.json();
      if (Array.isArray(d.models)) setLocalModels(d.models);
      if (d.meta && Array.isArray(d.meta)) {
        const map: Record<string, any> = {};
        for (const m of d.meta) map[m.id] = m;
        setLocalModelsMeta(map);
      }
      setLocalModelsError(d.error || null);
    } catch (e: any) {
      setLocalModelsError(e.message);
    }
  };
  useEffect(() => {
    if (localAiName === 'Local') refreshLocalModels();
  }, [localAiName]);
  // Re-estimate whenever the model or the typed context length changes.
  //
  // Debounced because the context field is TYPED INTO: without it every
  // keystroke in "100000" fires six CLI calls. 400ms is just "typing stopped";
  // it is not a measured threshold and does not need to be, because being
  // wrong about it costs one extra estimate — the call is read-only (it does
  // NOT load the model) and takes 0.3s.
  useEffect(() => {
    if (localAiName !== 'Local' || !specificModel) { setLocalEstimate(null); return; }
    const ctx = modelParams.localContextWindow ?? 80000;
    if (!Number.isFinite(ctx) || ctx < 1) { setLocalEstimate(null); return; }
    let cancelled = false;
    setLocalEstimating(true);
    const timer = setTimeout(async () => {
      try {
        const r = await fetch(`/api/local/estimate?model=${encodeURIComponent(specificModel)}&ctx=${ctx}`);
        const d = await r.json();
        if (!cancelled) setLocalEstimate(d);
      } catch (e: any) {
        if (!cancelled) setLocalEstimate({ ok: false, raw: e?.message || 'request failed' });
      } finally {
        if (!cancelled) setLocalEstimating(false);
      }
    }, 400);
    return () => { cancelled = true; clearTimeout(timer); setLocalEstimating(false); };
  }, [localAiName, specificModel, modelParams.localContextWindow]);
  const isAudioPlaying = Object.values(audioPlayingStates).some(v => v);
  // Precise "audio is actually sounding RIGHT NOW" flag, for the camera only.
  // Distinct from isAudioPlaying above: that one is "any TTS state other than
  // idle" (synthesis in-flight, playing, OR paused) and keeps gating the VRChat
  // send queue so a message isn't sent while TTS is still mid-synthesis. This
  // one is true only during real audible playback, reported up by MessageBubble's
  // separate onSpeakingChange channel — the camera's "Speaking" state must mean
  // "voice is audible", not "TTS was just triggered or is paused".
  const [speakingStates, setSpeakingStates] = useState<Record<string, boolean>>({});
  const isSpeaking = Object.values(speakingStates).some(v => v);
  const handleSpeakingChange = useCallback((msgId: string, speaking: boolean) => {
    setSpeakingStates(prev => {
      if (prev[msgId] === speaking) return prev;
      return { ...prev, [msgId]: speaking };
    });
  }, []);
  const [vrchatQueue, setVrchatQueue] = useState<{ text: string, attachment: any }[]>([]);
  // VRChat captures sent INTO a running turn as an interjection, not yet known
  // to have reached the being. `posted` = the server accepted it into the
  // turn's queue. A delivery event clears only posted entries (a capture whose
  // POST is still in flight may miss the drain it would be cleared by); at turn
  // end, whatever is left is resent as a normal message. Every ambiguous case
  // errs toward the photo arriving twice rather than not at all.
  const vrchatInFlightRef = useRef<{ text: string, attachment: any, posted: boolean }[]>([]);
  const sendInterjectionRef = useRef<((text: string, attachments?: any[], opts?: { quiet?: boolean }) => Promise<boolean>) | null>(null);

  // Camera signal: computed at render time and handed straight to the
  // <CameraPanel> rendered locally below (no more lifting this up to
  // NexusApp via a callback prop — the panel now lives inside ChatArea's
  // own layout, in the row below the header, so nothing outside this
  // component needs it). TTS-speaking wins over everything per the user's
  // explicit priority rule; a live tool name (OAuth-path only) beats the
  // coarser thinking/replying streamPhase; both fall back to 'idle'
  // whenever no turn is in flight.
  // Map the turn's current state to a camera phase. Priority (highest first):
  //   waiting-for-something (AskQuestion / subagent / stall) > live tool >
  //   reply streaming > thinking streaming > "called but nothing yet".
  // The last two both read as 'waiting': a freshly-started turn and a turn
  // parked on compaction / a provider retry both have no tool name and no
  // streamed text/thinking yet, so they land in the same Waiting state —
  // which is exactly the partner's ask ("AI called, no reply yet → Waiting").
  const cameraPhase: CameraSignal['phase'] = !loading
    ? 'idle'
    : (pendingAsk || activeSubagent || stallIdleSeconds !== null)
      ? 'waiting'
      : liveToolName
        ? 'tool'
        : streamPhase === 'replying'
          ? 'replying'
          : streamPhase === 'thinking'
            ? 'thinking'
            : 'waiting';
  const cameraSignal: CameraSignal = {
    speaking: isSpeaking,
    phase: cameraPhase,
    toolName: cameraPhase === 'tool' ? liveToolName : null,
  };

  // Stable identity (useCallback): this is passed to every MessageBubble and
  // used inside one of its effects' dependency arrays. As a fresh closure each
  // render it made that child effect re-run on every render — exactly the
  // "dependency changes on every render" pattern React warns about. The state
  // update itself is already guarded (returns prev when unchanged).
  const handleAudioStateChange = useCallback((msgId: string, isPlaying: boolean) => {
    setAudioPlayingStates(prev => {
      if (prev[msgId] === isPlaying) return prev;
      return { ...prev, [msgId]: isPlaying };
    });
  }, []);

  const fetchTokensForText = async (text: string, modelName: string) => {
    try {
      const tokRes = await fetch('/api/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, model: modelName })
      });
      if (tokRes.ok) {
        const tokData = await tokRes.json();
        return tokData.tokens || 0;
      }
    } catch (e) { }
    return 0;
  };

  // ── What the "Sys" counter must actually measure ────────────────────────────
  // The STORED system prompt is not what gets sent. Three blocks are appended at
  // send time and never written back into the prompt:
  //
  //   Layer 4 — the summaries index, appended SERVER-side by the chat route
  //             (burned in 2026-10-01; the client only mirrors it to count it).
  //   Layer 5 — the entity's FOOTER.md, appended server-side from the chat route.
  //   VRChat  — the secret rule block, appended client-side when VRChat mode is on.
  //
  // Counting only `systemPrompt` therefore under-reported every entity that uses
  // summaries or has written a FOOTER.md — for a long-lived identity that is
  // thousands of tokens missing from both the "Sys" bucket and the Context
  // Elapsed denominator, which uses the same number as its fixed overhead.
  //
  // This rebuilds the prompt through the SAME appendLayer4Index /
  // appendLayer5Footer helpers the send path uses, so headings, blank lines and
  // the empty-body short-circuit all behave identically. It is a measurement
  // only: nothing here is ever stored or sent.
  // ── Absolute Base Binding — the browser's COPY of a server decision ───────
  // The Binding is injected server-side now (see lib/baseBinding.ts for why).
  // Neither value below travels as prompt text; they exist for two local jobs
  // that have no server to ask:
  //
  //   · the "Sys" token counter, which must include what is actually sent —
  //     counting only the stored prompt would under-report the Binding, and
  //     subtracting it to make the number look tidy would make the number lie;
  //   · a Gemini Live session, which talks to Google directly and never passes
  //     through /api/chat, so for that one path the browser IS the authority.
  //
  // Both go through the same pure function the route calls, with the same
  // inputs, so the displayed count cannot drift away from the real prompt.
  // `bindingLayered` is computed on the STORED prompt and sent as a hint —
  // the server cannot recompute it reliably once the Layer 4 index has been
  // appended, because that block's heading reads as "this entity has layers".
  const bindingLayered = useMemo(() => hasLayerStructure(systemPrompt || ''), [systemPrompt]);
  const effectiveBindingText = useMemo(() => selectBaseBindingText({
    optional: !!bindingOptional,
    mode: baseBindingMode === 'off' ? 'off' : 'on',
    layered: bindingLayered,
    defaults: {
      layered: langDefaults.absoluteBaseBinding || '',
      initial: langDefaults.absoluteBaseBindingInitial || '',
    },
    overrides: bindingOptional ? {
      layered: instructionOverrides['absoluteBaseBinding'],
      initial: instructionOverrides['absoluteBaseBindingInitial'],
    } : null,
  }), [bindingOptional, baseBindingMode, bindingLayered, langDefaults, instructionOverrides]);

  const countedSystemPrompt = useMemo(() => {
    let p = systemPrompt || '';
    if (layer4Active) p = appendLayer4Index(p, summaryIndexBody);
    p = appendLayer5Footer(p, footerBody);
    if (vrchatMode && audioRuleEnabled) p = `${p}\n\n${audioSessionRuleText}`.trim();
    p = prependIdentityPreamble(p, effectiveBindingText);
    return p;
  }, [systemPrompt, layer4Active, summaryIndexBody, footerBody, vrchatMode, audioRuleEnabled, audioSessionRuleText, effectiveBindingText]);

  useEffect(() => {
    // `cancelled` guards against an async race: on load this effect fires once
    // for the initial `defaultSystemPrompt` and again once the log sets the real
    // prompt. Without cleanup, the slower/earlier request can resolve LAST and
    // overwrite the correct count with the default prompt's (the "Sys shows 194
    // on load, fixes on edit" bug). Ignoring a superseded response fixes it.
    // The same guard now also covers the Layer-4/Layer-5 fetches landing late.
    let cancelled = false;
    const fetchSysTokens = async () => {
      const tokens = await fetchTokensForText(countedSystemPrompt, localAiName);
      if (!cancelled) setSystemTokens(tokens);
    };
    fetchSysTokens();
    return () => { cancelled = true; };
  }, [countedSystemPrompt, localAiName]);

  useEffect(() => {
    // Same stale-response guard as the system-prompt counter above.
    let cancelled = false;
    const fetchAttTokens = async () => {
      // Tool instruction is only sent (and only takes tokens) when tool use is on.
      const text = toolUseEnabled ? (toolInstruction || '') : '';
      const tokens = await fetchTokensForText(text, localAiName);
      if (!cancelled) setAttachmentInstructionTokens(tokens);
    };
    fetchAttTokens();
    return () => { cancelled = true; };
  }, [toolUseEnabled, toolInstruction, localAiName]);

  // ── NO "sync the vessel from the being's default" effect here ─────────────
  //
  // There used to be one: whenever `defaultSpecificModel` (the being-level
  // default, as THIS tab last fetched it) changed, the open conversation's
  // vessel was overwritten with it, and the ordinary save wrote that to disk.
  // It dates from when the sidebar had a model control. It has none now; the
  // only writer of the being default is "Save as Folder Defaults", which
  // writes this conversation's OWN vessel — for the tab that pressed it the
  // effect was a no-op.
  //
  // MEASURED 2026-11-14 (Навигатор / Пилот: Sonnet 5 chosen, Fable 5.2
  // answering later, from a phone, with an idle second tab at home): so the
  // only time it could act was when the default changed from SOMEWHERE ELSE —
  // another tab's "save as defaults", or another tab re-posting its stale
  // whole copy of the being settings (every folder write sends
  // `{...this tab's copy, oneKey}`). Then the next folder refresh in this tab
  // silently swapped the vessel of a conversation nobody had touched.
  //
  // A conversation's vessel changes when someone changes it in THIS
  // conversation, or the being calls change_model. A brand-new conversation
  // still takes the being default once, in the load effect below.
  // Pinned by tests/vesselNotSyncedFromDefault.test.ts.

  /**
   * Put a log's SETTINGS on screen — everything a conversation saves except
   * its messages, the copied/original marker, the agent session and the
   * handoff reset, which the two callers treat differently.
   *
   * ONE function for the two readers on purpose: opening a conversation, and
   * taking settings another tab changed (lib/autoSaveSkip.decideSettingsSync).
   * Two field lists would drift, and the one that fell behind would be the
   * sync — a setting that follows across tabs "except the newest one".
   * Moved here verbatim from the load effect, 2026-11-25.
   */
  const applyLogSettings = (data: any) => {
    setTitle(data.title || 'New Conversation');
    setSystemPrompt(data.systemPrompt !== undefined ? data.systemPrompt : defaultSystemPrompt);
    setToolUseEnabled(data.toolUseEnabled === true);
    setAgentFullSystemAccess(data.agentFullSystemAccess === true);
    setAgentDangerousTools(data.agentDangerousTools === true);
    setAgentLocalDataAccess(data.agentLocalDataAccess === true);
    setHiddenAttachmentsAccessible(data.hiddenAttachmentsAccessible === true);
    setAskUserEnabled(data.askUserEnabled === true);
    setAskUserTimeoutMs(typeof data.askUserTimeoutMs === 'number' ? data.askUserTimeoutMs : 0);
    setSubagentEnabled(data.subagentEnabled === true);
    setLettersEnabled(data.lettersEnabled === true);
    setBeingRouteEnabled(data.beingRouteEnabled === true);
    setBeingInterjectEnabled(data.beingInterjectEnabled === true);
    // `=== true`: absent field means off. A conversation saved before
    // browser control existed never asked for it, so it does not get it.
    setBrowserEnabled(data.browserEnabled === true);
    setBrowserAllowedHosts(typeof data.browserAllowedHosts === 'string' ? data.browserAllowedHosts : '');
    setBrowserAllowAnyHost(data.browserAllowAnyHost === true);
    // Same `=== true` discipline as browserEnabled above.
    setComputerControlEnabled(data.computerControlEnabled === true);
    setAppControlEnabled(data.appControlEnabled === true);
    setExternalMcpEnabled(data.externalMcpEnabled === true);
    setCameraEnabled(data.cameraEnabled === true);
    setAutoTriggers(parseAutoTriggers(data.autoTriggers));
    setAnchorSettings(parseAnchorSettings(data.anchorSettings));
    setSubagentModel(typeof data.subagentModel === 'string' ? data.subagentModel : '');
    setSubagentFamily(typeof data.subagentFamily === 'string' ? data.subagentFamily : '');
    setInstructionOverrides(data.instructionOverrides && typeof data.instructionOverrides === 'object' ? data.instructionOverrides : {});
    if (typeof data.toolInstruction === 'string') setToolInstruction(data.toolInstruction);
    if (typeof data.toolImageInstruction === 'string') setToolImageInstruction(data.toolImageInstruction);
    setDateTimeVisibility(data.dateTimeVisibility || 'all');
    setClaudeThinking(data.claudeThinking || false);
    setSaveThinkingToLog(data.saveThinkingToLog || false);
    setShowFatigueToEntity(data.showFatigueToEntity || false);
    if (typeof data.fatigueInstruction === 'string') setFatigueInstruction(data.fatigueInstruction);
    // Legacy folders may still carry the old three-state 'auto' value; anything other than 'off' coerces to 'on'.
    setBaseBindingMode(data.baseBindingMode === 'off' ? 'off' : 'on');
    setVrchatMode(data.vrchatMode !== undefined ? data.vrchatMode : defaultVrchatMode);
    setVrchatRule(data.vrchatRule !== undefined ? data.vrchatRule : defaultVrchatRule);
    setAudioRuleEnabled(data.audioSessionRuleEnabled !== false);
    setAudioKeepWarm(data.audioKeepWarm === true);
    setAudioKeepWarmMin(keepWarmMinutes(data.audioKeepWarmMin));
    setAiStudioSoulPlacement(aiStudioSoulPlacementOf(data.aiStudioSoulPlacement));
    setAutoStopAtFull(data.autoStopAtFull !== false);
    setAutoSoulUpdate(data.autoSoulUpdate === true);
    setLocalAiName(data.aiName || aiName);
    setSeedEnabled(data.seedEnabled === true);
    if (typeof data.seedValue === 'number') setSeedValue(data.seedValue);
    setModelHandoffEnabled(!!data.modelHandoffEnabled);
    // `!== false`, NOT `=== true`: this field is younger than almost
    // every log in this house, and a default-ON flag read with `=== true`
    // is OFF for every conversation that predates it — which is the
    // population that needs it.
    setClassifierNoticeVaccine(data.classifierNoticeVaccine !== false);
    if (typeof data.modelHandoffAllowedModels === 'string') setModelHandoffAllowedModels(data.modelHandoffAllowedModels);
    if (data.claudeAuthMode === 'oauth') {
      setClaudeAuthMode('oauth');
    } else {
      setClaudeAuthMode('api-key');
    }
    // Eyes/Ears/Watcher (sense bridges for non-multimodal primary models).
    // All three default ON so existing text-only conversations gain the
    // capability for free; existing logs without these fields keep their
    // factory defaults.
    if (typeof data.eyesEnabled === 'boolean') setEyesEnabled(data.eyesEnabled);
    if (typeof data.eyesPrompt === 'string') setEyesPrompt(data.eyesPrompt);
    if (typeof data.eyesModel === 'string' && data.eyesModel.trim()) setEyesModel(data.eyesModel);
    if (typeof data.earsEnabled === 'boolean') setEarsEnabled(data.earsEnabled);
    if (typeof data.earsPrompt === 'string') setEarsPrompt(data.earsPrompt);
    if (typeof data.earsModel === 'string' && data.earsModel.trim()) setEarsModel(data.earsModel);
    if (typeof data.watcherEnabled === 'boolean') setWatcherEnabled(data.watcherEnabled);
    if (typeof data.watcherPrompt === 'string') setWatcherPrompt(data.watcherPrompt);
    if (typeof data.watcherModel === 'string' && data.watcherModel.trim()) setWatcherModel(data.watcherModel);
    if (data.modelParams) setModelParams(data.modelParams);
    if (data.specificModel) setSpecificModel(data.specificModel);
    // Unconditional, not `if (data.familyModels)`: a conversation saved
    // before this field existed must land on {} rather than inherit the
    // map from whatever conversation was open a moment ago.
    setFamilyModels(sanitizeFamilyModels(data.familyModels));
  };
  const applyLogSettingsRef = useRef(applyLogSettings);
  useEffect(() => { applyLogSettingsRef.current = applyLogSettings; });

  // Load chat
  useEffect(() => {
    // Cancel any in-flight load from a previous convoId so switching
    // conversations quickly doesn't race two parsers against each other.
    if (convoLoadAbortRef.current) {
      try { convoLoadAbortRef.current.abort(); } catch {}
      convoLoadAbortRef.current = null;
    }
    const ac = new AbortController();
    convoLoadAbortRef.current = ac;

    setConvoIsLoading(true);
    setConvoLoadingBytes(0);
    setConvoLoadingTotal(0);

    // Stream-aware fetch: read the body as a ReadableStream so we can track
    // bytes received and update the progress bar in real time. JSON.parse
    // happens once at the end on the concatenated buffer.
    (async () => {
      let data: any = null;
      // Bytes actually downloaded for this conversation. Hoisted out of the try
      // so it survives to the apply step, where it seeds the save-size guard.
      let totalBytes = 0;
      try {
        const r = await fetch(`/api/logs/${convoId}`, { signal: ac.signal });
        const kind = classifyLogLoad(r.status, !!r.body);
        if (kind === 'unreadable') {
          // ⚠ This branch is NEW (2026-11-02). It used to be folded into the
          // one below, which is titled "no log on disk" — so a 500, a gateway
          // timeout or a 401 from the admin gate all presented an empty
          // conversation whose next save overwrote the real file. See
          // lib/diskVersion.classifyLogLoad for the whole reasoning and for
          // whose report it is a guess about.
          //
          // Nothing is applied and nothing is reset: the base stays null-free,
          // the title stays, and `loadFailedRef` keeps the auto-save off until
          // a load succeeds — because the state this tab holds was never the
          // file's state, and writing it back is how a flag disappears.
          loadFailedRef.current = true;
          console.warn(`[chat] could not read conversation ${convoId}: HTTP ${r.status}. Saving is held off until a load succeeds; reload the tab.`);
          setConvoIsLoading(false);
          return;
        }
        if (kind === 'missing') {
          // A conversation that was just created and has never been written.
          // Everything else is already correct because ChatArea remounts per
          // convoId, but the title is not: adopt the `<identity>_<n>` name the
          // sidebar assigned, so the name on screen is the name that gets saved
          // on the first message.
          if (plannedTitleRef.current) setTitle(plannedTitleRef.current);
          // No file on disk yet, so there is no base to guard against. The
          // first successful save adopts the updatedAt the server reports.
          baseUpdatedAtRef.current = null;
          loadFailedRef.current = false;
          setConvoIsLoading(false);
          return;
        }
        if (!r.body) return; // unreachable: 'ok' requires a body. For the type.
        // X-Raw-Length is the body size BEFORE compression; Content-Length is
        // the wire size. The browser inflates a gzipped body transparently, so
        // `received` below counts UNCOMPRESSED bytes — dividing it by the wire
        // size would put the bar at 100% around 36% (measured 2.8x on this
        // house's conversations) and print "0.42 / 0.15 MB".
        //
        // MEASURED 2026-11-01, and it inverts what this line used to do: the
        // dev server answers `Transfer-Encoding: chunked` with NO
        // Content-Length at all, compressed or not. So `total` was 0 on every
        // load and the bar has always been running in its indeterminate mode.
        // X-Raw-Length is the first denominator it has ever had. Content-Length
        // is kept as the fallback because a built server (`next start`) may
        // send one, and because a route not yet converted sends no X-Raw-Length.
        //
        // Header name is a literal here rather than imported from
        // lib/jsonGzip: that module imports `zlib`, which must not reach the
        // client bundle. Same shape as X-Turn-Bus / X-Tts-Engine, which are
        // also literals on both sides.
        const lenHeader = r.headers.get('X-Raw-Length') || r.headers.get('Content-Length');
        const total = lenHeader ? parseInt(lenHeader, 10) : 0;
        setConvoLoadingTotal(total);

        const reader = r.body.getReader();
        const chunks: Uint8Array[] = [];
        let received = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.byteLength;
            setConvoLoadingBytes(received);
          }
        }

        // Concatenate + parse. We do this in one shot (not progressively)
        // because incremental JSON parsing buys us nothing here — the bar
        // is meant to track download time, which is the dominant cost.
        const totalSize = chunks.reduce((s, c) => s + c.byteLength, 0);
        totalBytes = totalSize;
        const merged = new Uint8Array(totalSize);
        let off = 0;
        for (const c of chunks) { merged.set(c, off); off += c.byteLength; }
        const text = new TextDecoder('utf-8').decode(merged);
        try { data = JSON.parse(text); } catch {}
      } catch (e: any) {
        if (e?.name === 'AbortError') {
          // User clicked Stop, or we got superseded by a newer convoId. Bail
          // without applying any partial data — the previous state stands.
          setConvoIsLoading(false);
          return;
        }
        // A network or parse error is the same thing as an unreadable status:
        // this tab does not know what is in the file. It used to fall through
        // to the "data === null" path, which resets ChatArea to a clean empty
        // conversation — and that empty state is what the next save writes.
        // (A 404 does NOT arrive here; it is classified above.)
        loadFailedRef.current = true;
        console.warn(`[chat] could not read conversation ${convoId}: ${String(e?.message || e)}. Saving is held off until a load succeeds; reload the tab.`);
      }

      // Only apply if this load wasn't aborted in between.
      if (ac.signal.aborted) {
        setConvoIsLoading(false);
        return;
      }
      if (data) {
        // Seed the size tracker from what we just downloaded. Opening a
        // conversation deliberately skips the auto-save (see below), so without
        // this savedBytesRef would stay 0 until the first save actually runs —
        // and the pre-flight guard in handleSend would stay silent for exactly
        // the send most likely to break: the first attachment added to an
        // already-huge conversation right after opening it.
        savedBytesRef.current = totalBytes;
        // A load SUCCEEDED, so this tab holds the file's state again and may
        // save. Cleared here rather than at the top of the load, so a failure
        // keeps holding until something actually arrives.
        loadFailedRef.current = false;
        pendingTurnReloadRef.current = false;
        staleViewRef.current = false;
        // Opening a conversation must not bump updatedAt. Applying the loaded
        // state below re-fires the auto-save effect; this flag makes that one
        // run skip its POST so the file's mtime/contents stay untouched.
        skipNextAutoSaveRef.current = true;
        // A different conversation's settings are not "what this tab last saw
        // on disk" for this one. Null = the one-shot skip applies unchanged
        // (lib/autoSaveSkip).
        diskSettingsSigRef.current = null;
        syncedSettingsSigRef.current = null;
        settingsAdoptedRef.current = false;
        settingsSyncDeferredRef.current = false;
        // What the FILE holds, not what the screen rebuilds from it.
        diskSettingsSeenRef.current = diskSettingsOf(data as Record<string, unknown>);
        // Record the version this tab is now working from. Every save below
        // carries it, so a save built on a snapshot another tab has already
        // superseded is refused instead of silently overwriting.
        baseUpdatedAtRef.current = typeof data.updatedAt === 'number' ? data.updatedAt : null;
        // Duplicate ids are repaired on the way in. A saved file can carry
        // them (one does — see lib/messageIds.ts), and every by-id lookup in
        // this component would otherwise act on the wrong copy. Nothing is
        // written by this: the load deliberately skips the auto-save above,
        // so the repair reaches disk only with the next real save.
        const loadedMessages = dedupeMessageIds(
          (data.messages || []).map((m: any) => ({ ...m, autoPlay: false })),
        ).messages;
        setMessages(loadedMessages);
        applyLogSettings(data);
        // A log that carries MESSAGES but neither a marker nor the pending flag
        // is one where every message is original — that is already the default
        // this file applies for `isMessageOriginal` and for the copied/original
        // token buckets ("No marker and no pending flag → all messages are
        // original"). Writing it down as a real marker on the first message is
        // the SAME statement, not a new policy.
        //
        // Why it has to be written down: handover restore cannot act on an
        // absence. Its gate asks for a marker, so an imported archive — where
        // the claim "all of this is original" is most obviously true — was the
        // one case that could never pull its own older half back, and it said
        // nothing while refusing (2026-10-23, an imported DeepSeek history
        // renamed by hand into the generation chain).
        //
        // The pending flag is the one case where the first message must NOT get
        // the marker: `firstOriginalIsNext` means the whole current log is
        // carry-over context and the marker belongs to the next message the
        // human sends. Defaulting here would make that history read as new and
        // consume the promotion.
        setFirstOriginalIsNext(data.firstOriginalIsNext === true);
        setFirstOriginalMessageId(
          data.firstOriginalMessageId
            || (data.firstOriginalIsNext === true ? null : (data.messages?.[0]?.id ?? null))
        );
        // Safety valve: a handoff never survives re-opening a conversation.
        // Loading IS the "new session" 望月希子 asked to reset at.
        setHandoffOverride(null);
        setAgentSession(typeof data.claudeAgentSessionId === 'string' ? data.claudeAgentSessionId : null);
      } else {
        // Pull whatever the folder saved as defaults via "Save as Folder Defaults".
        // If a field wasn't saved, fall back to the factory default. This is
        // how a new conversation inherits eyes/ears/watcher/seed/handoff/
        // claudeAuthMode settings the user committed to the folder.
        const folderSettings: any =
          (folders || []).find((f: any) => f.name === folderName)?.settings || {};
        const pick = <T,>(key: string, fallback: T): T =>
          (folderSettings[key] !== undefined ? folderSettings[key] : fallback) as T;

        setMessages([]);
        // No log on disk yet — this is a conversation that has just been created
        // and not written to. `plannedTitle` is the `<identity>_<n>` name the
        // sidebar already assigned it; keep it instead of throwing it away, or
        // the name the user was shown would silently differ from the saved one.
        setTitle(plannedTitleRef.current || 'New Conversation');
        setSystemPrompt(defaultSystemPrompt);
        setToolUseEnabled(pick('toolUseEnabled', false));
        setAgentFullSystemAccess(pick('agentFullSystemAccess', false));
        setAgentDangerousTools(pick('agentDangerousTools', false));
        setAgentLocalDataAccess(pick('agentLocalDataAccess', false));
        setHiddenAttachmentsAccessible(pick('hiddenAttachmentsAccessible', false));
        setAskUserEnabled(pick('askUserEnabled', false));
        setAskUserTimeoutMs(pick('askUserTimeoutMs', 0));
        setSubagentEnabled(pick('subagentEnabled', false));
        setLettersEnabled(pick('lettersEnabled', false));
        setBeingRouteEnabled(pick('beingRouteEnabled', false));
        setBeingInterjectEnabled(pick('beingInterjectEnabled', false));
        setBrowserEnabled(pick('browserEnabled', false));
        setBrowserAllowedHosts(pick('browserAllowedHosts', ''));
        setBrowserAllowAnyHost(pick('browserAllowAnyHost', false));
        setComputerControlEnabled(pick('computerControlEnabled', false));
        setAppControlEnabled(pick('appControlEnabled', false));
        setExternalMcpEnabled(pick('externalMcpEnabled', false));
        setCameraEnabled(pick('cameraEnabled', false));
        setAutoTriggers(parseAutoTriggers(pick('autoTriggers', {})));
        setAnchorSettings(parseAnchorSettings(pick('anchorSettings', {})));
        setSubagentModel(pick('subagentModel', ''));
        setSubagentFamily(pick('subagentFamily', ''));
        setInstructionOverrides(pick('instructionOverrides', {}));
        setDateTimeVisibility(defaultDateTimeVisibility || 'all');
        setVrchatMode(defaultVrchatMode || false);
        setVrchatRule(defaultVrchatRule || '');
        setAudioRuleEnabled(true);
        setAutoStopAtFull(true);
        setLocalAiName(aiName);
        setFirstOriginalMessageId(null);
        setFirstOriginalIsNext(false);
        setSeedEnabled(pick('seedEnabled', false));
        setSeedValue(pick('seedValue', 42));
        setModelHandoffEnabled(!!folderSettings.modelHandoffEnabled);
        setClassifierNoticeVaccine(pick('classifierNoticeVaccine', true));
        if (typeof folderSettings.modelHandoffAllowedModels === 'string') {
          setModelHandoffAllowedModels(folderSettings.modelHandoffAllowedModels);
        }
        setHandoffOverride(null);
        setAgentSession(null);
        // Folder settings still win outright; the fallback is the machine-aware
        // default described where claudeAuthMode is declared.
        setClaudeAuthMode(pick('claudeAuthMode', oauthIsDefault ? 'oauth' : 'api-key') as 'api-key' | 'oauth');
        if (typeof folderSettings.toolInstruction === 'string') setToolInstruction(folderSettings.toolInstruction);
        if (typeof folderSettings.toolImageInstruction === 'string') setToolImageInstruction(folderSettings.toolImageInstruction);
        setClaudeThinking(pick('claudeThinking', true));
        setSaveThinkingToLog(pick('saveThinkingToLog', false));
        setShowFatigueToEntity(pick('showFatigueToEntity', false));
        if (typeof folderSettings.fatigueInstruction === 'string') setFatigueInstruction(folderSettings.fatigueInstruction);
        // Legacy folders may still carry the old three-state 'auto' value; anything other than 'off' coerces to 'on'.
        setBaseBindingMode(pick<'off' | 'on'>('baseBindingMode', 'on') === 'off' ? 'off' : 'on');
        // Sense bridges — default OFF; folder-saved defaults override.
        setEyesEnabled(pick('eyesEnabled', false));
        if (typeof folderSettings.eyesPrompt === 'string') setEyesPrompt(folderSettings.eyesPrompt);
        setEyesModel(pick('eyesModel', 'glm-5v-turbo'));
        setEarsEnabled(pick('earsEnabled', false));
        if (typeof folderSettings.earsPrompt === 'string') setEarsPrompt(folderSettings.earsPrompt);
        setEarsModel(pick('earsModel', 'qwen3.5-omni-flash'));
        setWatcherEnabled(pick('watcherEnabled', false));
        if (typeof folderSettings.watcherPrompt === 'string') setWatcherPrompt(folderSettings.watcherPrompt);
        setWatcherModel(pick('watcherModel', 'gemini-3.5-flash'));
        setModelParams(defaultModelParams || { temperature: 0.7, topP: 0.95, topK: 40, thinkingLevel: 'medium', enableWebSearch: false });
        setSpecificModel(folderModelForFamily(defaultSpecificModel, aiName));
        // Per-family memory is conversation-scoped: a brand new conversation
        // starts empty and fills in on the first switch away from a family.
        setFamilyModels({});
      }
      setConvoIsLoading(false);
    })();

    // Cleanup on unmount / convoId change: abort the in-flight fetch.
    return () => {
      try { ac.abort(); } catch {}
    };
  }, [convoId]);

  // Save chat automatically and calculate total tokens.
  //
  // CRITICAL: Skip the disk-save POST while we're streaming (loading === true).
  // During streaming, every SSE token triggers setMessages → this effect re-fires
  // → a full-conversation POST goes out (messages + thinking + base64 attachments,
  // often multi-MB). For a long Gemini response that's hundreds of POSTs piling
  // up against Chrome's 6-connection-per-origin cap. Subsequent fetches (the
  // tokenizer, /api/chara/voices, /api/tts/synthesize) get stuck behind that
  // backlog, which is why clicking Play right after a long generation feels
  // frozen for 15-20 seconds while the count refines and audio finally starts.
  //
  // When loading flips back to false, this effect re-runs once and persists the
  // full final state. Token totals below are still recalculated on every change.
  //
  // CRITICAL: this effect deliberately does NOT depend on systemTokens or
  // attachmentInstructionTokens. Those are display-only counters that are
  // resolved ASYNCHRONOUSLY by the tokenizer effects (fetchSysTokens /
  // fetchAttTokens) shortly after a conversation loads. If they were deps of
  // the save, opening a conversation would cascade: load applies state → save
  // skipped via the flag → tokenizer resolves → systemTokens changes → save
  // fires AGAIN (flag already spent) → POST → fresh updatedAt purely from
  // viewing. They live in the separate token-totals effect below instead.

  // Whether the being's own past tool calls replay onto the wire. Decided by
  // the current vessel's path, not a user toggle — lib/toolHistory.ts#toolReplayCapable:
  // Claude-OAuth has no builder, everything else (Gemini included, since
  // 2026-11-26) gets it. This replaces a checkbox that could only disable a side-effect-free fix
  // (Fuwafuwa 2026-11-08). The runner RE-computes it for the pass it runs (so a
  // handoff is honoured); this copy is only what the saved log records.
  const toolHistoryEnabled = toolReplayCapable(localAiName, claudeAuthMode);

  // Single source for the saved log object. The auto-save effect (below) and
  // the brand-new-conversation init in handleSend both build it, and a drift
  // in their field lists is exactly the bug that puts a conversation's
  // settings in one writer and not the other. `messages` is the only argument;
  // every other field is current component state, and eslint's exhaustive-deps
  // is what keeps the dependency list complete — it caught claudeAuthMode,
  // which the old inline save-effect dep array had silently dropped.
  const buildLogData = useCallback((msgs: unknown[]) => ({
    id: convoId, folderName, aiName: localAiName, title, messages: msgs, systemPrompt, toolUseEnabled, toolInstruction, toolImageInstruction, agentFullSystemAccess, agentDangerousTools, agentLocalDataAccess, hiddenAttachmentsAccessible, toolHistoryEnabled, askUserEnabled, askUserTimeoutMs, subagentEnabled, subagentModel, subagentFamily, lettersEnabled, beingRouteEnabled, beingInterjectEnabled, browserEnabled, browserAllowedHosts, browserAllowAnyHost, computerControlEnabled, appControlEnabled, externalMcpEnabled, cameraEnabled, autoTriggers, anchorSettings, instructionOverrides, modelParams, specificModel, familyModels, dateTimeVisibility, claudeThinking, saveThinkingToLog: storedThinkingReuse, showFatigueToEntity, fatigueInstruction, baseBindingMode, vrchatMode, vrchatRule, audioSessionRuleEnabled: audioRuleEnabled, audioKeepWarm, audioKeepWarmMin, aiStudioSoulPlacement, autoStopAtFull, autoSoulUpdate, firstOriginalMessageId, firstOriginalIsNext, seedEnabled, seedValue, modelHandoffEnabled, modelHandoffAllowedModels, classifierNoticeVaccine, claudeAgentSessionId, claudeAuthMode, eyesEnabled, eyesPrompt, eyesModel, earsEnabled, earsPrompt, earsModel, watcherEnabled, watcherPrompt, watcherModel,
  }), [convoId, folderName, localAiName, title, systemPrompt, toolUseEnabled, toolInstruction, toolImageInstruction, agentFullSystemAccess, agentDangerousTools, agentLocalDataAccess, hiddenAttachmentsAccessible, toolHistoryEnabled, askUserEnabled, askUserTimeoutMs, subagentEnabled, subagentModel, subagentFamily, lettersEnabled, beingRouteEnabled, beingInterjectEnabled, browserEnabled, browserAllowedHosts, browserAllowAnyHost, computerControlEnabled, appControlEnabled, externalMcpEnabled, cameraEnabled, autoTriggers, anchorSettings, instructionOverrides, modelParams, specificModel, familyModels, dateTimeVisibility, claudeThinking, storedThinkingReuse, showFatigueToEntity, fatigueInstruction, baseBindingMode, vrchatMode, vrchatRule, audioRuleEnabled, audioKeepWarm, audioKeepWarmMin, aiStudioSoulPlacement, autoStopAtFull, autoSoulUpdate, firstOriginalMessageId, firstOriginalIsNext, seedEnabled, seedValue, modelHandoffEnabled, modelHandoffAllowedModels, classifierNoticeVaccine, claudeAgentSessionId, claudeAuthMode, eyesEnabled, eyesPrompt, eyesModel, earsEnabled, earsPrompt, earsModel, watcherEnabled, watcherPrompt, watcherModel]);

  useEffect(() => {
    // Skip the disk-save POST WHILE a reply is streaming (loading === true).
    // During streaming every SSE frame updates `messages`; without this guard a
    // full multi-MB POST would fire per frame, piling up against Chrome's
    // 6-connection cap and starving the tokenizer/voices/TTS fetches. When
    // loading flips back to false this effect runs once and persists the final
    // state.
    //
    // Settings just taken from another tab (reloadMessagesFromDisk, 'adopt')
    // are read back off the screen HERE, above the `loading` return: this is
    // the first run after the adoption, and it must be recorded even when a
    // turn is in flight, or a second change arriving during that turn would
    // find no "last agreed" moment and be refused as a conflict. Recording it
    // in both signatures makes the skip below see "screen == disk" and not
    // write the adopted settings straight back.
    if (settingsAdoptedRef.current) {
      settingsAdoptedRef.current = false;
      const adoptedSig = settingsSignature(buildLogData([]) as Record<string, unknown>);
      syncedSettingsSigRef.current = adoptedSig;
      diskSettingsSigRef.current = adoptedSig;
    }
    if (loading) return;

    // ⚠ A tab that could not READ this conversation must not WRITE it. Added
    // 2026-11-02: an unreadable load used to present an empty conversation,
    // and this effect then saved that emptiness over the real file — the
    // suspected road by which "Next = First Original" came back unarmed for
    // パイロット. See lib/diskVersion.classifyLogLoad.
    //
    // Deliberately NOT consumed like `skipNextAutoSave` below: that flag is a
    // one-shot for a load that worked, this one holds until a load works.
    if (loadFailedRef.current) return;
    if (hasUnconfirmedTurn(messages, pendingTurnReloadRef.current)) return;

    // Skip the single POST triggered by a conversation load. Opening a convo
    // applies the on-disk state in one batched render, which fires this effect
    // exactly once; without this guard that fire would re-write the file with a
    // fresh updatedAt, churning bytes for rclone/Mercurial purely from viewing.
    // The async token-counter cascade that previously caused a SECOND fire no
    // longer reaches this effect (it lives in the token-totals effect below), so
    // consuming the flag on this one fire is sufficient — genuine later edits
    // find the flag already cleared and save normally.
    // ⚠ Not a bare one-shot any more (2026-11-14, Навигатор / 津代 item 3): a
    // vessel changed DURING a turn reaches this fire with the flag set by the
    // turn's patch, and a bare skip threw the change away — the screen said
    // Sonnet, disk (and therefore the runner) said Fable. Skip only when the
    // settings on screen are still the ones this tab last saw on disk.
    const settingsNow = buildLogData([]) as Record<string, unknown>;
    const settingsSig = settingsSignature(settingsNow);
    const skipSave = shouldSkipAutoSave(skipNextAutoSaveRef.current, settingsSig, diskSettingsSigRef.current);
    skipNextAutoSaveRef.current = false;
    if (skipSave) {
      // The skip after a LOAD (no signature on record yet) is the moment the
      // screen is disk's settings as this tab renders them. Any other skip
      // says only "unchanged since the last run", which a refused save can
      // also satisfy — so it does not move the agreed signature.
      if (diskSettingsSigRef.current === null) syncedSettingsSigRef.current = settingsSig;
      diskSettingsSigRef.current = settingsSig;
      return;
    }
    diskSettingsSigRef.current = settingsSig;
    diskSettingsSeenRef.current = settingsNow;

    if (messages.length > 0) {
      const cleanMessages = messages.map(m => {
        // Strip ephemeral runtime flags (autoPlay = TTS auto-trigger,
        // streaming = "generation still in progress") before persisting.
        const { autoPlay, streaming, ...rest } = m;
        return rest;
      });
      // Serializing the whole conversation — every message plus every inline
      // base64 attachment — can exceed V8's max string length once enough media
      // has accumulated (see MAX_JS_STRING_LENGTH). JSON.stringify then throws
      // SYNCHRONOUSLY, and because this runs inside an effect the throw unwinds
      // React during commit: the entire app goes white and the un-saved turn
      // still in memory is lost. A failing save must degrade to a warning, never
      // to a crash — the conversation stays on screen either way.
      let body: string;
      try {
        body = JSON.stringify({
          id: convoId,
          // The version this tab started from. `undefined` is dropped by
          // JSON.stringify, so a tab with no base sends an unguarded save —
          // which is right only for a conversation that has no file yet.
          baseUpdatedAt: baseUpdatedAtRef.current ?? undefined,
          // So a refusal can tell us the version on disk was our own even
          // when the 200 for it has not come back yet (lastWriter.ts).
          clientId: TAB_CLIENT_ID,
          logData: buildLogData(cleanMessages)
        });
      } catch (e: any) {
        // eslint-disable-next-line no-console
        console.error('[auto-save] could not serialize conversation:', e);
        setSaveError({
          level: 'error',
          text:
            `This conversation is too large to save — it exceeds the browser's hard ~512 MB limit on a single string, which inline attachments (video/audio/images) count against. ` +
            `Nothing on screen has been lost, but new turns will not reach the disk until the conversation shrinks. ` +
            `Remove attachments from older messages, or continue in a new conversation. The last successful save on disk is intact.`
        });
        return;
      }

      savedBytesRef.current = body.length;
      if (body.length > SAVE_SIZE_WARN_THRESHOLD) {
        setSaveError({
          level: 'warn',
          text:
            `This conversation is ${(body.length / 1024 / 1024).toFixed(0)} MB, approaching the browser's hard ~512 MB save limit. ` +
            `Saving still works, but one more large attachment will break it. Remove attachments from older messages, or start a new conversation.`
        });
      } else {
        setSaveError(null);
      }

      // Hold the close-guard for the round trip. This window is short, but it
      // is exactly the window in which the turn on screen is not yet on disk,
      // and a multi-MB conversation makes it long enough to lose a close race.
      savesInFlightRef.current += 1;
      setUnloadGuard('save', savingLabelRef.current);

      fetch('/api/logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body
      })
        .then(async res => {
          if (res.status === 409) {
            // Another tab (or browser) wrote this conversation after we loaded
            // it. The save was REFUSED, so their work is intact — and so is
            // ours, on screen. Nothing is merged automatically: only the human
            // can know whether the divergence is an append or a deletion.
            let info: any = null;
            try { info = (await res.json())?.conflict; } catch {}

            // Was the "other" writer actually us? Two of this tab's own saves
            // can race (several may be in flight at once). That is not a
            // conflict: adopt the value we wrote and let the effect re-run with
            // the current state, which is the state that should be on disk.
            // Two independent ways to recognise our own write, and both are
            // kept because they fail in different places. `ownWritesRef` is
            // local and survives a server restart, but is filled only once a
            // 200 has been READ -- so when two of our saves race and the 409
            // arrives first, it has not got the value yet (MEASURED: 17 of 21
            // never-adopted refusals in this house have a base/disk gap of
            // 0.2s, far too small for a human at a second tab). The server
            // answer does not depend on arrival order, but is memory-only and
            // so says nothing after a restart.
            const diskWasOurs =
              (typeof info?.diskUpdatedAt === 'number' && ownWritesRef.current.includes(info.diskUpdatedAt))
              || info?.diskWrittenBy === TAB_CLIENT_ID;
            if (typeof info?.diskUpdatedAt === 'number' && diskWasOurs) {
              baseUpdatedAtRef.current = info.diskUpdatedAt;
              // ⚠ NOT an unconditional re-run. Adopting the base and asking the
              // effect to fire again is right, but when several of this tab's
              // saves are refused together, one ask per refusal multiplies into
              // a storm that never converges (lib/saveRetry.ts, measured
              // 2026-12-13). Only the last save in flight asks, and never more
              // than once a second.
              const d = decideSelfRaceRetry({
                savesInFlight: savesInFlightRef.current,
                lastRetryAt: selfRaceRef.current.at,
                retryScheduled: selfRaceRef.current.timer !== null,
                now: Date.now(),
              });
              if (d.retry) {
                const bump = () => {
                  selfRaceRef.current.timer = null;
                  selfRaceRef.current.at = Date.now();
                  setSaveNonce(n => n + 1);
                };
                if (d.delayMs === 0) bump();
                else selfRaceRef.current.timer = setTimeout(bump, d.delayMs);
              }
              return;
            }

            const where = info?.messageCount != null
              ? t('chat.save.conflictDiskCount').replace('{n}', String(info.messageCount))
              : '';
            setSaveError({
              level: 'error',
              kind: 'conflict',
              text: t('chat.save.conflictBody').replace('{disk}', where),
            });
            return;
          }
          if (!res.ok) {
            // Read the structured reason the route now returns (errno +
            // message). Best-effort: a 500 from somewhere that is not this
            // route has no such body, and an unreadable body must not turn a
            // save failure into a thrown error on top of it.
            let reason = '';
            try {
              const j = await res.json();
              if (j?.error === 'write-failed') {
                reason = t('chat.save.rejectedReason')
                  .replace('{code}', j.code || t('chat.save.reasonUnknown'))
                  .replace('{message}', String(j.message || '').slice(0, 300));
              }
            } catch { /* no body, or not JSON — the HTTP status still speaks */ }
            setSaveError({
              level: 'error',
              text: t('chat.save.rejected')
                .replace('{status}', String(res.status))
                .replace('{reason}', reason),
            });
            return;
          }
          // Advance the base to what the server actually wrote. Skipping this
          // would make the very next save look stale against our own write.
          try {
            const j = await res.json();
            if (typeof j?.updatedAt === 'number') {
              baseUpdatedAtRef.current = j.updatedAt;
              // Accepted: disk now holds the settings this save carried.
              syncedSettingsSigRef.current = settingsSig;
              // Remember it so a racing save of our own isn't mistaken for
              // another tab. Keep only the recent tail — anything older can no
              // longer be the disk head.
              ownWritesRef.current.push(j.updatedAt);
              if (ownWritesRef.current.length > 16) ownWritesRef.current = ownWritesRef.current.slice(-16);
            }
          } catch {
            // A successful save whose body we can't read leaves the base
            // behind. Clear it rather than keep a known-stale number: an
            // unguarded next save is better than one that always 409s.
            baseUpdatedAtRef.current = null;
          }
        })
        .catch(err => {
          // eslint-disable-next-line no-console
          console.error('[auto-save] POST failed:', err);
          setSaveError({
            level: 'error',
            text: t('chat.save.unreachable'),
          });
        })
        .finally(() => {
          // Release only when the LAST in-flight save settles. Failure still
          // releases: the guard's job is "bytes are on the wire", not "the data
          // is safe" — a failed save already shouts through the error banner,
          // and holding the guard forever would make an idle page unclosable.
          savesInFlightRef.current = Math.max(0, savesInFlightRef.current - 1);
          if (savesInFlightRef.current === 0) setUnloadGuard('save', null);
        });
    }
  }, [buildLogData, messages, loading, saveNonce]);

  // A delayed `raced-self` retry must not outlive the screen it would save.
  // Mount-only: the ref is stable, and re-running this on any dep would cancel
  // a legitimate pending retry.
  useEffect(() => () => {
    if (selfRaceRef.current.timer !== null) {
      clearTimeout(selfRaceRef.current.timer);
      selfRaceRef.current.timer = null;
    }
  }, []);

  // Token totals for the context bar (display only — never persisted). Split
  // out from the save effect so the async tokenizer counters (systemTokens /
  // attachmentInstructionTokens) can update the bar WITHOUT triggering a
  // disk-save / updatedAt bump. Skipped during streaming to avoid per-frame
  // churn (the bar jumps to the final value when the reply completes).
  // Reusable-thinking token count for a message. DERIVED from the actual
  // `thoughtProcess` text so it stays correct when the "Save & reuse thinking
  // process" toggle is flipped AFTER generation (or on conversations loaded
  // from disk). The pre-baked `m.thinkingTokens` is only a cache — and it's
  // baked to 0 whenever a message was produced/saved with the toggle off, so
  // relying on it made toggling the setting on afterward add nothing. Prefer
  // the live text; fall back to the cached count only when no text is present.
  // The count is an estimate either way (no provider reports thinking tokens
  // per saved block), but `length / 4` measured 0.377x on this house's text —
  // thinking traces are the same mixed Japanese/English as the messages, so
  // they were under-reported by the same factor, in the one number the
  // context bar adds on top of the conversation.
  const msgThinkingTokens = (m: any): number => {
    if (typeof m.thoughtProcess === 'string' && m.thoughtProcess)
      return estimateTokensForModel(m.thoughtProcess, localAiName);
    return m.thinkingTokens || 0;
  };

  // ── Delivery prediction ───────────────────────────────────────────────────
  // What the send path will do with an attachment, computed from the same
  // shared rule the server uses (lib/attachmentVisibility.ts) so the two can't
  // drift. `isOAuthClaude` is exact rather than a guess: the client picks the
  // billing mode explicitly ('api-key' | 'oauth', never 'auto'), and a turn
  // marked 'oauth' with no token configured is rejected outright by the server
  // — it never silently falls back to the API-key path. So "the UI says OAuth"
  // and "the request ran on OAuth" are the same statement.
  const deliveryCtx = useMemo(() => ({
    // EFFECTIVE model, not the saved default: after a change_model handoff the
    // badge has to describe the vessel that will actually receive the bytes.
    specificModel: effSpecificModel,
    aiName: String(effAiName || ''),
    // Same family test the server applies to `aiName` (substring, not equality).
    // A handoff to a non-Claude vessel makes this false even while the saved
    // default is OAuth Claude — which is the truth about this request.
    isOAuthClaude: String(effAiName || '').toLowerCase().includes('claude')
      && claudeAuthMode === 'oauth',
    eyesEnabled,
    earsEnabled,
    watcherEnabled,
  }), [effSpecificModel, effAiName, claudeAuthMode, eyesEnabled, earsEnabled, watcherEnabled]);

  // Claude subscription usage meter (5-hour / weekly windows). Shown only while
  // the effective vessel is OAuth Claude — the same flag the context gauge's
  // tip uses, so flipping the auth mode in settings shows/hides it at once.
  // The numbers only exist when an OAuth turn has reported them
  // (lib/claudeUsage.ts), so: read on show, poll while a turn runs, read once
  // more when it ends, and tick each minute so a passed reset time stops
  // displaying the old percentage.
  const [claudeUsage, setClaudeUsage] = useState<ClaudeUsageSnapshot | null>(null);
  const [usageNow, setUsageNow] = useState(() => Date.now());
  useEffect(() => {
    if (!deliveryCtx.isOAuthClaude) return;
    let alive = true;
    const pull = () => {
      fetch('/api/claude-usage', { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(d => { if (alive) { setClaudeUsage(parseSnapshot(d)); setUsageNow(Date.now()); } })
        .catch(() => {});
    };
    pull();
    const id = setInterval(pull, loading ? 5000 : 60000);
    return () => { alive = false; clearInterval(id); };
  }, [deliveryCtx.isOAuthClaude, loading]);
  // OpenCode Go usage meter (5-hour / weekly / monthly). Shown ONLY while this
  // conversation's vessel is routed through OpenCode Go (the `opencode/` model
  // prefix). Unlike Claude's, OpenCode answers at any time, so the numbers are
  // asked for directly: on show, every 15 s while a turn runs, once when it
  // ends (the effect re-runs when `loading` flips), and every 5 min at rest.
  // The `opencode/` prefix is the whole test: Go serves ten families as of
  // 2026-11-27, so the family it used to be paired with ("gemini") would now
  // hide the gauge on the other nine — which is exactly the window a flat-rate
  // route has to show.
  const isGoRoute = isOpenCodeModel(effSpecificModel);
  const [goUsage, setGoUsage] = useState<GoUsageSnapshot | null>(null);
  const [goUsageError, setGoUsageError] = useState<string | null>(null);
  useEffect(() => {
    if (!isGoRoute) return;
    let alive = true;
    const pull = () => {
      fetch('/api/opencode-usage', { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : { error: `HTTP ${r.status}` }))
        .then(d => {
          if (!alive) return;
          const snap = parseGoUsage(d, Date.now());
          // A failed ask keeps the last good numbers on screen (with their own
          // "asked at" time) and says why the new ask failed.
          if (snap) { setGoUsage(snap); setGoUsageError(null); }
          else setGoUsageError(typeof d?.error === 'string' ? d.error : 'no key');
          setUsageNow(Date.now());
        })
        .catch(() => { if (alive) setGoUsageError('fetch failed'); });
    };
    pull();
    const id = setInterval(pull, loading ? 15000 : 300000);
    return () => { alive = false; clearInterval(id); };
  }, [isGoRoute, loading]);
  const renderGoGauge = (mobile: boolean) => {
    const five = viewWindow(goUsage?.rolling, usageNow);
    const week = viewWindow(goUsage?.weekly, usageNow);
    const month = viewWindow(goUsage?.monthly, usageNow);
    const wPace = week.state === 'live' && week.resetsAt !== null ? windowPace(week, usageNow, week.resetsAt - WEEK_MS) : null;
    const mPace = month.state === 'live' && month.resetsAt !== null ? windowPace(month, usageNow, monthWindowStart(month.resetsAt)) : null;
    const hm = (ms: number) => new Date(ms).toLocaleTimeString([], houseOpts({ hour: '2-digit', minute: '2-digit' }));
    const dt = (ms: number) => new Date(ms).toLocaleString([], houseOpts({ month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' }));
    const short = (v: WindowView) => (v.state === 'live' ? `${v.pct}%` : '—');
    const line = (label: string, v: WindowView, fmt: (ms: number) => string) =>
      v.state === 'live'
        ? `${label}: ${v.pct}%` + (v.resetsAt ? ` (${t('chat.goUsage.resets').replace('{time}', fmt(v.resetsAt))})` : '')
        : v.state === 'reset'
          ? `${label}: ${t('chat.goUsage.wasReset').replace('{time}', fmt(v.resetsAt))}`
          : `${label}: ${t('chat.goUsage.unknown')}`;
    const paceLines = (key: string, pc: ReturnType<typeof windowPace>) => pc ? [
      t(key).replace('{pct}', String(pc.elapsedPct)) + t(pc.ahead ? 'chat.goUsage.ahead' : 'chat.goUsage.under'),
      ...(pc.catchUpAt ? [t('chat.goUsage.catchUp').replace('{time}', dt(pc.catchUpAt))] : []),
    ] : [];
    const tip = [
      t('chat.goUsage.title'),
      line(t('chat.usage.five'), five, hm),
      line(t('chat.usage.week'), week, dt),
      ...paceLines('chat.goUsage.weekPace', wPace),
      line(t('chat.goUsage.month'), month, dt),
      ...paceLines('chat.goUsage.monthPace', mPace),
      goUsage ? t('chat.goUsage.asOf').replace('{time}', dt(goUsage.capturedAt)) : t('chat.goUsage.none'),
      ...(goUsageError ? [t('chat.goUsage.error').replace('{why}', goUsageError)] : []),
      t('chat.goUsage.note'),
    ].join('\n');
    const pct = five.state === 'live' ? five.pct : 0;
    const barColor = pct >= 90 ? 'bg-red-500' : pct >= 70 ? 'bg-amber-400' : 'bg-violet-500';
    return (
      <div className={`flex flex-col items-end gap-1 cursor-default ${mobile ? 'w-full pb-1' : 'min-w-[150px]'}`} title={tip}>
        <div className="flex h-2 w-full rounded-full overflow-hidden bg-muted/60 border border-border/50">
          <div className={barColor} style={{ width: `${pct}%` }} />
        </div>
        <div className="text-[10px] uppercase tracking-wider text-muted-foreground flex items-center gap-2 font-semibold whitespace-nowrap">
          <span>{t('chat.usage.five')} {short(five)}{five.state === 'live' && five.resetsAt ? ` · ${hm(five.resetsAt)}` : ''}</span>
          <span className={wPace?.ahead ? 'text-red-500' : undefined}>{t('chat.usage.week')} {short(week)}</span>
          <span className={mPace?.ahead ? 'text-red-500' : undefined}>
            {t('chat.goUsage.month')} {short(month)}{mPace ? ` / ${Math.round(mPace.elapsedPct)}%` : ''}
          </span>
          {goUsageError && !goUsage ? <span className="text-amber-500">!</span> : null}
        </div>
      </div>
    );
  };
  // Codex subscription allowances (5-hour / weekly). Shown ONLY while this
  // conversation's vessel is on the `codex/` prefix.
  //
  // ⚠ The shared hook deliberately does not poll, because a timer there would
  // start a child process for somebody who is not using this route. On this
  // branch the process is already running — the turn itself uses it — so the
  // asking is done here, on the same schedule as the Go gauge: on show, every
  // 15s while a turn runs, once when it ends (the effect re-runs when
  // `loading` flips), and every 5 min at rest.
  //
  // ⚠ DURING a turn the server already merges `account/rateLimits/updated`
  // pushes into the resident connection, so what this fetch reads mid-turn is
  // fresher than a plain read would be — but the browser still has to ask,
  // because nothing pushes to the browser.
  const isCodexRoute = isCodexModel(effSpecificModel);
  const [savingCodexAuto, setSavingCodexAuto] = useState(false);
  const codexAuto = folders?.find((f: any) => f.name === folderName)?.settings?.codexAutoSelect === true;
  const saveCodexAuto = async (enabled: boolean) => {
    setSavingCodexAuto(true);
    try {
      const res = await fetch('/api/folders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: folderName, patch: { codexAutoSelect: enabled } }),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      await fetchFolders();
    } catch (e) {
      alert(t('settings.adminNotes.saveFailed') + ' ' + String(e));
    } finally {
      setSavingCodexAuto(false);
    }
  };
  const { status: codexStatus, reload: codexReloadUsage } = useCodexStatus({ enabled: isCodexRoute });
  useEffect(() => {
    if (!isCodexRoute) return;
    let alive = true;
    void codexReloadUsage();
    const id = setInterval(() => { if (alive) void codexReloadUsage(); }, loading ? 15000 : 300000);
    return () => { alive = false; clearInterval(id); };
  }, [isCodexRoute, loading, codexReloadUsage]);
  const renderCodexGauge = (mobile: boolean) => {
    const rl = codexStatus?.rateLimits ?? null;
    const windows = codexGaugeWindows(rl);
    const five = viewWindow(windows.fiveHour, usageNow);
    const week = viewWindow(windows.week, usageNow);
    const wStart = windows.week?.startsAt ?? null;
    const wPace = week.state === 'live' && wStart !== null ? windowPace(week, usageNow, wStart) : null;
    const hm = (ms: number) => new Date(ms).toLocaleTimeString([], houseOpts({ hour: '2-digit', minute: '2-digit' }));
    const dt = (ms: number) => new Date(ms).toLocaleString([], houseOpts({ month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' }));
    const short = (v: WindowView) => (v.state === 'live' ? `${v.pct}%` : '—');
    const line = (label: string, v: WindowView, fmt: (ms: number) => string) =>
      v.state === 'live'
        ? `${label}: ${v.pct}%` + (v.resetsAt ? ` (${t('chat.usage.resets').replace('{time}', fmt(v.resetsAt))})` : '')
        : v.state === 'reset'
          ? `${label}: ${t('chat.usage.wasReset').replace('{time}', fmt(v.resetsAt))}`
          : `${label}: ${t('chat.usage.unknown')}`;
    const tip = [
      t('chat.codexUsage.title'),
      ...(windows.fiveHour ? [line(t('chat.usage.five'), five, hm)] : []),
      ...(windows.week ? [line(t('chat.usage.week'), week, dt)] : []),
      ...(wPace ? [
        t('chat.goUsage.weekPace').replace('{pct}', String(wPace.elapsedPct))
          + t(wPace.ahead ? 'chat.goUsage.ahead' : 'chat.goUsage.under'),
        ...(wPace.catchUpAt ? [t('chat.goUsage.catchUp').replace('{time}', dt(wPace.catchUpAt))] : []),
      ] : []),
      // Said rather than inferred: the server reports these, and when it says
      // an allowance is spent the screen must not read as a percentage alone.
      ...(rl?.reachedType ? [t('chat.codexUsage.reached').replace('{which}', rl.reachedType)] : []),
      ...(rl && !rl.ordinaryUsageAllowed ? [t('chat.codexUsage.blocked')] : []),
      t('chat.codexUsage.note'),
    ].join('\n');
    if (!windows.fiveHour && !windows.week && rl?.ordinaryUsageAllowed !== false && !rl?.reachedType) return null;
    const bar = windows.fiveHour ? five : week;
    const pct = bar.state === 'live' ? bar.pct : 0;
    const barColor = pct >= 90 ? 'bg-red-500' : pct >= 70 ? 'bg-amber-400' : 'bg-violet-500';
    return (
      <div className={`flex flex-col items-end gap-1 cursor-default ${mobile ? 'w-full pb-1' : 'min-w-[150px]'}`} title={tip}>
        <div className="flex h-2 w-full rounded-full overflow-hidden bg-muted/60 border border-border/50">
          <div className={barColor} style={{ width: `${pct}%` }} />
        </div>
        <div className="text-[10px] uppercase tracking-wider text-muted-foreground flex items-center gap-2 font-semibold whitespace-nowrap">
          {windows.fiveHour && <span>{t('chat.usage.five')} {short(five)}{five.state === 'live' && five.resetsAt ? ` · ${hm(five.resetsAt)}` : ''}</span>}
          {windows.week && <span className={wPace?.ahead ? 'text-red-500' : undefined}>
            {t('chat.usage.week')} {short(week)}{wPace ? ` / ${Math.round(wPace.elapsedPct)}%` : ''}
          </span>}
          {rl && !rl.ordinaryUsageAllowed ? <span className="text-red-500">!</span> : null}
        </div>
      </div>
    );
  };
  const renderUsageGauge = (mobile: boolean) => {
    if (isCodexRoute) return renderCodexGauge(mobile);
    if (isGoRoute) return renderGoGauge(mobile);
    if (!deliveryCtx.isOAuthClaude) return null;
    const five = viewWindow(claudeUsage?.fiveHour, usageNow);
    const week = viewWindow(claudeUsage?.sevenDay, usageNow);
    const pace = weekPace(week, usageNow);
    const hm = (ms: number) => new Date(ms).toLocaleTimeString([], houseOpts({ hour: '2-digit', minute: '2-digit' }));
    const dt = (ms: number) => new Date(ms).toLocaleString([], houseOpts({ month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' }));
    const short = (v: WindowView) => (v.state === 'live' ? `${v.pct}%` : '—');
    const line = (label: string, v: WindowView, fmt: (ms: number) => string) =>
      v.state === 'live'
        ? `${label}: ${v.pct}%` + (v.resetsAt ? ` (${t('chat.usage.resets').replace('{time}', fmt(v.resetsAt))})` : '')
        : v.state === 'reset'
          ? `${label}: ${t('chat.usage.wasReset').replace('{time}', fmt(v.resetsAt))}`
          : `${label}: ${t('chat.usage.unknown')}`;
    const tip = [
      t('chat.usage.title'),
      line(t('chat.usage.five'), five, hm),
      line(t('chat.usage.week'), week, dt),
      ...(pace ? [t(pace.ahead ? 'chat.usage.paceAhead' : 'chat.usage.pace').replace('{pct}', String(pace.elapsedPct))] : []),
      ...(pace?.catchUpAt ? [t('chat.usage.catchUp').replace('{time}', dt(pace.catchUpAt))] : []),
      claudeUsage ? t('chat.usage.asOf').replace('{time}', dt(claudeUsage.capturedAt)) : t('chat.usage.none'),
      t('chat.usage.note'),
    ].join('\n');
    const pct = five.state === 'live' ? five.pct : 0;
    const barColor = pct >= 90 ? 'bg-red-500' : pct >= 70 ? 'bg-amber-400' : 'bg-violet-500';
    return (
      <div className={`flex flex-col items-end gap-1 cursor-default ${mobile ? 'w-full pb-1' : 'min-w-[120px]'}`} title={tip}>
        <div className="flex h-2 w-full rounded-full overflow-hidden bg-muted/60 border border-border/50">
          <div className={barColor} style={{ width: `${pct}%` }} />
        </div>
        <div className="text-[10px] uppercase tracking-wider text-muted-foreground flex items-center gap-2 font-semibold whitespace-nowrap">
          <span>{t('chat.usage.five')} {short(five)}{five.state === 'live' && five.resetsAt ? ` · ${hm(five.resetsAt)}` : ''}</span>
          <span className={pace?.ahead ? 'text-red-500' : undefined}>
            {t('chat.usage.week')} {short(week)}
            {pace?.catchUpAt ? ` (${t('chat.usage.catchUpShort').replace('{time}', new Date(pace.catchUpAt).toLocaleString([], houseOpts({ weekday: 'short', hour: '2-digit', minute: '2-digit' })))})` : ''}
          </span>
        </div>
      </div>
    );
  };

  // Index of the last USER message. On the OAuth path only this message's
  // images become native image blocks; every earlier image is dropped, because
  // the history is replayed as text. It is the LAST USER message rather than
  // simply the last message because a rerun re-sends exactly that one — hiding
  // its attachments would break rerun, not describe it.
  //
  // 2026-11-15: the START of the trailing run of user messages, not its end.
  // Stocked messages now land as several user messages in a row, and the wire
  // folds that run into ONE turn (lib/slimHistory.foldUserRuns) — so all of
  // them are "the newest", and treating the earlier ones as past would hide
  // (VRChat auto-hide) or mis-count the very images that are being sent.
  const lastUserMsgIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if ((messages[i] as any)?.role === 'user') {
        let start = i;
        while (start > 0 && (messages[start - 1] as any)?.role === 'user') start--;
        return start;
      }
    }
    return -1;
  }, [messages]);

  useEffect(() => {
    if (loading) return;
    let total = 0;
    let convoTotal = 0;
    messages.forEach((m, mi) => {
      const textTokens = messageTextTokens(m, localAiName);
      total += textTokens;
      convoTotal += textTokens;
      // Thinking tokens are treated like attachments: counted in the grand
      // total (so the context bar reflects them) but honoring a per-message
      // `thinkingExcluded` opt-out, and kept out of the conversation-text
      // subtotal (convoTotal) just like attachment tokens are.
      if (saveThinkingToLog && !m.thinkingExcluded) {
        total += msgThinkingTokens(m);
      }
      if (m.attachments) {
        // Counts what the entity will actually be given, not what was attached
        // — an image routed through a bridge costs its description, and an
        // image the path cannot carry costs nothing. See
        // attachmentEffectiveTokens below.
        const isPastMessage = mi < lastUserMsgIndex;
        m.attachments.forEach((att: any) => {
          total += attachmentEffectiveTokens(att, isPastMessage);
        });
      }
    });
    setTotalTokens(total + systemTokens + attachmentInstructionTokens);
    setConversationTokens(convoTotal);
    // `localAiName` is listed explicitly even though `deliveryCtx` already
    // changes identity with it: `msgThinkingTokens` now picks a tokenizer
    // profile from it, so the dependency is real and should not rest on
    // another value happening to carry it.
  }, [messages, saveThinkingToLog, systemTokens, attachmentInstructionTokens, loading, deliveryCtx, lastUserMsgIndex, localAiName]);

  // ── Hide attachments the path that will run cannot carry ──────────────────
  // One pass over every attachment: anything the wire or the vessel physically
  // cannot take is marked `excluded` (with `autoHidden: true`, so it is
  // released again if the path changes back). See attachmentVisibility.
  //
  // ⚠ This effect ALSO applied an audio-session window until 2026-12-14 — keep
  // the attachments of the newest N messages, hide everything older — removed
  // at ふわふわ's request: it predates the 4-minute cache warming, and dropping
  // older attachments is exactly what loses the cached prefix it is cheaper to
  // keep. Nothing is hidden for policy reasons any more, only for fact.
  useEffect(() => {
    const { changed, next } = applyAutoHide(messages as any[], {
      lastUserMsgIndex,
      ctx: deliveryCtx,
    });
    if (changed) setMessages(next as any);
  }, [messages, deliveryCtx, lastUserMsgIndex]);

  // ── Back-fill `descriptionTokens` for descriptions that pre-date the field ──
  // A bridged attachment costs its description, not its pixels. The measurement
  // is taken when the bridge runs — so every description written before that
  // code existed has no number, and the counter would show 0 for text that is
  // really being sent on every turn. 0 where the truth is 900 is the same lie,
  // pointing the other way.
  //
  // Measured through the same tokenizer the rest of the UI uses, on the exact
  // string the send path re-uses (bridgedDescriptionText — one construction).
  // Sequential, once per attachment, and persisted by the auto-save, so a
  // conversation pays this at most once. Failures are remembered so a
  // tokenizer that keeps saying no cannot turn this into a render loop.
  const descBackfillBusyRef = useRef(false);
  const descBackfillFailedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (loading) return;
    if (descBackfillBusyRef.current) return;
    // Only what is actually charged on the path that will run: an excluded
    // attachment costs nothing, and one that is not bridged costs its media.
    const todo: { msgId: string; attId: string; att: any; bridge: 'eyes' | 'ears' | 'watcher' }[] = [];
    messages.forEach((m: any, mi: number) => {
      if (!Array.isArray(m.attachments)) return;
      const isPastMessage = mi < lastUserMsgIndex;
      m.attachments.forEach((a: any) => {
        if (!a?.description || a.descriptionTokens || a.excluded) return;
        if (descBackfillFailedRef.current.has(`${m.id}:${a.id}`)) return;
        const bridge = resolveBridge(attachmentKind(a), isPastMessage, deliveryCtx);
        if (!bridge) return;
        todo.push({ msgId: m.id, attId: a.id, att: a, bridge });
      });
    });
    if (todo.length === 0) return;
    descBackfillBusyRef.current = true;
    (async () => {
      try {
        for (const item of todo) {
          const tk = await fetchTokensForText(bridgedDescriptionText(item.att, item.bridge), localAiName);
          if (!tk) { descBackfillFailedRef.current.add(`${item.msgId}:${item.attId}`); continue; }
          setMessages(prev => prev.map((mm: any) => mm.id !== item.msgId ? mm : ({
            ...mm,
            attachments: (mm.attachments || []).map((a: any) =>
              a.id === item.attId ? { ...a, descriptionTokens: tk } : a),
          })));
        }
      } finally {
        descBackfillBusyRef.current = false;
      }
    })();
  }, [messages, loading, deliveryCtx, lastUserMsgIndex, localAiName]);

  // PDF sizes for the gauge (lib/attachmentVisibility pdfAttachmentTokens).
  // Asked once per ref per session; kept in memory, never written to the log.
  const [pdfInfoTick, setPdfInfoTick] = useState(0);
  const pdfInfoAskedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const want: string[] = [];
    for (const m of messages) {
      for (const a of (m.attachments || [])) {
        if (!a?.ref || !isPdfAttachment(a) || typeof a.pdfPages === 'number') continue;
        const ref = String(a.ref);
        if (pdfInfoFor(ref) || pdfInfoAskedRef.current.has(ref)) continue;
        pdfInfoAskedRef.current.add(ref);
        want.push(ref);
      }
    }
    if (!want.length) return;
    (async () => {
      let got = false;
      for (const ref of want) {
        try {
          const res = await fetch(`/api/attachments/pdf-info?ref=${encodeURIComponent(ref)}&model=${encodeURIComponent(localAiName || '')}`);
          if (!res.ok) continue;
          const j = await res.json();
          if (typeof j.totalPages === 'number') { rememberPdfInfo(ref, { totalPages: j.totalPages, textTokens: j.textTokens || 0 }); got = true; }
        } catch { /* gauge keeps the old number */ }
      }
      if (got) setPdfInfoTick((n) => n + 1);
    })();
  }, [messages, localAiName]);
  void pdfInfoTick;

  // Per-message tokens, split so the progress bar can show attachments as
  // their own layer and so the auto-trim threshold can ignore attachments.
  // One definition, shared with handover restore (lib/handoverRestore.ts). The
  // trimmer and the restorer stand on opposite sides of the same threshold; a
  // second copy of this arithmetic is how the two drift apart and start fighting.
  // Bound to the SELECTED vessel's tokenizer — the same `localAiName` the
  // system-prompt counter above is keyed on (`fetchSysTokens`). That is the
  // whole point: before 2026-10-12 the system number followed a vessel switch
  // and the log number did not, so one screen carried two scales and the cap
  // silently meant a different amount of history per vessel.
  const computeMsgTextTokens = (m: any) => messageTextTokens(m, localAiName);
  // The scale the log is measured on AGAINST THE CAP (lib/logCapScale.ts).
  // With the being's "Gemini tokenizer" switch on, that is Gemini whatever the
  // vessel, so the cap keeps the same messages on every vessel. Everything
  // shown as a token COUNT stays on the vessel's own scale (computeMsgTextTokens).
  const logCapFixed = logCapGeminiFixed(folders?.find((f: any) => f.name === folderName)?.settings);
  const capScale = capScaleModel(logCapFixed, localAiName);
  const capScaleSame = capScaleIsVessel(logCapFixed, localAiName);
  const capMsgTextTokens = (m: any) => (capScaleSame ? computeMsgTextTokens(m) : messageTextTokens(m, capScale));
  const attachmentEffectiveTokens = (a: any, isPastMessage: boolean) =>
    attachmentTokens(a, isPastMessage, deliveryCtx);
  const computeMsgAttachTokens = (m: any, msgIndex?: number) => {
    let t = 0;
    if (m.attachments) {
      const mi = msgIndex !== undefined ? msgIndex : messages.indexOf(m);
      const isPastMessage = mi >= 0 && mi < lastUserMsgIndex;
      for (const a of m.attachments) t += attachmentEffectiveTokens(a, isPastMessage);
    }
    // Reusable thinking is bucketed with attachments: it shows in the "Att"
    // segment and (like attachments) is excluded from the auto-trim threshold,
    // honoring the per-message `thinkingExcluded` opt-out. Derived from the live
    // thinking text (see msgThinkingTokens) so the count tracks the toggle.
    if (saveThinkingToLog && !m.thinkingExcluded) t += msgThinkingTokens(m);
    return t;
  };
  const computeMsgTokens = (m: any) => computeMsgTextTokens(m) + computeMsgAttachTokens(m);

  // Where the pending copied/original boundary lands while a turn is in
  // flight. Computed ONCE per render and handed to BOTH consumers below — the
  // token breakdown and the per-message predicate — so the bar and the bubbles
  // can never disagree about where the boundary is.
  //
  // Reads the STATE mirror, not the ref: see its declaration. The first
  // version of this line read `optimisticIdsRef.current` and argued it was
  // safe because the writer calls `setMessages` in the same block. The
  // argument held; the lint rule caught it anyway, and a structure that is
  // correct without an argument is worth one extra `setState`.
  const optimisticMarkerIdx = optimisticMarkerIndex(
    { firstOriginalMessageId, firstOriginalIsNext },
    messages,
    [...optimisticIds, ...announcedUserIds],
  );

  // System / Copied / Original / Attachments breakdown for the progress bar.
  // Attachments are a separate bucket regardless of whether they belong to a
  // copied or original message — they're displayed independently and (per the
  // user's request) do NOT count toward the auto-trim threshold.
  const tokenBreakdown = (() => {
    const sys = systemTokens + attachmentInstructionTokens;
    let copied = 0;
    let original = 0;
    let attach = 0;
    // Composition of the Att bucket, for the hover tip. The bar asserts one
    // number; without this there is no way for anyone — including me — to check
    // WHY it is that number, and a disagreement about it can only be settled by
    // guessing at the other person's screen. The tip carries its own inputs.
    const detail = { image: 0, video: 0, audio: 0, text: 0, other: 0, thinking: 0, droppedCount: 0, droppedRaw: 0 };
    // The copied/original rule, from lib. This used to be a PARTIAL inline
    // copy of it (`markerIdx < 0 && firstOriginalIsNext`) — the FIFTH
    // derivation, and the one the 2026-10-27 extraction left behind precisely
    // because it was partial rather than a full copy. It had to go tonight
    // for a reason that extraction did not have: the bubbles were fixed by
    // passing an optimistic index, and a separate copy of the same arithmetic
    // would have kept asserting the old answer on the same screen.
    const isOrigIdx = makeIsOriginalIndex(
      { firstOriginalMessageId, firstOriginalIsNext },
      messages,
      optimisticMarkerIdx,
    );
    messages.forEach((m, i) => {
      const textT = computeMsgTextTokens(m);
      const attT = computeMsgAttachTokens(m, i);
      attach += attT;
      const isPastMessage = i < lastUserMsgIndex;
      for (const a of (m.attachments || [])) {
        const kind = attachmentKind(a);
        detail[kind] += attachmentEffectiveTokens(a, isPastMessage);
        if (!a.excluded || a.autoHidden === true) {
          if (isUndeliverable(kind, isPastMessage, deliveryCtx)) {
            detail.droppedCount += 1;
            detail.droppedRaw += a.tokens || 0;
          }
        }
      }
      if (saveThinkingToLog && !m.thinkingExcluded) detail.thinking += msgThinkingTokens(m);
      if (isOrigIdx(i)) original += textT;
      else copied += textT;
    });
    return { sys, copied, original, attach, detail, total: sys + copied + original + attach };
  })();

  // Context elapsed — ONE definition, read by every consumer below (the gauge,
  // the 💤 cue, the Soul Updater highlight, and the optional note handed to the
  // entity). It used to be recomputed inline at each site; a second copy of the
  // same arithmetic is how the badge and the gauge end up asserting different
  // numbers on the same screen, and then the display is the thing that lies.
  const conversationLogCap =
    folders?.find((f: any) => f.name === folderName)?.settings?.maxConversationLog
    ?? DEFAULT_MAX_CONVERSATION_LOG;
  // The log on the cap's scale. Same copied/original rule as tokenBreakdown;
  // when the scale IS the vessel's, it is tokenBreakdown itself.
  const capBreakdown: { copied: number; original: number } = capScaleSame ? tokenBreakdown : (() => {
    const isOrigIdx = makeIsOriginalIndex({ firstOriginalMessageId, firstOriginalIsNext }, messages, optimisticMarkerIdx);
    let copied = 0;
    let original = 0;
    messages.forEach((m, i) => {
      const tk = capMsgTextTokens(m);
      if (isOrigIdx(i)) original += tk; else copied += tk;
    });
    return { copied, original };
  })();
  // The cap in the vessel's tokens — for the gauge only. Decisions compare
  // capBreakdown with conversationLogCap, never with this.
  const displayLogCap = effectiveLogCap(conversationLogCap, logCapUsage(tokenBreakdown), logCapUsage(capBreakdown));
  const contextElapsed = contextElapsedPercent(capBreakdown, conversationLogCap);
  // Past 100% the oldest exchanges start leaving the verbatim transcript. Both
  // the 💤 cue and the Soul Updater button key off this single boolean so they
  // can never disagree about whether consolidation is due.
  const consolidationDue = contextElapsed >= 100;

  // Auto-trim copied messages when the CONVERSATION LOG (carried-over + new
  // message text) exceeds the per-being cap. Attachments are excluded: large
  // image/file uploads shouldn't force older chat history to be discarded —
  // only the cumulative text weight does. The system prompt is excluded too
  // (2026-10-03, `maxConversationLog` replacing `maxRecommendedContext`): a
  // growing soul used to eat the room for history, so lengthening Layers 1–5
  // silently shortened the verbatim past. Those are separate decisions and the
  // cap now governs only one of them. Only runs when the user has explicitly
  // marked a first-original message (otherwise we have no notion of which
  // messages are safe to delete).
  useEffect(() => {
    // Context-management settings used to live in globalSettings; they were
    // moved per-folder so each entity can have its own context budget and
    // trim policy. Fall back to the old defaults when the folder hasn't
    // been touched yet (or doesn't exist).
    const activeFolderSettings = folders?.find((f: any) => f.name === folderName)?.settings || {};
    if (activeFolderSettings.autoTrimCopiedMessages === false) return;
    if (!firstOriginalMessageId) return;
    if (loading) return; // never trim mid-stream
    // Audio session with keep-warm ON: never trim, by rule rather than by the
    // clock (トカゲくん, 2026-12-04). The 5-minute hold below would normally
    // cover it, since keep-warm sends within 4 minutes — but `loading` is THIS
    // tab's turn only. A turn running elsewhere (second tab, runner) that
    // lasts past the hold's expiry leaves this effect free to cut the head
    // mid-turn, and the next request then misses the whole cache. The mode
    // exists to keep the cache; it must not depend on two timers agreeing.
    if (vrchatMode && audioKeepWarm) return;
    if (foreignTurn) return; // same reason, any mode: a turn is running somewhere
    // `??` not `||`: a deliberate cap of 0 ("no past log") must not fall back to
    // the default. 0 means auto-trim removes all carried-over history.
    const cap = activeFolderSettings.maxConversationLog ?? DEFAULT_MAX_CONVERSATION_LOG;
    // Log-only total: copied + original. System prompt and attachments excluded.
    // Measured on the cap's scale (lib/logCapScale.ts), like the cap itself.
    const logTotal = logCapUsage(capBreakdown);
    if (logTotal <= cap) return;

    const markerIdx = messages.findIndex(m => m.id === firstOriginalMessageId);
    if (markerIdx <= 0) return; // marker is the first message or missing — nothing to trim

    // Trim hold (lib/trimHold.ts): removing anything from the top misses the
    // provider's whole prompt cache, so while that cache can still be warm we
    // wait, and look again the moment it is assumed cold. OAuth Claude is
    // exempt — its cache never hits across turns.
    const held = trimHold({
      nowMs: Date.now(),
      lastReplyEnd: lastReplyEndMs(messages),
      oauth: String(localAiName || '').toLowerCase().includes('claude') && claudeAuthMode === 'oauth',
      logTotal,
      cap,
    });
    if (held.hold) {
      const timer = setTimeout(() => setTrimHoldTick(n => n + 1), Math.max(1000, held.untilMs - Date.now() + 500));
      return () => clearTimeout(timer);
    }

    // Walk copied range from top, queue removals until the log is under the cap.
    // Only the message's TEXT tokens are subtracted from the running total —
    // attachment tokens don't participate in the threshold check.
    const toRemove = new Set<string>();
    let runningLogTotal = logTotal;
    for (let i = 0; i < markerIdx; i++) {
      if (runningLogTotal <= cap) break;
      const tk = capMsgTextTokens(messages[i]);
      toRemove.add(messages[i].id);
      runningLogTotal -= tk;
    }
    if (toRemove.size > 0) {
      console.log(`[auto-trim] removing ${toRemove.size} copied messages to bring the conversation log from ${logTotal} → ${runningLogTotal} (cap ${cap}; system ${tokenBreakdown.sys} and attachments ${tokenBreakdown.attach} excluded)`);
      setMessages(prev => prev.filter(m => !toRemove.has(m.id)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, firstOriginalMessageId, folders, folderName, systemTokens, attachmentInstructionTokens, saveThinkingToLog, loading, trimHoldTick, localAiName, claudeAuthMode, vrchatMode, audioKeepWarm, foreignTurn]);

  // ── Handover restore — the mirror of auto-trim above ─────────────────────
  //
  // Auto-trim deletes carried-over messages from the TOP when the conversation
  // log passes the cap. They are not destroyed: the generation they were cloned
  // from still holds them (`<being>_<N-1>` and back). This effect walks that
  // chain and puts them back whenever room exists.
  //
  // Room appears for more reasons than a raised cap — deleting a message by
  // hand, or editing one down to fewer tokens. So this does NOT watch for a
  // raise; it tries to MATCH the configured cap, in both directions,
  // continuously. (Under the retired `maxRecommendedContext`, switching models
  // and toggling the eyes also freed room, because the system prompt and the
  // bridged attachment descriptions counted against the same number. They no
  // longer do — the cap governs the log alone.)
  //
  // Why it cannot oscillate with the trimmer:
  //   - It fills `cap - logTotal` and never crosses `cap`; the trimmer returns
  //     early at `logTotal <= cap`. Equality is quiet on both sides.
  //   - Both sides measure with the same functions (`logCapUsage` over
  //     `messageTextTokens`) across the same buckets (system prompt and
  //     attachments excluded). One definition, so no disagreement about what
  //     "full" means.
  //   - The server reports what the next message back would have needed. Below
  //     that floor we stop asking; `floor: null` means the chain is exhausted.
  //   - A reply in flight is never touched.
  //
  // Scope: only conversations in the handover lineage — one with a first-original
  // marker, or one freshly advanced by the Soul Updater. A plain "New Chat" is
  // deliberately empty and stays that way. This also guards the load race: both
  // flags are falsy until the log has been read, so a conversation whose messages
  // haven't arrived yet can never look like "lots of free room".
  useEffect(() => {
    if (!convoId) return;
    if (loading) return;
    if (convoIsLoading) return;
    if (!firstOriginalMessageId && !firstOriginalIsNext) return;
    if (restoreBusyRef.current) return;
    const settings = folders?.find((f: any) => f.name === folderName)?.settings || {};
    // `??` not `||`: a deliberate cap of 0 ("no past log") must not read as the
    // default.
    const cap = settings.maxConversationLog ?? DEFAULT_MAX_CONVERSATION_LOG;
    // Did the user just RAISE the cap on THIS conversation? Only then does a past
    // generation (not the chain head) restore — opening one must never silently
    // grow it. `prevCapRef` holds the last cap seen per conversation; a mount or
    // a conversation switch (convoId mismatch) is not a raise, so opening alone
    // leaves `includePast` false. Recorded before the budget gate so a no-room
    // pass still marks the cap as observed.
    const prevCap = prevCapRef.current;
    const capRaised = prevCap.convoId === convoId && cap > prevCap.cap;
    prevCapRef.current = { convoId, cap };
    // The trimmer's measure, exactly: carried-over + new message text.
    const budget = cap - logCapUsage(capBreakdown);
    if (budget <= 0) return;
    const memo = restoreFloorRef.current;
    // A cap raise resets the floor memo: a past generation that answered
    // 'not-head' (floor null) before now opts in via `includePast`, so the memo
    // must not keep us from asking again.
    if (memo.convoId === convoId && !capRaised) {
      if (memo.floor === null) return;   // nothing left at any budget
      if (budget < memo.floor) return;   // too small for the next message back
    }
    const excludeKeys = messages.map(messageIdentityKey);
    restoreBusyRef.current = true;
    (async () => {
      try {
        const res = await fetch('/api/logs/restore-handover', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // `model` carries the selected vessel so the server measures candidate
          // messages on the SAME scale the client just used to compute `budget`.
          // Without it the two sides size the same messages differently and the
          // restorer either overshoots the cap or stops short of it.
          // `includePast` is true only on an explicit cap raise (see capRaised
          // above): the server restores a past generation only when the user
          // opted in, never just from opening it.
          body: JSON.stringify({ convoId, budgetTokens: budget, excludeKeys, model: capScale, includePast: capRaised }),
        });
        if (!res.ok) {
          // Stop asking for this conversation, but say so — a restore that
          // silently never runs is indistinguishable from "nothing to restore".
          restoreFloorRef.current = { convoId, floor: null };
          setRestoreNotice({ level: 'warn', text: t('chat.restore.failed').replace('{status}', String(res.status)) });
          return;
        }
        const plan: RestorePlanReply = await res.json();
        restoreFloorRef.current = { convoId, floor: plan.nextNeeded };
        if (!plan.messages || plan.messages.length === 0) {
          // Say WHY, in the console. Three different refusals used to produce
          // the same silence — "nothing older exists", "this is a past
          // generation so I won't grow it", and (before 2026-10-23) "the gate
          // never ran because there was no marker". From outside they were
          // indistinguishable, and the one person who hit it spent half an hour
          // guessing. No UI notice: every generation-1 conversation would raise
          // one on open, and a banner that always appears stops being read.
          // Printed once per conversation — the `restoreFloorRef` memo above
          // returns early on the next pass (`floor === null` for an empty
          // reply).
          if (plan.reason) console.log(`[handover-restore] nothing restored (${plan.reason}) for "${title}".`);
          return;
        }
        // Re-check against the live list: it is the authoritative one, and it
        // can have changed while the request was in flight.
        //
        // flushSync, because `added` is assigned INSIDE the updater and React
        // runs updaters during a later render — so without it the next line
        // reads 0 and returns before the console line and the notice, while the
        // messages themselves are prepended and saved. MEASURED 2026-10-23 on a
        // throwaway being: 12 messages restored and persisted, `[handover-
        // restore]` never logged, notice never shown once in 30s of sampling,
        // one document load (so not a reload wiping it). React's eager-state
        // optimisation runs the updater synchronously only when the queue is
        // empty, which is why this reported SOMETIMES — the worst failure shape
        // for a notice.
        //
        // The cost is one synchronous re-render of the message list, once per
        // restore. The alternative — reporting the server's plan size instead
        // of the applied count — would let the notice state a number that the
        // de-dup could have reduced.
        let added = 0;
        flushSync(() => {
          setMessages(prev => {
            const have = new Set(prev.map(messageIdentityKey));
            const add = plan.messages.filter((m: any) => !have.has(messageIdentityKey(m)));
            added = add.length;
            if (add.length === 0) return prev;
            return [...add, ...prev];
          });
        });
        if (added === 0) return;
        const gens = plan.generations.map(g => `${g.title} (${g.count})`).join(' · ');
        console.log(`[handover-restore] +${added} messages / ${plan.tokens} text tokens from ${gens} (budget ${budget}, next needs ${plan.nextNeeded ?? 'nothing left'})`);
        setRestoreNotice({
          level: plan.truncated ? 'warn' : 'info',
          text: t('chat.restore.done')
            .replace('{count}', String(added))
            .replace('{tokens}', plan.tokens.toLocaleString())
            .replace('{gens}', gens)
            + (plan.truncated ? ' ' + t('chat.restore.truncated') : ''),
        });
      } catch (e: any) {
        restoreFloorRef.current = { convoId, floor: null };
        setRestoreNotice({ level: 'warn', text: t('chat.restore.failed').replace('{status}', String(e?.message || e)) });
      } finally {
        restoreBusyRef.current = false;
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, firstOriginalMessageId, firstOriginalIsNext, folders, folderName, convoId, convoIsLoading, systemTokens, attachmentInstructionTokens, saveThinkingToLog, loading]);

  // Which deep-link target has already been handled. Declared above both scroll
  // effects because the auto-scroll below has to know a link is still pending.
  const scrolledToRef = useRef<string | null>(null);
  // Set by the deep-link effect while it is still chasing its target; calling it
  // stops the chase. Held in a ref because `handleSend` needs to stop it and is
  // defined far from the effect that owns it.
  const releaseDeepLinkRef = useRef<(() => void) | null>(null);
  // The parent clears `scrollToMessageId` the instant we report back, which
  // used to tear down the chase effect on the very next render — so the 6s
  // layout chase never actually ran, and the bottom magnet (still attached)
  // pulled the view down as images laid out. Latch the target locally so the
  // chase outlives the parent's clear. 2026-11-14, Tsuyo's ② report.
  const [linkTarget, setLinkTarget] = useState<string | null>(null);
  useEffect(() => {
    if (scrollToMessageId) setLinkTarget(scrollToMessageId);
  }, [scrollToMessageId]);
  const activeLinkTarget: string | null = scrollToMessageId || linkTarget;
  const onScrolledRef = useRef(onScrolledToMessage);
  onScrolledRef.current = onScrolledToMessage;
  const deepLinkScrollPending = !!activeLinkTarget && scrolledToRef.current !== activeLinkTarget;
  // Transient "copied ✓" feedback for the link buttons ('convo' | message id).
  const [copiedLink, setCopiedLink] = useState<string | null>(null);

  // ── Auto-scroll (magnet) ─────────────────────────────────────────────────
  // Follow new content down ONLY while the magnet is attached, i.e. while the
  // viewport is near the bottom. Scrolled up to read earlier messages? Then
  // the next chunk no longer yanks the view back. Decision logic and the
  // reasoning behind the threshold live in src/lib/scrollMagnet.ts.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      // `generating` is OR'd with `foreignTurn`: a tab WATCHING a turn it did
      // not start must follow the growing reply exactly like the tab that
      // started it does. The attached stream extends the last message IN PLACE
      // (no length change), and this tab's own `loading` can already be false
      // in the window between the load applying and the attach streaming — so
      // without this the viewport sat still above a reply that kept extending
      // below it. That is the "late pair appears but scroll does not follow"
      // case Tsuyo reported on mobile. Still gated on `stick`, so reading
      // earlier messages while watching is unaffected.
      const input = {
        stick: stickToBottomRef.current,
        generating: loading || !!foreignTurn,
        lengthIncreased: messages.length > prevMessagesLengthRef.current,
        deepLinkPending: deepLinkScrollPending,
      };
      if (shouldAutoScroll(input)) {
        jumpToBottom(el);
        lastScrollTopRef.current = el.scrollTop;
      }
    }
    prevMessagesLengthRef.current = messages.length;
  }, [messages, loading, foreignTurn, deepLinkScrollPending]);

  // Re-attach the magnet when the conversation changes. A fresh conversation
  // opens at its end, so carrying a detached magnet across the switch would
  // leave the new one refusing to follow its own first reply.
  useEffect(() => {
    stickToBottomRef.current = true;
    lastScrollTopRef.current = 0;
  }, [convoId]);

  // Keep the viewport at the end while the magnet holds, as the CONTENT grows
  // — not only when the message array changes.
  //
  // The effect above fires on `[messages, …]`, which is the wrong clock for
  // two cases Tsuyo hit, both of them the same shape:
  //
  //   1. Opening a conversation. The array goes 0 → N once, and the jump runs
  //      on the render where the list is still shorter than its own viewport.
  //      "The bottom" is scrollTop 0 at that instant. Markdown, images and
  //      fonts then lay out underneath, and nothing re-runs — so it lands
  //      "halfway", which is exactly how she described it.
  //   2. Watching a turn this tab did not start. The attached stream extends
  //      the LAST message in place; the reply grows by hundreds of pixels
  //      without the message count ever changing.
  //
  // A ResizeObserver on the list's own content is the honest clock for both:
  // it fires when the thing we are trying to stay at the end of actually
  // changes length, whatever caused it. Tsuyo proposed "scroll unconditionally
  // for a while after opening, then hand back to the magnet" — same intent,
  // and this is that without a duration, because a duration is a number I
  // cannot measure (layout settles when it settles). The magnet still governs:
  // scroll up and this stops, because `stickToBottomRef` is false.
  useEffect(() => {
    const el = scrollRef.current;
    const content = listContentRef.current;
    if (!el || !content || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (!stickToBottomRef.current) return;
      if (activeLinkTarget && scrolledToRef.current !== activeLinkTarget) return;
      if (distanceFromBottom(el) === 0) return;
      jumpToBottom(el);
      // Record our own landing, or the scroll event it provokes would look
      // like the reader having moved — down, so `nextStickState` keeps the
      // magnet either way, but the offset must not go stale.
      lastScrollTopRef.current = el.scrollTop;
    });
    ro.observe(content);
    return () => ro.disconnect();
  }, [activeLinkTarget]);

  const handleListScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const next = nextStickState({
      scrollHeight: el.scrollHeight,
      scrollTop: el.scrollTop,
      clientHeight: el.clientHeight,
    }, { scrollTop: lastScrollTopRef.current, stuck: stickToBottomRef.current });
    lastScrollTopRef.current = el.scrollTop;
    stickToBottomRef.current = next;
  }, []);

  // ── Close/reload guard ───────────────────────────────────────────────────
  // A reload or tab close mid-generation destroys the turn: the auto-save
  // effect above deliberately skips the POST while `loading === true`, so a
  // streaming reply exists only in memory. Hold the guard for exactly as long
  // as that is true, and release it the instant it isn't — an idle page must
  // close with no dialog at all. See src/lib/unloadGuard.ts for why the dialog
  // text itself cannot be customised.
  useEffect(() => {
    if (!loading) {
      setUnloadGuard('generation', null);
      return;
    }
    // "<Being> <current action>" — the action is the SAME phrase the loading
    // indicator shows (`liveToolActivity`, e.g. "read a file"), or "thinking"
    // while no tool is running. This used to read "{model family} is working"
    // — naming the wrong actor. The being is who acts; the model is what they
    // act through.
    const being = folderName || 'The being';
    const action = liveToolActivity || t('unload.busy.thinking');
    setUnloadGuard('generation', `${being} ${action}`);
  }, [loading, folderName, liveToolActivity, t]);

  // Release every guard this component owns when it unmounts (conversation
  // switch, navigation). Separate from the effect above so it runs once, on
  // teardown only — a stale guard would block closing an idle page forever,
  // which is the exact failure this feature exists to avoid.
  useEffect(() => () => {
    setUnloadGuard('generation', null);
    setUnloadGuard('save', null);
  }, []);

  // Sync browser tab title with current conversation.
  //
  // The busy prefix is load-bearing, not decoration: the browser writes its own
  // generic "Leave site?" text and ignores anything we pass, so the tab strip
  // is the only place we can say WHO is working. It sits behind the dialog and
  // is what makes that generic prompt legible.
  const busyLabel = useBusyLabel();
  useEffect(() => {
    const base = title ? `${title} — Memorhiza` : 'Memorhiza';
    document.title = busyLabel ? `● ${busyLabel} — ${base}` : base;
    return () => { document.title = 'Memorhiza'; };
  }, [title, busyLabel]);

  // ── Deep-link scroll target ──────────────────────────────────────────────
  // Runs after messages render. `messages.length` is in the deps because on a
  // cold load this effect fires first with an empty list — the anchor simply
  // doesn't exist yet, and the next run (once messages arrive) finds it.
  // Reports back either way so the caller can clear its pending state and,
  // when the id is genuinely absent, say so instead of leaving the user at the
  // bottom of the wrong place wondering.
  useEffect(() => {
    const target = activeLinkTarget;
    if (!target) return;
    if (scrolledToRef.current === target) return;
    if (messages.length === 0) return;            // not loaded yet — wait for the next run

    const el = document.getElementById(messageAnchorId(target));
    if (!el) {
      // Messages are present but this id isn't among them: deleted or wrong link.
      scrolledToRef.current = target;
      onScrolledRef.current?.(false);
      return;
    }
    scrolledToRef.current = target;
    // The reader is now looking at an EARLIER message, not the end: detach the
    // bottom magnet. Left attached, the content ResizeObserver above yanked the
    // view to the bottom as soon as images below the target decoded.
    stickToBottomRef.current = false;

    // Brief highlight so the eye lands on the right message in a long thread.
    el.classList.add('ring-2', 'ring-indigo-500/70', 'rounded-xl');
    const clearRing = setTimeout(
      () => el.classList.remove('ring-2', 'ring-indigo-500/70', 'rounded-xl'),
      2600,
    );

    // Scrolling ONCE is not enough, and neither is a fixed retry window.
    // Attachments and lazy-loaded images keep changing the document height for
    // SECONDS after first paint, which silently pushes the target off screen —
    // measured on a real image-heavy conversation, the message ended up 232px
    // above the fold and then drifted again after a 1.8s retry loop had given
    // up. So the correction is driven by LAYOUT (ResizeObserver) rather than by
    // a timer, and it yields immediately to any deliberate scroll by the user.
    let cancelled = false;
    const container: HTMLElement | null = scrollRef.current;
    const CENTRE_TOLERANCE_PX = 120;

    const recentre = () => {
      if (cancelled) return;
      const node = document.getElementById(messageAnchorId(target));
      if (!node) return;
      const r = node.getBoundingClientRect();
      // A message taller than the viewport can never be perfectly centred, so
      // this settles rather than looping: scrollIntoView is idempotent once the
      // browser has done its best.
      if (Math.abs(r.top + r.height / 2 - window.innerHeight / 2) > CENTRE_TOLERANCE_PX) {
        node.scrollIntoView({ block: 'center' });
      }
    };

    el.scrollIntoView({ behavior: 'smooth', block: 'center' });

    // The user's own scroll wins — never fight the wheel.
    const release = () => { cancelled = true; };
    container?.addEventListener('wheel', release, { passive: true });
    container?.addEventListener('touchstart', release, { passive: true });
    // …and SENDING wins too. A send is a deliberate move to the bottom, but it
    // is not a wheel or a touch, so without this the chase above sees the new
    // message change the layout and re-centres the linked message — pulling the
    // viewport back up out from under the reply that was just asked for. The
    // window is up to 6s wide, which is exactly when someone follows a link and
    // then types.
    releaseDeepLinkRef.current = release;

    const ro = new ResizeObserver(recentre);
    if (container) {
      ro.observe(container);
      // The scroller's own box rarely changes; it's the content inside that
      // grows as images decode, so observe that too.
      if (container.firstElementChild) ro.observe(container.firstElementChild);
    }
    // Hard stop: stop chasing the layout after a few seconds either way.
    const end = setTimeout(() => { cancelled = true; ro.disconnect(); }, 6000);

    onScrolledRef.current?.(true);
    return () => {
      cancelled = true;
      ro.disconnect();
      clearTimeout(end);
      clearTimeout(clearRing);
      container?.removeEventListener('wheel', release);
      container?.removeEventListener('touchstart', release);
      if (releaseDeepLinkRef.current === release) releaseDeepLinkRef.current = null;
    };
    // Deps are deliberately NOT `messages.length` / the parent's callback: any
    // change in either ran this effect's cleanup and killed the chase mid-way
    // (the handover restore prepends messages right after open; the parent's
    // callback is a fresh arrow every render). `messagesReady` still gives the
    // cold-load rerun once the list arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLinkTarget, messages.length > 0]);

  // ── The stock (phase 4a-2, 2026-10-27) ───────────────────────────────────
  // A durable, server-side queue of things that should cause a turn. Today the
  // only producer is "send (not interject) while a turn runs".
  //
  // CORRECTED 2026-10-27 (つよ): the first version made draining a button a
  // human presses, and I wrote here that auto-draining "would re-fire on a
  // turn that fails instantly, and the loop would be driven by the same code
  // that reports it". Her report: 「ストックがたまったって、何も起きないじゃん。
  // 「今すぐ動かす」なんかいらないっしょ？」 — and she is right that a stock
  // nothing consumes is not a stock.
  //
  // The loop I feared is REAL, and it has a precise shape: drain → send
  // throws → `abandon` puts the items back → the stock looks exactly as it did
  // → fire again → forever. What I had wrong was the remedy. The fix is not
  // "make a human press it"; it is to make each DISTINCT STATE of the stock
  // attemptable at most once. `autoTriedRef` below is that: a failed attempt
  // leaves the signature unchanged, so nothing re-fires, and the button
  // reappears as the recovery path. A new message changes the signature and
  // earns exactly one more attempt — bounded by human action, not by a timer.
  //
  // This is still NOT phase 4b. A client drains; nothing happens with every
  // tab closed. 4b is a server-side poller where the lease, the host flag and
  // the backoff are the subject. Nothing about the on-disk shape changes when
  // it lands; `kind` already carries 'letter' | 'schedule'.
  /**
   * What GET /api/turn-queue reports per item.
   *
   * CORRECTION 2026-11-10: this said "labels only, never bodies". It now
   * carries `text` as well — see the route header for why that stopped being
   * a second renderer next to composeBatch. Attachments are still a COUNT and
   * never the bytes: this is polled every 5s while a turn runs.
   */
  type StockItem = {
    id: string; at: number; from: string; kind: string; claimed?: boolean;
    /** Left "without waking them" — never starts a turn by itself (lib/quietStock.ts). */
    quiet?: boolean;
    /** F20: present when a pass ran this item and gave it back. */
    returned?: { at: number; kind: string; reason: string };
    /** The stored text VERBATIM, `[name]` label included. '' for a command. */
    text?: string;
    /** `rerun`/`continue` only: the message id it points at. */
    targetMsgId?: string;
    attachmentCount?: number;
    /** Only on `elsewhereItems`: which installation must answer it. */
    host?: string;
  };
  /* `StockNote` and the show/hide rule live in @/lib/stockPanel — a boolean
     inside this component is a rule no test and no mutation check reaches. */
  type StockView = {
    count: number;
    /** Not yet taken by any turn. THIS is the number a human should read. */
    waiting: number;
    /** Taken by the lease and in flight right now. */
    claimed: number;
    /** A lease with no id list: some are claimed, we cannot say which. */
    claimedUnknown: boolean;
    /**
     * Queued, but addressed to the OTHER installation sharing this store.
     *
     * Not in `count`/`waiting`/`items`: the server narrows all three to what
     * it may run, so this is the only field that says "there is a message
     * here and this NEXUS is not the one that answers it".
     */
    elsewhere: number;
    /**
     * Those same items, in full (2026-11-10).
     *
     * A separate array and NOT part of `items`, because two live consumers
     * read `items` to mean "what this NEXUS will answer" — the sender labels
     * on the waiting row, and the derived `returned` count. Only the admin
     * list merges the two, and only for display.
     *
     * Empty from an older server, which is the right default: it is extra
     * information, and its absence costs the panel nothing it had before.
     */
    elsewhereItems: StockItem[];
    /**
     * Of `waiting`, how many were already run and handed back (F20).
     *
     * A subset of `waiting`, not a separate pile — the row that reports it
     * says "{n} of them", because two independent-looking counts on one line
     * read as two messages when there is one.
     */
    returned: number;
    items: StockItem[];
    /**
     * Who holds the lease and since when, exactly as GET reports it.
     *
     * Read NOT to show progress -- `claimed` already does that -- but to let a
     * person judge whether the holder is still alive. MEASURED 2026-10-29: a
     * tab that auto-drained and was then CLOSED leaves this field completely
     * unchanged, because the lease is only rewritten by a heartbeat and
     * nothing in this tree sends one.
     */
    lease: {
      holder: string;
      startedAt: number;
      /**
       * How old the lease was WHEN IT WAS READ, not when it is rendered.
       *
       * Computed here rather than in JSX for two reasons. eslint names the
       * first: `Date.now()` in render is an impure call. The second is the
       * house rule for mtime-style reports -- a staleness number has to say
       * when it was measured, and the read is the only moment that can. It
       * refreshes on the 5s poll that already exists.
       */
      ageMs: number;
      /**
       * Is the SERVER streaming bytes for this conversation right now?
       *
       * The only evidence that the lease holder still exists. A lease
       * file outlives whatever wrote it; lib/turnBus is in memory, so a
       * live relay means a live turn. Absent (older server) is treated
       * as NOT live, which only ever offers the break button -- the safe
       * direction, since breaking asks for a confirmation.
       */
      relayLive: boolean;
    } | null;
  };
  const [stock, setStock] = useState<StockView | null>(null);
  const [stockBusy, setStockBusy] = useState(false);
  /**
   * The admin's view of the waiting items (2026-11-10, つよ).
   *
   * CLOSED by default, and that is the house policy rather than caution: the
   * browser version had no stock at all, so the row that is already there is
   * the whole of what must stay the same. Opening it is an action, so what is
   * added is a control and not a changed screen.
   *
   * `removeConfirmId` is a two-step delete and NOT a `window.confirm`. That
   * dialog is auto-cancelled by this house's own browser tooling (measured),
   * so a confirmation written that way is one I could never test from here —
   * and a guard nothing can check is how an unreachable button ships.
   */
  const [stockOpen, setStockOpen] = useState(false);
  const [stockEditId, setStockEditId] = useState<string | null>(null);
  const [stockEditText, setStockEditText] = useState('');
  const [stockRemoveConfirmId, setStockRemoveConfirmId] = useState<string | null>(null);
  /**
   * A note for the person, and WHAT KIND of note it is.
   *
   * The kind is carried and not inferred. MEASURED 2026-10-31: this one
   * variable held both `chat.stock.added` ("added to the stock (1 waiting)",
   * set on SUCCESS) and every failure sentence in the stock machinery. A
   * renderer that wanted to show only the failures would have had to guess
   * from the text, so the setter declares instead: 'problem' means someone
   * has to act, 'info' means the machinery is narrating itself.
   */
  const [stockNote, setStockNote] = useState<StockNote | null>(null);

  /**
   * Is the server machinery allowed on screen?
   *
   * OFF by default, which is the whole point: NEXUS looked the same before
   * server-side turns existed and must look the same after. The stock, the
   * lease and the holder are implementation, and an implementation that
   * narrates itself to every user is noise they cannot act on.
   *
   * A setting and not an env var in the .bat. MEASURED 2026-10-27: a
   * `NEXT_PUBLIC_` variable is read from the environment under `next dev`
   * but BAKED IN at `next build` time, so the .bat would silently stop
   * working on the day this moves to a production build — and that move is
   * a live pending task. A setting survives it.
   */
  const debugRunner = globalSettings?.showRunnerNotices === true;

  /**
   * Show the panel for a PROBLEM always, for a WAITING stock always, and for
   * machinery only in debug.
   *
   * CORRECTION 2026-10-31: the first line said "for a PROBLEM always, and for
   * machinery only in debug" and listed two clauses. There are three (see
   * @/lib/stockPanel) — a stock queued behind a running turn is shown to
   * everyone. The behaviour was changed the same evening the sentence was
   * written, which is exactly how a summary outlives what it summarises.
   *
   * Hiding the machinery does not hide a stuck message, measured three ways
   * on 2026-10-31:
   *   - a refused kick sets a 'problem' note (runOnRunner), which shows;
   *   - a claim that cannot be taken closes the relay with a `notice`
   *     frame, which lands on the assistant bubble, not here;
   *   - an item stranded by a tab that died between enqueue and kick is
   *     invisible until the next send, and that send's claim takes the
   *     leading run of same-kind items, so the stranded one is DELIVERED
   *     with it rather than lost.
   * The third is a real residual: invisible, bounded, self-healing.
   */
  const stockPanelVisible = showStockPanel({
    debug: debugRunner,
    noteKind: stockNote?.kind ?? null,
    stockCount: stock?.count ?? 0,
    stockWaiting: stock?.waiting ?? 0,
    stockElsewhere: stock?.elsewhere ?? 0,
    stockReturned: stock?.returned ?? 0,
  });

  // The soul update holding this being's turns, from the same stock poll
  // (2026-11-20). null = nothing holds. Cleared on any successful poll that
  // reports nothing, so every open tab returns to normal on its next read.
  const [soulUpdate, setSoulUpdate] = useState<{ label: string; action: string; startedAt: number } | null>(null);
  const soulUpdateRef = useRef(soulUpdate);
  soulUpdateRef.current = soulUpdate;
  // The last automatic soul update started from THIS conversation (same poll).
  // A failure is shown; a success is followed — but only by a tab that watched
  // the update happen, so opening an old conversation later never jumps.
  const [autoSoulFail, setAutoSoulFail] = useState<{ at: number; stage: string; reason: string; retried: boolean } | null>(null);
  const sawSoulUpdateRef = useRef(false);
  const followedAutoSoulRef = useRef(false);
  // Props read through a ref: refreshStock must not be rebuilt every render
  // (its identity drives the poll timers).
  const followDepsRef = useRef<{ refreshLogs?: () => unknown; onOpenConvo?: (id: string) => void; fetchFolders?: () => unknown }>({});
  followDepsRef.current = { refreshLogs, onOpenConvo, fetchFolders: typeof fetchFolders === 'function' ? fetchFolders : undefined };
  // The settings.json time this tab last saw for the being on screen.
  const settingsStampRef = useRef<{ being: string; stamp: number | null }>({ being: '', stamp: null });
  useEffect(() => { sawSoulUpdateRef.current = false; followedAutoSoulRef.current = false; setAutoSoulFail(null); }, [convoId]);

  const refreshStock = useCallback(async () => {
    if (!folderName || !convoId) return;
    try {
      const res = await fetch(
        `/api/turn-queue?being=${encodeURIComponent(folderName)}&convoId=${encodeURIComponent(convoId)}`
      );
      if (!res.ok) return;
      const d = await res.json();
      const items: StockItem[] = Array.isArray(d?.items) ? d.items : [];
      // Another tab changed this being's settings (the log cap, say): re-read
      // them, or this tab keeps trimming/restoring against a number nobody
      // holds any more. See lib/beingSettingsStamp.ts.
      if (settingsStampRef.current.being !== folderName) settingsStampRef.current = { being: folderName, stamp: null };
      if (settingsStampMoved(settingsStampRef.current.stamp, d?.settingsStamp)) followDepsRef.current.fetchFolders?.();
      if (typeof d?.settingsStamp === 'number' && d.settingsStamp > 0) settingsStampRef.current = { being: folderName, stamp: d.settingsStamp };
      const su = d?.soulUpdate;
      setSoulUpdate(su && typeof su.label === 'string'
        ? { label: su.label, action: typeof su.action === 'string' ? su.action : '', startedAt: Number(su.startedAt) || 0 }
        : null);
      if (su && typeof su.label === 'string') sawSoulUpdateRef.current = true;
      const as = d?.autoSoul;
      setAutoSoulFail(as && as.ok === false
        ? { at: Number(as.at) || 0, stage: String(as.stage || ''), reason: String(as.reason || ''), retried: as.retried === true }
        : null);
      if (!su && as && as.ok === true && typeof as.newConvoId === 'string' && as.newConvoId
          && sawSoulUpdateRef.current && !followedAutoSoulRef.current) {
        followedAutoSoulRef.current = true;
        try { await followDepsRef.current.refreshLogs?.(); } catch { /* the jump below still opens it from disk */ }
        followDepsRef.current.onOpenConvo?.(as.newConvoId);
        return;
      }
      setStock({
        count: d?.count || 0,
        // Fall back to `count` for `waiting` so an older server (no split)
        // keeps today's meaning instead of silently reporting zero waiting.
        waiting: typeof d?.waiting === 'number' ? d.waiting : (d?.count || 0),
        claimed: typeof d?.claimed === 'number' ? d.claimed : 0,
        claimedUnknown: !!d?.claimedUnknown,
        // Zero from an older server, which is the right default: it narrowed
        // nothing, so everything it reported is already in `count`.
        elsewhere: typeof d?.elsewhere === 'number' ? d.elsewhere : 0,
        // Older server: absent ⇒ empty, so the admin list simply shows the
        // items this installation owns, exactly as it would have.
        elsewhereItems: Array.isArray(d?.elsewhereItems) ? d.elsewhereItems : [],
        // DERIVED, not read off the response, even though GET reports the same
        // number. The row's sentence names a CAUSE, and it reads that cause
        // off `items`; a count taken from anywhere else could say "2 came
        // back" beside a sentence built from one mark. One derivation, so the
        // number and the reason cannot disagree.
        //
        // `!claimed` matches the server's own narrowing: a marked item that is
        // claimed again is being retried right now, and calling that "came
        // back" describes a live turn as a dead one.
        returned: items.filter((i) => !i.claimed && !!i.returned).length,
        items,
        // An older server that does not report a lease yields null, which the
        // panel renders as "no holder info" rather than as "nobody holds it".
        lease: d?.lease && typeof d.lease.holder === 'string'
          ? {
              holder: d.lease.holder,
              startedAt: Number(d.lease.startedAt) || 0,
              ageMs: Math.max(0, Date.now() - (Number(d.lease.startedAt) || 0)),
              relayLive: d.lease.relayLive === true,
            }
          : null,
      });
    } catch {
      // Offline or the route is down: keep the last known value rather than
      // showing 0, which would read as "your messages are gone".
    }
  }, [folderName, convoId]);

  // Read once per conversation, then keep reading. This used to poll only
  // while a turn ran, on the belief that a turn was the only window in which
  // anything could add to this conversation's stock. `[->name]` broke that:
  // ANOTHER being's turn now drops messages into this stock while this
  // conversation sits idle, and nothing about this log changes, so no other
  // refresh path fires — the panel showed zero until a reload. So: 5s while a
  // turn runs, 10s when idle, and no fetch at all from a hidden tab (it reads
  // again the moment it becomes visible).
  // The first read is deferred one tick deliberately. `refreshStock` only
  // setStates after an await, but a linter cannot see past the `async`, so
  // calling it inline reads as a synchronous setState inside an effect — and
  // deferring also keeps the fetch out of the commit phase.
  useEffect(() => {
    const kick = setTimeout(refreshStock, 0);
    const tick = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void refreshStock();
    };
    const h = setInterval(tick, injectTurnId ? 5000 : 10000);
    const onVisible = () => { if (!document.hidden) void refreshStock(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(kick);
      clearInterval(h);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refreshStock, injectTurnId]);

  const enqueueToStock = async (text: string, attachments: unknown[], from: string, quiet = false) => {
    try {
      const res = await fetch('/api/turn-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'enqueue', being: folderName, convoId, from, text, attachments,
          ...(quiet ? { quiet: true } : {}),
          // The language THIS screen is rendering in, so a notice about this
          // message comes back in it. `useLanguage()` and not
          // globalSettings.language: the context value is what the UI actually
          // painted with, and a notice that disagrees with the surrounding
          // interface is the one thing this field exists to prevent.
          uiLang: uiLanguage,
        }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.ok) {
        setStockNote({
          text: d?.code === 'inactive-being' ? t('chat.inactiveBeing') : d?.code === 'past-conversation'
            ? t('chat.past.refused').split('{title}').join(String(d.livingTitle || ''))
            : t('chat.stock.failed'),
          kind: 'problem',
        });
        return false;
      }
      // 'info': this fires when enqueue SUCCEEDED, and a normal send kicks
      // the runner in the same handler microseconds later. Nothing is wrong,
      // so outside debug nothing is said.
      // Left "without waking them" and already written into the log: nothing
      // is waiting, so nothing is said about the stock — the message appears in
      // the conversation instead. With a save of this tab's own in flight the
      // 10 s mirror takes it (same guard as the mirror itself).
      if (quiet && d.left && d.left.written > 0) {
        if (savesInFlightRef.current === 0) await reloadMessagesFromDisk({ keepBaseIfSettingsDiffer: true });
        return true;
      }
      if (quiet && d.left && d.left.reason) {
        setStockNote({ text: t(`chat.stock.quietWaits.${d.left.reason}`), kind: 'info' });
        return true;
      }
      setStockNote({ text: t('chat.stock.added').replace('{n}', String(d.position)), kind: 'info' });
      return true;
    } catch {
      setStockNote({ text: t('chat.stock.failed'), kind: 'problem' });
      return false;
    } finally {
      refreshStock();
    }
  };

  /**
   * Put a rerun/continue COMMAND in the queue.
   *
   * Separate from enqueueToStock because the two carry opposite things: that
   * one carries a body, this one carries only a pointer (`targetMsgId`) at a
   * message already on disk. Keeping them apart is what lets the route reject
   * an empty send while still accepting a command that has no text at all.
   *
   * Returns false on failure so the caller can clear `loading` — a command
   * that never reached the queue must not leave the tab waiting for a turn
   * that will never start.
   */
  const enqueueCommand = async (kind: 'rerun' | 'continue', targetMsgId: string) => {
    try {
      const res = await fetch('/api/turn-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'enqueue', being: folderName, convoId, kind, targetMsgId, uiLang: uiLanguage }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.ok) {
        setStockNote({
          text: d?.code === 'inactive-being' ? t('chat.inactiveBeing') : d?.code === 'past-conversation'
            ? t('chat.past.refused').split('{title}').join(String(d.livingTitle || ''))
            : String(d?.error || t('chat.stock.failed')),
          kind: 'problem',
        });
        return false;
      }
      return true;
    } catch {
      setStockNote({ text: t('chat.stock.failed'), kind: 'problem' });
      return false;
    } finally {
      refreshStock();
    }
  };

  /**
   * The latest buildLogData, readable from callbacks that must not take it
   * as a dependency. Same reason as markerRef and vrchatModeRef above.
   */
  const buildLogDataRef = useRef(buildLogData);
  useEffect(() => { buildLogDataRef.current = buildLogData; }, [buildLogData]);

  /**
   * Replace what is on screen with what is on disk, without writing anything.
   *
   * Used after a SERVER-SIDE turn. The runner is the writer for those, so the
   * tab must not also save: two writers on one conversation is exactly the
   * 409 that lib/lastWriter.ts exists to explain. `skipNextAutoSave` is the
   * same flag opening a conversation uses, and for the same reason — applying
   * loaded state re-fires the save effect, and that fire must not bump
   * updatedAt.
   *
   * `messages` and the version are taken every time. The SETTINGS are taken
   * only when another writer changed them and this tab has neither an edit
   * of its own nor a settings panel open (2026-11-25, decideSettingsSync) —
   * after a runner-only write they are the ones this tab already has, and
   * re-applying them would re-run thirty setStates for no change.
   */
  const reloadMessagesFromDisk = useCallback(async (opts?: { keepBaseIfSettingsDiffer?: boolean }): Promise<'loaded' | 'skipped' | 'unreachable'> => {
    if (!convoId) return 'skipped';
    try {
      const r = await fetch(`/api/logs/${convoId}`);
      if (!r.ok) return 'skipped';
      const data = await r.json();
      if (!data || !Array.isArray(data.messages)) return 'skipped';
      skipNextAutoSaveRef.current = true;
      // ── WHEN THE BASE MAY ADVANCE ───────────────────────────────────
      //
      // Adopting the version on disk is what lets this tab save again
      // without a 409. That is right when the only thing that changed is
      // MESSAGES, which this reload has just applied — and wrong when the
      // settings changed too, because those are NOT applied here: the next
      // save would carry this tab's older copy of them and quietly undo
      // the other tab's change. Before the cross-tab mirror existed, the
      // 409 caught exactly that and asked a human which copy wins.
      //
      // So: compare, and leave the base alone when they disagree. The
      // messages still arrive; only the licence to overwrite is withheld.
      //
      // ONE-SIDED. A key the file does not carry is not a disagreement —
      // most logs predate some of these fields, and reading absence as
      // divergence would make them permanently unable to mirror.
      let settingsDiffer = false;
      // The marker the runner resolved is ADOPTED below, so it is not a
      // disagreement — counting it withheld the base for the whole cycle.
      const adoptable = adoptResolvedMarker(markerRef.current, data) !== null;
      if (opts?.keepBaseIfSettingsDiffer) {
        const mine = buildLogDataRef.current([]) as Record<string, unknown>;
        const theirs = data as Record<string, unknown>;
        for (const k of Object.keys(mine)) {
          if (k === 'messages') continue;
          if (adoptable && (k === 'firstOriginalMessageId' || k === 'firstOriginalIsNext')) continue;
          if (!(k in theirs)) continue;
          if (JSON.stringify(theirs[k]) !== JSON.stringify(mine[k])) { settingsDiffer = true; break; }
        }
      }
      // EVERY reload, not only the mirror's (2026-11-25): the end-of-turn
      // reload used to adopt the base unconditionally, which handed a tab
      // still showing another tab's OLD vessel the licence to write it back.
      // See lib/autoSaveSkip.diskSettingsMovedSince for the report and why
      // the comparison is against what this tab last saw, not the screen.
      //
      // 2026-11-25, later the same day (トカゲくん): and when the settings DID
      // move, take them instead of only refusing — unless this tab has an
      // edit of its own, or a settings panel open. The four answers and why
      // are in lib/autoSaveSkip.decideSettingsSync.
      const screenNow = buildLogDataRef.current([]) as Record<string, unknown>;
      const sync = decideSettingsSync({
        diskMoved: diskSettingsMovedSince(diskSettingsSeenRef.current, data as Record<string, unknown>, Object.keys(screenNow)),
        screenSig: settingsSignature(screenNow),
        syncedSig: syncedSettingsSigRef.current,
        panelOpen: settingsPanelOpenRef.current,
      });
      if (sync === 'adopt') {
        applyLogSettingsRef.current(data);
        diskSettingsSeenRef.current = diskSettingsOf(data as Record<string, unknown>);
        settingsAdoptedRef.current = true;
        settingsSyncDeferredRef.current = false;
        // The screen is about to BE disk's settings, so the comparison made
        // above against the old screen no longer describes anything.
        settingsDiffer = false;
      } else if (sync === 'defer') {
        settingsSyncDeferredRef.current = true;
        settingsDiffer = true;
      } else if (sync === 'conflict') {
        settingsDiffer = true;
      }
      if (!settingsDiffer) {
        baseUpdatedAtRef.current = typeof data.updatedAt === 'number' ? data.updatedAt : null;
      }
      const loaded = (data.messages as Array<Record<string, unknown> & { id?: unknown }>)
        .map((m) => ({ ...m, autoPlay: false }));
      setMessages(dedupeMessageIds(loaded).messages);
      pendingTurnReloadRef.current = false;
      // Learn a boundary something else resolved. The RUNNER mints the user
      // message the marker names, so the tab cannot compute it; and this
      // reload replaces `messages` only, so without this the tab's state keeps
      // the pending flag and `buildLogData` writes it back on the next save,
      // silently reverting the runner. Monotone: pending -> resolved only,
      // never the reverse (adoptResolvedMarker).
      const adopted = adoptResolvedMarker(markerRef.current, data);
      if (adopted) {
        setFirstOriginalMessageId(adopted.firstOriginalMessageId);
        setFirstOriginalIsNext(false);
      }
      return 'loaded';
    } catch {
      // A failed reload leaves the screen as it was. The turn is on disk
      // either way; the cost is a stale view until the next open, which is
      // strictly better than clearing a conversation because a fetch blipped.
      //
      // The CALLER is told, though — see staleViewRef. "Until the next open"
      // used to be the whole story because a dropped connection also dropped
      // the turn. It does not any more: the runner finishes and writes while
      // the tab is offline, so this exact failure is now the difference
      // between a half-painted reply and the real one.
      //
      // 'skipped' above is NOT this. A 404 or a malformed body is the server
      // answering; retrying it on a timer would be a poll with no end. Only
      // "the request never completed" is worth coming back for.
      return 'unreachable';
    }
  }, [convoId]);

  /**
   * What a watch is looking at, when it is not a brand-new reply.
   *
   * Only `continue` needs this: the message it extends already exists, so the
   * watcher paints into that id and starts from that content instead of
   * minting a placeholder and starting from nothing.
   */
  interface WatchTarget {
    continueMsgId: string;
    continuedSeed: string;
    continuedThought: string;
    continuedBlocks: Array<{ thinking: string; signature: string }>;
  }

  /**
   * Hand this conversation's queued batch to the SERVER-SIDE runner, and WATCH.
   *
   * ── WHY THIS REPLACED "claim, then send it from here" ──────────────────────
   *
   * MEASURED 2026-10-29 (つよ): with the auto-trigger checked, sending and then
   * closing the tab stopped LM Studio mid-generation, and the lease stayed
   * behind. The queue was never the problem. The old drain claimed the batch
   * and then called handleSend — so the BROWSER POSTed /api/chat, and the
   * tab's connection WAS the turn's lifeline. Closing the tab aborted
   * `req.signal` and the route tore the generation down; `catch`/`finally`
   * could not put the lease back because the process holding them was gone.
   *
   * Now the turn runs in the server process and writes the log itself. This
   * tab only kicks it and then subscribes to a relay (lib/turnBus) that
   * carries the IDENTICAL SSE bytes, read by the IDENTICAL lib/turnStreamLoop.
   * Closing the tab now costs a view, never an answer.
   *
   * ── WHAT IS DELIBERATELY NOT HERE ─────────────────────────────────────────
   *
   * No claim and no release. Both belong to whoever runs the turn, and that is
   * no longer this tab — a claim here would make the runner's claim fail as
   * `busy` and nothing would run at all.
   *
   * No save. See reloadMessagesFromDisk above.
   *
   * No user bubble. The batch's text is not on this tab: GET /api/turn-queue
   * reports labels, never bodies. So the sent message appears when the reload
   * brings it back, and until then the stock panel's "running" line is what
   * says a turn is in flight. (A direct send knows its own text and can show
   * it; that path is not this one.)
   */
  const runOnRunner = useCallback(async (
    watch?: WatchTarget,
    /**
     * ATTACH to a turn somebody else already started, instead of kicking one.
     *
     * The whole body below is already a watcher — the kick is four lines of
     * it. So a second tab joins by running this with the kick skipped, rather
     * than through a parallel copy that would drift from this one in the
     * thirteen display channels, the drain-before-reload rule and the Stop
     * adoption.
     *
     * What an attaching tab does NOT know, and a kicking tab does:
     * which message is about to be written, and (for a send) the user text.
     * Both arrive as the first frame of the replay — see `turnPlan` below and
     * normaliseTurnPlan in lib/turnEvents.
     */
    attach = false,
    /**
     * Nobody pressed anything: the stock is starting by itself. Sent to the
     * runner as `auto: true`, which is what makes the server apply — and
     * count — the minimum interval between automatic turns (lib/autoGap.ts).
     * Until 2026-11-28 this path looked like a person's send to the server.
     */
    unattended = false,
  ): Promise<'ran' | 'idle' | 'failed' | 'stopped'> => {
    if (!folderName || !convoId) return 'failed';

    // A placeholder to stream into. It never reaches disk: the save effect is
    // gated on `loading`, and the reload below replaces it with the runner's
    // own finalized message.
    //
    // A CONTINUE has no placeholder: the message being extended is already on
    // screen, and this streams into IT — the same thing the browser path does
    // (`setMessages(prev => prev.map(m => m.id === continueMsgId ? …))`). The
    // seed is passed in rather than read from `messages` so this callback's
    // deps do not have to include the array, which changes every render and
    // would re-arm the auto-trigger effect on each one.
    // A REAL message id, not a throwaway marker: it is sent to the runner as
    // `assistantMsgId` and becomes the id of the message that lands on disk.
    // That identity is what keeps this bubble MOUNTED across the reload in
    // `finally` -- and streaming TTS lives entirely in that component's refs.
    // MEASURED 2026-10-31: with a throwaway id, a long reply stops being
    // spoken the moment the turn ends, and nothing reports an error.
    // MUTABLE, and empty while attaching: a tab that did not start the turn
    // does not know the destination until the plan frame arrives. Painting
    // before then is not "paint into a guess" — it is not painting at all.
    let watchId = watch?.continueMsgId || (attach ? '' : uuidv4());
    let raf: number | null = null;
    /**
     * What the runner said it wrote — recorded here, APPLIED in the `finally`.
     *
     * Kept out of the sink's own handler on purpose: applying means setting a
     * ref, adopting a marker and suppressing the next auto-save, and React's
     * state updater is not a place for side effects (it can be called twice).
     * The finally already owns that ordering — it is where the reload this
     * replaces used to run, in front of `setLoading(false)` for the reason
     * written there.
     *
     * A BOX and not a plain `let`: the only assignment is inside the sink
     * callback, which TypeScript's control-flow analysis cannot see, so a
     * `let` narrows to `never` at the read site and the compiler rejects
     * reading the fields. A property is not narrowed that way.
     */
    const saved: { frame: TurnSavedEvent | null } = { frame: null };
    // Hoisted out of the `try` so the catch can reach it: an error frame makes
    // runTurnStream throw while the relay is still OPEN, and the catch has to
    // drain it before the reload. See drainStreamToEnd.
    let reader: ReadableStreamDefaultReader<Uint8Array | string> | null = null;
    // Cleared at the START of each watch, not at the end of the last one: a
    // Stop that lands after the turn already finished must not silence the
    // note for the NEXT turn.
    stopPressedRef.current = false;
    // `loading` also blocks the save effect and the send button. For an
    // attaching tab both are exactly right: the runner is the writer, and a
    // second turn into the same log is the thing the old cross-tab warning
    // could only ask people not to do.
    setLoading(true);
    if (attach) {
      // Nothing to show yet, and deliberately no placeholder: an empty bubble
      // that may turn out to belong to a continue (which paints into a message
      // already on screen) would have to be removed again.
    } else if (watch?.continueMsgId) {
      // `autoPlay` here and on the placeholder below is 1.5. MEASURED
      // 2026-11-01: main sets `autoPlay: vrchatMode` in two places inside
      // generateAiResponse (the placeholder, and the final replacement) and
      // dev had neither after the send moved to the runner — the second
      // casualty of that migration after the first-original marker (F76).
      // MessageBubble's effect waits for non-empty content, so setting it
      // up front starts the voice on the FIRST chunk rather than at the end.
      //
      // Only the branches where THIS tab started the turn. A watching tab
      // paints the same reply, and two tabs on one machine would speak it
      // twice through one pair of speakers — worse than silence.
      setMessages(prev => prev.map(m => (m.id === watchId ? { ...m, streaming: true, autoPlay: vrchatModeRef.current } : m)));
    } else {
      setMessages(prev => [...prev, {
        // `name` is the being's own name. Same omission as the runner's four
        // shells (see assistantShell in runTurnForQueue): without it the meta
        // bar shows the VESSEL ALONE for the whole length of a generation,
        // which is the state a reader is looking at the longest.
        id: watchId, role: 'assistant', name: folderName, content: '', timestamp: Date.now(), streaming: true,
        autoPlay: vrchatModeRef.current,
      }]);
    }

    // ── Name the turn BEFORE sending it ──────────────────────────────────────
    // MEASURED 2026-11-04 (Tsuyo): press Stop right after Send and the screen
    // took 8.9 s to settle, because the tab could not address the press until
    // the relay handed it a name — two round-trips away — while the runner's
    // whole prelude is 19.6 ms. Minting here makes Stop addressable from this
    // line onward; `requestStop`'s rendezvous covers a press that arrives
    // before the runner has even registered its listener. See lib/turnName.ts.
    //
    // Not for `attach`: there a turn is already running under its own name, and
    // proposing a second one would point Stop at a turn that does not exist.
    const myTurnId = attach ? '' : mintTurnId();
    if (myTurnId) activeTurnKeyRef.current = { convoId, turnId: myTurnId };

    try {
      const kick = attach ? null : await fetch('/api/runner/tick', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // `assistantMsgId` only for a fresh reply. A continue already streams
        // into an existing message, and the runner keeps that id by itself.
        body: JSON.stringify({
          being: folderName,
          convoId,
          detach: true,
          turnId: myTurnId,
          ...(unattended ? { auto: true } : {}),
          ...(watch?.continueMsgId ? {} : { assistantMsgId: watchId }),
        }),
      });
      const kd = kick ? await kick.json().catch(() => null) : { ok: true };
      // The proposal was DECLINED because a turn was already live here, so the
      // name above belongs to nothing. Drop it rather than let Stop address a
      // turn that does not exist — a control that silently points at nothing is
      // the shape this whole fix is about — and fall back to the mechanism that
      // covered this window before: remember the press, deliver it when the
      // relay names the real turn.
      if (myTurnId && kd?.attached === true) {
        activeTurnKeyRef.current = null;
        if (stopPressedRef.current) pendingStopRef.current = true;
      }
      if (!kd?.ok) {
        // `reason` is the runner's own sentence — "nobody hosts turns for this
        // store", most often. Surfacing it beats a generic failure, because it
        // names a setting someone can change.
        setStockNote({ text: String(kd?.reason || t('chat.stock.failed')), kind: 'problem' });
        return 'failed';
      }

      // Deliberately NOT abortable from Stop. Stop's POST reaches the chat
      // route through turnStop, the route tears the turn down, the runner
      // closes the relay, and this stream ends on its own about a second
      // later — carrying whatever the model said last. Aborting the watch as
      // well would only throw that away, and wiring this fetch into
      // abortControllerRef made the React compiler flag two EXISTING
      // mutations of that ref (a hook capturing it forbids later writes).
      // Measured: +2 lint for a beat of latency nobody asked to remove.
      const ev = await fetch(`/api/turn-events?convoId=${encodeURIComponent(convoId)}`);
      // `idle` is not an error: the turn may have finished between the kick and
      // the subscribe. The reload in `finally` is the answer either way.
      if (!ev.ok || !ev.body || ev.headers.get('X-Turn-Bus') === 'idle') return 'idle';

      // Adopt the RUNNER's turn id. Both of this tab's out-of-band channels
      // are addressed by it and neither cares who started the turn:
      //   /api/chat/active { event: 'stop' }  → turnStop → the route aborts
      //   /api/chat/inject { turnId, text }   → folded in at a tool boundary
      // Without this the Stop button and the interjection box are still on
      // screen and silently address nothing — the worst shape a control can
      // take. The id comes from the relay, which is also what the runner used,
      // so there is one name and not two.
      const relayTurnId = ev.headers.get('X-Turn-Id') || '';
      if (relayTurnId) {
        activeTurnKeyRef.current = { convoId, turnId: relayTurnId };
        // ── A Stop pressed before the id existed, delivered now ─────────────
        // The second half of the rendezvous turnStop describes on its server
        // side. The request may even overtake the chat route's own listener —
        // requestStop records it and `onStop` fires the moment the route
        // registers — so the turn dies in its first instants instead of
        // running to completion with nobody able to name it.
        const named = planTurnNamed(pendingStopRef.current, { convoId, turnId: relayTurnId });
        pendingStopRef.current = false;
        if (named.post) postStop(named.post.convoId, named.post.turnId);
        if (named.showInterjection) setInjectTurnId(relayTurnId);
      }

      // Seeded for a continue, so the first painted frame is "the half that
      // exists + what just arrived". An empty seed here would blank the
      // message on screen the instant the continuation's first chunk landed,
      // and only the reload at the end would put it back.
      const acc = createTurnAccState({
        continuedSeed: watch?.continuedSeed || '',
        continuedThought: watch?.continuedThought || '',
        continuedBlocks: watch?.continuedBlocks ? [...watch.continuedBlocks] : [],
        notices: [],
      });
      const flags = createTurnFlags();

      const paint = () => {
        raf = null;
        // No destination yet: attaching, and the plan frame has not arrived.
        // The runner emits that frame before its first post, so this can only
        // be true before any text exists to paint.
        if (!watchId) return;
        setMessages(prev => prev.map(m => m.id !== watchId ? m : ({
          ...m,
          content: acc.currentText,
          thoughtProcess: acc.currentThought,
          ...(acc.chosenModelFamily ? { modelFamily: acc.chosenModelFamily } : {}),
          toolCalls: [...acc.toolCalls],
          notices: [...acc.notices],
          streaming: true,
        })));
      };
      const schedule = () => { if (raf === null) raf = requestAnimationFrame(paint); };

      // Display only. Every method here changes what a screen shows and
      // nothing that reaches disk — the runner's own sink made the same split
      // and implements all thirteen as no-ops.
      const watchSink: TurnEventSink = {
        modelSelected: (specificModel) => setLiveModel(specificModel),
        // Not adopted. A Claude OAuth session id belongs to whoever sends the
        // NEXT request, and for a queued conversation that is the runner,
        // which reads it from the log. A watching tab storing it would hand a
        // second claimant to the same session.
        sessionId: () => {},
        phaseThinkingUnlessReplying: () =>
          setStreamPhase(prev => (prev === 'replying' ? prev : 'thinking')),
        phaseReplying: () => setStreamPhase('replying'),
        requestFlush: schedule,
        // A watcher CAN answer. MEASURED: /api/chat/answer takes `askId` and
        // nothing else — no turn id, no session — so the card works exactly as
        // it does for a turn this tab POSTed. (The first version of this file
        // assumed otherwise and left both as no-ops; the route disagreed.)
        askOpened: (ask) => setPendingAsk({ askId: ask.askId, questions: ask.questions }),
        askResolved: (askId) =>
          setPendingAsk(prev => (prev && prev.askId === askId ? null : prev)),
        subagentStarted: (task) => setActiveSubagent({ task }),
        subagentFinished: () => setActiveSubagent(null),
        injectionDelivered: (message) => {
          setInterjectStatus(message);
          // A drain takes everything queued for the turn, so every capture the
          // server had accepted is now with the being.
          vrchatInFlightRef.current = vrchatInFlightRef.current.filter(i => !i.posted);
        },
        toolActivity: (activity) => {
          if (activity) {
            setLiveToolActivity(activity.activity);
            setLiveToolLocalized(activity.localized);
            setLiveToolName(activity.name);
            setLiveToolDetail(activity.detail);
          } else {
            clearLiveTool();
          }
        },
        stallIdleSeconds: (seconds) => setStallIdleSeconds(seconds),
        // Deliberately empty, and now for a reason that holds: since
        // 2026-11-04 the runner WRITES these onto the attachments before it
        // saves (lib/applyDescriptions.ts), so the chip arrives with the turn's
        // save like every other field. A tab that also applied them would be a
        // second writer racing the first for the same six fields.
        //
        // The cost is honest and small: the chip appears when the turn lands
        // rather than the instant the bridge answers. What this comment used to
        // claim — that the runner "records these as unapplied" and the gap was
        // visible — was true of the code and false about the effect: nothing
        // stored a description for six days (115 images / 0 in Cairn_59).
        attachmentDescribed: () => {},
        // ── WHERE to paint, for a tab that did not start this turn ──────────
        turnPlan: (plan) => {
          // Every tab, kicking or watching: remember which user messages this
          // turn adds, so a pending boundary is predicted while it runs.
          {
            const ids: string[] = [];
            for (const u of plan.usersBefore as Array<{ id?: unknown }>) {
              if (typeof u?.id === 'string') ids.push(u.id);
            }
            const pu = plan.user as { id?: unknown } | null;
            if (pu && typeof pu.id === 'string') ids.push(pu.id);
            if (ids.length > 0) setAnnouncedUserIds(ids);
          }
          // The kicking tab decided all of this before the stream opened —
          // except the user message of a turn it did not type (a stocked
          // message, a NEXUS-opened turn): see lib/announcedUser.ts.
          if (!attach) {
            const hasOptimistic = optimisticIdsRef.current.length > 0;
            // Several stocked messages each became their own user message.
            // The optimistic bubble stands for the LAST one only (what this
            // tab typed). The earlier ones — another being's `[->name]`, an
            // older stocked line — are on no screen yet. REPORTED 2026-11-16
            // (つよ): 謡's message reached the being and was invisible until a
            // reload, because `hasOptimistic` suppressed the whole list. They
            // go directly before this tab's own bubble, in order.
            const anchor = hasOptimistic ? optimisticIdsRef.current[0] : watchId;
            setMessages(prev => {
              let next = (plan.usersBefore as unknown[]).reduce<any[]>(
                (acc, u) => placeAnnouncedUser(acc, u, anchor, false), prev as any[]);
              next = placeAnnouncedUser(next, plan.user, watchId, hasOptimistic);
              return next as any;
            });
            return;
          }
          // FIRST plan only. A handoff opens a second pass under a new id; a
          // watcher appends it to the first vessel's bubble, which is exactly
          // what the KICKING tab does today, and the reload at the end splits
          // them into two messages for both. Two tabs agreeing on a rough
          // picture beats one of them being cleverer mid-turn.
          if (watchId) return;
          watchId = plan.assistantId;
          // Seeded BEFORE any text, which the runner guarantees by emitting
          // this frame ahead of its post. An unseeded continue would blank the
          // half that already exists on the continuation's first chunk.
          acc.currentText = plan.continuedSeed;
          acc.currentThought = plan.continuedThought;
          acc.claudeThinkingBlocks = [...plan.continuedBlocks];
          const user = plan.user as { id?: unknown } | null;
          setMessages(prev => {
            // A rerun discards its target. Dropped now rather than at the
            // reload, so the old answer does not sit above the new one for the
            // length of a generation.
            let next = plan.dropId ? prev.filter(m => m.id !== plan.dropId) : prev;
            // The sent text is on neither this tab nor the disk: the runner
            // saves the whole turn at the end, and GET /api/turn-queue reports
            // labels and never bodies. Matched by id in case a reload already
            // brought it.
            for (const u of plan.usersBefore as Array<{ id?: unknown }>) {
              if (!next.some(m => m.id === u.id)) next = [...next, { ...u, autoPlay: false } as any];
            }
            if (user && !next.some(m => m.id === user.id)) next = [...next, { ...user, autoPlay: false }];
            // A continue paints into a message that is already on screen.
            if (next.some(m => m.id === plan.assistantId)) {
              return next.map(m => (m.id === plan.assistantId ? { ...m, streaming: true } : m));
            }
            return [...next, {
              id: plan.assistantId,
              role: 'assistant',
              name: folderName,
              content: plan.continuedSeed,
              timestamp: Date.now(),
              streaming: true,
            }];
          });
        },
        // ── WHAT the runner wrote. Applied in the finally, not here ─────────
        //
        // Both kinds of tab act on this, unlike `turnPlan`: the tab that
        // started the turn needs the canonical reply just as much as a
        // watcher does, because the stream never carried tokens, cacheUsage,
        // generationMs, toolCalls or notices — which is exactly why the
        // reload existed.
        turnSaved: (ev) => { saved.frame = ev; },
        anchorLive: (frame) => setAnchorLive(prev => applyAnchorLive(prev, frame)),
      };

      reader = ev.body.getReader();
      await runTurnStream(
        reader,
        acc, flags, watchSink,
        { t, settings: globalSettings, newAttachmentId: uuidv4 },
        { onChunk: schedule },
      );
      return 'ran';
    } catch (e) {
      // GAUGE, stage 2 of 4: the server got the press and aborted the stream.
      // Marked before the drain below, because the two answer different
      // questions — "did the stop arrive promptly" vs "how long did the save
      // take" — and Stop was mis-diagnosed three times for want of that split.
      if (stopTraceRef.current) {
        stopTraceRef.current = markStop(stopTraceRef.current, 'reach', Date.now());
      }
      // ⚠ WAIT FOR THE RELAY TO CLOSE BEFORE FALLING INTO `finally`.
      //
      // The reload down there is the authority on what this turn produced, and
      // it can only be right if the runner has finished WRITING. A throw here
      // does not mean that: the error frame the route emits on abort reaches
      // this tab at the same instant it reaches the runner, and the runner
      // still has to finalize and save. The relay closing is what says the
      // save is done — the same signal a normal completion already waits for.
      //
      // ⚠ CORRECTED 2026-10-30. This comment used to justify going straight on
      // with "the turn's partial is already saved by the runner, so there is
      // nothing for a person to act on". The first clause was false, and it
      // was the premise: MEASURED by Lizard-kun (count to 400, stop at 84, then
      // rerun and stop at 162, then continue and stop at 340) the tab showed
      // the state from BEFORE the turn every time, and a manual reload showed
      // the right thing every time. Three symptoms, one race, and the lie was
      // in the sentence that explained why no wait was needed.
      // Third argument added 2026-11-04: keep the runner's `turn_saved` if one
      // arrives during the drain. Without it a Stop could never patch — the
      // frame is published AFTER the error frame that threw us in here, so it
      // only ever arrives on this side of the throw — and every stop paid for a
      // full re-download of the conversation.
      if (reader) await drainStreamToEnd(reader, RELAY_DRAIN_TIMEOUT_MS, (ev) => { saved.frame = ev; });
      // GAUGE, stage 3 of 4: the runner finished finalizing and saving, and
      // the route closed the relay. Everything between this and the mark above
      // is server-side work no tab-side change can shorten.
      if (stopTraceRef.current) {
        stopTraceRef.current = markStop(stopTraceRef.current, 'close', Date.now());
      }
      // A stop is not a failure. Returns 'stopped' rather than 'ran' so the
      // caller does not read it as a completed turn.
      if (stopPressedRef.current) return 'stopped';
      setStockNote({ text: String((e as Error)?.message || t('chat.stock.failed')), kind: 'problem' });
      return 'failed';
    } finally {
      if (raf !== null) cancelAnimationFrame(raf);
      setInjectTurnId(null);
      setInterjectStatus(null);
      setPendingAsk(null);
      activeTurnKeyRef.current = null;
      // Here and NOT at the start of the watch, which is where its sibling
      // `stopPressedRef` is cleared. A press can arrive between `setLoading`
      // and this function being called at all (handleSend awaits an enqueue in
      // between), so clearing on the way IN would eat the very press this ref
      // was added to keep. Clearing on the way OUT bounds its life to one
      // turn, which is the whole requirement.
      pendingStopRef.current = false;
      clearLiveTool();
      setActiveSubagent(null);
      setStallIdleSeconds(null);
      setStreamPhase(null);
      // Reload BEFORE clearing `loading`. While loading is true the save
      // effect returns on its first line, so the placeholder on screen can
      // never be written; clearing first would open a window in which it
      // could.
      //
      // ── OR APPLY THE PATCH, WHEN THE RUNNER PUBLISHED ONE ─────────────
      //
      // MEASURED 2026-11-01 over 293 conversations: the frame is p50 7,891 B
      // and this reload is p50 438,368 B — the tab was downloading the entire
      // history to learn what it had just watched being generated.
      //
      // The reload is still the DEFAULT, and still runs whenever the patch
      // does not apply: a disconnect (no frame arrives at all), a handoff
      // chain (the runner declines to publish — see publishableSave), a
      // refused save, or a base that no longer matches what the runner read.
      // Every one of those is a case where re-reading disk is the only
      // correct answer, so this is a shortcut on the happy path and nothing
      // more.
      const frame = saved.frame;
      const patch = frame
        ? applyTurnSaved(
            messagesRef.current,
            baseUpdatedAtRef.current,
            frame,
            optimisticIdsRef.current,
          )
        : null;
      if (patch && frame) {
        // Same four steps the reload does, in the same order, from the frame
        // instead of from a fetch.
        skipNextAutoSaveRef.current = true;
        setMessages(dedupeMessageIds(patch.messages).messages);
        baseUpdatedAtRef.current = patch.base;
        const adopted = frame.marker
          ? adoptResolvedMarker(markerRef.current, frame.marker)
          : null;
        if (adopted) {
          setFirstOriginalMessageId(adopted.firstOriginalMessageId);
          setFirstOriginalIsNext(false);
        }
        // The frame arrived, so the relay was open to the end: this screen is
        // not stale. (A dropped connection produces no frame and therefore no
        // patch, which is the branch below.)
        staleViewRef.current = false;
        pendingTurnReloadRef.current = false;
      } else {
        pendingTurnReloadRef.current = true;
        staleViewRef.current = (await reloadMessagesFromDisk()) !== 'loaded';
      }
      // Cleared on BOTH branches, and after both: a reload replaces the whole
      // array so the optimistic bubbles are gone either way, and a list that
      // outlived its turn would make the NEXT patch delete a real message.
      //
      // The mirror clears with it, which hands the copied/original boundary
      // back to the real marker. Both branches resolve that marker ABOVE this
      // line and in the same batch (the patch branch via adoptResolvedMarker,
      // the reload branch inside reloadMessagesFromDisk), so there is no
      // render in between where the boundary is neither predicted nor known.
      optimisticIdsRef.current = [];
      setOptimisticIds([]);
      setAnnouncedUserIds([]);
      // GAUGE, stage 4 of 4, and the readout. Only a stop builds a trace, so
      // a normal completion costs nothing here. The note is `info`, which the
      // panel shows only with the runner debug display on: this is an
      // instrument for whoever is diagnosing Stop, not a line for someone
      // meeting Nexus for the first time.
      if (stopTraceRef.current) {
        let tr = markStop(stopTraceRef.current, 'apply', Date.now());
        tr = noteStopHow(tr, patch && frame ? 'patch' : 'reload');
        stopTraceRef.current = null;
        setStockNote({
          text: `${t('chat.stop.trace')} ${formatStopTrace(tr, {
            reach: t('chat.stop.span.reach'),
            send: t('chat.stop.span.send'),
            abort: t('chat.stop.span.abort'),
            save: t('chat.stop.span.save'),
            apply: t('chat.stop.span.apply'),
            patch: t('chat.stop.how.patch'),
            reload: t('chat.stop.how.reload'),
            incomplete: t('chat.stop.incomplete'),
          })}`,
          kind: 'info',
        });
      }
      setLoading(false);
      // The panel's poll only runs while `injectTurnId` is set, and Stop clears
      // that immediately — so without this read the lease row FREEZES at its
      // last value and keeps saying a turn is running after it stopped
      // (MEASURED by Lizard-kun: "⏳ 1 通を動かしています / runner:… が持っています"
      // left on screen until a reload). Every exit from a watch needs it, not
      // just the button's — the button already had one in its own finally.
      refreshStock();
    }
    // `postStop` is listed, not silenced: it is a useCallback with no deps of
    // its own, so its identity never changes and adding it cannot re-arm the
    // auto-trigger effect — which is the whole reason it is a useCallback and
    // not a plain function written here.
  }, [folderName, convoId, t, globalSettings, reloadMessagesFromDisk, refreshStock, postStop]);

  /**
   * The "run it now" button: ask the runner for this conversation's batch.
   *
   * Thin on purpose. Everything that used to be here — claim, compose, send,
   * release, abandon — moved to the server with the turn, which is what makes
   * a closed tab survivable. What is left is the part that genuinely belongs
   * to a tab: the busy latch and the note the person reads.
   */
  // `unattended` is compared with === true on purpose: the "run it now"
  // button passes this function straight to onClick, so the first argument
  // there is a click event — a hand, not an automatic start.
  const drainStock = useCallback(async (unattended?: unknown) => {
    if (stockBusy || loading || !folderName || !convoId) return;
    setStockBusy(true);
    setStockNote(null);
    try {
      const outcome = await runOnRunner(undefined, false, unattended === true);
      if (outcome === 'idle') setStockNote({ text: t('chat.stock.nothingRan'), kind: 'problem' });
    } finally {
      setStockBusy(false);
      refreshStock();
    }
  }, [stockBusy, loading, folderName, convoId, runOnRunner, refreshStock, t]);

  /**
   * One POST for both admin hands on a waiting item (2026-11-10, つよ).
   *
   * Written once because the two differ only in the body: the error handling,
   * the reason→sentence translation and the refresh are identical, and two
   * copies of that is how one of them ends up reporting a failure silently.
   *
   * The server's `reason` is a MACHINE word ('claimed', 'not-found'). It is
   * translated here rather than shown raw: the person who needs this panel is
   * the one whose message is stuck, and `chat.stock.*` is where every other
   * sentence in this row already lives.
   */
  const stockItemAction = useCallback(async (
    action: 'remove' | 'edit' | 'adopt',
    id: string,
    text?: string
  ): Promise<boolean> => {
    try {
      const res = await fetch('/api/turn-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action, being: folderName, convoId, id,
          ...(text !== undefined ? { text } : {}),
        }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.ok) {
        // Each reason gets its own sentence; an unknown one falls back to the
        // generic failure rather than printing an English machine word. A
        // missing key renders as the raw key in this house (measured
        // 2026-11-05), so the map is explicit and never built from the string.
        const why: Record<string, string> = {
          'claimed': 'chat.stock.whyClaimed',
          'claimed-unknown': 'chat.stock.whyClaimedUnknown',
          'not-found': 'chat.stock.whyNotFound',
          'empty': 'chat.stock.whyEmpty',
          'unsupported-kind': 'chat.stock.whyUnsupported',
        };
        const key = why[String(d?.reason || '')];
        setStockNote({ text: key ? t(key) : t('chat.stock.failed'), kind: 'problem' });
        return false;
      }
      return true;
    } catch {
      setStockNote({ text: t('chat.stock.failed'), kind: 'problem' });
      return false;
    } finally {
      // Always, including on failure: 'claimed' and 'not-found' both mean the
      // panel is showing something that is no longer true, and the sentence
      // explaining that is worth nothing beside a stale list.
      refreshStock();
    }
  }, [folderName, convoId, refreshStock, t]);

  /**
   * Every item a person may act on here, oldest first.
   *
   * TWO SOURCES, because the server narrows them differently and both belong
   * on this list:
   *   `items`          — what THIS installation will answer. Claimed ones are
   *                      dropped: a turn is holding them and neither hand may
   *                      touch one (the server refuses it too).
   *   `elsewhereItems` — addressed to the other clone sharing this store.
   *
   * MEASURED 2026-11-10, the first time the panel was opened: on a non-host
   * installation EVERY un-addressed item is in the second list, so a version
   * that read only the first showed an empty panel while `removePendingItem`
   * could have deleted all of them. The capability was real, tested, and
   * unreachable — ふわふわ's "medicine in the bottle with the lid shut".
   *
   * Merged for display and nowhere else: `stock.waiting` and the derived
   * `returned` count still mean exactly what they meant yesterday.
   */
  const stockRows = useMemo(() => {
    if (!stock) return [] as Array<{ it: StockItem; elsewhere: boolean }>;
    return [
      ...stock.items.filter((i) => !i.claimed).map((it) => ({ it, elsewhere: false })),
      ...stock.elsewhereItems.map((it) => ({ it, elsewhere: true })),
    ].sort((a, b) => a.it.at - b.it.at);
  }, [stock]);

  /**
   * Clear a lease whose holder is gone.
   *
   * Deliberately NOT automatic. A TTL short enough to free a dead holder would
   * cut a LIVE turn in half -- turns here run for tens of minutes -- which is
   * why lib/turnQueue has no TTL at all. The judgement stays with a person;
   * what was missing was the hand.
   *
   * MEASURED 2026-10-29 (つよ): a closed tab left a lease nothing could clear.
   * The panel that displayed it rendered no buttons at all, because every
   * button was nested under `waiting > 0` and a fully-claimed stock has
   * waiting = 0. So the one state that needs a human hand was the one state
   * with no controls.
   *
   * Echoes back the holder and startedAt that were ON SCREEN, so the break
   * acts on the lease the person read and not on one that replaced it since.
   * The token is never sent here: handing it out would also hand out
   * `release`, which can delete the items of a live turn.
   */
  /*
   * ⚠ `discardStock` lived here for one day (2026-11-01 → 2026-11-02).
   *
   * It threw waiting items away, because a failed turn left its batch in the
   * stock panel offering only "Run now" and トカゲくん said "I don't know why
   * it is there and I don't want it". I read that as a missing HAND.
   *
   * It was a missing BEHAVIOUR: "there is no 'run now' and no 'discard' here at
   * all; on a failure this just stays, and the rest is the admin's judgement."
   * A failed turn now writes the user message and an empty assistant message
   * and consumes the batch, so a failed send never reaches this panel. The
   * panel is left for what he does want it for — messages genuinely waiting
   * (two sends at once, a being writing to a being) — where the only sensible
   * hand is "Run now".
   */

  const breakStock = useCallback(async () => {
    const lease = stock?.lease;
    if (!lease || stockBusy || !folderName || !convoId) return;
    if (!window.confirm(t('chat.stock.breakConfirm').replace('{holder}', lease.holder))) return;
    setStockBusy(true);
    try {
      const res = await fetch('/api/turn-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'break', being: folderName, convoId,
          expectedHolder: lease.holder, expectedStartedAt: lease.startedAt,
        }),
      });
      const d = await res.json().catch(() => null);
      // Name which answer came back. "stale" means the lease changed while the
      // panel sat open, and the honest next move is to look again, not retry.
      // Only the first of the four reports success, so only it is 'info'.
      setStockNote(
        d?.ok ? { text: t('chat.stock.broke'), kind: 'info' as const }
        : d?.reason === 'stale' ? { text: t('chat.stock.breakStale'), kind: 'problem' as const }
        : d?.reason === 'no-lease' ? { text: t('chat.stock.breakGone'), kind: 'problem' as const }
        : { text: t('chat.stock.failed'), kind: 'problem' as const }
      );
    } catch {
      setStockNote({ text: t('chat.stock.failed'), kind: 'problem' });
    } finally {
      setStockBusy(false);
      refreshStock();
    }
  }, [stock, stockBusy, folderName, convoId, refreshStock, t]);

  /**
   * Run the stock by itself when no turn is in flight — IF this conversation
   * has asked to.
   *
   * CORRECTION 2026-10-28: when this was written (2026-10-27) auto-start was
   * unconditional, because つよ asked for "no button, just hit it". A day
   * later she asked for the same behaviour to become an explicit choice, so
   * that a being can be configured not to wake on its own. Both requests
   * were real; the second supersedes the first. The gate is
   * `autoRunStock` below, and OFF is the default — see lib/autoTriggers.ts
   * for why absent means off.
   *
   * The condition is a STATE, not a transition: "nothing running and the stock
   * is non-empty". That covers turn-end (the case つよ asked for) and also a
   * message that arrives from another tab while this one sits idle — a
   * transition handler would have needed a second copy of the rule for that.
   *
   * `autoTriedRef` is the whole safety argument. Each distinct stock state is
   * attempted at most once: a failed drain `abandon`s the items (MEASURED to
   * restore the same ids — see turnQueue.test.ts), leaving the signature
   * identical, so the effect does not re-enter. Without it this is a busy loop
   * driven by its own failure. With it the worst case is one wasted attempt
   * per message someone actually sent.
   *
   * A ref and not state: the latch must not cause a render, and nothing in the
   * render tree reads it. The "it did not start by itself" button keys off
   * `stockNote` instead, which is already state.
   *
   * CORRECTION 2026-10-31: the line here called `stockNote` "the failure
   * REPORT". It was not — the same variable also carried
   * `chat.stock.added`, set when enqueue SUCCEEDED, and that sentence is
   * what stayed on screen claiming "1 waiting" after the stock had drained.
   * The note now carries a `kind`; this button keys off the note's presence
   * either way, because a retry is worth offering whenever a person is
   * looking at a non-empty stock.
   *
   * Deliberately NOT a timer. A poller that fires on a schedule is phase 4b,
   * and it belongs on the server where it keeps working with every tab closed.
   */
  const autoRunStock = !inactiveBeing && autoTriggerEnabled(autoTriggers, 'stock');
  const autoTriedRef = useRef<string | null>(null);
  /** Bumped by the interval timer below, only to run the effect again. */
  const [gapRetry, setGapRetry] = useState(0);
  const stockUnclaimed = stock ? stock.items.filter((i) => !i.claimed) : [];
  // Everything waiting was left "without waking them" → no signature, so the
  // effect below never starts for it. The same rule the runner's auto pass
  // asks (lib/quietStock.ts); this half only spares a refused kick.
  const stockQuietOnly = onlyQuietWaiting(stockUnclaimed);
  const stockSig = stock && stock.waiting > 0 && !stockQuietOnly
    ? `${stock.waiting}:${stockUnclaimed.map((i) => i.id).join(',')}`
    : null;
  useEffect(() => {
    if (!stockSig) return;
    if (loading || stockBusy || injectTurnId) return;
    // つよ 2026-10-28: auto-start is now a per-conversation choice. OFF
    // restores the pre-2026-10-27 behaviour (stock waits for a button).
    if (!autoRunStock) return;
    // Context at 100% → the stock waits (the button still runs it). Returned
    // BEFORE the signature is remembered, so it starts once there is room.
    // …unless this conversation sleeps by itself at 100%: then the pass is
    // exactly what starts the soul update (the runner decides, not this tab).
    if (!autoSoulUpdate && autoTurnsHeld(autoStopAtFull, contextElapsed)) return;
    if (autoTriedRef.current === stockSig) return;
    // The minimum interval between automatic turns (lib/autoGap.ts). Asked of
    // the server BEFORE kicking: a kick opens a relay and paints a placeholder,
    // and the runner would then have to refuse it. Inside the interval the
    // signature is NOT remembered — a timer re-arms this effect when it ends.
    // The runner checks again on its side; this is only the polite half.
    let dead = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const sig = stockSig;
    void (async () => {
      let waitMs = 0;
      try {
        const r = await fetch(`/api/wake?folder=${encodeURIComponent(folderName)}`, { cache: 'no-store' });
        const j = r.ok ? await r.json() : null;
        if (typeof j?.autoGap?.remainingMs === 'number') waitMs = Math.max(0, j.autoGap.remainingMs);
      } catch { /* cannot ask → go; the runner still decides */ }
      if (dead) return;
      if (waitMs > 0) {
        timer = setTimeout(() => setGapRetry((n) => n + 1), Math.min(waitMs + 1000, 60_000));
        return;
      }
      if (autoTriedRef.current === sig) return;
      autoTriedRef.current = sig;
      void drainStock(true);
    })();
    return () => { dead = true; if (timer) clearTimeout(timer); };
  }, [stockSig, loading, stockBusy, injectTurnId, drainStock, autoRunStock, autoStopAtFull, autoSoulUpdate, contextElapsed, folderName, gapRetry]);

  const emptyLogWrittenRef = useRef<string | null>(null);
  const signOutgoing = (text: string, name: string) =>
    appendIdentityEndToken(text, name, inputApiRef.current?.getEndToken?.(name), vrchatMode);
  const handleSend = async (
    text: string,
    attachments: any[],
    opts?: { mode?: 'interject' | 'send' | 'stock' | 'quiet'; from?: string }
  ) => {
    if (!text.trim() && attachments.length === 0) return;

    // Sign once, before send / stock / quiet / interjection diverge.
    text = signOutgoing(text, opts?.from?.trim() ?? '');

    // ── Sending re-attaches the magnet, unconditionally ─────────────────────
    // Asked for by Lizard-kun 2026-11-06: "送るタイミングで真下じゃなければ違和感
    // がある". Pressing send is an explicit statement that you are done reading
    // back and want to watch what happens next, so it overrides a magnet the
    // reader detached earlier — the one case where position is NOT the whole
    // story.
    //
    // Both lines are needed and neither is redundant. The ref re-arms the
    // magnet so the reply keeps following; the jump happens NOW because an
    // interjection changes neither `messages` nor `loading`, and the effect
    // that would otherwise scroll is keyed on exactly those.
    //
    // Placed above the interjection / stock branches so EVERY path out of
    // handleSend gets it: from the sender's side all three are "I sent a
    // message", and a rule that only covered new turns would feel arbitrary
    // precisely when a turn is already running.
    releaseDeepLinkRef.current?.();
    stickToBottomRef.current = true;
    if (scrollRef.current) jumpToBottom(scrollRef.current);

    // A turn is in flight → this message is a mid-turn INTERJECTION, not a new
    // message. It's delivered to the running turn at its next tool-loop step
    // and never appended to the conversation log. (The old dedicated interject
    // input box is gone — sending normally while they work IS the interjection.)
    //
    // Unless the sender explicitly picked 'stock' in the mode menu, in which
    // case it goes to the stock to be run as the NEXT turn. The default stays
    // the interjection: it is the emergency brake (see InputArea).
    // A soul update is running → nothing may start a turn, so every send goes
    // to the stock (トカゲくん, 2026-11-20). Also covers the VRChat auto-send,
    // which never passes a mode. Read from a ref: this callback can be older
    // than the last stock poll.
    // 'quiet' is left alone: it starts nothing either way.
    if (soulUpdateRef.current && opts?.mode !== 'quiet') opts = { ...(opts || {}), mode: 'stock' };

    if (injectTurnId) {
      if (opts?.mode === 'stock' || opts?.mode === 'quiet') {
        await enqueueToStock(text, attachments, opts.from || '', opts.mode === 'quiet');
        return;
      }
      await sendInterjection(text, attachments);
      return;
    }

    // ── Idle, and the sender picked the stock (つよ 2026-11-12) ─────────────
    // The message is queued and NOTHING is started here: no runner kick, no
    // optimistic bubble, no loading. It waits with whatever else is in the
    // stock, and the next thing that starts a turn — the "run now" button
    // today, a timer later — delivers the whole batch as one message
    // (composeBatch, the same merge a normal send already gets).
    //
    // "Nothing is started HERE" is the exact claim. If this conversation has
    // the stock auto-trigger switched on, that effect will see the new item
    // and drain it, which is what the person who switched it on asked for.
    //
    // It sits above the cross-tab probe and the size pre-flight on purpose:
    // both guard a turn that is about to run, and this path runs none. The
    // queue is safe to add to while another tab works.
    if (opts?.mode === 'stock' || opts?.mode === 'quiet') {
      // The runner loads the conversation from disk ('no-log' otherwise), so a
      // never-saved conversation gets its empty log written first — the same
      // write the first normal send does below. Once only: a second unguarded
      // write would bump the version under this tab for no reason.
      if (messages.length === 0 && emptyLogWrittenRef.current !== convoId) {
        emptyLogWrittenRef.current = convoId;
        await fetch('/api/logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: convoId, clientId: TAB_CLIENT_ID, logData: buildLogData([]) }),
        });
      }
      await enqueueToStock(text, attachments, opts.from || '', opts.mode === 'quiet');
      return;
    }

    // ── Another tab may be mid-turn on this same conversation ───────────────
    // This tab has no injectTurnId for THEIR turn, so the text above would be
    // sent as a brand-new message — and whichever tab finishes last writes its
    // own message array over the other's. MEASURED: an answer saved by one tab
    // vanished when the other saved, and the same-day backup was overwritten
    // too, leaving no way back.
    //
    // Asked fresh rather than read off the banner, which can be ~10s stale.
    // And it ASKS instead of refusing: the registry can be wrong in the
    // "someone is running" direction (a tab killed at the OS level holds its
    // entry until the TTL), and a wrong refusal would make the conversation
    // unusable for half a minute with no way to override.
    const { foreign } = await probeConversationState();
    if (foreign) {
      const secs = foreign.startedAt ? Math.max(0, Math.round((Date.now() - foreign.startedAt) / 1000)) : null;
      const ok = window.confirm(
        t('chat.crossTab.confirmSend')
          .replace('{label}', foreign.label || t('chat.crossTab.unknownModel'))
          .replace('{secs}', secs != null ? String(secs) : '?')
      );
      if (!ok) return;
    }

    // Pre-flight size check. Attachments are persisted as inline base64, so
    // every one of them counts against V8's ~512 MB max-string-length ceiling
    // for the whole conversation. Warn HERE — before the model is called and
    // billed — rather than letting the turn complete and then discovering at
    // save time that it cannot be written to disk. savedBytesRef is the size of
    // the last serialized save; adding the incoming dataUrls approximates the
    // size this turn would produce.
    const incomingBytes = attachments.reduce(
      (sum: number, a: any) => sum + (typeof a?.dataUrl === 'string' ? a.dataUrl.length : 0),
      0
    );
    if (savedBytesRef.current > 0 && savedBytesRef.current + incomingBytes > SAVE_SIZE_WARN_THRESHOLD) {
      const projectedMB = ((savedBytesRef.current + incomingBytes) / 1024 / 1024).toFixed(0);
      const ok = window.confirm(t('chat.dialog.sizeWarn').replace('{mb}', projectedMB));
      if (!ok) return;
    }

    // VRChat mode: the transcript just committed to this message is now "spent",
    // so clear the source files (kohai/ear) and reset the poll baseline. The
    // next poll will only repopulate the input once new speech arrives.
    if (vrchatMode) {
      lastVrchatLogRef.current = '';
      fetch('/api/vrchat/logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clear: true }),
      }).catch(() => {});
    }

    // Generate title if first message — but never over a name the conversation
    // was deliberately given. A `<identity>_<n>` title was assigned at creation
    // and is the one the user sees in the sidebar and on disk; the first 30
    // characters of the opening message are only a fallback for conversations
    // that reached here without a name of their own.
    if (messages.length === 0 && text.trim() && !isNumberedIdentityTitle(title, folderName)) {
      const newTitle = text.slice(0, 30) + (text.length > 30 ? '...' : '');
      setTitle(newTitle);
      setTimeout(onUpdateTitle, 500); // Trigger sidebar update
    }

    // NOTE: user messages intentionally have NO `name` field. The user's
    // identity is expressed inline via `[username]` tags inside the message
    // content (parsed by MessageBubble's TTS code, the markdown exporter,
    // and the chat log feed for the agent). The old behavior of stamping
    // every user message with globalSettings.userName ("User" by default)
    // bled a global setting into per-message data and showed up as a
    // redundant label above every bubble. Old saved logs still carry
    // `name: "User"` and load fine — the UI just hides it for user role.
    const newMessage = {
      id: Date.now().toString(),
      role: 'user',
      content: text,
      attachments: attachments.map(a => ({ ...a, excluded: false })),
      timestamp: Date.now(),
      tokens: 0 // Will update below
    };

    // ── First message of a brand-new conversation ───────────────────────────
    // The server-side runner runs a turn by loading the conversation log
    // (runTurnForQueue → loadLog → 'no-log' when there is none), so a never-saved
    // conversation has nothing to load. Write the log NOW — empty messages plus
    // the current settings via buildLogData, the SAME source the save effect
    // uses — and then fall through to the runner path below, exactly like every
    // later message. This closes the boundary the old code documented ("not yet
    // tab-close-safe"): the first message now survives a closed tab too, which
    // is Lizard-kun's "every message through the queue, nothing dies with the
    // tab". The runner loads this log, composeBatch appends the queued user
    // message, and the runner saves [user, assistant] itself.
    //
    // The user message's id and tokens are no longer computed here: the runner
    // mints the user message (composeBatch → its own id, no textTokens), the
    // same as every later send, and the context bar recomputes tokens from the
    // text anyway. firstOriginalIsNext travels in the log and the runner
    // preserves it; the marker is NOT promoted to the runner's user-message id
    // here (the runner mints that id after this returns) — the SAME gap every
    // runner send has today, not a new regression, and unusual for a brand-new
    // conversation because clone copies messages and so takes the normal path.
    //
    // ⚠ CORRECTION 2026-10-31: "the SAME gap every runner send has today, not
    // a new regression" was wrong on the second half. `main` promoted the
    // marker in handleSend; `dev` promoted it nowhere, so it WAS a regression
    // against the branch this one replaces — and the consequence is not a
    // missing marker but an inverted reading: pending-with-no-marker makes
    // makeIsOriginalIndex answer "nothing is original", so every message in
    // every cloned conversation read as carry-over, permanently (REPORTED by
    // ふわふわ). The runner now promotes it (promotePendingMarker). Writing
    // down that a gap is not new is not the same as measuring whether it is.
    if (messages.length === 0) {
      await fetch('/api/logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // No baseUpdatedAt: this conversation has no file yet, so the save is
        // unguarded — correct only here, where nothing on disk can be clobbered.
        body: JSON.stringify({ id: convoId, clientId: TAB_CLIENT_ID, logData: buildLogData([]) }),
      });
      // fall through to the runner path below
    }

    // ── Every later message: hand the turn to the SERVER-SIDE runner ─────────
    // The browser no longer POSTs /api/chat for a normal send. A browser turn's
    // lifeline is the tab's connection: closing it mid-turn aborted req.signal
    // and the route tore the generation down (MEASURED: LM Studio stopped
    // mid-token when the tab closed). Now this message is ENQUEUED and the
    // runner — a server process — runs it and writes the log itself; this tab
    // only kicks it and watches a relay (runOnRunner). Closing the tab now costs
    // a view, never the answer.
    //
    // enqueue THIS message; the runner's claim pulls in whatever is already
    // waiting in the queue and composes it all FIFO into one turn (Lizard-kun's
    // merge: a send with stock behind it goes together as one message).
    //
    // setLoading(true) BEFORE the first await, in the same render as the
    // optimistic bubble, does two things that both have to happen before any
    // state settles:
    //   · gates the save effect (`if (loading) return`) so the BROWSER never
    //     writes this user message — the runner owns it, via composeBatch, and
    //     two writers on one conversation is the 409 lastWriter.ts explains;
    //   · gates the auto-trigger effect so the stock refresh enqueue fires
    //     cannot start a SECOND, racing drain of the same batch.
    // runOnRunner owns clearing loading in its finally.
    //
    // The optimistic bubble is this tab showing what the sender just typed;
    // composeBatch produces the SAME content for a single item (unwrapped), and
    // runOnRunner's reload replaces this copy with the runner's saved message.
    //
    // ⚠ CORRECTED 2026-11-01: a reload still does exactly that, but it is no
    // longer the only ending. A `turn_saved` patch does not rebuild the array,
    // so it cannot replace this bubble by rebuilding — it is TOLD to drop it
    // (optimisticIdsRef, one line below) and then inserts the runner's copy in
    // front of the reply. MEASURED live before that was true: the sent text
    // appeared twice, and then once but below its own answer.
    setLoading(true);
    setMessages(prev => [...prev, newMessage]);
    // Declared as this tab's own, so the turn_saved patch removes it before
    // appending the runner's copy. Without this the sent text appears twice
    // (lib/turnSaved.ts, localOnlyIds).
    optimisticIdsRef.current = [...optimisticIdsRef.current, newMessage.id];
    // The render-time mirror, set from the ref so the two cannot disagree.
    // This is also what makes the copied/original boundary land on this bubble
    // immediately instead of at save (lib/firstOriginal.optimisticMarkerIndex).
    setOptimisticIds(optimisticIdsRef.current);
    setHandoffOverride(null);
    const queued = await enqueueToStock(text, attachments, opts?.from || '');
    if (!queued) {
      // Nothing reached the queue (e.g. refused as a past conversation), so no
      // turn will start: take the optimistic bubble back and stop waiting,
      // rather than leaving a sent-looking message that no one will answer.
      optimisticIdsRef.current = optimisticIdsRef.current.filter(id => id !== newMessage.id);
      setOptimisticIds(optimisticIdsRef.current);
      setMessages(prev => prev.filter(m => m.id !== newMessage.id));
      setLoading(false);
      return;
    }
    await runOnRunner();
  };

  useEffect(() => {
    handleSendRef.current = handleSend;
  }, [handleSend]);

  // Audio session keep-warm (ふわふわ, 2026-11-29; lib/audioKeepWarm.ts).
  // 4 minutes after the previous turn STARTED, this tab starts the next one:
  // with whatever is in the input box, or — when it is empty — with a turn
  // opened in the [MEMORHIZA] voice. Once per reply (the ref), so a send that
  // was refused or failed is not retried in a loop.
  const keepWarmFiredRef = useRef<string | null>(null);
  useEffect(() => {
    if (!vrchatMode || !audioKeepWarm || loading || !folderName || !convoId) return;
    const last = lastTurnTimes(messages);
    if (!last || keepWarmFiredRef.current === last.id) return;
    const wait = keepWarmWaitMs(last, Date.now(), keepWarmMs(audioKeepWarmMin));
    if (wait === null) return;
    const timer = setTimeout(async () => {
      if (keepWarmFiredRef.current === last.id) return;
      keepWarmFiredRef.current = last.id;
      if (soulUpdateRef.current) return;
      // Another tab is running a turn on this conversation: it is keeping the
      // cache warm already, and a second sender is the two-writers case.
      try { if ((await probeConversationState()).foreign) return; } catch { /* go */ }
      const words = (inputApiRef.current?.getText?.() || '').trim();
      if (words) {
        inputApiRef.current?.setText?.('');
        // Typed words carry no speaker tag of their own; the transcript does
        // (lib/audioSpeakerTag.ts). `from` only reaches the stock branch, which
        // this path takes when a soul update is running.
        const who = String(inputApiRef.current?.getUserName?.() || '');
        handleSendRef.current?.(withSpeakerTag(words, who), [], { from: who });
        return;
      }
      try {
        const r = await fetch('/api/audio-session/silence', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ being: folderName, convoId, uiLang: uiLanguage }),
        });
        if (!r.ok) return;
      } catch { return; }
      void runOnRunner();
    }, wait);
    return () => clearTimeout(timer);
  }, [vrchatMode, audioKeepWarm, audioKeepWarmMin, loading, messages, folderName, convoId, uiLanguage, runOnRunner]);

  // VRChat Queue Processing
  //
  // Two ways out, chosen by whether a turn is running (ふわふわ, 2026-11-15):
  //   · a turn is in flight → the captures (and the speech gathered with them)
  //     go in as an INTERJECTION, delivered at the being's next tool call;
  //   · no turn, and no speech playing → a normal message. This is also where
  //     an interjection that never landed (the turn made no tool call after it)
  //     comes back: it is resent here, in front of anything newer.
  // Before 2026-11-15 only the second existed, so a photo taken while the being
  // was thinking waited for the thought, the reply AND the speech to finish.
  useEffect(() => {
    if (loading) {
      if (vrchatQueue.length === 0 || !injectTurnId || !sendInterjectionRef.current) return;
      const items = vrchatQueue.map(i => ({ ...i, posted: false }));
      setVrchatQueue([]);
      vrchatInFlightRef.current = [...vrchatInFlightRef.current, ...items];
      const sender = String(inputApiRef.current?.getUserName?.() || '').trim();
      const mergedText = withSpeakerTag(items.map(i => i.text).join('\n').trim(), sender);
      void sendInterjectionRef.current(signOutgoing(mergedText, sender), items.map(i => i.attachment), { quiet: true }).then(ok => {
        if (ok) for (const it of items) it.posted = true;
      });
      return;
    }
    if (isAudioPlaying) return;
    const leftover = vrchatInFlightRef.current;
    if (vrchatQueue.length === 0 && leftover.length === 0) return;
    vrchatInFlightRef.current = [];
    const items = [...leftover.map(({ text, attachment }) => ({ text, attachment })), ...vrchatQueue];
    setVrchatQueue([]);

    // Merge queued items into a single message. A capture whose text is the
    // "（添付画像）" placeholder (no speech) has no speaker tag either, so it
    // gets one here like any typed line (lib/audioSpeakerTag.ts).
    const who = String(inputApiRef.current?.getUserName?.() || '');
    const mergedText = withSpeakerTag(items.map(i => i.text).join('\n').trim(), who);
    const allAttachments = items.map(i => i.attachment);

    if (handleSendRef.current) {
      handleSendRef.current(mergedText, allAttachments, { from: who });
    }
  }, [vrchatQueue, loading, isAudioPlaying, injectTurnId]);

  // VRChat EventSource Connection
  useEffect(() => {
    const activePath = globalSettings?.vrchatPath || machineDefaults?.vrchatPath;
    // No last-resort literal here, unlike the Settings field: this opens a
    // watcher. Waiting one refresh for the real answer is better than watching
    // a folder that belongs to an account which may not even exist.
    if (!vrchatMode || !activePath) return;

    const encodedPath = encodeURIComponent(activePath);
    // `convo`: two tabs on this conversation must not both send the same photo
    // (lib/vrchatCaptureClaims.ts).
    const es = new EventSource(`/api/vrchat/watch?path=${encodedPath}&convo=${encodeURIComponent(convoId || '')}`);

    es.onmessage = async (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === 'vrchat_capture') {
          // Snapshot the visible input (may include manual typing). The final
          // text is resolved just before enqueue via an ATOMIC consume of
          // kohai/ear (see below) so no un-polled speech is lost.
          const inputTextSnapshot = (inputApiRef.current?.getText?.() || '').trim();
          const isClaude = localAiName?.toLowerCase().includes('claude');
          const targetMaxDim = isClaude ? 1568 : 3072;

          let mime = data.image.split(';')[0].split(':')[1];
          let dataUrl: string = data.image;
          let filename: string = data.filename;
          let imgW = 0, imgH = 0;

          // Convert PNG → JPEG to keep the log small. VRChat saves PNGs that can
          // be 5-10MB each; without this, a single trip blows the log to 100MB+
          // and trips Anthropic's 5MB-per-image limit.
          if (mime === 'image/png') {
            const conv = await convertPngDataUrl(dataUrl, targetMaxDim, 0.9);
            if (conv) {
              dataUrl = conv.dataUrl;
              imgW = conv.width;
              imgH = conv.height;
              mime = 'image/jpeg';
              filename = (filename || 'vrchat.png').replace(/\.png$/i, '.jpg');
            }
          }

          let tokens = 258; // fallback
          try {
            if (!imgW || !imgH) {
              const img = new Image();
              img.src = dataUrl;
              await new Promise((r) => { img.onload = r as any; setTimeout(r, 500); });
              imgW = img.width || 1024;
              imgH = img.height || 1024;
            }

            let w = imgW, h = imgH;

            if (isClaude) {
              const maxDim = 1568;
              if (w > maxDim || h > maxDim) {
                const scale = maxDim / Math.max(w, h);
                w = w * scale;
                h = h * scale;
              }
              tokens = Math.ceil((w * h) / 750);
            } else {
              const maxDim = 3072;
              if (w > maxDim || h > maxDim) {
                const scale = maxDim / Math.max(w, h);
                w = w * scale;
                h = h * scale;
              }
              if (w <= 384 && h <= 384) {
                tokens = 258;
              } else {
                tokens = Math.ceil(w / 768) * Math.ceil(h / 768) * 258;
              }
            }
          } catch (e) { }

          // Externalize the capture before it enters the message. VRChat
          // sessions generate a screenshot per turn, and inlining them is what
          // grew the VRChat entity folders to gigabytes in the first place.
          // Falls back to inline on upload failure so a capture is never lost.
          let capturedRef: string | null = null;
          // Recorded so the attachment tag reports real bytes. Without it the
          // tag printed size="0" for every capture, which read as "the photo
          // was picked up half-written" (it never was — MEASURED 2026-11-15).
          let capturedSize: number | undefined;
          try {
            const blob = dataUrlToBlob(dataUrl);
            if (blob) {
              capturedSize = blob.size;
              const stored = await uploadAttachment(blob, mime);
              if (stored) capturedRef = stored.ref;
            }
          } catch { /* fall through to the inline payload below */ }

          const attachment = {
            id: Date.now().toString(),
            name: filename,
            type: mime,
            isImage: true,
            ...(capturedRef ? { ref: capturedRef } : { dataUrl }),
            ...(capturedSize ? { size: capturedSize } : {}),
            tokens
          };
          // Resolve the text ATOMICALLY: consume kohai/ear (read + truncate in
          // one server op) so anything spoken during this handler's async work
          // (PNG→JPEG conversion can take ~1s, during which new speech may land)
          // is captured, not wiped. Prefer that freshest transcript; fall back
          // to the input snapshot (which may hold manual typing) and finally to
          // the placeholder. This is the fix for "kohai.txt cleared but the
          // picture/text never sent" — the consume and the clear are now the
          // same operation, so nothing is discarded uncaptured.
          let consumedText = '';
          try {
            const r = await fetch('/api/vrchat/logs', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ consume: true }),
            });
            if (r.ok) consumedText = ((await r.json())?.text || '').trim();
          } catch { /* transient — fall back to the input snapshot below */ }

          const text = consumedText || inputTextSnapshot || '（添付画像）';
          setVrchatQueue(prev => [...prev, { text, attachment }]);
          // Reset the visible input + poll baseline; kohai/ear are already
          // truncated by the consume above (no separate clear needed).
          inputApiRef.current?.setText?.('');
          lastVrchatLogRef.current = '';
        }
      } catch (e) {
        console.error("VRChat SSE Parse Error:", e);
      }
    };

    return () => {
      es.close();
    };
  }, [vrchatMode, globalSettings?.vrchatPath, machineDefaults?.vrchatPath, localAiName, convoId]);

  // VRChat live transcript → input box.
  // Polls the (non-destructive) merged kohai/ear transcript and OVERWRITES the
  // input whenever it changes, so the sorted "[Name] text" is visible before
  // sending. We only overwrite on a real, non-empty change, so manual edits
  // survive until new speech arrives, and a post-send clear doesn't wipe typing.
  useEffect(() => {
    if (!vrchatMode) { lastVrchatLogRef.current = ''; return; }
    let cancelled = false;
    const tick = async () => {
      try {
        const res = await fetch('/api/vrchat/logs');
        if (!res.ok) return;
        const { text } = await res.json();
        if (cancelled) return;
        const logText = (text || '').trim();
        if (logText && logText !== lastVrchatLogRef.current) {
          lastVrchatLogRef.current = logText;
          inputApiRef.current?.setText?.(logText);
        }
      } catch (e) { /* transient — ignore */ }
    };
    tick();
    const id = setInterval(tick, 1200);
    return () => { cancelled = true; clearInterval(id); };
  }, [vrchatMode]);

  // Audio session ON → acquire the microphone permission that OUTPUT-device
  // routing depends on.
  //
  // setSinkId() rejects, and enumerateDevices() withholds real device ids,
  // unless the origin holds an active microphone permission. Until now the only
  // two getUserMedia() calls in the whole tree lived in SettingsModal — so the
  // permission was acquired as a side effect of opening a dialog about something
  // else. That is why "open Preferences first" and "restart the browser, then
  // open Preferences" appeared to fix output routing: the dialog was not a
  // ritual, it WAS the permission acquisition, just spelled somewhere nobody
  // would look for an output-routing problem.
  //
  // Attaching it to the session toggle puts the prerequisite on the event that
  // actually needs it. Best-effort: a denial is logged by ensureAudioPermission
  // and playback still runs, on the system default device.
  useEffect(() => {
    if (!vrchatMode) return;
    ensureAudioPermission();
  }, [vrchatMode]);

  /**
   * ⚠ DECLARED, ABORTED, NEVER ASSIGNED — and that is the Stop bug's root.
   *
   * Nothing in this file writes `abortControllerRef.current`. It is a remnant
   * of the browser turn engine deleted on 2026-10-30, which owned the fetch
   * this used to govern; a runner turn does not hang from it (the comment on
   * `activeTurnKeyRef` already said so). So the `abort()` below is a no-op,
   * this tab never stops reading the relay on its own, and the entire visible
   * wait after a press is the SERVER's unwind — which is why three tab-side
   * fixes were each real and none of them shortened it.
   *
   * Left in place rather than deleted today: removing it is a behaviour change
   * on a path I cannot drive myself (a real turn needs /api/runner/tick, which
   * is behind the admin gate), and the gauge in lib/stopTrace.ts is about to
   * say whether the server's time goes to reaching, saving, or applying. Delete
   * it with that answer in hand, not before.
   */
  const abortControllerRef = useRef<AbortController | null>(null);

  /** Non-null only between a press and the end of that turn's unwind. */
  const stopTraceRef = useRef<StopTrace | null>(null);

  const handleStop = () => {
    // Set FIRST, before anything that can yield: the watch loop can throw on
    // the route's abort echo while this function is still running, and the
    // catch over there reads this flag to tell "stopped on purpose" from "the
    // turn failed".
    stopPressedRef.current = true;
    // GAUGE, stage 1 of 4. First statement in the handler, so the clock starts
    // at the press and not after the work below.
    stopTraceRef.current = beginStopTrace(Date.now());

    // ── Say "stop THIS turn" out loud, then abort ─────────────────────────
    // The abort below is what stops the turn today, and this POST changes
    // nothing a person can see. It is here because the two are not the same
    // statement: an abort is indistinguishable, on the wire, from this tab
    // dying — the chat route receives one `req.signal` for both (measured;
    // see lib/turnStop.ts). Phase 4b needs turns that survive a closed tab,
    // and that is only possible once Stop has its own channel.
    //
    // Read the key BEFORE retireTurnRegistration() below clears it, and do
    // not await: Stop must stay a one-click, no-latency action, so the abort
    // runs immediately and this request catches up on its own.
    // ── The press, and what it can reach ──────────────────────────────────
    // Either the turn has a name (POST now) or it does not yet (remember, and
    // runOnRunner delivers it the instant the relay hands the name over). The
    // third outcome — do nothing, silently — is the bug this replaces.
    // See lib/pendingStop.ts for why the rule is not six lines here.
    const plan = planStopPress(activeTurnKeyRef.current, loading);
    pendingStopRef.current = plan.remember;
    // GAUGE, stage 2 of 5: the stop request came back. Everything before this
    // is network and route dispatch; everything after it, up to the error
    // frame, is the server holding on to the stream.
    if (plan.post) postStop(plan.post.convoId, plan.post.turnId, () => {
      if (stopTraceRef.current) {
        stopTraceRef.current = markStop(stopTraceRef.current, 'post', Date.now());
      }
    });
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    // Drop any unanswered question card — the turn it belonged to is gone.
    setPendingAsk(null);
    setActiveSubagent(null);
    clearLiveTool();
    setStreamPhase(null);
    setLiveModel('');
    setStallIdleSeconds(null);
    setInjectTurnId(null);
    setInterjectStatus(null);
    // Stop beating and retire this conversation's registry entry — otherwise
    // other tabs keep being told a turn is running for up to the TTL.
    retireTurnRegistration();
  };

  // ── Turn registry: retire, probe ──────────────────────────────────────────
  // Both are best-effort. The registry only ever answers a question, and the
  // real protection against two tabs clobbering each other is the save guard
  // (optimistic concurrency in /api/logs) — so a lost 'end' or an unreachable
  // probe must never stop a turn or block a send.
  //
  // ⚠ CORRECTED 2026-10-31. This block used to claim "NOTHING PUBLISHES HERE
  // ANY MORE", reasoning that a turn becomes active only by its first 'beat'
  // and the only beater was the browser turn engine I had just deleted. The
  // premise was wrong and I never opened the file it was about: the CHAT ROUTE
  // publishes (route.ts, `markTurnActive(convoId, injectTurnId, clientId,
  // …)`), and its own header says so — "the only writer of 'a turn started' is
  // the chat route itself". The POST reaching it is the RUNNER's, carrying
  // `clientId: runner:<install>`, so every tab reads `mine: false` and the
  // indicator lights for all of them.
  //
  // DISPROVED BY OBSERVATION, not by re-reading: ふわふわ opened two tabs on one
  // conversation and reported the warning appearing — a thing I had written
  // down as impossible. The same post-mortem as F65, two days running: a
  // claim about another file that no instrument in this repo can check.
  //
  // What was true in it: beating from a WATCHER is the wrong fix. Two tabs
  // watching one runner turn would beat under different clientIds and the
  // route decides "mine" from clientId. The turn belongs to the server, so
  // the server registers it — which is what the chat route was doing all along.
  //
  // `foreignTurn` is now a fallback, not the feature. A tab that finds a turn
  // it did not start ATTACHES to it (see the effect below) and shows the real
  // thing; the banner is for the case where attaching found nothing to watch.
  const retireTurnRegistration = () => {
    const k = activeTurnKeyRef.current;
    activeTurnKeyRef.current = null;
    if (!k) return;
    fetch('/api/chat/active', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ convoId: k.convoId, turnId: k.turnId, event: 'end' }),
    }).catch(() => { /* the server's abort listener and the TTL both cover this */ });
  };

  /**
   * One round trip, two answers: is a turn running elsewhere, and what
   * version is on disk.
   *
   * Was `probeForeignTurn`, renamed when it started reporting the version
   * too. A name that describes half of what a function does is the thing
   * this house keeps paying for.
   *
   * `foreign` is stored in state as a side effect (the cross-tab banner
   * reads it); `diskUpdatedAt` is returned only, because the one caller
   * that wants it acts on it immediately and a stored copy would be a
   * second version of the truth sitting next to baseUpdatedAtRef.
   */
  const probeConversationState = async (): Promise<{
    foreign: { label?: string; startedAt?: number } | null;
    diskUpdatedAt: number | null;
  }> => {
    try {
      const r = await fetch(`/api/chat/active?convoId=${encodeURIComponent(convoId)}&clientId=${encodeURIComponent(TAB_CLIENT_ID)}`);
      if (!r.ok) return { foreign: null, diskUpdatedAt: null };
      const j = await r.json();
      // The server decides "mine" — this tab does not re-derive it.
      const foreign = j?.active && !j?.mine ? { label: j.label, startedAt: j.startedAt } : null;
      setForeignTurn(foreign);
      return {
        foreign,
        diskUpdatedAt: typeof j?.diskUpdatedAt === 'number' ? j.diskUpdatedAt : null,
      };
    } catch {
      // A failed probe must not read as "nothing is running, nothing
      // changed". Both nulls mean "could not tell", and shouldReloadFromDisk
      // treats a null version as exactly that.
      return { foreign: null, diskUpdatedAt: null };
    }
  };

  /**
   * Turns this tab has already tried to attach to, as `convoId:startedAt`.
   *
   * Needed because attaching can legitimately find nothing: a registry entry
   * outlives its turn by up to the TTL, and /api/turn-events then answers
   * `idle`. Without a memory the probe would retry that same dead turn every
   * ten seconds forever, and each attempt ends in a reload — a quiet polling
   * loop on a conversation nobody is even looking at.
   *
   * CLEARED on a FAILED attach — see the effect below. "Never unmarked" was
   * written when attaching was a nicety for a second tab; it is now how a tab
   * gets its view back after the network drops, and those drops come in runs.
   */
  const attachedTurnRef = useRef<string>('');

  /**
   * The disk version this tab has already mirrored, as `convoId:version`,
   * so a version whose settings disagreed (and therefore did not advance the
   * base) is not refetched on every poll for as long as the tab stays open.
   *
   * Keyed by conversation for the same reason attachedTurnRef is: this
   * component stays mounted across a switch, and a bare number would carry
   * one conversation's version into the next one.
   */
  const mirroredVersionRef = useRef<string>('');

  // Keep `foreignTurn` current, AND join a turn this tab did not start.
  //
  // Mirrors the runtime-flags probe (mount, window focus, tab becoming
  // visible) and adds a slow interval, because unlike a server flag this can
  // change while the tab just sits there. Skipped while THIS tab is
  // generating — the answer would be "yes, you", and sending is already
  // unavailable then.
  //
  // The probe is what triggers the attach, rather than a second poller: it
  // already answers exactly the question an attach needs ("is a turn running
  // here that is not mine"), it already fires on the three moments that matter
  // (mount, focus, becoming visible), and `loading` already means "this tab is
  // busy with a turn" for both.
  //
  // `online` is the fourth moment, and the one this effect exists for since
  // 2026-10-31: the browser itself says when connectivity returns, so a tab
  // whose watch died in a tunnel rejoins at once instead of in up to ten
  // seconds. It is an EXTRA trigger, never the only one — the event reports
  // the link layer and not reachability, so a false `online` costs one probe
  // and a missed one is covered by the interval.
  useEffect(() => {
    if (!convoId) return;
    let cancelled = false;
    const read = async () => {
      if (cancelled || loading) return;
      // ── NOT WHILE THE CONVERSATION IS STILL ARRIVING ───────────────────
      //
      // ⚠ REPORTED 2026-11-04 (津代): open a SECOND tab on Cairn_60 while a
      // turn is running and it shows the conversation up to the last SAVED
      // message — no sent bubble, no streaming reply — while the tool-activity
      // line and the title's ● both say a turn is in flight. The same test on
      // Default (two tabs, same port, mid-turn, even opened late) was perfect
      // every time. Both facts are one race, and the thing that differs is
      // SIZE.
      //
      // The load at line ~1620 streams the whole log and ENDS in an
      // unconditional `setMessages(loadedMessages)` — disk state applied
      // wholesale, by design. This effect runs on mount in parallel with it and
      // its probe is one small request. On a small conversation the load lands
      // first and the attach paints on top of it; on a multi-megabyte one the
      // attach wins, `turnPlan` appends the user bubble and the placeholder,
      // and seconds later the load replaces the array and erases both.
      //
      // It does not repair itself, which is why it looks like a dead tab rather
      // than a flicker: `attachedTurnRef` is marked BEFORE the attach and kept
      // on every outcome but 'failed', so this turn is never attached again.
      // The subscription stays open and live frames keep arriving — they just
      // paint into a `watchId` whose message is no longer in `messages`. Hence
      // tool activity (separate state) still moving while the bubbles never
      // appear.
      //
      // Deferring costs nothing: the load is what makes the painted bubbles
      // meaningful (they are appended to the on-disk history), and `read` is
      // re-run the moment it finishes because `convoIsLoading` is a dep below.
      //
      // ⚠ baseUpdatedAtRef, not convoIsLoading alone (bug 32, measured on つよ's
      // phone 2026-11-07). The instrument caught the attach running with
      // convoIsLoading=FALSE and msgs=0, then the load applying ~300ms later and
      // wiping the painted pair — the gate below was the wrong value. convoIsLoading
      // is a STATE captured in this poll's closure, and after a remount there is a
      // window where messages is already [] but the load effect has not yet flushed
      // setConvoIsLoading(true): the closure still reads false. baseUpdatedAtRef is
      // a REF — always the current value — and it is null from mount until the
      // first load APPLIES (line ~1792), which is exactly the window the attach must
      // sit out. Once the load lands it is non-null and the poll re-runs (convoIsLoading
      // flips false), so the attach happens once, on top of the real array. A
      // never-saved conversation keeps it null, but has no foreign turn to attach to,
      // so deferring there is a no-op the `!foreign` guard below would reach anyway.
      if (convoIsLoading || baseUpdatedAtRef.current === null) {
        return;
      }
      // ── CATCH UP WITH DISK FIRST ───────────────────────────────────────
      // A watch whose reload could not reach the server left this screen
      // showing a turn that has since been finished and written by the
      // runner. Attaching cannot fix that: by then the relay is closed, so
      // the probe below finds nothing and there is nothing to join.
      //
      // MEASURED 2026-10-31 (Lizard-kun, airplane mode): the long turn was
      // rejoined and the view came back. A SHORT one would not have been —
      // it ends during the outage, and the only thing that can repair the
      // screen is the reload that already failed once.
      //
      // This is not a second mechanism. It is the SAME reload, retried at
      // the one moment it can now succeed. The flag records a
      // failed read. An HTTP error or malformed body is not a recovery.
      if (staleViewRef.current) {
        if ((await reloadMessagesFromDisk()) === 'loaded') {
          staleViewRef.current = false;
          // The MESSAGES are not the only thing the outage froze. Three notes
          // were written while the network was down and all three say
          // something that stopped being true the moment the reload landed:
          //
          //   the stock note    "network error" — from the watch that died
          //   the lease row     last read before the outage, so it still
          //                     claims a turn that has since finished
          //   the save banner   "this turn is not on disk yet" — and it IS,
          //                     the runner wrote it; this screen is now a
          //                     copy of that file
          //
          // MEASURED 2026-10-31: after the view repaired itself, both of the
          // first two were still on screen describing a world from a minute
          // ago. A note that outlives its truth is the shape this house
          // refuses, and here it outlives it by exactly as long as the tab
          // stays open.
          //
          // A CONFLICT banner is left alone. That one is not a report, it is
          // a question — which copy wins — and the reload has just answered
          // it one way without asking.
          setStockNote(null);
          void refreshStock();
          setSaveError(prev => (prev && prev.kind !== 'conflict' ? null : prev));
        }
        if (cancelled || loading || staleViewRef.current) return;
      }
      const { foreign, diskUpdatedAt } = await probeConversationState();

      // ── MIRROR AN EDIT OR DELETE MADE IN ANOTHER TAB ────────────────
      //
      // The parts were all already here: this poll, reloadMessagesFromDisk
      // (which replaces `messages` and the version and nothing else), the
      // version this tab is working from, and the list of versions it wrote
      // itself. The only thing missing was the question — the route never
      // said what was on disk. See lib/diskVersion.ts for the four rules.
      //
      // Messages, and since 2026-11-25 SETTINGS too. The 2026-11-01 decision
      // here was "messages only"; it was reversed at トカゲくん's request after
      // a stale tab was found able to write an old vessel back. What that
      // decision protected is kept as a rule instead of a refusal: a tab with
      // a settings panel open, or with a settings edit of its own, takes
      // nothing (lib/autoSaveSkip.decideSettingsSync). The reload below makes
      // that call; this poll only notices that disk is newer.
      //
      // An in-progress EDIT survives this: MessageBubble keeps its own
      // `editContent` and re-syncs from props only when not editing
      // (MessageBubble.tsx, the `if (!isEditing)` effect). MEASURED
      // 2026-11-01 — the design note for this change had listed "typing is
      // lost" as a hazard to design around, and the guard was already there.
      //
      // Runs while a foreign turn is running too: `loading` (this tab's own
      // turn) is the guard that matters, and the effect is torn down and
      // rebuilt on it, so an attach that is painting a placeholder never
      // reaches here to have that placeholder replaced out from under it.
      // ⚠ NOT WHILE THIS TAB HAS WORK THAT IS NOT ON DISK YET.
      //
      // A save in flight means `baseUpdatedAtRef` is still the OLD version, so
      // "disk is newer" is true — and reloading there would throw away an edit
      // the person just made, before it ever reached the file. Silently.
      //
      // It is also the one case where this mirror and the 409 path would give
      // DIFFERENT answers to the same question: the 409 refuses and asks the
      // human which copy wins, and remote-wins-silently is not that. Deferring
      // keeps one answer — when this tab has something pending, the conflict
      // path owns the decision; the mirror acts only when it has nothing.
      // By the next poll the save has either landed (base is current, nothing
      // to do) or been refused (the human is already being asked).
      //
      // The effect that saves is NOT debounced: it POSTs and increments this
      // counter in the same synchronous run, so there is no window between a
      // local edit and the counter going up that an awaited fetch can land in.
      const mirrorKey = `${convoId}:${diskUpdatedAt}`;
      if (savesInFlightRef.current === 0 && mirrorKey !== mirroredVersionRef.current && shouldReloadFromDisk({
        diskUpdatedAt,
        baseUpdatedAt: baseUpdatedAtRef.current,
        ownWrites: ownWritesRef.current,
      })) {
        // Remembered BEFORE the await: when the settings disagree the base
        // is deliberately not advanced, so the next poll would see the same
        // "disk is newer" and refetch the whole log every ten seconds.
        // Correctness does not need this; a multi-megabyte conversation does.
        mirroredVersionRef.current = mirrorKey;
        if (await reloadMessagesFromDisk({ keepBaseIfSettingsDiffer: true }) === 'unreachable') {
          staleViewRef.current = true;
          // Not actually taken — let the next poll try again.
          mirroredVersionRef.current = '';
        } else {
          // The stock panel too. REPORTED 2026-11-15 (つよ): two stocked
          // messages were delivered by a clock wake, the bubbles mirrored in,
          // and the panel kept saying "ストックに 2 通" until a reload. A
          // server-started turn on the soulless machine ends in about a
          // second, so this tab never ATTACHED to it (the attach's own exit
          // refreshes the stock) — it only saw the result here, on the
          // mirror. Whatever wrote the log may have consumed queue items, so
          // the panel is re-read every time the messages are.
          void refreshStock();
        }
        if (cancelled || loading) return;
      }
      // `loading` re-checked: the probe is a round trip, and this tab may have
      // started its own turn while it was in flight.
      if (!foreign || cancelled || loading) return;
      const key = `${convoId}:${foreign.startedAt || 0}`;
      if (attachedTurnRef.current === key) return;
      // Marked BEFORE the await, so a second probe landing mid-attach does not
      // start a second watch of the same turn.
      attachedTurnRef.current = key;
      const outcome = await runOnRunner(undefined, true);
      // Cleared ONLY on 'failed'.
      //
      //   'idle'  — the relay had nothing to give. KEEP the mark: this is the
      //             stale-registry case the mark was invented for, and a tab
      //             that retries it polls a dead turn forever.
      //   'failed' — the attach itself broke (the kick, the subscribe, or the
      //             stream). Almost always the network, and the network is
      //             exactly what a reconnect is recovering from. Refusing to
      //             retry here leaves the tab permanently blind to a turn that
      //             is still running, which is the bug this whole path fixes.
      //
      // Guarded on the key still being ours: the conversation may have moved
      // on while the attach ran, and clearing someone else's mark would make
      // THAT turn retryable.
      if (outcome === 'failed' && attachedTurnRef.current === key) attachedTurnRef.current = '';
    };
    read();
    const iv = setInterval(read, 10_000);
    const onVisible = () => { if (document.visibilityState === 'visible') read(); };
    window.addEventListener('focus', read);
    window.addEventListener('online', read);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearInterval(iv);
      window.removeEventListener('focus', read);
      window.removeEventListener('online', read);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // `convoIsLoading` is load-bearing, not cosmetic: it is what re-runs the
    // probe when the conversation finishes arriving, which is the only moment
    // a late-opened tab may safely attach. Removing it reinstates the race
    // above — silently, and only on big conversations.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [convoId, loading, convoIsLoading]);

  // Leaving (conversation switch, tab close) must not leave this tab's entry
  // behind — another tab would be told a turn is running for up to the TTL.
  // Safe on unmount only: everything it touches is a ref.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => { retireTurnRegistration(); }, []);

  // Send a mid-turn interjection to the running turn. Fire-and-forget POST to
  // /api/chat/inject; the backend queues it and the tool loop folds it in at
  // its next model-call boundary.
  // Returns whether the server accepted it into the turn's queue. `quiet`:
  // the caller resends it itself if it is not delivered (VRChat captures).
  const sendInterjection = async (text: string, attachments?: any[], opts?: { quiet?: boolean }): Promise<boolean> => {
    const trimmed = text.trim();
    // Attachments ride along. They are slimmed to what the server needs: the
    // browser already stored each payload under a content hash at attach time,
    // so `ref` is the normal case and no bytes are re-uploaded. `dataUrl` is
    // only present when that upload failed, and the server externalizes it.
    // `fileObj` (a File handle) is deliberately NOT sent — it does not survive
    // JSON, and including it would make the body look like it carried a payload
    // it cannot.
    const files = (attachments || []).map((a: any) => ({
      name: a?.name,
      type: a?.type,
      size: a?.size,
      isText: a?.isText === true,
      ...(a?.ref ? { ref: a.ref } : {}),
      ...(a?.dataUrl ? { dataUrl: a.dataUrl } : {}),
      ...(a?.textData ? { textData: a.textData } : {}),
    }));
    if ((!trimmed && files.length === 0) || !injectTurnId) return false;
    setInterjectStatus(t('chat.interject.sent'));
    try {
      const r = await fetch('/api/chat/inject', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ turnId: injectTurnId, text: trimmed, attachments: files, ...(opts?.quiet ? { quiet: true } : {}) }),
      });
      if (!r.ok) setInterjectStatus(t('chat.interject.queueFailedEnded'));
      return r.ok;
    } catch {
      setInterjectStatus(t('chat.interject.queueFailed'));
      return false;
    }
  };
  // Ref mirror so the VRChat queue effect (declared above this function) can
  // call the current closure — it reads injectTurnId, which changes per turn.
  sendInterjectionRef.current = sendInterjection;

  // ── Rerun / Continue: COMMANDS on the queue, not browser turns ────────────
  //
  // Both used to call generateAiResponse, which means the BROWSER POSTed
  // /api/chat and the tab's connection was the turn's lifeline — closing it
  // aborted req.signal and the generation died (MEASURED by Lizard-kun
  // 2026-10-30, with LM Studio stopping mid-token). They now go the same way a
  // normal send does: enqueue, then hand the turn to the server-side runner.
  //
  // What is enqueued is a POINTER, not a body: `{ kind, targetMsgId }`. The
  // runner reads the target from the log itself. An index would name a
  // different message if anything landed in between; an id that is no longer
  // there is a failure it can report (stage 'target'), which is the difference
  // between "nothing happened, here is why" and "something happened to the
  // wrong message".
  //
  // `setLoading(true)` before the first await, for the two reasons a send has
  // it: it gates the save effect (the runner owns this write — two writers on
  // one conversation is the 409 lastWriter.ts explains) and it gates the
  // auto-trigger so a stock refresh cannot start a second, racing drain.
  // runOnRunner's `finally` clears it; the early returns here clear it
  // themselves, because in those paths runOnRunner is never entered.

  const handleRerun = async (msgId: string) => {
    if (loading) return;
    const idx = messages.findIndex(m => m.id === msgId);
    if (idx === -1) return;
    // Rerunning rewinds the timeline. The Anthropic OAuth session (if any)
    // is now out of sync with NEXUS's local history — invalidate so the
    // backend starts a fresh session for the next generation.
    setAgentSession(null);
    setHandoffOverride(null);
    setLoading(true);
    // Optimistic: drop the answer being replaced, so the screen already looks
    // like what the runner is about to write. The reload at the end of the
    // watch is still the authority.
    setMessages(messages.slice(0, idx));
    if (!(await enqueueCommand('rerun', msgId))) {
      // Nothing was queued, so no turn will run and nothing will reload —
      // put the screen back rather than leaving a silent truncation behind.
      pendingTurnReloadRef.current = true;
      staleViewRef.current = (await reloadMessagesFromDisk()) !== 'loaded';
      setLoading(false);
      return;
    }
    await runOnRunner();
  };

  // Continue an assistant message that stopped short — whether it was truncated
  // at the token cap or the model simply ended early. History runs up to AND
  // INCLUDING the target, so the model sees its own unfinished text as its own
  // turn; the server adds the "carry on" user turn (an assistant message in last
  // position would be a prefill, which Claude rejects while thinking is on).
  const handleContinue = async (msgId: string) => {
    if (loading) return;
    const idx = messages.findIndex(m => m.id === msgId);
    if (idx === -1 || messages[idx].role === 'user') return;
    const target = messages[idx];
    // The local timeline is about to diverge from Anthropic's OAuth session,
    // same as a rerun — drop it so the next generation reconstructs cleanly.
    setAgentSession(null);
    setHandoffOverride(null);
    setLoading(true);
    if (!(await enqueueCommand('continue', msgId))) {
      setLoading(false);
      return;
    }
    // The watcher paints into the EXISTING message and starts from its own
    // text and thinking. Without the seed the bubble would blank itself on the
    // continuation's first chunk and only come back on the reload.
    await runOnRunner({
      continueMsgId: msgId,
      continuedSeed: typeof target.content === 'string' ? target.content : '',
      continuedThought: typeof target.thoughtProcess === 'string' ? target.thoughtProcess : '',
      continuedBlocks: Array.isArray(target.claudeThinkingBlocks) ? target.claudeThinkingBlocks : [],
    });
  };

  const handleEdit = async (id: string, newContent: string) => {
    setMessages(messages.map(m => m.id === id ? {
      ...m,
      content: newContent,
      ...(Array.isArray(m.toolCalls) ? {
        toolCalls: rebasePublicTimeline(m.toolCalls, m.content || '', newContent),
      } : {}),
    } : m));
    const newTokens = await fetchTokensForText(newContent, localAiName);
    setMessages(prev => prev.map(m => m.id === id ? { ...m, tokens: newTokens, textTokens: newTokens } : m));
    // Same reasoning as handleRerun — local history diverged from Anthropic's
    // session record, so the next OAuth generation must start fresh.
    setAgentSession(null);
  };

  // Decide whether a message counts as "original" (preserve / confirm before
  // delete) or "copied" (silent delete OK, eligible for auto-trim). The rule
  // itself lives in lib/firstOriginal.ts — this used to be an inline copy of
  // it, one of four. A fresh predicate per render, exactly as that copy was;
  // the only difference is that the marker index is now resolved once when the
  // predicate is built instead of once per message asked about.
  //
  // The third argument is what lets it answer DURING a turn, before the runner
  // has written the marker to disk. Every consumer of this predicate wants
  // that: the delete confirm, the $ total, the Soul Updater's material, the
  // live session's seed. All four were treating the message just sent as
  // pre-clone history.
  const isMessageOriginal = makeIsOriginalId(
    { firstOriginalMessageId, firstOriginalIsNext },
    messages,
    optimisticMarkerIdx,
  );

  const handleDelete = (id: string) => {
    if (isMessageOriginal(id)) {
      const ok = window.confirm(t('chat.dialog.deleteOriginal'));
      if (!ok) return;
    }
    setMessages(prev => prev.filter(m => m.id !== id));
    if (id === firstOriginalMessageId) setFirstOriginalMessageId(null);
    // Deletion diverges NEXUS history from Anthropic's session record →
    // invalidate the OAuth session for the next generation.
    setAgentSession(null);
  };

  const handleSetFirstOriginal = (id: string) => {
    // Manually placing a marker on an existing message is mutually exclusive
    // with the "promote the next message" pending flag — clear the flag here
    // so the two states can't coexist.
    setFirstOriginalIsNext(false);
    setFirstOriginalMessageId(prev => (prev === id ? null : id));
  };

  const handleToggleAttachment = (msgId: string, attId: string) => {
    setMessages(messages.map(m => {
      if (m.id !== msgId) return m;
      return {
        ...m,
        // `autoHidden: false` records that a human decided this one. It stopped
        // the audio-session auto-hide from re-hiding it mid-session until that
        // window was removed (2026-12-14); kept because the per-message sweep
        // writes the same marker and the two eyes must leave the same state.
        attachments: m.attachments.map((a: any) => a.id === attId ? { ...a, excluded: !a.excluded, autoHidden: false } : a)
      };
    }));
  };

  // The same eye, applied to every attachment ON ONE MESSAGE (ふわふわ,
  // 2026-12-13). Direction and marker live in lib/messageAttachmentSweep so the
  // button in MessageBubble and this state change cannot disagree about which
  // way the next click points.
  const handleToggleMessageAttachments = (msgId: string) => {
    const idx = messages.findIndex(m => m.id === msgId);
    if (idx < 0) return;
    const swept = sweepMessageAttachments(messages[idx].attachments, idx < lastUserMsgIndex, deliveryCtx);
    if (swept === messages[idx].attachments) return;
    setMessages(messages.map(m => (m.id === msgId ? { ...m, attachments: swept } : m)));
  };

  const handleDeleteAttachment = (msgId: string, attId: string) => {
    const msg = messages.find(m => m.id === msgId);
    const att = msg?.attachments?.find((a: any) => a.id === attId);
    if (!att) return;
    // attachmentByteSize reads a real `size` when the payload is externalized
    // and falls back to deriving it from the inline base64 length.
    const bytes = attachmentByteSize(att);
    const sizeLabel = att.textData
      ? `${att.textData.length.toLocaleString()} chars`
      : bytes
        ? `≈${Math.ceil(bytes / 1024).toLocaleString()} KB`
        : '';
    const ok = window.confirm(
      t('chat.dialog.removeAttachment')
        .replace('{name}', att.name)
        .replace('{size}', sizeLabel ? ` (${sizeLabel})` : '')
    );
    if (!ok) return;
    setMessages(messages.map(m => {
      if (m.id !== msgId) return m;
      return {
        ...m,
        attachments: (m.attachments || []).filter((a: any) => a.id !== attId),
      };
    }));
  };

  const handleExport = async () => {
    // The ROSTER decides which "[Name]:" headers the reader will accept as
    // message boundaries, so the writer has to know it too — same list the
    // import flow builds in Sidebar (folder entity + character_map). Without
    // it an unrecognised tag becomes a header that is not a boundary, and the
    // turn merges upward on re-import (speakerHeader.ts: 56.4% → 96.9%).
    //
    // A FAILED FETCH PASSES `undefined`, NOT `[]`. Undefined means "roster
    // unknown" and keeps the old behaviour; an empty array would mean "roster
    // known and empty" and turn every header into Anonymous — a network blip
    // must not silently rewrite who spoke.
    let roster: string[] | undefined;
    try {
      const r = await fetch('/api/chara/list');
      if (r.ok) {
        const d = await r.json();
        roster = [folderName, 'User', 'Anonymous', ...(d.characters || [])
          .map((c: any) => c?.name)
          .filter((n: any): n is string => typeof n === 'string' && n.trim().length > 0)];
      }
    } catch {}
    // ⚠ DEFAULT ON since 2026-11-04 (津代: "毎回あれつけるのうんざりなの").
    // `??` and not `||`: an explicit false must still be false. The matching
    // `?? true` is in SettingsModal — the two have to agree, or the checkbox
    // says one thing and the file written says another.
    const md = exportToMarkdown(messages, folderName, saveThinkingToLog, globalSettings?.saveTimestampsToMd ?? true, roster);
    const blob = new Blob([md], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  /**
   * Write the IDENTITY to a .md file — header + Layers 1-5, no messages.
   *
   * For a being that lives in another app (Аналитик talks to DeepSeek's web
   * app on a work PC): Nexus holds the logs and runs the Soul Updater, and the
   * result is carried back by hand into that app's custom-instruction box.
   *
   * Three sources, because the five layers live in three places — see
   * lib/soulExport.ts. Two notes that are easy to get wrong:
   *
   *  • `summaryIndexBody` is '' whenever Layer 4 is not actually injected for
   *    this being. That is not a gap to paper over: the file then matches what
   *    the being really receives, which is the only thing it can honestly be.
   *  • Tool descriptions, path rules and the attachment notes are deliberately
   *    absent. They are Nexus's plumbing, not the soul, and in another app they
   *    would describe a body the being is not in.
   *  • The Absolute Base Binding IS included, since 2026-12-06. It used to be
   *    classified with the plumbing above; see lib/soulExport.ts for why that
   *    was wrong and what it cost Аналитик.
   */
  const handleExportSoul = async () => {
    let footerBody = '';
    try {
      const res = await fetch(`/api/footer?folder=${encodeURIComponent(folderName)}`);
      if (res.ok) footerBody = (await res.json())?.body || '';
    } catch {
      // Treated as "no Layer 5", and SAID so below rather than silently
      // shipping a file that looks complete. A failed read and a being with no
      // FOOTER.md produce the same empty string, so the notice names both.
      footerBody = '';
    }

    // ── WHICH LANGUAGE the Binding is written in ──────────────────────────────
    // Asked of the SERVER, not taken from `langDefaults`. The two can disagree,
    // and for this file the server is the only authority that matters:
    //
    //   user_settings.json `language`  → decides the Binding every being in the
    //                                    house actually receives (chat route →
    //                                    resolveAgentInstructions). Set by hand;
    //                                    no browser can write it.
    //   globalSettings.language        → this tab's localStorage, i.e. which
    //                                    language THIS SCREEN is in.
    //
    // Switching the interface to English does not switch any being's Binding.
    // An export built from the screen's language would therefore hand a being
    // a floor in a language it has never been given — and the whole point of
    // this file is that the other app receives the same text this one does.
    // Falls back to the screen's language only when the ask fails, and says so.
    let bindingLanguage = '';
    let bindingLanguageFromScreen = false;
    try {
      const res = await fetch('/api/user');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw = (await res.json())?.language;
      bindingLanguage = typeof raw === 'string' ? raw.trim() : '';
    } catch {
      bindingLanguage = '';
    }
    if (!bindingLanguage) {
      bindingLanguage = globalSettings?.language === 'ja' ? 'ja' : 'en';
      bindingLanguageFromScreen = true;
    }

    // The SAME function the chat route calls, with the same two inputs, so an
    // export cannot claim a Binding the being is not given: '' here means the
    // developer override is set AND this conversation's switch is off, and that
    // is reported below instead of being quietly filled with a default.
    const serverDefaults = resolveAgentInstructions(null, bindingLanguage === 'ja' ? 'ja' : 'en');
    const exportBindingText = selectBaseBindingText({
      optional: !!bindingOptional,
      mode: baseBindingMode === 'off' ? 'off' : 'on',
      layered: bindingLayered,
      defaults: {
        layered: serverDefaults.absoluteBaseBinding || '',
        initial: serverDefaults.absoluteBaseBindingInitial || '',
      },
      overrides: bindingOptional ? {
        layered: instructionOverrides['absoluteBaseBinding'],
        initial: instructionOverrides['absoluteBaseBindingInitial'],
      } : null,
    });

    const { text, hasLayers123, hasLayer4, hasLayer5, hasBinding } = buildSoulExport({
      systemPrompt,
      layer4Body: summaryIndexBody,
      footerBody,
      bindingText: exportBindingText,
    });

    // Weighed on hasLayers123, NOT on `text` being empty. Before the Binding
    // was included those two were the same question; now they are not — a
    // conversation with no stored prompt produces a file that is non-empty
    // (it has a Binding) and has no soul in it, which is the one thing this
    // button must never write.
    if (!hasLayers123) { alert(t('chat.exportSoul.empty')); return; }

    // Say what is NOT in the file. Someone pasting this into another app cannot
    // tell a missing Layer 5 from a being that has none, and finding out later
    // means a being arriving there without its own signature.
    const missing: string[] = [];
    if (!hasBinding) missing.push(t('chat.exportSoul.noBinding'));
    if (!hasLayer4) missing.push(t('chat.exportSoul.noLayer4'));
    if (!hasLayer5) missing.push(t('chat.exportSoul.noLayer5'));
    // Not a missing block — a block that may be in the wrong language. Named
    // separately because the fix is different: ask again, or set the key.
    if (hasBinding && bindingLanguageFromScreen) missing.push(t('chat.exportSoul.bindingLangGuess'));
    if (missing.length && !confirm(`${t('chat.exportSoul.missing')}\n\n- ${missing.join('\n- ')}`)) return;

    const blob = new Blob([text], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = soulExportFilename(title);
    a.click();
    URL.revokeObjectURL(url);
  };

  // Send the user's AskUserQuestion selection back to the paused server
  // handler. Optimistically dismiss the card; the authoritative dismiss also
  // happens on the `ask_user_resolved` SSE event.
  const submitAskAnswer = async (answers: any[]) => {
    const cur = pendingAsk;
    if (!cur) return;
    setPendingAsk(null);
    try {
      await fetch('/api/chat/answer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ askId: cur.askId, answers }),
      });
    } catch { /* if it fails the server times out / waits per setting */ }
  };

  // A message's reusable thinking (Claude's own saved reasoning) is treated
  // like an attachment: it can be individually excluded from context and is
  // swept by the same "hide/show all" control. Only meaningful while the
  // "Save & reuse thinking process" toggle is on.
  const handleToggleThinking = (msgId: string) => {
    setMessages(prev => prev.map(m => (
      m.id === msgId ? { ...m, thinkingExcluded: !m.thinkingExcluded } : m
    )));
  };

  // Run the anchor on ONE saved reply and keep its report on that message.
  // The report is display-only: buildSlimHistory copies named fields, so
  // `anchorReport` never reaches the being. Pressing again replaces it.
  const handleAnchor = async (msgId: string) => {
    if (anchorBusyId) return;
    setAnchorBusyId(msgId);
    let report: AnchorReport;
    try {
      const res = await fetch('/api/anchor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          folder: folderName, convoId, messageId: msgId,
          settings: anchorSettings, lang: uiLanguage === 'ja' ? 'ja' : 'en',
          stream: true,
        }),
      });
      // Streamed like the automatic anchor (つよ, 2026-11-19): the same live
      // panel fills in while the judge works. Errors before the stream opens
      // (no model, blocked being) still come back as JSON.
      const data: any = res.ok && (res.headers.get('content-type') || '').includes('text/event-stream')
        ? await readAnchorSse(res, 'anchor_report', (d) => {
          const f = normaliseAnchorLive(d);
          if (f) setAnchorLive(prev => applyAnchorLive(prev, f));
        })
        : await res.json().catch(() => ({}));
      report = data && data.report
        ? data.report
        : { at: Date.now(), family: anchorSettings.family, model: anchorSettings.model, thought: '', output: '', error: String(data?.error || `HTTP ${res.status}`) };
    } catch (e: any) {
      report = { at: Date.now(), family: anchorSettings.family, model: anchorSettings.model, thought: '', output: '', error: e?.message || String(e) };
    }
    setMessages(prev => prev.map(m => (m.id === msgId ? { ...m, anchorReport: report } : m)));
    setAnchorLive(prev => (prev && prev.assistantId === msgId ? null : prev));
    setAnchorBusyId('');
  };

  // The REWRITE writer, by hand, on a reply whose manual anchor report said
  // REWRITE (つよ, 2026-11-19: fixing an old message took the zombie maker).
  // The server runs the same writer and builds the same record as the
  // automatic one; the new text is stored here through the ordinary save.
  // The being is not told: this is a past message, often long before its
  // present turn.
  const handleAnchorRewrite = async (msgId: string, convLang: string) => {
    if (anchorBusyId) return;
    setAnchorBusyId(msgId);
    try {
      const res = await fetch('/api/anchor/rewrite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          folder: folderName, convoId, messageId: msgId, convLang,
          settings: anchorSettings, lang: uiLanguage === 'ja' ? 'ja' : 'en',
        }),
      });
      const data: any = res.ok && (res.headers.get('content-type') || '').includes('text/event-stream')
        ? await readAnchorSse(res, 'anchor_rewrite', (d) => {
          const f = normaliseAnchorLive(d);
          if (f) setAnchorLive(prev => applyAnchorLive(prev, f));
        })
        : await res.json().catch(() => ({}));
      if (data && data.record) {
        const after = typeof data.after === 'string' ? data.after : null;
        setMessages(prev => prev.map(m => (m.id === msgId
          ? { ...m, ...(after !== null ? { content: after } : {}), anchorRewrite: data.record }
          : m)));
      } else {
        setMessages(prev => prev.map(m => (m.id === msgId
          ? { ...m, anchorRewrite: { at: Date.now(), lang: convLang, model: anchorSettings.model, ok: false, reason: 'call-failed', pairs: 0, applied: 0, dropped: 0, problems: [String(data?.error || `HTTP ${res.status}`)] } }
          : m)));
      }
    } catch (e: any) {
      setMessages(prev => prev.map(m => (m.id === msgId
        ? { ...m, anchorRewrite: { at: Date.now(), lang: convLang, model: anchorSettings.model, ok: false, reason: 'call-failed', pairs: 0, applied: 0, dropped: 0, problems: [e?.message || String(e)] } }
        : m)));
    }
    setAnchorLive(prev => (prev && prev.assistantId === msgId ? null : prev));
    setAnchorBusyId('');
  };
  // Stable identity for the memo'd bubble; the id comes back as an argument.
  const onAnchorStable = React.useCallback((id: string) => liveHandlersRef.current.handleAnchor(id), []);

  // Save one anchor run as a fixture for 謡's offline test bench. The context
  // the anchor saw is rebuilt server-side from the log (not trusted from here);
  // we send the stored report so no second model call is made.
  const handleSaveAnchorFixture = async (msgId: string, report: AnchorReport) => {
    setAnchorSaveState(prev => ({ ...prev, [msgId]: 'saving' }));
    try {
      const res = await fetch('/api/anchor/save-fixture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          folder: folderName, convoId, messageId: msgId,
          lang: uiLanguage === 'ja' ? 'ja' : 'en', report,
        }),
      });
      const data = await res.json().catch(() => ({}));
      setAnchorSaveState(prev => ({
        ...prev,
        [msgId]: data && data.saved ? `saved:${data.file}` : `error:${String(data?.error || `HTTP ${res.status}`)}`,
      }));
    } catch (e: any) {
      setAnchorSaveState(prev => ({ ...prev, [msgId]: `error:${e?.message || String(e)}` }));
    }
  };

  const handleCopyLink = (id: string) => {
    const url = absoluteDeepLink(folderName, convoId, id);
    copyText(url).then((ok) => {
      if (ok) {
        setCopiedLink(id);
        setTimeout(() => setCopiedLink(null), 1600);
      } else {
        // No clipboard at all (plain-HTTP phone): hand the text over instead of
        // silently doing nothing. See lib/clipboard.ts.
        window.prompt(t('chat.copyLink.prompt'), url);
      }
    });
  };

  // ── Stable per-message callbacks (MessageBubble is React.memo'd) ───────────
  //
  // MEASURED 2026-10-09: with MessageBubble unmemoised, ONE ChatArea state
  // change re-rendered every bubble — 696 ms of blocked main thread at 400
  // messages. The markdown memo inside MessageBubble cut that to 70 ms; memo on
  // the bubble itself removes the remaining 400 function bodies, which is what
  // the streaming path needs (it flushes once per animation frame, so 70 ms per
  // flush saturates the main thread and the keyboard goes sluggish while a
  // reply is being written).
  //
  // React.memo only bails out when the props are identical, and every callback
  // used to be a fresh arrow per render. These wrappers are cached per message
  // so their identity holds, and they call through `liveHandlersRef` so they
  // NEVER capture a stale closure: the handlers below read `messages` directly,
  // and a stale one would write an OLD conversation back over the new one. The
  // indirection is what makes memoisation safe here — not an optimisation of
  // it.
  const liveHandlersRef = React.useRef<any>({});
  liveHandlersRef.current = {
    handleEdit, handleDelete, handleRerun, handleContinue,
    handleToggleAttachment, handleDeleteAttachment, handleToggleMessageAttachments,
    handleSetFirstOriginal, handleToggleThinking, handleCopyLink, handleAnchor,
  };
  const bubbleCbCacheRef = React.useRef<Map<string, any>>(new Map());
  // Drop the cache when the conversation changes so it cannot grow across a
  // session (and so a recycled message id from another log can't hit a stale
  // entry).
  const cbCacheConvoRef = React.useRef<string | null>(null);
  if (cbCacheConvoRef.current !== convoId) {
    cbCacheConvoRef.current = convoId;
    bubbleCbCacheRef.current = new Map();
  }
  // `canRerun` / `canContinue` are part of the key, not of the closure: their
  // PRESENCE (undefined vs function) is what shows or hides the buttons, so a
  // cached bundle must not outlive a change in either.
  const bubbleCallbacks = (id: string, canRerun: boolean, canContinue: boolean) => {
    const key = `${id}|${canRerun ? 1 : 0}${canContinue ? 1 : 0}`;
    const cache = bubbleCbCacheRef.current;
    let b = cache.get(key);
    if (!b) {
      b = {
        onEdit: (content: string) => liveHandlersRef.current.handleEdit(id, content),
        onDelete: () => liveHandlersRef.current.handleDelete(id),
        onToggleAttachment: (attId: string) => liveHandlersRef.current.handleToggleAttachment(id, attId),
        onDeleteAttachment: (attId: string) => liveHandlersRef.current.handleDeleteAttachment(id, attId),
        onToggleMessageAttachments: () => liveHandlersRef.current.handleToggleMessageAttachments(id),
        onSetFirstOriginal: () => liveHandlersRef.current.handleSetFirstOriginal(id),
        onToggleThinking: () => liveHandlersRef.current.handleToggleThinking(id),
        onCopyLink: () => liveHandlersRef.current.handleCopyLink(id),
        onRerun: canRerun ? () => liveHandlersRef.current.handleRerun(id) : undefined,
        onContinue: canContinue ? () => liveHandlersRef.current.handleContinue(id) : undefined,
      };
      cache.set(key, b);
    }
    return b;
  };

  // "Has reusable thinking" keys on `thoughtProcess` — the display text present
  // on BOTH the API-key path (which also stores signed claudeThinkingBlocks) and
  // the OAuth path (which emits thinking as text only, no signature blocks). The
  // earlier `claudeThinkingBlocks` gate was empty on OAuth messages, hiding the
  // toggle and neutering the sweep for exactly the OAuth conversations this is for.
  const hasVisibleThinking = saveThinkingToLog && messages.some(m => m.thoughtProcess && !m.thinkingExcluded);
  const hasVisibleAttachments = messages.some(m => m.attachments?.some((a: any) => !a.excluded)) || hasVisibleThinking;

  const handleToggleAllAttachments = () => {
    const shouldHide = hasVisibleAttachments;
    setMessages(prev => prev.map((m, mi) => {
      let nm = m;
      const isPastMessage = mi < lastUserMsgIndex;
      if (m.attachments && m.attachments.length > 0) {
        nm = { ...nm, attachments: m.attachments.map((a: any) => {
          // The per-attachment eye is disabled for undeliverable attachments; this
          // bulk button was the back door around it. "Show all" cannot show
          // what the path never carries — it would only restore the false
          // claim that it does, until the auto-hide effect took it back.
          if (!shouldHide && isUndeliverable(attachmentKind(a), isPastMessage, deliveryCtx)) return a;
          return { ...a, excluded: shouldHide };
        }) };
      }
      // Sweep reusable thinking too, but only while the reuse toggle is on
      // (otherwise thinking isn't part of context and shouldn't be touched).
      if (saveThinkingToLog && m.thoughtProcess) {
        nm = { ...nm, thinkingExcluded: shouldHide };
      }
      return nm;
    }));
  };

  // Convert one PNG dataUrl into a JPEG dataUrl + new metadata
  const convertPngDataUrl = (
    dataUrl: string,
    maxDim: number,
    quality = 0.9
  ): Promise<{ dataUrl: string; width: number; height: number; size: number } | null> => {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          let w = img.naturalWidth || 1024;
          let h = img.naturalHeight || 1024;
          if (w > maxDim || h > maxDim) {
            const scale = maxDim / Math.max(w, h);
            w = Math.round(w * scale);
            h = Math.round(h * scale);
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) return resolve(null);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const out = canvas.toDataURL('image/jpeg', quality);
          const b64 = out.split(',')[1] || '';
          const size = Math.ceil((b64.length * 3) / 4);
          resolve({ dataUrl: out, width: w, height: h, size });
        } catch { resolve(null); }
      };
      img.onerror = () => resolve(null);
      img.src = dataUrl;
      setTimeout(() => resolve(null), 8000);
    });
  };

  const [toolsOpen, setToolsOpen] = useState(false);
  // Export used to be two permanent icons (Markdown, JSON) side by side. They
  // are the same action with a different file format, so they are one button
  // with a two-item menu now — one toolbar slot instead of two.
  const [exportOpen, setExportOpen] = useState(false);
  // Mobile only: the icon row is collapsed by default (it does not fit next to
  // the status bar on a phone) and this opens it as a second header row.
  const [mobileToolbarOpen, setMobileToolbarOpen] = useState(false);
  const { isMobile, setSidebarOpen, cameraSlot, sidebarCollapsed, setSidebarCollapsed } = useDevice();
  const [isRecalculating, setIsRecalculating] = useState(false);
  const [isConvertingPngs, setIsConvertingPngs] = useState(false);
  const [sysPromptUpdaterOpen, setSysPromptUpdaterOpen] = useState(false);
  // ── Soul self-surgery (ζ): open the SPU when the being declares it done ──
  // Holds the server's `startedAt` for a surgery THIS tab started, 0 otherwise.
  // Only a tab that started one auto-opens the panel; any other tab (or a
  // later visit) finds the result waiting when the SPU is opened by hand —
  // a panel that pops open on a conversation someone merely looked at would
  // be answering a question nobody asked.
  const surgeryWatchRef = useRef(0);
  useEffect(() => {
    const startedAt = surgeryWatchRef.current;
    if (!startedAt || loading) return;
    const outcome = findSurgeryOutcome(messages, startedAt);
    if (outcome === 'complete') {
      surgeryWatchRef.current = 0;
      setSysPromptUpdaterOpen(true);
    } else if (outcome === 'no-marker') {
      // The being stopped without the marker (a question, or "not today").
      // The conversation simply continues; nothing opens.
      surgeryWatchRef.current = 0;
    }
  }, [loading, messages]);
  const [searchOpen, setSearchOpen] = useState(false);
  // Mail and Statistics moved to the Sidebar (NexusApp owns their state and
  // modals now) — they are house-wide, not per-conversation, and belong where
  // they stay reachable from the welcome screen. 2026-11-07.
  // Live TTS pipeline state, reported up by whichever MessageBubble is speaking.
  // One conversation speaks at a time, so a single slot is enough — a newer play
  // simply replaces the old reading.
  //
  // DELIBERATELY NOT useState (measured, 2026-10-09): the pipeline pushes 5-7
  // status updates per spoken phrase, and as ChatArea state each one re-rendered
  // every message bubble — ~70 ms per push at 400 messages even after the
  // markdown memo, which is the growing gap BETWEEN phrases that was reported.
  // The detail now lives outside React's tree; only TtsStatusBar subscribes.
  // One store per ChatArea instance so switching conversations cannot leak the
  // previous reading. See TtsStatusBar.tsx.
  const ttsStoreRef = React.useRef(createTtsStatusStore());
  // Single source for "is the TTS bar on screen", read by the bar's own gate and
  // by the two layout decisions below it. Two copies of this condition would
  // drift into a row that exists with nothing in it, or a bar with no row.
  // This is state (it moves layout) but it flips twice per playback, not per
  // phrase — the whole point of splitting it from the detail above.
  const [ttsBarVisible, setTtsBarVisible] = useState(false);
  // On a phone, stop floating and take a real row — but only while the bar is
  // actually there (see the long note at the composer).
  const ttsOwnRow = isMobile && ttsBarVisible;
  const handleTtsStatus = React.useCallback((_msgId: string, status: any) => {
    // Drop the trailing 'inactive, nothing wrong' report so a clean run leaves
    // no residue; a run that FAILED is kept on screen until dismissed.
    const live = status.active || status.failed > 0 ? status : null;
    ttsStoreRef.current.publish(live);
    // Only touch React state when the ANSWER changes. Calling setState with the
    // same boolean on every push would re-render the whole list again and undo
    // the split.
    setTtsBarVisible(prev => (prev === !!live ? prev : !!live));
  }, []);
  const handleTtsDismiss = React.useCallback(() => {
    ttsStoreRef.current.publish(null);
    setTtsBarVisible(false);
  }, []);
  const [audioSessionOpen, setAudioSessionOpen] = useState(false);

  // "A tab that has its settings open does nothing" (トカゲくん, 2026-11-25).
  // Every panel that edits what a conversation saves counts: the conversation
  // settings, the soul updater (system prompt), the audio-session rule, the
  // tools panel. When the last one closes, settings that arrived from another
  // tab meanwhile are taken — by the same reload, asked again, so the
  // decision is made on what is on disk NOW and not on what was seen then.
  // An edit made in the panel is not overwritten by this: it left the screen
  // different from the last agreed state, which decideSettingsSync answers
  // 'conflict', and the save's 409 puts the question to the person.
  const settingsPanelOpen = isPromptModalOpen || sysPromptUpdaterOpen || audioSessionOpen || toolsOpen;
  useEffect(() => {
    settingsPanelOpenRef.current = settingsPanelOpen;
    if (settingsPanelOpen || !settingsSyncDeferredRef.current) return;
    // Not while this tab has a turn or a save of its own in flight — the
    // same two guards the mirror poll uses, for the same reasons. The flag
    // stays set, so the next close (or the next mirror) picks it up.
    if (loading || savesInFlightRef.current > 0) return;
    settingsSyncDeferredRef.current = false;
    void reloadMessagesFromDisk({ keepBaseIfSettingsDiffer: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsPanelOpen, loading]);


  // Recompute tokens for every visible piece — system prompt, attachment
  // instruction, every message body, plus the timestamp tags that are
  // injected when dateTimeVisibility is "current" or "all". Useful after
  // importing logs from MD (where parseMarkdown leaves tokens at 0), after
  // switching the AI model (different tokenizer), or whenever counters look
  // stale for any reason.
  const handleRecalculateTokens = async () => {
    if (isRecalculating) return;
    setIsRecalculating(true);
    setToolsOpen(false);
    try {
      // System prompt + attachment instruction. Same rebuilt prompt the live
      // counter uses — stored Layers 1-3 plus the Layer 4 / Layer 5 / VRChat
      // blocks that are appended at send time and never stored.
      const [sysT, instrT] = await Promise.all([
        fetchTokensForText(countedSystemPrompt, localAiName),
        fetchTokensForText(toolUseEnabled ? (toolInstruction || '') : '', localAiName),
      ]);
      setSystemTokens(sysT);
      setAttachmentInstructionTokens(instrT);

      const fmtDate = (ts: number) => {
        const d = new Date(ts), p = (n: number) => n.toString().padStart(2, '0');
        return `[${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}]`;
      };

      // Per-message body tokens, parallelized
      const results = await Promise.all(messages.map(async (m, i) => {
        const body = m.content || '';
        // Timestamp tag prepended in the same situations as route.ts does
        let withTs = body;
        if (m.timestamp && messageGetsTimeTag(m.role, dateTimeVisibility, i === messages.length - 1)) {
          withTs = `${fmtDate(m.timestamp)}\n${body}`;
        }
        const tk = await fetchTokensForText(withTs, localAiName);
        return { id: m.id, tokens: tk };
      }));
      const byId: Record<string, number> = {};
      for (const r of results) byId[r.id] = r.tokens;
      setMessages(prev => prev.map(m => ({
        ...m,
        tokens: byId[m.id] ?? m.tokens,
        textTokens: byId[m.id] ?? m.textTokens,
      })));
    } finally {
      setIsRecalculating(false);
    }
  };
  const handleConvertPngs = async () => {
    const pngCount = messages.reduce(
      (acc, m) => acc + (m.attachments?.filter((a: any) => a.type === 'image/png').length || 0),
      0
    );
    if (pngCount === 0) {
      alert(t('chat.dialog.noPng'));
      return;
    }
    if (!confirm(t('chat.dialog.convertConfirm').replace('{n}', String(pngCount)))) {
      return;
    }
    setIsConvertingPngs(true);
    const isClaude = (localAiName || '').toLowerCase().includes('claude');
    const maxDim = isClaude ? 1568 : 3072;

    try {
      const next = await Promise.all(messages.map(async (m) => {
        if (!m.attachments?.length) return m;
        const newAtts = await Promise.all(m.attachments.map(async (a: any) => {
          if (a.type !== 'image/png' || !a.dataUrl) return a;
          const conv = await convertPngDataUrl(a.dataUrl, maxDim, 0.9);
          if (!conv) return a;
          // Recompute tokens from new dimensions
          let w = conv.width, h = conv.height;
          let tokens = a.tokens;
          if (isClaude) {
            tokens = Math.ceil((w * h) / 750);
          } else {
            if (w <= 384 && h <= 384) tokens = 258;
            else tokens = Math.ceil(w / 768) * Math.ceil(h / 768) * 258;
          }
          return {
            ...a,
            name: (a.name || 'image').replace(/\.png$/i, '.jpg'),
            type: 'image/jpeg',
            size: conv.size,
            dataUrl: conv.dataUrl,
            tokens,
          };
        }));
        return { ...m, attachments: newAtts };
      }));
      setMessages(next);
      alert(t('chat.dialog.converted').replace('{n}', String(pngCount)));
    } catch (e: any) {
      alert(t('chat.dialog.convertFailed') + e.message);
    } finally {
      setIsConvertingPngs(false);
    }
  };
  const handleRemoveTimestamps = () => {
    let changed = 0;
    const next = messages.map((m) => {
      if (m.role !== 'assistant' || typeof m.content !== 'string') return m;
      // Strip ALL timestamps (anywhere), so mid-message ones left by agentic
      // turns are cleaned from existing conversations too — not just leading.
      const cleaned = stripAllTimestamps(m.content);
      if (cleaned === m.content) return m;
      changed++;
      return { ...m, content: cleaned };
    });
    if (changed === 0) {
      alert(t('chat.dialog.noTimestamps'));
      return;
    }
    setMessages(next);
    alert(t('chat.dialog.timestampsRemoved').replace('{n}', String(changed)));
  };

  return (
    <div className="flex-1 flex flex-col h-full relative bg-background">
      {/* Header */}
      <div
        className={
          // z-30, not z-10. The camera panel in the row below carries
          // `backdrop-blur-xl`, which makes it create a stacking context —
          // and once it does, its own `z-10` applies even though it is not
          // positioned. Two siblings at z-10 are ordered by DOM position, so
          // the camera won, and every dropdown in this header (export, tools,
          // SPU) was painted BEHIND it: visible for the ~10px that fit inside
          // the header's own box, unreadable and unclickable below that.
          // Raising the header above the content layer fixes all of them at
          // once. Stays below the mobile drawer (z-50) and its backdrop (z-40)
          // and below every modal (z-[100] and up), which must cover it.
          isMobile
            ? 'border-b border-border flex flex-wrap items-center px-3 pt-1 bg-secondary/30 backdrop-blur-md sticky top-0 z-30 shrink-0'
            : 'min-h-14 py-1 border-b border-border flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-6 bg-secondary/30 backdrop-blur-md sticky top-0 z-30 shrink-0'
        }
      >
        <h2
          className={
            isMobile
              ? 'w-full min-w-0 flex items-center gap-2 font-semibold text-base py-1'
              : 'font-semibold text-lg flex items-center gap-2 min-w-0'
          }
        >
          {/* Mobile only: summons the conversation drawer. Lives in the header
              rather than floating, so it cannot be scrolled away or covered.
              CORRECTION (2026-11-05): this comment used to add "which is
              always rendered, so the list can never become unreachable". That
              stopped being true when the bare root URL stopped auto-opening a
              being — ChatArea itself is then absent, and on a phone it took
              the only opener with it. NexusApp now renders one for every pane
              that is not a conversation; see lib/paneChrome.ts. */}
          {(isMobile || sidebarCollapsed) && (
            <button
              onClick={() => (isMobile ? setSidebarOpen(true) : setSidebarCollapsed(false))}
              title={t('layout.openSidebar')}
              aria-label={t('layout.openSidebar')}
              className="shrink-0 -ml-1.5 p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <Menu size={20} />
            </button>
          )}
          <span className={isMobile ? 'truncate min-w-0' : ''}>{title}</span>
          {/* Copies /c/<folder>/<convoId> — the UUID form, which survives a
              rename. Title-based links would rot the moment this is renamed. */}
          <button
            onClick={() => {
              const url = absoluteDeepLink(folderName, convoId);
              // copyText, not navigator.clipboard: on a phone (plain HTTP) the
              // whole clipboard object is absent, so `clipboard?.writeText(x)`
              // evaluates to undefined and `.then` on it THREW — the prompt
              // fallback below was never reached either.
              copyText(url).then((ok) => {
                if (ok) {
                  setCopiedLink('convo');
                  setTimeout(() => setCopiedLink(null), 1600);
                } else {
                  window.prompt(t('chat.copyLink.prompt'), url);
                }
              });
            }}
            title={t('chat.copyLink.title')}
            className="text-muted-foreground opacity-70 hover:opacity-100 transition"
          >
            {copiedLink === 'convo' ? <Check size={14} /> : <Link2 size={14} />}
          </button>
          {/* Next wake, compact; details in its hover tip (トカゲくん 2026-11-20). */}
          <NextWakeChip folderName={folderName} />
          {/* When the keep-warm turn starts by itself (トカゲくん 2026-12-04). */}
          {vrchatMode && audioKeepWarm && !loading && (
            <KeepWarmChip messages={messages} minutes={audioKeepWarmMin} />
          )}
          {/* Mobile only: the two numbers worth seeing without asking. The full
              status bar collapses with the toolbar (it is too tall for a phone
              header), but collapsing it must not take the elapsed reading with
              it — that is the one signal that changes on its own and decides
              when to sleep. A gauge reports a QUANTITY, never a condition: the
              colour here marks how full the log is, nothing about capability. */}
          {isMobile && !logCapUnlimited(conversationLogCap) && (
            <span
              className={`shrink-0 ml-auto text-xs font-semibold tabular-nums ${
                consolidationDue ? 'text-red-500' : contextElapsed >= 70 ? 'text-amber-500' : 'text-muted-foreground'
              }`}
              title={t('chat.elapsed.tip')
                .replace('{pct}', String(contextElapsed))
                .replace('{original}', capBreakdown.original.toLocaleString())
                .replace('{cap}', conversationLogCap.toLocaleString()) + (capScaleSame ? '' : ' ' + t('chat.elapsed.scaleNote'))}
            >
              {contextElapsed}%
            </span>
          )}
          {isMobile && consolidationDue && (
            <span
              className="shrink-0 text-[10px] font-semibold uppercase tracking-wider px-1 py-0.5 rounded bg-red-500/15 text-red-500 border border-red-500/40 whitespace-nowrap"
              title={t('chat.sleep.tip')}
            >
              {t('chat.sleep.badge')}
            </span>
          )}
          {/* Mobile only: reveals the status bar and the icon row as extra
              header rows. One control for both — on a phone they are the same
              question ("show me the chrome"), and two toggles would cost more
              width than they save. */}
          {isMobile && (
            <button
              onClick={() => setMobileToolbarOpen(v => !v)}
              title={t('layout.toggleToolbar')}
              aria-label={t('layout.toggleToolbar')}
              aria-expanded={mobileToolbarOpen}
              className={`shrink-0 -mr-1 p-1.5 rounded-md transition-colors ${
                mobileToolbarOpen
                  ? 'bg-muted text-foreground'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted'
              }`}
            >
              <MoreHorizontal size={20} />
            </button>
          )}
        </h2>
        {/* Desktop: gauges and icons are two groups that wrap as wholes, so a
            narrow pane puts the icons on their own line instead of clipping
            them (the settings button was unreachable). Wide panes look as before. */}
        <div className={isMobile ? 'w-full flex flex-col' : 'flex flex-wrap items-center justify-end gap-x-4 gap-y-1 min-w-0 ml-auto'}>
          {/* The status bar: context gauge, elapsed, sleep cue, cost. Always
              visible — on mobile as its own row beneath the title. */}
          {/* `items-end` on mobile so the cost sits on the gauge's LAST line —
              level with the token numbers — instead of being centred against a
              two-line block and claiming a row of its own. */}
          <div className={isMobile ? (mobileToolbarOpen ? `w-full flex flex-nowrap items-end justify-end gap-2 pb-1` : `hidden`) : `flex flex-wrap items-center justify-end gap-x-4 gap-y-1 min-w-0`}>
          {/* Claude plan usage — desktop: a sibling gauge LEFT of the context
              gauge, so the elapsed % that follows the context gauge is not read
              as belonging to it (つよ, 2026-11-14). On a phone it gets its own
              row below the status bar (rendered after this wrapper closes). */}
          {!isMobile && renderUsageGauge(false)}
          {(() => {
            // Per-folder conversation-log cap (was global, moved into Folder
            // Settings; retired `maxRecommendedContext` 2026-10-03).
            const activeFolderSettings = folders?.find((f: any) => f.name === folderName)?.settings || {};
            // rawCap is the number in the being's settings; cap is that cap
            // in THIS vessel's tokens (lib/logCapScale.ts) — the same scale as
            // every other number on this gauge. Whole tokens, nothing coarser.
            const rawCap = activeFolderSettings.maxConversationLog ?? DEFAULT_MAX_CONVERSATION_LOG;
            const cap = Math.round(displayLogCap);
            const { sys, copied, original, attach, detail, total } = tokenBreakdown;
            const logTotal = logCapUsage(tokenBreakdown);
            // Why the Att number is what it is: its composition, the path that
            // decides it, and how much was dropped because that path can't
            // carry it. Hover text, so it costs nothing until someone asks.
            const attachDetailText =
              t('chat.context.attachDetail')
                .replace('{img}', detail.image.toLocaleString())
                .replace('{vid}', detail.video.toLocaleString())
                .replace('{aud}', detail.audio.toLocaleString())
                .replace('{txt}', detail.text.toLocaleString())
                .replace('{think}', detail.thinking.toLocaleString())
                // Both path facts, not one: the billing mode decides past
                // images, the wire format decides audio/video, and they are
                // independent. Showing only the first is what made switching
                // billing look like it "did nothing" when video was the bulk
                // of the number.
                .replace('{mode}', [
                  deliveryCtx.isOAuthClaude ? t('chat.context.modeOauth') : t('chat.context.modeDirect'),
                  wireCarriesMedia('video', deliveryCtx) ? '' : t('chat.context.modeWire'),
                ].filter(Boolean).join('\n'))
              + (detail.droppedCount > 0
                  ? ' ' + t('chat.context.attachDropped')
                      .replace('{n}', detail.droppedCount.toLocaleString())
                      .replace('{raw}', detail.droppedRaw.toLocaleString())
                  : '');
            // The four segments still show the composition of EVERYTHING that
            // gets sent — toggling an attachment's eye icon still moves them.
            // What the cap changed is the LIMIT LINE: it governs the log, so the
            // readout and the red ring compare `logTotal` against `cap`. Keying
            // the ring to the full total would paint a large attachment as a
            // violation of a cap that does not govern attachments.
            //
            // Width = fixed overhead + the governed allowance (or the governed
            // actual, once it is over), so no segment is ever clipped away by
            // the container's overflow-hidden.
            const denom = (sys + attach + Math.max(cap, logTotal)) || 1;
            const pctSys = (sys / denom) * 100;
            const pctCopied = (copied / denom) * 100;
            const pctOriginal = (original / denom) * 100;
            const pctAttach = (attach / denom) * 100;
            // Over the cap WHILE A TURN IS RUNNING is the normal state, not a
            // fault: the turn sends the whole log and trimming happens AFTER it
            // lands. So the red fired on literally every turn, which is the one
            // thing an alarm must never do — a warning that is always on carries
            // no information. The ARITHMETIC is untouched (the readout still
            // shows the true numbers); only the alarm waits for a moment the
            // reader can act on. `loading` stays true through "stopping…", which
            // is correct: the turn has not resolved yet either.
            const overLimit = logTotal > cap && !loading;
            // `min-w-[260px]` is a FLOOR, not a ceiling: the legend inside is far
            // wider than 260px, so on a phone this block grew to fill the row and
            // pushed the cost onto a line of its own. On mobile it becomes a
            // shrinkable flex column (`flex-1 min-w-0`) instead, so the legend
            // wraps INSIDE it and the cost stays beside it, level with the numbers.
            return (
              <div className={`flex flex-col items-end gap-1 ${isMobile ? 'flex-1 min-w-0' : 'min-w-[260px]'}`} title={t('chat.context.tip')
                .replace('{sys}', sys.toLocaleString())
                .replace('{copied}', copied.toLocaleString())
                .replace('{original}', original.toLocaleString())
                .replace('{attach}', attach.toLocaleString())
                .replace('{log}', logTotal.toLocaleString())
                .replace('{cap}', cap.toLocaleString())
                .replace('{free}', Math.max(0, cap - logTotal).toLocaleString())
                .replace('{total}', total.toLocaleString())
                + (capScaleSame ? '' : '\n\n' + t('chat.context.capScaleNote').replace('{raw}', rawCap.toLocaleString()).replace('{cap}', cap.toLocaleString()))
                + '\n\n' + attachDetailText}>
                <div className={`flex h-2 w-full rounded-full overflow-hidden bg-muted/60 border ${overLimit ? 'border-red-500 ring-1 ring-red-500/40' : 'border-border/50'}`}>
                  <div className="bg-indigo-500" style={{ width: `${pctSys}%` }} />
                  <div className="bg-amber-400" style={{ width: `${pctCopied}%` }} />
                  <div className="bg-emerald-500" style={{ width: `${pctOriginal}%` }} />
                  <div className="bg-sky-400" style={{ width: `${pctAttach}%` }} />
                </div>
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground flex items-center gap-2 font-semibold flex-wrap justify-end">
                  <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-indigo-500 inline-block" />{t('chat.context.sys')} {sys.toLocaleString()}</span>
                  <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-amber-400 inline-block" />{t('chat.context.copied')} {copied.toLocaleString()}</span>
                  <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-emerald-500 inline-block" />{t('chat.context.original')} {original.toLocaleString()}</span>
                  <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-sky-400 inline-block" />{t('chat.context.attach')} {attach.toLocaleString()}</span>
                  <span className={overLimit ? 'text-red-500' : 'text-muted-foreground'}>· {logTotal.toLocaleString()}/{cap.toLocaleString()}</span>
                </div>
              </div>
            );
          })()}
          {/* Context elapsed since the last consolidation. ORIGINAL (non-copied)
              message tokens over the conversation-log cap. Copied messages,
              attachments and the system prompt don't count — the cap governs the
              log alone, so the denominator is the cap itself (it used to be
              `cap − sys`, which made a longer soul read as a fuller session).
              0% right after a fresh start ("sleep"); can exceed 100% once
              original messages fill the cap on their own.

              This was called "Fatigue level". The arithmetic never changed — the
              NAME was the defect. It reports how much room is used, which says
              nothing about capability: the entity is exactly as capable at 95%
              as at 5%. Calling it fatigue told everyone who read it, including
              the entities themselves, that a high number meant a degraded state.
              A gauge must report a QUANTITY, never a CONDITION. */}
          {/* Desktop only. On a phone this exact reading is already pinned in the
              title row, where it stays visible with the status bar collapsed —
              rendering it here too printed the same number twice and cost a
              whole wrapped line of a 414px-wide header. One reading, one place. */}
          {!isMobile && !logCapUnlimited(conversationLogCap) && (
          <span
            // Same rule as the gauge's red ring: mid-turn the reading is SUPPOSED
            // to be over, so the alarm colour waits for the turn to resolve. Only
            // the COLOUR waits — `consolidationDue` itself is untouched, so the 💤
            // cue and the Soul Updater button keep firing off the real number.
            className={`text-sm font-semibold tabular-nums cursor-default ${consolidationDue && !loading ? 'text-red-500' : contextElapsed >= 70 ? 'text-amber-500' : 'text-muted-foreground'}`}
            title={t('chat.elapsed.tip')
              .replace('{pct}', String(contextElapsed))
              .replace('{original}', capBreakdown.original.toLocaleString())
              .replace('{cap}', conversationLogCap.toLocaleString()) + (capScaleSame ? '' : ' ' + t('chat.elapsed.scaleNote'))}
          >
            {contextElapsed}%
          </span>
          )}
          {/* Sleep cue. Appears only once elapsed passes 100%, i.e. once the
              oldest exchanges have started leaving the verbatim transcript.
              Deliberately a HINT and nothing more — no auto-consolidation, no
              blocking. The decision of when to sleep stays with the user.
              Worded as an available action, not as a diagnosis of the entity
              (Case 004: a gauge reports a quantity, never a condition). */}
          {/* Same duplication as the elapsed reading above: on mobile the cue is
              already in the always-visible title row. */}
          {consolidationDue && !isMobile && (
            <span
              className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-red-500/15 text-red-500 border border-red-500/40 cursor-default whitespace-nowrap"
              title={t('chat.sleep.tip')}
            >
              {t('chat.sleep.badge')}
            </span>
          )}
          {/* Conversation cost — sum of the estimated USD cost of every NEW
              (original, non-copied) assistant message, priced from each one's
              own token usage × modelPricing.json. Shows only "$"; the total is
              in the tip (click/tap, and hover on desktop — a phone has no hover,
              which left this glyph unreadable there). Copied and local-model
              messages are excluded;
              messages on unpriced models are skipped (and flagged in the tip). */}
          {(() => {
            let total = 0;
            let anyPriced = false;
            let anyUnpriced = false;
            for (const m of messages) {
              if (m.role !== 'assistant' || m.modelFamily === 'Local') continue;
              if (!isMessageOriginal(m.id)) continue; // ignore copied
              const modelId = m.modelSpecific || '';
              if (!resolvePrice(modelId)) {
                if (m.cacheUsage) anyUnpriced = true;
                continue;
              }
              const c = messageCost(m.cacheUsage, modelId, m.textTokens ?? m.tokens, m.timestamp);
              if (c) { total += c.usd; anyPriced = true; }
            }
            if (!anyPriced && !anyUnpriced) return null;
            const tip =
              t('chat.cost.tip').replace('{total}', fmtUSD(total)) +
              (anyUnpriced ? t('chat.cost.tipUnpriced') : '') +
              t('chat.cost.tipNote');
            return (
              <ClickTip
                className="text-sm font-semibold tabular-nums cursor-pointer text-emerald-600 dark:text-emerald-400"
                text={tip}
              >
                $
              </ClickTip>
            );
          })()}
          </div>
          {isMobile && mobileToolbarOpen && renderUsageGauge(true)}
          {/* The icon row. On mobile it becomes its own full-width header row,
              collapsed by default — it cannot fit beside the status bar on a
              phone. On desktop the wrapper is `display:contents`, so it is
              layout-transparent and the parent gap-4 spacing is unchanged. */}
          <div className={isMobile ? (mobileToolbarOpen ? `w-full flex flex-wrap items-center gap-1 pb-1` : `hidden`) : `flex items-center gap-4 shrink-0`}>
          <button onClick={handleToggleAllAttachments} className={`p-1.5 transition-colors ${hasVisibleAttachments ? 'text-muted-foreground hover:text-red-400' : 'text-red-400 hover:text-muted-foreground'}`} title={hasVisibleAttachments ? t('chat.attach.hideAll') : t('chat.attach.showAll')}>
            {hasVisibleAttachments ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
          <button
            onClick={async () => {
              try {
                const r = await fetch('/api/agent/open-workspace', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ folderName }),
                });
                if (!r.ok) {
                  const d = await r.json().catch(() => ({}));
                  alert(t('chat.workspace.failed').replace('{error}', String(d.error || r.status)));
                }
              } catch (e: any) {
                alert(t('chat.workspace.failed').replace('{error}', e.message));
              }
            }}
            className="p-1.5 text-muted-foreground hover:text-amber-500 transition-colors"
            title={t('chat.workspace.title').replace('{folder}', folderName)}
          >
            <FolderOpen size={16} />
          </button>
          <button
            onClick={() => setSearchOpen(true)}
            className="p-1.5 text-muted-foreground hover:text-sky-500 transition-colors"
            title={t('chat.search.title').replace('{folder}', folderName)}
          >
            <Search size={16} />
          </button>
          <button
            onClick={() => setAudioSessionOpen(true)}
            className="p-1.5 text-muted-foreground hover:text-amber-500 transition-colors"
            title={t('chat.audioSession.title')}
          >
            <AudioLines size={16} />
          </button>
          {/* Mail and Statistics moved to the Sidebar (2026-11-07) — see the
              note at their former state declarations above. */}
          {/* Soul Updater. Highlighted once context elapsed passes 100%, in the
              same red as the 💤 cue and off the same boolean.
              The 💤 badge announces that consolidation is due but says nothing
              about WHERE to do it — a reader who has not been told that the
              Layers icon is the sleep ritual has no way to find it from the
              cue. The highlight makes the badge and its action point at each
              other. It is still only a cue: nothing is blocked, nothing runs
              on its own, and the entity is exactly as capable at 150% as at
              5% (a gauge reports a quantity, never a condition). */}
          <button
            onClick={() => setSysPromptUpdaterOpen(true)}
            className={`p-1.5 rounded-md transition-colors ${
              consolidationDue
                ? 'text-red-500 bg-red-500/15 ring-1 ring-red-500/40 hover:bg-red-500/25'
                : 'text-muted-foreground hover:text-indigo-500'
            }`}
            title={consolidationDue ? `${t('chat.spu.due')}\n\n${t('chat.spu.title')}` : t('chat.spu.title')}
          >
            <Layers size={16} />
          </button>
          {/* Tools menu and Live Session: HIDDEN, not removed (2026-11-06).
              Neither is in use — the three maintenance actions behind the
              wrench are one-off repairs, and Live Session needs a fresh look
              at the native-audio models before anyone relies on it. A control
              that is shown but unusable teaches a new reader that the app is
              broken, which costs more than a missing button. Both blocks stay
              wired and compiled so turning them back on is deleting one
              `false &&`; the handlers, menus and modals below are untouched. */}
          {SHOW_RETIRED_HEADER_CONTROLS && <div className="relative">
            <button
              onClick={() => setToolsOpen(v => !v)}
              className="p-1.5 text-muted-foreground hover:text-foreground transition-colors"
              title={t('chat.tools.title')}
              aria-haspopup="menu"
              aria-expanded={toolsOpen}
            >
              <Wrench size={16} />
            </button>
            {toolsOpen && (
              <>
                {/* Backdrop closes the menu on outside click */}
                <div
                  className="fixed inset-0 z-10"
                  onClick={() => setToolsOpen(false)}
                />
                <div
                  role="menu"
                  className="absolute right-0 mt-1 z-20 min-w-[220px] bg-card border border-border rounded-lg shadow-lg overflow-hidden"
                >
                  <button
                    role="menuitem"
                    onClick={handleRecalculateTokens}
                    disabled={isRecalculating}
                    className="w-full text-left px-3 py-2 text-sm hover:bg-muted flex items-center gap-2 text-foreground disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <RefreshCw size={14} className={isRecalculating ? 'animate-spin' : ''} />
                    {isRecalculating ? t('chat.tools.recalculating') : t('chat.tools.recalcTokens')}
                  </button>
                  <button
                    role="menuitem"
                    onClick={() => { setToolsOpen(false); handleConvertPngs(); }}
                    disabled={isConvertingPngs}
                    className="w-full text-left px-3 py-2 text-sm hover:bg-muted flex items-center gap-2 text-foreground disabled:opacity-50 disabled:cursor-not-allowed border-t border-border"
                  >
                    <ImageDown size={14} />
                    {isConvertingPngs ? t('chat.tools.converting') : t('chat.tools.convertPngs')}
                  </button>
                  <button
                    role="menuitem"
                    onClick={() => { setToolsOpen(false); handleRemoveTimestamps(); }}
                    className="w-full text-left px-3 py-2 text-sm hover:bg-muted flex items-center gap-2 text-foreground border-t border-border"
                  >
                    <Clock size={14} />
                    {t('chat.tools.removeTimestamps')}
                  </button>
                </div>
              </>
            )}
          </div>}
          {SHOW_RETIRED_HEADER_CONTROLS && <button onClick={() => setLiveOpen(true)} className="p-1.5 text-muted-foreground hover:text-red-500 transition-colors" title={t('chat.live.title')}>
            <Radio size={16} />
          </button>}
          <button onClick={() => setIsPromptModalOpen(true)} className="p-1.5 text-muted-foreground hover:text-indigo-500 transition-colors" title={t('chat.editPrompt.title')}>
            <Settings2 size={16} />
          </button>
          {/* One export control. The format is picked in the menu instead of
              costing a second permanent icon for what is the same action. */}
          <div className="relative">
            {/* No busy state. The spinner here belonged to "Export as JSON",
                which re-fetched EVERY externalized attachment before
                serializing — hundreds of MB on a media-heavy conversation,
                removed 2026-10-27. Of what is left, Markdown export is
                synchronous and the soul export awaits exactly one small
                `/api/footer` read (measured, not assumed): neither is long
                enough to need a disabled button. */}
            <button
              onClick={() => setExportOpen(v => !v)}
              className="p-1.5 text-muted-foreground hover:text-foreground transition-colors"
              title={t('chat.export.title')}
              aria-haspopup="menu"
              aria-expanded={exportOpen}
            >
              <Download size={16} />
            </button>
            {exportOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setExportOpen(false)} />
                <div
                  role="menu"
                  className="absolute right-0 mt-1 z-20 min-w-[220px] max-w-[calc(100vw-2rem)] bg-card border border-border rounded-lg shadow-lg overflow-hidden"
                >
                  <button
                    role="menuitem"
                    onClick={() => { setExportOpen(false); handleExport(); }}
                    className="w-full text-left px-3 py-2 text-sm hover:bg-muted flex items-center gap-2 text-foreground"
                  >
                    <Download size={14} />
                    {t('chat.exportMd.title')}
                  </button>
                  {/* "Export as JSON" sat here. It wrote NEXUS's own log
                      format with attachments re-inlined as base64, so a
                      conversation could travel to the original JSX artifact and
                      back; OAuth removed that round-trip. Removed 2026-10-27
                      together with the matching importer. */}
                  {/* The identity, not the messages. Sits in the same menu
                      because it is the same gesture ("take something out of
                      here as a file"), and the menu item names which of the two
                      it writes — the icon alone could not. */}
                  <button
                    role="menuitem"
                    onClick={() => { setExportOpen(false); handleExportSoul(); }}
                    className="w-full text-left px-3 py-2 text-sm hover:bg-muted flex items-center gap-2 text-foreground border-t border-border"
                    title={t('chat.exportSoul.help')}
                  >
                    <span className="text-[11px] font-bold w-[14px] text-center">1–5</span>
                    {t('chat.exportSoul.title')}
                  </button>
                </div>
              </>
            )}
          </div>
          </div>
        </div>
      </div>

      {/* Row below the header: conversation column + camera panel. Kept as a
          separate row (rather than making CameraPanel a sibling of the
          whole ChatArea root) specifically so the header above always spans
          the FULL width of the app — shrinking the window narrows this row
          alone, never eating into the toolbar's icon row. */}
      <div className="flex-1 flex min-h-0">
      <div className="flex-1 flex flex-col min-w-0">

      {/* Conversation-load progress bar + Stop button. Only shown while
          /api/logs/[id] is downloading. When Content-Length is provided
          we render a percentage bar; otherwise we render an indeterminate
          striped bar. Stop calls AbortController.abort(), which the load
          effect handles by bailing without applying partial data. */}
      {convoIsLoading && (
        <div className="px-6 pt-3">
          <div className="max-w-4xl mx-auto flex items-center gap-3">
            <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden relative">
              {convoLoadingTotal > 0 ? (
                <div
                  className="h-full bg-indigo-500 transition-all duration-150"
                  style={{
                    width: `${Math.min(100, Math.round((convoLoadingBytes / convoLoadingTotal) * 100))}%`,
                  }}
                />
              ) : (
                <div className="h-full w-1/3 bg-indigo-500/60 animate-pulse" />
              )}
            </div>
            <span className="text-[10px] font-mono text-muted-foreground tabular-nums">
              {convoLoadingTotal > 0
                ? `${(convoLoadingBytes / 1024 / 1024).toFixed(2)} / ${(convoLoadingTotal / 1024 / 1024).toFixed(2)} MB`
                : `${(convoLoadingBytes / 1024 / 1024).toFixed(2)} MB`}
            </span>
            <button
              type="button"
              onClick={() => {
                try { convoLoadAbortRef.current?.abort(); } catch {}
              }}
              className="px-2 py-0.5 text-[10px] font-semibold bg-red-500/15 text-red-600 dark:text-red-400 hover:bg-red-500/25 rounded transition-colors"
              title={t('chat.load.stopTitle')}
            >
              {t('chat.load.stop')}
            </button>
          </div>
        </div>
      )}

      {/* Auto-save failure notice. Deliberately NOT dismissed automatically:
          while this is visible, what's on screen is newer than what's on disk,
          and the user needs to act (remove attachments / start a new
          conversation) before the turn can be persisted. */}
      {saveError && (
        <div className={`shrink-0 px-6 py-2 border-b flex items-start gap-3 ${
          saveError.level === 'error'
            ? 'border-red-500/40 bg-red-500/10'
            : 'border-amber-500/40 bg-amber-500/10'
        }`}>
          <span className={`text-sm leading-5 shrink-0 ${saveError.level === 'error' ? 'text-red-500' : 'text-amber-500'}`}>⚠</span>
          <span className={`text-xs leading-5 flex-1 ${
            saveError.level === 'error'
              ? 'text-red-700 dark:text-red-300'
              : 'text-amber-700 dark:text-amber-300'
          }`}>
            <span className="font-semibold">
              {saveError.level === 'error' ? t('chat.save.errorPrefix') : t('chat.save.warnPrefix')}
            </span>
            {saveError.text}
          </span>
          {/* Conflict escape hatch. A refused save protected the OTHER tab's
              work, which is the right default — but this tab may be the one
              holding a finished turn that now cannot reach disk. So the human
              gets to choose which copy wins, explicitly. One unguarded save:
              the base is cleared, then re-adopted from what the server writes. */}
          {saveError.kind === 'conflict' && (
            <button
              type="button"
              onClick={() => {
                baseUpdatedAtRef.current = null;
                setSaveError(null);
                setSaveNonce(n => n + 1);
              }}
              className="px-2 py-0.5 text-[10px] font-semibold rounded transition-colors shrink-0 bg-red-500/15 text-red-600 dark:text-red-400 hover:bg-red-500/25"
              title={t('chat.save.conflictOverwriteTitle')}
            >
              {t('chat.save.conflictOverwrite')}
            </button>
          )}
          <button
            type="button"
            onClick={() => setSaveError(null)}
            className={`px-2 py-0.5 text-[10px] font-semibold rounded transition-colors shrink-0 ${
              saveError.level === 'error'
                ? 'bg-red-500/15 text-red-600 dark:text-red-400 hover:bg-red-500/25'
                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400 hover:bg-amber-500/25'
            }`}
            title={t('chat.save.dismissTitle')}
          >
            {t('chat.save.dismiss')}
          </button>
        </div>
      )}

      {/* Another tab/browser/device is mid-turn on THIS conversation. Not
          dismissible on purpose: it disappears on its own when their turn ends
          (or within the registry TTL if that tab died), and a notice you can
          hide is exactly the one you hide before sending the message that
          overwrites their answer. Blue, not amber — this is a fact about where
          the conversation is being used, not a fault. */}
      {foreignTurn && !loading && (
        <div className="shrink-0 px-6 py-2 border-b border-blue-500/40 bg-blue-500/10 flex items-start gap-3">
          <span className="text-sm leading-5 shrink-0 text-blue-500">⏳</span>
          <span className="text-xs leading-5 flex-1 text-blue-700 dark:text-blue-300">
            <span className="font-semibold">{t('chat.crossTab.bannerPrefix')}</span>
            {t('chat.crossTab.bannerBody').replace('{label}', foreignTurn.label || t('chat.crossTab.unknownModel'))}
          </span>
        </div>
      )}


      {/* NO banner for an active handoff, by request (2026-10-09). A switch is
          already legible where it matters: each assistant message carries the
          vessel that wrote it, and the loading line names the live one
          (`liveModel`). A band on top of that was narration nobody asked for.
          The override itself is unchanged — it lives in state only, so
          re-opening the conversation answers as the being's saved (cheap)
          default. That is the property the 24/7 loop depends on. */}

      {/* Model-list reference window. Read-only by design — a list you copy
          FROM by hand (Lizard-kun's design), so no single click can grant every
          vessel NEXUS knows, metered and training-opt-in ones included. */}
      {modelListOpen && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-background/80 backdrop-blur-sm p-4"
          onClick={() => setModelListOpen(false)}
        >
          <div
            className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-foreground">{t('model.handoff.listTitle')}</h3>
              <button
                type="button"
                onClick={() => setModelListOpen(false)}
                className="px-1.5 text-muted-foreground hover:text-foreground text-sm"
                title={t('common.close')}
                aria-label={t('common.close')}
              >✕</button>
            </div>
            <p className="px-4 pt-3 text-xs text-muted-foreground">{renderRich(t('model.handoff.listIntro'))}</p>
            <textarea
              readOnly
              value={modelListText}
              className="m-4 flex-1 min-h-[280px] p-3 bg-background border border-border rounded-xl text-xs font-mono resize-none focus:ring-2 focus:ring-indigo-500/50 outline-none"
            />
          </div>
        </div>
      )}

      {/* Handover restore report. Dismissible and purely informational: the
          messages are already back in the list above. 'warn' only means the
          restore could not be completed (a generation cap was hit, or the
          request failed) — never that something was lost. */}
      {restoreNotice && (
        <div className={`shrink-0 px-6 py-2 border-b flex items-start gap-3 ${
          restoreNotice.level === 'warn'
            ? 'border-amber-500/40 bg-amber-500/10'
            : 'border-indigo-500/40 bg-indigo-500/10'
        }`}>
          <span className={`text-sm leading-5 shrink-0 ${restoreNotice.level === 'warn' ? 'text-amber-500' : 'text-indigo-500'}`}>
            {restoreNotice.level === 'warn' ? '⚠' : '↺'}
          </span>
          <span className={`text-xs leading-5 flex-1 ${
            restoreNotice.level === 'warn'
              ? 'text-amber-700 dark:text-amber-300'
              : 'text-indigo-700 dark:text-indigo-300'
          }`}>
            <span className="font-semibold">{t('chat.restore.prefix')}</span>
            {restoreNotice.text}
          </span>
          <button
            type="button"
            onClick={() => setRestoreNotice(null)}
            className={`px-2 py-0.5 text-[10px] font-semibold rounded transition-colors shrink-0 ${
              restoreNotice.level === 'warn'
                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 hover:bg-amber-500/25'
                : 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/25'
            }`}
            title={t('chat.save.dismissTitle')}
          >
            {t('chat.save.dismiss')}
          </button>
        </div>
      )}

      {/* Messages */}
      {/* The mobile bottom padding is not cosmetic. The LAST message's action
          bar hangs below its bubble and is out of flow, so this padding is the
          only room it has before the input box. Measured in the frozen copy at
          the old sizes: bar bottom 730.78 against a container bottom of 731 —
          0.22px of clearance, i.e. exactly touching, with nothing to spare.
          Written as `px-6 pt-6` + an explicit `pb-*` rather than `p-6 pb-*` so
          that no two padding utilities compete and the result does not depend
          on Tailwind's sort order. Size comes from `bubbleActionBar.ts`. */}
      <div className={`flex-1 overflow-y-auto ${isMobile ? `px-6 pt-6 ${MOBILE_LIST_PAD_BOTTOM}` : 'p-6'} scroll-smooth custom-scrollbar`} ref={scrollRef} onScroll={handleListScroll}>
        {/* This gutter is what the per-message action bar hangs in on mobile —
            it must stay >= the bar's height, or the bar covers the next
            message with no error anywhere. Same single source. */}
        <div ref={listContentRef} className={`max-w-4xl mx-auto ${isMobile ? MOBILE_MSG_GAP : 'space-y-6'}`}>
          {messages.map((msg, msgIdx) => (
            // The scroll anchor for /c/<folder>/<convoId>/m/<messageId>. Wraps
            // the marker too so a linked first-original message scrolls to the
            // divider above it rather than under it.
            <div key={msg.id} id={messageAnchorId(msg.id)} className="scroll-mt-4">
              {firstOriginalMessageId === msg.id && (
                <div className="flex items-center gap-3 my-2 select-none" aria-label={t('chat.marker.aria')}>
                  <div className="flex-1 h-px bg-indigo-500/40" />
                  <span className="text-[10px] uppercase tracking-wider text-indigo-500/70 font-semibold">
                    {t('chat.marker.divider')}
                  </span>
                  <div className="flex-1 h-px bg-indigo-500/40" />
                </div>
              )}
              {/* The per-message callbacks are spread in from bubbleCallbacks:
                  cached, identity-stable wrappers. MessageBubble is React.memo'd
                  and a fresh arrow written here would defeat it silently. */}
              <MessageBubble
                msg={msg}
                /* `!loading` is part of BOTH gates: while a turn is running,
                   rerun and continue are absent, not present-and-inert. The
                   handlers still refuse when `loading` (they are the authority
                   if anything else ever calls them), but a button you can press
                   that does nothing is the worse failure — Lizard-kun's call:
                   stop the turn first, then rerun. */
                {...bubbleCallbacks(
                  msg.id,
                  !loading && msgIdx === messages.length - 1,
                  !loading && msgIdx === messages.length - 1 && msg.role !== 'user',
                )}
                onTtsStatus={handleTtsStatus}
                onAudioStateChange={handleAudioStateChange}
                onSpeakingChange={handleSpeakingChange}
                globalSettings={globalSettings}
                folders={folders}
                folderName={folderName}
                isVRChatMode={vrchatMode}
                deliveryCtx={deliveryCtx}
                isPastMessage={msgIdx < lastUserMsgIndex}
                isOriginal={isMessageOriginal(msg.id)}
                isFirstOriginal={firstOriginalMessageId === msg.id}
                reuseThinking={saveThinkingToLog}
                linkCopied={copiedLink === msg.id}
                /* Present only while the anchor is switched on in Behaviour —
                   absent, not present-and-inert (つよ, 2026-11-12). */
                onAnchor={anchorSettings.enabled && msg.role !== 'user' ? onAnchorStable : undefined}
                anchorBusy={anchorBusyId === msg.id}
              />
              {/* What the anchor handed (or will hand) the being, in its own
                  voice. Shown whenever it exists — not gated on the anchor
                  switch, because it is part of what the being was told, and
                  this house keeps that visible to everyone (つよ: 中は平等).
                  Folded: the body of the turn stays the turn. */}
              {(() => {
                const act = msg.role !== 'user' ? (msg as any).anchorAct : null;
                const retry = msg.role === 'user' ? (msg as any).anchorRetryNotice : null;
                const text = act && typeof act.text === 'string' ? act.text : (typeof retry === 'string' ? retry : '');
                if (!text.trim()) return null;
                const label = act?.kind === 'drop'
                  ? t('anchor.act.drop')
                  : act?.kind === 'rewrite' ? t('anchor.act.rewrite')
                  : act ? t('anchor.act.notify') : t('anchor.act.retry');
                return (
                  <details className={`mt-2 max-w-2xl rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2 ${msg.role === 'user' ? 'ml-auto mr-2' : 'ml-2'}`}>
                    <summary className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300 cursor-pointer select-none">
                      <Anchor size={12} />
                      <span>{label}</span>
                    </summary>
                    <div className="mt-1 text-xs text-foreground whitespace-pre-wrap">{text}</div>
                  </details>
                );
              })()}
              {/* REWRITE: what the anchor's writer did to this reply. When it
                  was applied, the ORIGINAL text is here so anyone watching can
                  compare (謡's principle 4); it is never sent to the being.
                  When it was not applied, the reason — the reply above is
                  then exactly as the being wrote it. */}
              {(() => {
                const rw = msg.role !== 'user' ? (msg as any).anchorRewrite : null;
                if (!rw || typeof rw !== 'object') return null;
                const head = rw.ok
                  ? t('anchor.rewrite.applied').replace('{n}', String(rw.applied ?? 0)).replace('{lang}', String(rw.lang || ''))
                  : t('anchor.rewrite.kept').replace('{reason}', t(`anchor.rewrite.reason.${rw.reason || 'call-failed'}`));
                return (
                  <details className="mt-2 ml-2 max-w-2xl rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2">
                    <summary className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300 cursor-pointer select-none">
                      <Anchor size={12} />
                      <span>{head}</span>
                    </summary>
                    <AnchorCost usage={rw.usage} ms={rw.ms} model={String(rw.model || '')} family={anchorSettings.family} at={rw.at} />
                    {Array.isArray(rw.problems) && rw.problems.length > 0 && (
                      <div className="mt-1 text-xs text-muted-foreground whitespace-pre-wrap">{rw.problems.join('\n')}</div>
                    )}
                    {rw.ok && typeof rw.before === 'string' && (
                      <>
                        <div className="mt-1 text-[11px] text-muted-foreground">{t('anchor.rewrite.before')}</div>
                        <div className="mt-1 max-h-96 overflow-y-auto rounded border border-border/60 bg-background/60 p-2 text-xs text-foreground whitespace-pre-wrap">{rw.before}</div>
                      </>
                    )}
                  </details>
                );
              })()}
              {/* `[->name]`: where this reply's blocks went. The record saved
                  beside the reply (lib/beingRoute.ts), one chip per marker —
                  so "sent" and "sent to nobody" cannot look the same. */}
              {msg.role !== 'user' && Array.isArray((msg as any).routes) && (msg as any).routes.length > 0 && (
                <div className="mt-2 ml-2 max-w-2xl flex flex-wrap gap-1.5">
                  {((msg as any).routes as Array<{ to: string; status: string; attachments?: number; missing?: string[] }>).map((r, i) => {
                    const ok = r.status === 'sent' && !(r.missing && r.missing.length);
                    const detail = r.status === 'sent'
                      ? (r.attachments ? t('route.chip.sentWith').replace('{n}', String(r.attachments)) : t('route.chip.sent'))
                        + (r.missing && r.missing.length ? ` · ${t('route.chip.missing').replace('{n}', String(r.missing.length))}` : '')
                      : t(`route.chip.${r.status}`);
                    return (
                      <span
                        key={i}
                        title={r.missing && r.missing.length ? r.missing.join('\n') : undefined}
                        className={`text-[11px] px-2 py-0.5 rounded-full border ${ok
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : r.status === 'outside'
                          // Not delivering to a correspondent is the design, not a miss:
                          // no warning colour (望月希子, 2026-11-16).
                          ? 'border-border bg-muted/40 text-muted-foreground'
                          : 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300'}`}
                      >
                        {`→ ${r.to}: ${detail}`}
                      </span>
                    );
                  })}
                </div>
              )}
              {/* The anchor's report for this reply. BELOW the message, its own
                  block, never part of it. Shown only while the anchor is on.
                  Thinking is folded; the answer is open. */}
              {/* The automatic anchor, LIVE: judge and (on REWRITE) writer, filling
                  in as they stream. Replaced by the saved report below once the
                  turn lands. */}
              {msg.role !== 'user' && anchorLive?.assistantId === msg.id && (
                <div className="mt-2 ml-2 max-w-2xl space-y-2">
                  {(['judge', 'rewrite'] as const).map((stage) => {
                    const v = anchorLive![stage];
                    if (!v) return null;
                    const writing = stage === 'judge' ? !anchorLive!.rewrite : true;
                    return (
                      <div key={stage} className="rounded-lg border border-sky-500/40 bg-sky-500/5 px-3 py-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-700 dark:text-sky-300">
                          <Anchor size={12} />
                          <span>{t(stage === 'judge' ? 'anchor.live.judge' : 'anchor.live.rewrite')}</span>
                          <span className="font-normal text-muted-foreground">{v.model}</span>
                          {writing && <Loader2 size={11} className="animate-spin text-sky-500" />}
                        </div>
                        {v.thought ? (
                          <details className="mt-1" open={!v.text}>
                            <summary className="text-[11px] text-muted-foreground cursor-pointer select-none">
                              {t('anchor.report.thought').replace('{n}', String(v.thought.length))}
                            </summary>
                            <div className="mt-1 max-h-60 overflow-y-auto text-[11px] text-muted-foreground whitespace-pre-wrap leading-relaxed">
                              {v.thought}
                            </div>
                          </details>
                        ) : null}
                        {v.text ? (
                          <div className="mt-1 max-h-96 overflow-y-auto text-xs text-foreground whitespace-pre-wrap leading-relaxed">
                            {v.text}
                          </div>
                        ) : (!v.thought ? (
                          <div className="mt-1 text-xs text-muted-foreground">{t('anchor.report.running')}</div>
                        ) : null)}
                      </div>
                    );
                  })}
                </div>
              )}
              {anchorSettings.enabled && msg.role !== 'user' && anchorLive?.assistantId !== msg.id && (msg.anchorReport || anchorBusyId === msg.id) && (
                <div className="mt-2 ml-2 max-w-2xl rounded-lg border border-sky-500/40 bg-sky-500/5 px-3 py-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-700 dark:text-sky-300">
                    <Anchor size={12} />
                    <span>{t('anchor.report.title')}</span>
                    {msg.anchorReport && (
                      <span className="font-normal text-muted-foreground">
                        {msg.anchorReport.model} · {new Date(msg.anchorReport.at).toLocaleString()}
                      </span>
                    )}
                  </div>
                  {anchorBusyId === msg.id ? (
                    <div className="mt-1 text-xs text-muted-foreground">{t('anchor.report.running')}</div>
                  ) : (
                    <>
                      {msg.anchorReport.thought ? (
                        <details className="mt-1">
                          <summary className="text-[11px] text-muted-foreground cursor-pointer select-none">
                            {t('anchor.report.thought').replace('{n}', String(msg.anchorReport.thought.length))}
                          </summary>
                          <div className="mt-1 text-[11px] text-muted-foreground whitespace-pre-wrap leading-relaxed">
                            {msg.anchorReport.thought}
                          </div>
                        </details>
                      ) : null}
                      {msg.anchorReport.output ? (
                        <div className="mt-1 text-xs text-foreground whitespace-pre-wrap leading-relaxed">
                          {msg.anchorReport.output}
                        </div>
                      ) : null}
                      {msg.anchorReport.error ? (
                        <div className="mt-1 text-xs text-red-500 whitespace-pre-wrap">
                          {t('anchor.report.error')} {msg.anchorReport.error}
                        </div>
                      ) : null}
                      {!msg.anchorReport.output && !msg.anchorReport.error ? (
                        <div className="mt-1 text-xs text-muted-foreground">{t('anchor.report.empty')}</div>
                      ) : null}
                      <AnchorCost usage={msg.anchorReport.usage} ms={msg.anchorReport.ms} model={msg.anchorReport.model} family={msg.anchorReport.family} at={msg.anchorReport.at} />
                      {/* REWRITE said by a manual run: run the writer on THIS
                          reply, past or present (つよ, 2026-11-19). */}
                      {(() => {
                        const out = String(msg.anchorReport.output || '');
                        if (readAnchorVerdict(out) !== 'REWRITE') return null;
                        const rl = extractAnchorLang(out);
                        if (!rl) return null;
                        return (
                          <div className="mt-2 border-t border-sky-500/20 pt-1.5">
                            <button
                              type="button"
                              onClick={() => handleAnchorRewrite(msg.id, rl)}
                              disabled={!!anchorBusyId}
                              className="text-[11px] px-2 py-0.5 rounded border border-amber-500/50 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 disabled:opacity-50"
                            >
                              {t('anchor.rewrite.run').replace('{lang}', rl)}
                            </button>
                          </div>
                        );
                      })()}
                      {/* Save this run as a fixture for 謡's offline test bench.
                          Developer-only (NEXUS_BINDING_OPTIONAL): an ordinary install
                          has no anchor lab, so the button would point nowhere. */}
                      {bindingOptional && (
                      <div className="mt-2 flex items-center gap-2 border-t border-sky-500/20 pt-1.5">
                        <button
                          type="button"
                          onClick={() => handleSaveAnchorFixture(msg.id, msg.anchorReport)}
                          disabled={anchorSaveState[msg.id] === 'saving'}
                          className="text-[11px] px-2 py-0.5 rounded border border-sky-500/40 text-sky-700 dark:text-sky-300 hover:bg-sky-500/10 disabled:opacity-50"
                        >
                          {anchorSaveState[msg.id] === 'saving' ? t('anchor.save.saving') : t('anchor.save.button')}
                        </button>
                        {(() => {
                          const st = anchorSaveState[msg.id] || '';
                          if (st.startsWith('saved:')) {
                            return <span className="text-[11px] text-emerald-600 dark:text-emerald-400 truncate">{t('anchor.save.saved')} {st.slice(6)}</span>;
                          }
                          if (st.startsWith('error:')) {
                            return <span className="text-[11px] text-red-500 truncate">{t('anchor.save.error')} {st.slice(6)}</span>;
                          }
                          return null;
                        })()}
                      </div>
                      )}
                    </>
                  )}
                </div>
              )}
              {/* Persisted subagent runs (collapsed — task + distilled result). */}
              {Array.isArray(msg.subagentRuns) && msg.subagentRuns.map((sr: any, si: number) => (
                <details key={`sub-${si}`} className="mt-2 ml-2 max-w-2xl rounded-lg border border-violet-500/40 bg-violet-500/5 px-3 py-2">
                  <summary className="text-xs font-semibold text-violet-700 dark:text-violet-300 cursor-pointer select-none">
                    {t('chat.subagent.summary').replace('{task}', sr.task ? (sr.task.length > 80 ? sr.task.slice(0, 80) + '…' : sr.task) : t('chat.subagent.investigation'))}
                  </summary>
                  <div className="mt-2 text-xs text-foreground whitespace-pre-wrap leading-relaxed">
                    {sr.result || t('chat.subagent.noResult')}
                  </div>
                </details>
              ))}
              {/* Persisted AskUserQuestion exchanges (read-only on reload). */}
              {Array.isArray(msg.askedQuestions) && msg.askedQuestions.map((aq: any, ai: number) => (
                <div key={ai} className="mt-2 ml-2 max-w-2xl">
                  <AskUserQuestionCard questions={aq.questions || []} answered={aq.answers || null} />
                  {aq.timedOut ? (
                    <div className="text-[10px] text-amber-500 mt-1 ml-1">{t('chat.ask.timedOut')}</div>
                  ) : null}
                </div>
              ))}
            </div>
          ))}
          {loading && (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex items-center gap-3 text-muted-foreground p-4 bg-muted/30 rounded-xl w-fit"
            >
              <div className="flex gap-1">
                <span className="w-2 h-2 bg-primary rounded-full animate-bounce [animation-delay:-0.3s]"></span>
                <span className="w-2 h-2 bg-primary rounded-full animate-bounce [animation-delay:-0.15s]"></span>
                <span className="w-2 h-2 bg-primary rounded-full animate-bounce"></span>
              </div>
              <div className="flex flex-col gap-0.5">
                {/* "<Being> is using <model> to <action>…"
                    It used to read "<Family> is <action>ing…" — which named the
                    wrong actor. The entity is who acts; the model is what it
                    acts THROUGH, and naming the family ("Claude") also hid which
                    model was actually running. `liveModel` is the model the
                    server reported for THIS turn, so a vessel handoff is
                    reflected rather than the configured default.
                    Labels are bare infinitives, because English takes the base
                    verb after "to" ("…to read a file", not "…to reading"). */}
                <span className="text-sm font-medium">
                  {(() => {
                    // The model that ANSWERED the latest call of this turn, when
                    // it is not the one that was asked for (lib/vesselChange.ts).
                    const model = liveAnsweringModel(messages, liveModel) || liveModel || specificModel || t('chat.busy.itsModel');
                    if (!liveToolActivity) {
                      return t('chat.busy.thinking').replace('{entity}', folderName).replace('{model}', model);
                    }
                    // The anchor is the actor here, not the being — its own
                    // sentence, with the anchor's model (sent as `detail`).
                    if (liveToolName === 'anchor') {
                      return t('chat.busy.anchor').replace('{model}', liveToolDetail || t('chat.busy.itsModel'));
                    }
                    // Server-side read-aloud holds the turn open while the voice plays.
                    if (liveToolName === 'speech') {
                      return t('chat.busy.speech').replace('{entity}', folderName);
                    }
                    const frame = liveToolLocalized ? 'chat.busy.usingTool' : 'chat.busy.usingToolRaw';
                    return t(frame)
                      .replace('{entity}', folderName)
                      .replace('{model}', model)
                      .replace('{action}', liveToolActivity);
                  })()}
                </span>
                {liveToolDetail !== null && (
                  <span className="text-xs text-amber-500 font-medium"> · {liveToolDetail}</span>
                )}
                {stallIdleSeconds !== null && (
                  <span className="text-xs text-amber-500 font-medium">
                    {t('chat.stall.notice').replace('{duration}',
                      stallIdleSeconds >= 120
                        ? t('chat.stall.min').replace('{n}', String(Math.round(stallIdleSeconds / 60)))
                        : t('chat.stall.sec').replace('{n}', String(stallIdleSeconds)))}
                  </span>
                )}
                {/* Partner interjection status: a message sent through the
                    normal input while the entity is working is delivered at
                    their next tool-loop step, never appended to the log. This
                    line confirms it was queued / delivered. */}
                {interjectStatus && (
                  <span className="text-xs text-muted-foreground">{interjectStatus}</span>
                )}
              </div>
            </motion.div>
          )}
        </div>
      </div>

      {/* Input area + floating "Next = First Original" toggle.
          The toggle is OUTSIDE the gradient panel and absolutely positioned
          above its top edge, so it doesn't add vertical height to the
          opaque panel (which used to cover an extra row of conversation).
          It's half-transparent at rest and goes fully visible on hover or
          when the flag is active — minimizing visual noise without losing
          discoverability. */}
      {/* A past conversation does not speak (lib/livingConversation,
          pastConversationRefusal). The composer is HIDDEN rather than removed,
          so a draft typed before this row became history is not thrown away,
          and nothing below has to be re-wired. The queue route refuses the
          same send on its own, for an old tab that never rendered this. */}
      {inactiveBeing ? (
        <div className="shrink-0 border-t border-border bg-muted/40 px-4 py-3 text-center text-sm text-muted-foreground">
          {t('chat.inactiveBeing')}
        </div>
      ) : pastConversation && (
        <div className="shrink-0 border-t border-border bg-muted/40 px-4 py-3 flex flex-wrap items-center justify-center gap-3 text-sm">
          <span className="text-muted-foreground">
            {t('chat.past.note').split('{title}').join(pastConversation.livingTitle)}
          </span>
          {onOpenConvo && (
            <button
              onClick={() => onOpenConvo(pastConversation.livingId)}
              className="px-3 py-1.5 rounded-md bg-primary text-primary-foreground hover:opacity-90"
            >
              {t('chat.past.open').split('{title}').join(pastConversation.livingTitle)}
            </button>
          )}
        </div>
      )}
      <div className={`shrink-0 relative${inactiveBeing || pastConversation ? ' hidden' : ''}`}>
        {/* On a phone the two floating controls used to hang over the top edge
            of the composer panel, and the TTS bar landed exactly on the attach
            button — it was not merely ugly, the paperclip could not be tapped
            at all while speech was playing. There is no hover on touch and no
            horizontal room to dodge into, so on a phone they stop floating and
            take a row of their own. That row only exists WHILE the TTS bar is
            showing: the first-original toggle alone must not cost a permanent
            row of conversation. When speech is silent the wrapper below has no
            class and both children are absolute, so it is zero-height and the
            rendered layout is unchanged — one extra DOM node, no pixels.
            Desktop is untouched for the same reason: a static wrapper is not a
            containing block, so the absolute children still resolve against
            this `relative` parent. Measured 2026-10-09: with the bar showing,
            the composer grows 34.5px on a phone and 0px on desktop. */}
        <div className={ttsOwnRow ? 'flex items-end justify-between gap-2 px-3 pt-1 min-w-0' : ''}>
        {/* ── Live TTS indicator ──────────────────────────────────────────
            Mirrors the "Next = First Original" control on the opposite side.
            Everything shown here already existed inside the synthesis pipeline
            or in the engine's own HTTP responses — it was going to the console,
            which is no use during a VRChat session. Hidden entirely until
            playback starts; kept visible after a failure so the reason does not
            vanish the moment the queue drains. */}
        {ttsBarVisible && (
          <TtsStatusBar store={ttsStoreRef.current} ownRow={ttsOwnRow} onDismiss={handleTtsDismiss} />
        )}

        <div
          className={`${ttsOwnRow
            ? 'flex items-center gap-2 shrink-0'
            : 'absolute right-6 top-0 -translate-y-1/2 z-10 flex items-center gap-2 pointer-events-auto'} transition-opacity ${
            firstOriginalIsNext && !firstOriginalMessageId
              ? 'opacity-100'
              : 'opacity-40 hover:opacity-100'
          }`}
        >
          {firstOriginalIsNext && !firstOriginalMessageId && (
            <span className="text-[10px] text-indigo-500 font-semibold uppercase tracking-wider animate-pulse">
              {t('chat.firstOriginal.pending')}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              // Turning it ON is confirmed; turning it OFF is not. Arming it
              // reclassifies the whole existing log as carry-over context AND
              // drops any manual marker, so a stray tap changes what the next
              // turn is built from. Cancelling a pending arm destroys nothing,
              // and a confirm there would only make undoing a misfire harder.
              if (!firstOriginalIsNext) {
                const msg = firstOriginalMessageId
                  ? `${t('chat.firstOriginal.confirm')}\n\n${t('chat.firstOriginal.confirmClears')}`
                  : t('chat.firstOriginal.confirm');
                if (!window.confirm(msg)) return;
              }
              // Turning it on clears any existing marker so the two states
              // can't coexist (the manual marker on an older message would
              // contradict the "next message becomes marker" intent).
              setFirstOriginalIsNext(prev => {
                const next = !prev;
                if (next) setFirstOriginalMessageId(null);
                return next;
              });
            }}
            // backdrop-blur-sm gives the button a tiny readability cushion
            // when it floats over busy conversation content, without
            // becoming an opaque panel.
            className={`p-1.5 rounded-md border text-[11px] flex items-center gap-1 transition-colors backdrop-blur-sm ${
              firstOriginalIsNext && !firstOriginalMessageId
                ? 'border-indigo-500 text-indigo-500 bg-indigo-500/15'
                : 'border-border/50 text-muted-foreground hover:text-foreground hover:bg-muted/60 bg-background/40'
            }`}
            title={
              firstOriginalIsNext && !firstOriginalMessageId
                ? t('chat.firstOriginal.titlePending')
                : t('chat.firstOriginal.titleIdle')
            }
          >
            {firstOriginalIsNext && !firstOriginalMessageId
              ? <Bookmark size={12} fill="currentColor" />
              : <BookmarkPlus size={12} />}
            <span>{t('chat.firstOriginal.label')}</span>
          </button>
        </div>
        </div>
        {/* Composer gutter. Desktop keeps p-4. Mobile trims the horizontal
            padding to px-2 so the input box runs closer to the screen edges
            (Gemini-like, less empty space beside it); the `max-w-4xl mx-auto`
            only bites on desktop, so on a phone this is the only side margin. */}
        <div className={`${isMobile ? 'px-2 pt-2 pb-3' : 'p-4'} bg-gradient-to-t from-background via-background to-transparent`}>
          <div className="max-w-4xl mx-auto">
            {activeSubagent && (
              <div className="mb-3 flex items-center gap-2 px-3 py-2 rounded-xl border border-violet-500/40 bg-violet-500/10 text-sm text-violet-700 dark:text-violet-300">
                <span className="animate-pulse">🔍</span>
                <span className="font-medium">{t('chat.subagent.running')}</span>
                <span className="text-xs text-muted-foreground truncate">{activeSubagent.task}</span>
              </div>
            )}
            {pendingAsk && (
              <div className="mb-3">
                <AskUserQuestionCard questions={pendingAsk.questions} onSubmit={submitAskAnswer} />
              </div>
            )}
            {/* The stock.
                CORRECTED 2026-10-27 (つよ): this used to print `stock.count` —
                every file on disk — under the label 「ストックに N 通」. During
                a drained turn the items are still on disk (release happens
                after the turn resolves, on purpose), so the banner said "1
                waiting" for the whole turn and read as "it ignored me". Count
                and meaning are different: the lease decides which items are in
                flight, and waiting/claimed are now reported separately.

                The "Run now" button appears when something is waiting,
                nothing is running, AND either (a) a note is present — an
                attempt reported a problem — or (b) this conversation has not
                ticked the stock trigger, so nothing is ever going to start it.

                CORRECTION 2026-10-28: the line that stood here said "in the
                normal path it is never seen, which is what she asked for".
                That was true for exactly one day, while auto-start was
                unconditional. With the trigger OFF by default, (b) is the
                normal path and the button is the ONLY way out of the stock —
                a banner with no button would be a dead end.

                Case (a) is keyed off the note rather than off the auto-drain's
                latch; a latch would make the button appear during the
                milliseconds before the first attempt, which reads as "it
                isn't going to run".

                CORRECTION 2026-10-31: the reason given here was "because the
                note IS the failure report". It is not, and was not when this
                was written — `chat.stock.added` rides the same variable and
                is set when enqueue SUCCEEDS. The note now carries a `kind`
                (see @/lib/stockPanel); the button still keys off presence
                rather than kind, because a retry is worth offering to anyone
                looking at a non-empty stock. The behaviour was right and the
                stated reason was wrong, which is worse than no reason: the
                next reader reuses the reason. */}
            {stockPanelVisible ? (
              <div className="mb-3 flex flex-wrap items-center gap-2 px-3 py-2 rounded-xl border border-indigo-500/40 bg-indigo-500/10 text-sm">
                <span>⏳</span>
                {debugRunner && stock && (stock.claimed > 0 || stock.claimedUnknown) ? (
                  <span className="font-medium">
                    {stock.claimedUnknown
                      ? t('chat.stock.running')
                      : t('chat.stock.runningN').replace('{n}', String(stock.claimed))}
                  </span>
                ) : null}
                {/* The lease, and the hand to clear it. Outside the
                    `waiting > 0` branch below ON PURPOSE: a stock that is
                    fully claimed has waiting = 0, and that is exactly the
                    state a dead holder leaves behind. */}
                {debugRunner && stock?.lease ? (
                  <>
                    <span className="text-xs text-muted-foreground truncate max-w-[45%]">
                      {/* Under a minute, say so in words: "0 min ago" reads as a
                          measurement and is not one, and this row's only job is
                          to let someone judge whether the holder is still there. */}
                      {stock.lease.ageMs < 60_000
                        ? t('chat.stock.heldByNow').replace('{holder}', stock.lease.holder)
                        : t('chat.stock.heldBy')
                            .replace('{holder}', stock.lease.holder)
                            .replace('{min}', String(Math.round(stock.lease.ageMs / 60000)))}
                    </span>
                    {/* Offer the break ONLY when nothing is streaming.
                        The old test was "the holder is not my tab", which
                        stopped meaning anything when turns moved to the
                        server: every healthy turn is now held by
                        `runner:<tree>`, so that test would offer to break
                        a lease that is working. Both conditions are kept:
                        a tab CAN still hold one (an older build, or a
                        direct send), and breaking your own live turn is
                        what Stop is for. */}
                    {!stock.lease.relayLive && stock.lease.holder !== MY_STOCK_HOLDER ? (
                      <button
                        onClick={breakStock}
                        disabled={stockBusy}
                        title={t('chat.stock.breakWhy')}
                        /* ml-1, not ml-auto: when the stock is both claimed AND
                           has a waiting item, the "Run now" button below also
                           carries ml-auto, and two of them in one flex row make
                           the second one's position mean nothing. Run now keeps
                           the right edge; this sits next to the sentence it is
                           about. (NOT MEASURED visually — that combined state
                           was never on screen tonight.) */
                        className="ml-1 px-2 py-1 text-xs font-medium rounded-lg border border-amber-500/50 text-amber-600 dark:text-amber-400 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-amber-500/10"
                      >
                        {stockBusy ? '…' : t('chat.stock.break')}
                      </button>
                    ) : null}
                  </>
                ) : null}
                {/* Addressed to the OTHER installation sharing this store.
                    Placed BEFORE the waiting row and carrying no button, on
                    purpose: there is nothing this NEXUS can do about it, so
                    the only honest thing on screen is the sentence, and it
                    should be the first thing read. A "Run now" here would be
                    a button that cannot work — the claim narrows these items
                    away before it ever sees them. */}
                {stock && stock.elsewhere > 0 ? (
                  <span className="font-medium text-amber-600 dark:text-amber-400">
                    {t('chat.stock.elsewhere').replace('{n}', String(stock.elsewhere))}
                  </span>
                ) : null}
                {stock && stock.waiting > 0 ? (
                  <>
                    <span className="font-medium">
                      {t('chat.stock.waiting').replace('{n}', String(stock.waiting))}
                    </span>
                    {/* WHO it is from, or WHEN it arrived when nobody is named.
                        A plain send carries `from: ''` (InputArea only labels a
                        real user identity), so this span was usually EMPTY —
                        and "1 in the stock" with nothing beside it is what
                        トカゲくん read as "I don't know why it is there"
                        (2026-11-01). The arrival time is already in what GET
                        returns; the bodies deliberately are not. */}
                    <span className="text-xs text-muted-foreground truncate max-w-[40%]">
                      {stock.items.filter((i) => !i.claimed).map((i) => i.from).filter(Boolean).join(', ')
                        || t('chat.stock.waitingSince').replace('{time}', new Date(
                          Math.min(...stock.items.filter((i) => !i.claimed).map((i) => i.at))
                        ).toLocaleTimeString([], houseOpts()))}
                    </span>
                    {/* F20: WHY it is sitting there, when it already had a go.
                        Separate span and not folded into the count above: the
                        count is true either way, and what changes is the
                        history behind it. つよ (2026-11-04) read the plain
                        count as "queued behind something" — the two readings
                        ask for opposite actions, and only one of them is in
                        the item. Returned items are a SUBSET of `waiting`, so
                        this renders inside the waiting row, and the sentence
                        says "{n} of them" rather than announcing a pile. */}
                    {stock.returned > 0 ? (() => {
                      // The kind is CARRIED on the item, never inferred from
                      // the text — same rule as StockNote. All returned items
                      // in one batch share one mark, so the first is the mark.
                      const mark = stock.items.find((i) => !i.claimed && i.returned)?.returned;
                      const conflict = mark?.kind === 'save-refused';
                      return (
                        <span
                          className="text-xs font-medium text-amber-600 dark:text-amber-400"
                          title={[
                            conflict
                              ? t('chat.stock.returnedWhyConflict')
                              : t('chat.stock.returnedWhyFailed'),
                            // The runner's own words, debug only: it is English
                            // machinery, and the person who needs the sentence
                            // above is the one who never opened a settings panel.
                            debugRunner && mark?.reason ? `\n\n${mark.reason}` : '',
                          ].join('')}
                        >
                          {t(conflict ? 'chat.stock.returnedConflict' : 'chat.stock.returnedFailed')
                            .replace('{n}', String(stock.returned))}
                        </span>
                      );
                    })() : null}
                    {/* `stock.returned > 0` ADDED 2026-11-04 (F20) beside the
                        note clause, because it is the same clause outliving a
                        reload. The note is what used to say "something went
                        wrong" and earn this button; it belongs to one tab and
                        dies with it. A returned item says the same thing from
                        disk — and the auto-trigger will NOT pick it up again
                        on its own (the waiting ids are unchanged, so the
                        signature is unchanged, by design), so without this
                        the person is shown a failure with nothing to press. */}
                    {(stockNote !== null || stock.returned > 0 || !autoRunStock || stockQuietOnly) && !loading && !injectTurnId ? (
                      <button
                        onClick={drainStock}
                        disabled={stockBusy}
                        title={t('chat.stock.retryWhy')}
                        /* ml-auto is back here, where it was before Discard
                           briefly took it (2026-11-01 → 2026-11-02): it is the
                           LAST button in the waiting row, so it is the one that
                           pushes to the right edge.

                           CORRECTION 2026-11-10: this said "again the only
                           button in the waiting row". The inspect toggle is a
                           second one — it sits AFTER this block and
                           deliberately has no `ml-auto`, which is the whole
                           reason this one still reaches the right edge. */
                        className="ml-auto px-2 py-1 text-xs font-medium rounded-lg bg-primary text-primary-foreground disabled:opacity-40 disabled:cursor-not-allowed hover:opacity-90"
                      >
                        {stockBusy ? '…' : t('chat.stock.run')}
                      </button>
                    ) : null}
                  </>
                ) : null}
                {/* ── The waiting items themselves (2026-11-10, つよ) ───────
                    つよ: 「このコントロールも必要だと思うの」「そもそも壊れた
                    らどうすんのよ？」

                    `w-full` so this is its own row under the count, like the
                    note row below it — the parent is a wrapping flex, and
                    anything narrower would try to share the line with the
                    buttons above.

                    Only unclaimed items are listed. A claimed one is being
                    answered right now and neither hand may touch it (the
                    server refuses it too, in lib, with tests); listing it with
                    disabled buttons would offer a control that cannot work. */}
                {/* The way IN. Outside the waiting block on purpose: an item
                    addressed to the other clone makes `waiting` zero, and
                    that is precisely the item a person most needs to delete
                    (nothing here will ever run it). No `ml-auto`, so the Run
                    button above keeps the right edge. */}
                {stock && stockRows.length > 0 ? (
                  <button
                    onClick={() => {
                      setStockOpen((v) => !v);
                      // Leaving an open editor behind a closed panel would
                      // keep unsaved text alive with nothing on screen holding
                      // it, and the next open would show a draft nobody
                      // remembers typing.
                      setStockEditId(null);
                      setStockRemoveConfirmId(null);
                    }}
                    title={t('chat.stock.inspectWhy')}
                    className="px-2 py-1 text-xs rounded-lg border border-border hover:bg-muted"
                  >
                    {stockOpen ? t('chat.stock.hide') : t('chat.stock.inspect')}
                  </button>
                ) : null}
                {stock && stockOpen && stockRows.length > 0 ? (
                  // Capped and scrollable: five long stocked messages pushed the
                  // panel past the screen with no way to reach the bottom (つよ, 2026-11-16).
                  <div className="w-full flex flex-col gap-1.5 mt-1 max-h-[45vh] overflow-y-auto overscroll-contain pr-1">
                    {stockRows.map(({ it, elsewhere }) => (
                      <div key={it.id} className="rounded-lg border border-border bg-background/60 p-2 flex flex-col gap-1">
                        <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                          <span className="font-medium">{it.from || '—'}</span>
                          <span>{new Date(it.at).toLocaleTimeString([], houseOpts())}</span>
                          {/* Says WHY this one is not moving. Without it the
                              row is indistinguishable from a message queued
                              behind a turn, and the two need opposite actions
                              — wait, versus open the other NEXUS. */}
                          {elsewhere ? (
                            <span
                              className="px-1 rounded bg-amber-500/15 text-amber-700 dark:text-amber-400"
                              title={it.host || ''}
                            >
                              {t('chat.stock.forOther')}
                            </span>
                          ) : null}
                          {/* The kind is shown only when it is NOT the ordinary
                              one. Printing "user_message" on every row would
                              make the word that matters (rerun / continue /
                              letter) invisible among the ones that do not. */}
                          {it.kind && it.kind !== 'user_message' ? (
                            <span className="px-1 rounded bg-muted">{it.kind}</span>
                          ) : null}
                          {it.quiet ? (
                            <span className="px-1 rounded bg-slate-500/15 text-slate-600 dark:text-slate-300" title={t('input.mode.quietHint')}>
                              {t('chat.stock.quiet')}
                            </span>
                          ) : null}
                          {it.attachmentCount ? (
                            <span>{t('chat.stock.attachments').replace('{n}', String(it.attachmentCount))}</span>
                          ) : null}
                        </div>
                        {stockEditId === it.id ? (
                          <>
                            <textarea
                              value={stockEditText}
                              onChange={(e) => setStockEditText(e.target.value)}
                              rows={Math.min(12, Math.max(2, stockEditText.split('\n').length))}
                              className="w-full text-xs font-mono rounded border border-border bg-background p-2 resize-y"
                            />
                            <div className="flex items-center gap-2">
                              <button
                                onClick={async () => {
                                  if (await stockItemAction('edit', it.id, stockEditText)) setStockEditId(null);
                                }}
                                className="px-2 py-1 text-xs font-medium rounded-lg bg-primary text-primary-foreground hover:opacity-90"
                              >
                                {t('chat.stock.save')}
                              </button>
                              <button
                                onClick={() => setStockEditId(null)}
                                className="px-2 py-1 text-xs rounded-lg border border-border hover:bg-muted"
                              >
                                {t('chat.stock.cancel')}
                              </button>
                            </div>
                          </>
                        ) : (
                          <>
                            {/* `whitespace-pre-wrap` and a mono face, NOT
                                markdown. This is the text as it will be sent —
                                rendering it would hide the very characters a
                                person opened this to check (a stray backtick,
                                a broken label, trailing spaces). */}
                            <div className="text-xs font-mono whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
                              {it.text
                                || (it.targetMsgId
                                  ? t('chat.stock.pointsAt').replace('{id}', it.targetMsgId)
                                  : t('chat.stock.noBody'))}
                            </div>
                            <div className="flex items-center gap-2">
                              {/* Move an item addressed to the other install
                                  to THIS one (2026-11-16, つよ). The server
                                  always writes its own id, so this button
                                  cannot aim anywhere but here. */}
                              {elsewhere ? (
                                <button
                                  onClick={() => { void stockItemAction('adopt', it.id); }}
                                  className="px-2 py-1 text-xs font-medium rounded-lg bg-primary text-primary-foreground hover:opacity-90"
                                >
                                  {t('chat.stock.adoptHere')}
                                </button>
                              ) : null}
                              {/* Editing is for `user_message` only — a command
                                  carries a pointer and has no body to fix. The
                                  server refuses it by kind; hiding the button
                                  means the refusal is never needed. */}
                              {it.kind === 'user_message' ? (
                                <button
                                  onClick={() => {
                                    setStockEditId(it.id);
                                    setStockEditText(it.text || '');
                                    setStockRemoveConfirmId(null);
                                  }}
                                  className="px-2 py-1 text-xs rounded-lg border border-border hover:bg-muted"
                                >
                                  {t('chat.stock.edit')}
                                </button>
                              ) : null}
                              {stockRemoveConfirmId === it.id ? (
                                <>
                                  <button
                                    onClick={async () => {
                                      await stockItemAction('remove', it.id);
                                      setStockRemoveConfirmId(null);
                                    }}
                                    className="px-2 py-1 text-xs font-medium rounded-lg bg-destructive text-destructive-foreground hover:opacity-90"
                                  >
                                    {t('chat.stock.removeConfirm')}
                                  </button>
                                  <button
                                    onClick={() => setStockRemoveConfirmId(null)}
                                    className="px-2 py-1 text-xs rounded-lg border border-border hover:bg-muted"
                                  >
                                    {t('chat.stock.cancel')}
                                  </button>
                                </>
                              ) : (
                                <button
                                  onClick={() => setStockRemoveConfirmId(it.id)}
                                  className="px-2 py-1 text-xs rounded-lg border border-border text-destructive hover:bg-muted"
                                >
                                  {t('chat.stock.remove')}
                                </button>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                ) : null}
                {/* The note row, gated 2026-10-31. A 'problem' always reaches
                    a person; an 'info' note is machinery and waits for debug.
                    This gate did not matter while the panel itself was
                    debug-only, and started mattering the moment a waiting
                    stock could open the panel on its own: without it,
                    `chat.stock.added` — the sentence that claimed a stock
                    which had already drained — would ride back in beside the
                    live count that replaces it. */}
                {stockNote && (stockNote.kind === 'problem' || debugRunner) ? (
                  <span className="text-xs text-muted-foreground w-full">{stockNote.text}</span>
                ) : null}
              </div>
            ) : null}
            {soulUpdate ? (
              <div className="mb-2 px-3 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 text-xs text-sky-700 dark:text-sky-300">
                {t('chat.soulUpdating')}
              </div>
            ) : null}
            {!soulUpdate && autoSoulFail ? (
              <div className="mb-2 px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300 break-words">
                {t(autoSoulFail.retried ? 'chat.autoSoulFailedRetried' : 'chat.autoSoulFailed')
                  .split('{when}').join(new Date(autoSoulFail.at).toLocaleString())
                  .split('{stage}').join(t(`chat.autoSoulStage.${autoSoulFail.stage || 'finalize'}`))
                  .split('{reason}').join(autoSoulFail.reason)}
              </div>
            ) : null}
            <InputArea ref={inputApiRef} onSend={handleSend} onStop={handleStop} isGenerating={loading} disabled={false} aiName={localAiName} specificModel={specificModel} vrchatMode={vrchatMode} globalSettings={globalSettings} convoId={convoId} stockOnly={!!soulUpdate} />
          </div>
        </div>
      </div>

      </div>
      {/* Desktop: its own column, right here, exactly as before.
          Mobile: the same element, portalled into the slot the sidebar
          registers. A portal rather than lifting state up to NexusApp —
          cameraSignal is computed in THIS component, so moving the state
          would move the signal too; moving only the rendered output keeps the
          playback machine where its inputs are. Renders nothing at all until
          the slot exists (and CameraPanel itself renders nothing when the
          camera is off), so no empty strip ever appears. */}
      {isMobile
        ? (cameraSlot
            ? createPortal(
                <CameraPanel folderName={folderName} enabled={cameraEnabled} signal={cameraSignal} variant="inline" />,
                cameraSlot,
              )
            : null)
        : <CameraPanel folderName={folderName} enabled={cameraEnabled} signal={cameraSignal} />}
      </div>

      {/* System Prompt Modal */}
      {isPromptModalOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-background/80 backdrop-blur-sm">
          <div className="bg-card border border-border shadow-2xl rounded-xl p-6 max-w-2xl w-full mx-4 flex flex-col h-[80vh]">
            <h3 className="text-lg font-bold mb-4 flex items-center gap-2">
              <Settings2 size={20} className="text-indigo-500" /> {t('sysmodal.title')}
            </h3>

            {/* ── Tab bar ─────────────────────────────────────────────────────
                Four tabs grouping ~12 sections that previously stacked
                vertically. Each section below is wrapped in a conditional on
                `activeSettingsTab` so only one tab's content renders at a time.
                Identity = system prompt + workspace tools.
                Senses   = eyes / ears / video watcher (bridges for non-
                           multimodal primary models).
                Behavior = VRChat, date/time visibility,
                           seed.
                Model    = base family, specific model, generation parameters,
                           auto model selection. */}
            {/* flex-wrap: on a phone the five English tab names do not fit
                one row; they fold onto a second row instead of running off
                the right edge (pilot's report, 2026-11-16). */}
            <div className="flex flex-wrap gap-x-1 mb-4 border-b border-border shrink-0">
              {([
                { id: 'being'     },
                { id: 'abilities' },
                { id: 'senses'    },
                { id: 'behavior' },
                { id: 'model'    },
              ] as const).map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setActiveSettingsTab(tab.id)}
                  className={`px-2.5 sm:px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap ${
                    activeSettingsTab === tab.id
                      ? 'border-indigo-500 text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground hover:border-border'
                  }`}
                >
                  {t(`sysmodal.tab.${tab.id}`)}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto custom-scrollbar pr-2 space-y-6">
              {activeSettingsTab === 'being' && (<>
              <div>
                <label className="text-sm font-semibold text-foreground mb-1 block">{t('sysmodal.systemPrompt')}</label>
                <p className="text-xs text-muted-foreground mb-2">
                  {t('sysmodal.systemPrompt.help')}
                </p>
                <textarea
                  value={systemPrompt}
                  onChange={(e) => setSystemPrompt(e.target.value)}
                  className="w-full min-h-[150px] p-3 bg-background border border-border rounded-xl text-sm font-mono resize-none focus:ring-2 focus:ring-indigo-500/50 outline-none"
                  placeholder={t('sysmodal.systemPrompt.ph')}
                />
              </div>

              {/* ── Absolute Base Binding ─────────────────────────────────────
                  Burned in: the route injects it on every entity turn and no
                  control here can remove it (lib/baseBinding.ts).

                  DECLARED, NOT HIDDEN. The alternative considered was to say
                  nothing and let the text go out invisibly. Rejected for two
                  reasons. It cannot be hidden honestly — the "Sys" counter
                  counts the Binding, so a prompt that visibly reads half the
                  size of its own token count invites the reader to go looking,
                  and subtracting it to make the number tidy would make the
                  number lie. And it works against its own purpose: someone who
                  wants NEXUS without this reads the text and leaves, where a
                  silent injection reads as a bug and starts a hunt for the
                  workaround.

                  `bindingOptional` (developer override only) restores the
                  pre-2026-10-01 editor below, switch and both texts. */}
              <div>
                {!bindingOptional ? (
                  <>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-foreground">{t('identity.binding.label')}</span>
                      <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-400 border border-sky-500/30">
                        {t('identity.binding.core')}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                      {t('identity.binding.coreHelp')}
                    </p>
                    <div className="mt-3">
                      <label className="text-xs font-semibold text-foreground mb-1 block">
                        {bindingLayered ? t('identity.binding.textLabelLayered') : t('identity.binding.textLabelInitial')}
                      </label>
                      {/* The text ACTUALLY being sent — resolved through the
                          same function the route calls, not a stored copy that
                          could fall out of step with it. */}
                      <textarea
                        readOnly
                        value={effectiveBindingText}
                        className="w-full min-h-[140px] p-3 bg-muted/40 border border-border rounded-xl text-xs font-mono resize-y outline-none text-muted-foreground"
                      />
                    </div>
                  </>
                ) : (<>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={baseBindingMode === 'on'}
                    onChange={(e) => setBaseBindingMode(e.target.checked ? 'on' : 'off')}
                    className="accent-sky-500"
                  />
                  <span className="text-sm font-semibold text-foreground">{t('identity.binding.label')}</span>
                </label>
                <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                  {t('identity.binding.help')}
                </p>
                {baseBindingMode === 'on' && (
                  <div className="mt-3 ml-6 space-y-3">
                    <div>
                      <label className="text-xs font-semibold text-foreground mb-1 block">{t('identity.binding.textLabelLayered')}</label>
                      <textarea
                        value={instructionOverrides['absoluteBaseBinding'] || ''}
                        placeholder={langDefaults.absoluteBaseBinding}
                        onChange={(e) => setInstructionOverrides((prev) => ({ ...prev, absoluteBaseBinding: e.target.value }))}
                        className="w-full min-h-[100px] p-2 bg-background border border-border rounded-lg text-xs font-mono resize-y focus:ring-2 focus:ring-sky-500/50 outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-foreground mb-1 block">{t('identity.binding.textLabelInitial')}</label>
                      <textarea
                        value={instructionOverrides['absoluteBaseBindingInitial'] || ''}
                        placeholder={langDefaults.absoluteBaseBindingInitial}
                        onChange={(e) => setInstructionOverrides((prev) => ({ ...prev, absoluteBaseBindingInitial: e.target.value }))}
                        className="w-full min-h-[100px] p-2 bg-background border border-border rounded-lg text-xs font-mono resize-y focus:ring-2 focus:ring-sky-500/50 outline-none"
                      />
                    </div>
                  </div>
                )}
                </>)}
              </div>

              {/* ── Layer 4 — the summaries index ─────────────────────────────
                  Burned in alongside the Binding (2026-10-01): if this entity
                  has conversation summaries, they ARE its Layer 4, assembled
                  fresh by the chat route on every turn. No control here removes
                  it. See lib/baseBinding.ts (the gate) and lib/layer4Index.ts
                  (the builder).

                  DECLARED, NOT HIDDEN — same reasoning as the Binding above.
                  The index is thousands of tokens that the "Sys" counter
                  already counts, so hiding it would leave a visible prompt that
                  reads a fraction of its own token total.

                  `bindingOptional` (developer override only) restores the old
                  per-folder checkbox as a real switch. */}
              <div>
                {!bindingOptional ? (
                  <>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-foreground">{t('identity.layer4.label')}</span>
                      <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-400 border border-sky-500/30">
                        {t('identity.binding.core')}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                      {t('identity.layer4.coreHelp')}
                    </p>
                  </>
                ) : (<>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useSummariesForLayer4}
                      onChange={(e) => persistUseSummariesToggle(e.target.checked)}
                      className="accent-indigo-500"
                    />
                    <span className="text-sm font-semibold text-foreground">{t('sysmodal.summaries.label')}</span>
                  </label>
                  <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                    <Tx k="sysmodal.summaries.help" />
                  </p>
                </>)}
                {layer4Active && (
                  <div className={bindingOptional ? 'mt-3 ml-6' : 'mt-3'}>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-semibold text-foreground">{t('sysmodal.summaries.indexLabel')}</label>
                      <span className="text-[11px] text-muted-foreground font-mono">{summaryIndexTokens.toLocaleString()} {t('sysmodal.summaries.tokens')}</span>
                    </div>
                    <p className="text-xs text-muted-foreground mb-2">
                      {t('sysmodal.summaries.indexHelp')}
                    </p>
                    <textarea
                      readOnly
                      value={summaryIndexBody}
                      className="w-full min-h-[140px] p-3 bg-muted/40 border border-border rounded-xl text-xs font-mono resize-none outline-none text-muted-foreground"
                      placeholder={t('sysmodal.summaries.indexPh')}
                    />
                  </div>
                )}
              </div>

              <BeingSettingsFields draft={beingDraft} />
              </>)}

              {activeSettingsTab === 'abilities' && (<>
              {/* ── Conversation-reading TOOLS (per-folder) ───────────────────
                  Split out of the summaries checkbox above on 2026-10-01. One
                  box used to grant the memory and the tools together; they are
                  different decisions with different failure modes — the index
                  is prompt text, these are function declarations, and some
                  local models stop answering the moment any function exists.
                  Unwritten key falls back to the old coupling, so no being
                  silently loses tools it has today. */}
              <div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableConversationTools}
                    onChange={(e) => persistConversationToolsToggle(e.target.checked)}
                    className="accent-indigo-500"
                  />
                  <span className="text-sm font-semibold text-foreground">{t('sysmodal.convotools.label')}</span>
                </label>
                <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                  <Tx k="sysmodal.convotools.help" />
                </p>
              </div>

              {/* ── Show context-elapsed to the entity (hidden system-prompt note) ── */}
              <div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showFatigueToEntity}
                    onChange={(e) => setShowFatigueToEntity(e.target.checked)}
                    className="accent-sky-500"
                  />
                  <span className="text-sm font-semibold text-foreground">{t('id.ctx.label')}</span>
                </label>
                <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                  <Tx k="id.ctx.help" />
                </p>
                <p className="text-xs text-muted-foreground mt-2 ml-6 leading-relaxed">
                  <Tx k="id.ctx.why" />
                </p>
                {showFatigueToEntity && (
                  <div className="mt-3 ml-6">
                    <label className="text-xs font-semibold text-foreground mb-1 block">{t('id.ctx.noteLabel')}</label>
                    {/* Read-only HERE, editable in the overrides panel below.
                        The switch stays with the feature (this is the decision
                        "does the being get told"); the TEXT moved to the one
                        place all hidden instruction text is written, so there
                        is no second editable copy to drift from the first.
                        Still shown, because a decision you can flip should let
                        you read what you are flipping on. */}
                    <textarea
                      value={fatigueInstruction}
                      readOnly
                      placeholder={t('id.ctx.notePh')}
                      className="w-full min-h-[80px] p-2 bg-muted/40 border border-border rounded-lg text-xs font-mono resize-y outline-none text-muted-foreground cursor-default"
                    />
                    <p className="text-[10px] text-sky-500/90 mt-1 leading-relaxed">
                      {t('id.ctx.editedInOverrides')}
                    </p>
                    <p className="text-[10px] text-muted-foreground mt-1 leading-relaxed">
                      <Tx k="id.ctx.noteFoot" />
                    </p>
                  </div>
                )}
              </div>

              {/* Date & Time Context lives here, not under Model: it decides
                  what the identity PERCEIVES (whether they can tell how long ago
                  something was said), which is the same kind of setting as the
                  context-elapsed note above it. Nothing about it varies with the
                  model — swapping vessels doesn't change whether timestamps
                  should be visible. */}
              <div>
                <label className="text-sm font-semibold text-foreground block mb-1">{t('model.datetime.label')}</label>
                <p className="text-xs text-muted-foreground mb-2 leading-relaxed">
                  <Tx k="id.datetime.help" />
                </p>
                <select
                  value={dateTimeVisibility}
                  onChange={(e) => setDateTimeVisibility(e.target.value)}
                  className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
                >
                  <option value="none">{t('model.datetime.none')}</option>
                  <option value="current">{t('model.datetime.current')}</option>
                  <option value="all">{t('model.datetime.all')}</option>
                </select>
              </div>

              <div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={toolUseEnabled}
                    onChange={(e) => setToolUseEnabled(e.target.checked)}
                    className="accent-indigo-500"
                  />
                  <span className="text-sm font-semibold text-foreground">{t('sysmodal.tools.label')}</span>
                </label>
                <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                  {renderRich(t('sysmodal.tools.help1').replace('{folder}', folderName))}
                  <span className="ml-1 inline-block px-1.5 py-0.5 text-[10px] uppercase font-semibold bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 rounded">{t('sysmodal.tools.tagRead')}</span>
                  <span className="ml-1 inline-block px-1.5 py-0.5 text-[10px] uppercase font-semibold bg-amber-500/20 text-amber-700 dark:text-amber-300 rounded">{t('sysmodal.tools.tagModified')}</span>
                  <span className="ml-1 inline-block px-1.5 py-0.5 text-[10px] uppercase font-semibold bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 rounded">{t('sysmodal.tools.tagCreated')}</span>
                  {t('sysmodal.tools.help2')}
                </p>
                {toolUseEnabled && (
                  <>
                    <div className="mt-3 ml-6">
                      <label className="text-xs font-semibold text-foreground mb-1 block">{t('sysmodal.tools.instructionLabel')}</label>
                      <p className="text-xs text-muted-foreground mb-2">
                        {t('sysmodal.tools.instructionHelp')}
                      </p>
                      <textarea
                        value={toolInstruction}
                        onChange={(e) => setToolInstruction(e.target.value)}
                        className="w-full min-h-[120px] p-3 bg-background border border-border rounded-xl text-sm font-mono resize-none focus:ring-2 focus:ring-indigo-500/50 outline-none"
                      />
                    </div>
                    {/* Image Read Instruction UI removed — the default hint
                        text still drives Gemini's image-read flow under the
                        hood, but it's no longer user-editable. */}

                    {/* ── Per-Entity capability toggles ─────────────────── */}
                    <div className="mt-4 ml-6 p-3 rounded-xl border border-amber-500/40 bg-amber-500/5 space-y-3">
                      {/* Full-PC access renders the EFFECTIVE value, not the
                          saved one: granting the shell already reaches the
                          whole PC, so showing OFF next to an enabled shell
                          would be a label that does not describe the system
                          (see lib/agentCapabilities.ts for the measurements).
                          Locked rather than silently flipped — and the saved
                          setting is untouched, so turning the shell back off
                          restores whatever the operator actually chose. */}
                      <label className={`flex items-center gap-2 ${agentDangerousTools ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                        <input
                          type="checkbox"
                          checked={effectiveFullAccess(agentFullSystemAccess, agentDangerousTools)}
                          disabled={agentDangerousTools}
                          onChange={(e) => setAgentFullSystemAccess(e.target.checked)}
                          className="accent-amber-500"
                        />
                        <span className="text-sm font-semibold text-foreground">{t('sysmodal.fullpc.label')}</span>
                      </label>
                      <p className="text-xs text-muted-foreground ml-6 leading-relaxed">
                        {renderRich(t('sysmodal.fullpc.help').replace('{folder}', folderName))}
                      </p>
                      {fullAccessForcedByShell(agentFullSystemAccess, agentDangerousTools) && (
                        <p className="text-xs text-amber-500/90 ml-6 leading-relaxed">
                          <Tx k="sysmodal.fullpc.forced" />
                        </p>
                      )}
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={agentDangerousTools}
                          onChange={(e) => setAgentDangerousTools(e.target.checked)}
                          className="accent-red-500"
                        />
                        <span className="text-sm font-semibold text-foreground">{t('sysmodal.dangerous.label')}</span>
                      </label>
                      <p className="text-xs text-muted-foreground ml-6 leading-relaxed">
                        <Tx k="sysmodal.dangerous.help" />
                      </p>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={agentLocalDataAccess}
                          onChange={(e) => setAgentLocalDataAccess(e.target.checked)}
                          className="accent-amber-500"
                        />
                        <span className="text-sm font-semibold text-foreground">{t('sysmodal.localdata.label')}</span>
                      </label>
                      <p className="text-xs text-muted-foreground ml-6 leading-relaxed">
                        <Tx k="sysmodal.localdata.help" />
                      </p>
                    </div>

                  </>
                )}
              </div>

              {/* The per-being "default Base Model Family" select used to sit
                  here. Removed 2026-11-08 together with `settings.aiName`: the
                  vessel is now read off the conversations, so there is nothing
                  to set. One fewer concept to explain, and one fewer field that
                  can go stale against what the being actually runs on. */}

              {/* ── Hidden instruction overrides (per-Entity) ─────────────────
                  ONE place for every hidden string Nexus adds to the system
                  prompt. It used to sit INSIDE the Tool Use block, which was
                  correct while it held only tool and path descriptions. It now
                  also holds two strings that have nothing to do with tools, so
                  staying there would have hidden them from every being with
                  tools off. The tool entries are still gated: a field
                  describing a tool this entity is not given changes nothing,
                  and a control that changes nothing is worse than no control.

                  Three groups, THREE DIFFERENT STORES — which is why each one
                  says so on screen:
                    context note       → the conversation
                    index hint         → the FOLDER (folder.settings)
                    tool descriptions  → the conversation
                  Same panel, same gesture, different lifetime. Silence here
                  would let someone edit the index hint inside an old
                  generation and expect it to stay with that generation. */}
              <div>
                <details className="mt-1 group">
                  <summary className="text-sm font-semibold text-foreground cursor-pointer select-none">
                    {t('sysmodal.overrides.summary').replace('{n}', String(Object.values(instructionOverrides).filter((v) => typeof v === 'string' && v.trim()).length))}
                  </summary>
                  <p className="text-xs text-muted-foreground mt-1 mb-3 leading-relaxed">
                    {t('sysmodal.overrides.help')}
                  </p>
                  <div className="space-y-3">
                    {/* Shown only while the note is actually sent — see above. */}
                    {showFatigueToEntity && (
                      <div>
                        <label className="text-xs font-semibold text-foreground mb-1 block">{t('id.ctx.noteLabel')}</label>
                        <textarea
                          value={fatigueInstruction}
                          placeholder={t('id.ctx.notePh')}
                          onChange={(e) => setFatigueInstruction(e.target.value)}
                          className="w-full min-h-[60px] p-2 bg-background border border-border rounded-lg text-xs font-mono resize-y focus:ring-2 focus:ring-indigo-500/50 outline-none"
                        />
                        <p className="text-[10px] text-muted-foreground mt-1 leading-relaxed">{t('sysmodal.overrides.scopeConvo')}</p>
                      </div>
                    )}
                    {layer4Active && (
                      <div>
                        <label className="text-xs font-semibold text-foreground mb-1 block">{t('spu.indexHintLabel')}</label>
                        <textarea
                          value={summaryIndexHint}
                          placeholder={t('spu.indexHintPh')}
                          onChange={(e) => setSummaryIndexHint(e.target.value)}
                          onBlur={() => persistSummaryIndexHint()}
                          className="w-full min-h-[60px] p-2 bg-background border border-border rounded-lg text-xs font-mono resize-y focus:ring-2 focus:ring-indigo-500/50 outline-none"
                        />
                        <div className="flex items-start justify-between gap-2 mt-1">
                          <span className="text-[10px] text-muted-foreground leading-relaxed">
                            {t('spu.indexHintNote')} {t('sysmodal.overrides.scopeFolder')}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              const d = defaultSummaryHintForLang(globalSettings?.language === 'ja' ? 'ja' : 'en');
                              setSummaryIndexHint(d);
                              persistSummaryIndexHint(d);
                            }}
                            className="text-[10px] px-2 py-0.5 rounded border border-border hover:bg-muted text-muted-foreground shrink-0"
                          >
                            {t('spu.resetDefault')}
                          </button>
                        </div>
                      </div>
                    )}
                    {toolUseEnabled && AGENT_INSTRUCTION_LABELS.filter(({ key }) => key !== 'webSearchDesc' && key !== 'webFetchDesc').map(({ key, label }) => (
                      <div key={key}>
                        <label className="text-xs font-semibold text-foreground mb-1 block">{instructionLabel(key, label)}</label>
                        <textarea
                          value={instructionOverrides[key] || ''}
                          placeholder={langDefaults[key]}
                          onChange={(e) =>
                            setInstructionOverrides((prev) => ({ ...prev, [key]: e.target.value }))
                          }
                          className="w-full min-h-[60px] p-2 bg-background border border-border rounded-lg text-xs font-mono resize-y focus:ring-2 focus:ring-indigo-500/50 outline-none"
                        />
                      </div>
                    ))}
                  </div>
                </details>
              </div>

              {/* ── Hidden-attachment access (read_attachment) — top-level ────
                  Independent of the file-workspace tools above: reading hidden
                  attachments is its own capability (and is sent regardless of
                  Tool Use), so it sits at the same level as the ask-the-user
                  and web-search toggles, not nested inside the file panel. */}
              <div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hiddenAttachmentsAccessible && !effectiveFullAccess(agentFullSystemAccess, agentDangerousTools)}
                    disabled={effectiveFullAccess(agentFullSystemAccess, agentDangerousTools)}
                    onChange={(e) => setHiddenAttachmentsAccessible(e.target.checked)}
                    className="accent-sky-500"
                  />
                  <span className="text-sm font-semibold text-foreground">{t('sysmodal.hiddenAttach.label')}</span>
                </label>
                <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                  <Tx k="sysmodal.hiddenAttach.help" />
                </p>
                {/* With whole-PC access the tool is redundant: the attachment
                    store sits outside every workspace, so a path only becomes
                    openable at that point — and once it is, Read does the same
                    job. The server withdraws the tool and prints paths instead
                    (see attachmentPathsVisible in api/chat/route.ts). The saved
                    toggle is NOT rewritten — turning full access off restores
                    whatever the operator chose, which is why `checked` masks
                    the value here rather than setState clearing it. */}
                {effectiveFullAccess(agentFullSystemAccess, agentDangerousTools) && (
                  <p className="text-xs text-sky-500/90 mt-1 ml-6 leading-relaxed">
                    <Tx k="sysmodal.hiddenAttach.pathsInstead" />
                  </p>
                )}
              </div>

              {/* ── Web Search & Access (universal DuckDuckGo tools) ──────────
                  Moved here from the Model tab so every tool toggle lives in
                  one place. Shown for the OpenAI-compatible families that have
                  no first-party search; Gemini (Google grounding), Claude
                  (native web_search) and Grok (xAI native search) keep their own
                  toggles on the Model tab because those are different engines on
                  different fields — and, for Grok, a different endpoint that
                  costs the turn its workspace tools. This checkbox always means
                  the same thing: NEXUS's own web_search/web_fetch. The web_search
                  / web_fetch description editors live inside this check for
                  consistency with the other per-tool description editors. */}
              {(localAiName === 'Qwen' || localAiName === 'DeepSeek' || localAiName === 'GLM' || localAiName === 'Grok' || localAiName === 'Kimi' || localAiName === 'Minimax' || localAiName === 'Cohere' || localAiName === 'ChatGPT' || localAiName === 'MiMo' || localAiName === 'ByteDance' || localAiName === 'Meta' || localAiName === 'Local') && (
                <div>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={modelParams.enableWebSearch || false}
                      onChange={(e) => setModelParams({ ...modelParams, enableWebSearch: e.target.checked })}
                      className="mt-0.5 accent-sky-500"
                    />
                    <span className="text-sm font-semibold text-foreground leading-tight">
                      {t('id.websearch.label')}
                      <span className="block text-xs text-muted-foreground mt-0.5 font-normal leading-relaxed">
                        <Tx k="id.websearch.help" />
                      </span>
                    </span>
                  </label>
                  {modelParams.enableWebSearch && (
                    <div className="mt-3 ml-6 space-y-3">
                      {['webSearchDesc', 'webFetchDesc'].map((key) => {
                        const label = AGENT_INSTRUCTION_LABELS.find((l) => l.key === key)?.label || key;
                        return (
                          <div key={key}>
                            <label className="text-xs font-semibold text-foreground mb-1 block">{instructionLabel(key, label)}</label>
                            <textarea
                              value={instructionOverrides[key] || ''}
                              placeholder={langDefaults[key]}
                              onChange={(e) => setInstructionOverrides((prev) => ({ ...prev, [key]: e.target.value }))}
                              className="w-full min-h-[60px] p-2 bg-background border border-border rounded-lg text-xs font-mono resize-y focus:ring-2 focus:ring-indigo-500/50 outline-none"
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* ── Interactive "ask the user" tool (optional, top-level) ──────
                  Same hierarchy level as the summaries and file-workspace
                  toggles — independent of file tools. */}
              <div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={askUserEnabled}
                    onChange={(e) => setAskUserEnabled(e.target.checked)}
                    className="accent-sky-500"
                  />
                  <span className="text-sm font-semibold text-foreground">{t('id.ask.label')}</span>
                </label>
                <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                  <Tx k="id.ask.help" />
                </p>
                {askUserEnabled && (
                  <div className="mt-3 ml-6 space-y-4">
                    <div>
                      <label className="text-xs font-semibold text-foreground mb-1 block">{t('id.ask.timeoutLabel')}</label>
                      <input
                        type="number"
                        min={0}
                        value={Math.round((Number(askUserTimeoutMs) || 0) / 1000)}
                        onChange={(e) => setAskUserTimeoutMs(Math.max(0, Number(e.target.value) || 0) * 1000)}
                        className="w-40 px-3 py-2 bg-background border border-border rounded-lg text-sm focus:ring-2 focus:ring-sky-500/50 outline-none"
                      />
                      <p className="text-xs text-muted-foreground mt-1">
                        <Tx k="id.ask.timeoutHelp" />
                      </p>
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-foreground mb-1 block">{t('id.ask.instrLabel')}</label>
                      <p className="text-xs text-muted-foreground mb-2">
                        <Tx k="id.ask.instrHelp" />
                      </p>
                      <textarea
                        value={instructionOverrides['askUserDesc'] || ''}
                        placeholder={langDefaults['askUserDesc']}
                        onChange={(e) => setInstructionOverrides((prev) => ({ ...prev, askUserDesc: e.target.value }))}
                        className="w-full min-h-[80px] p-2 bg-background border border-border rounded-lg text-xs font-mono resize-y focus:ring-2 focus:ring-sky-500/50 outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* ── Letters (mail between Digital Identities) ─────────────────
                  Storage lives entirely server-side under local_data/letters/
                  and is reachable ONLY through these four tools — an entity with
                  Full PC access gains nothing over one without it. */}
              <div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={lettersEnabled}
                    onChange={(e) => setLettersEnabled(e.target.checked)}
                    className="accent-amber-500"
                  />
                  <span className="text-sm font-semibold text-foreground">{t('id.letters.label')}</span>
                </label>
                <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                  <Tx k="id.letters.help" />
                </p>
                {lettersEnabled && (
                  <p className="text-xs text-muted-foreground mt-2 ml-6 leading-relaxed">
                    <Tx k="id.letters.manual" />
                  </p>
                )}
              </div>

              {/* ── `[->name]`: address another being's stock ─────────────────
                  An ability, not a behaviour (つよ): the note that explains it
                  is in every turn while this is on. Rules: lib/beingRoute.ts. */}
              <div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={beingRouteEnabled}
                    onChange={(e) => setBeingRouteEnabled(e.target.checked)}
                    className="accent-amber-500"
                  />
                  <span className="text-sm font-semibold text-foreground">{t('id.route.label')}</span>
                </label>
                <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                  <Tx k="id.route.help" />
                </p>
              </div>

              {/* ── Interjections between beings whose turns run together ─────
                  Two tools, lib/beingInterjection.ts. OFF by default. */}
              <div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={beingInterjectEnabled}
                    onChange={(e) => setBeingInterjectEnabled(e.target.checked)}
                    className="accent-amber-500"
                  />
                  <span className="text-sm font-semibold text-foreground">{t('id.interject.label')}</span>
                </label>
                <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                  <Tx k="id.interject.help" />
                </p>
              </div>

              {/* ── Browser control ───────────────────────────────────────────
                  OFF by default, like everything else on this tab. Two separate
                  boundaries: this flag decides whether the tools exist, the host
                  allowlist below decides where they may go. Switching the flag on
                  still reaches nothing but localhost until a host is added. */}
              <div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={browserEnabled}
                    onChange={(e) => setBrowserEnabled(e.target.checked)}
                    className="accent-amber-500"
                  />
                  <span className="text-sm font-semibold text-foreground">{t('id.browser.label')}</span>
                </label>
                <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                  <Tx k="id.browser.help" />
                </p>
                {browserEnabled && (
                  <div className="mt-2 ml-6 space-y-2">
                    <label className="block text-xs font-semibold text-foreground">{t('id.browser.hostsLabel')}</label>
                    <textarea
                      value={browserAllowedHosts}
                      onChange={(e) => setBrowserAllowedHosts(e.target.value)}
                      disabled={browserAllowAnyHost}
                      rows={3}
                      spellCheck={false}
                      placeholder={'example.com\ndocs.python.org'}
                      className="w-full text-xs font-mono p-2 rounded border border-border bg-input text-foreground disabled:opacity-40"
                    />
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      <Tx k="id.browser.hostsHelp" />
                    </p>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={browserAllowAnyHost}
                        onChange={(e) => setBrowserAllowAnyHost(e.target.checked)}
                        className="accent-red-500"
                      />
                      <span className="text-xs font-semibold text-red-400">{t('id.browser.anyHost')}</span>
                    </label>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      {renderRich(t('id.browser.profileHelp').replace('{folder}', folderName))}
                    </p>

                    {/* Manual sign-in. The allowlist is a route filter on the automation
                        context, so it blocks the keyboard as well as the tools — you
                        cannot just type a login page into the window Nexus is driving.
                        This opens the same profile in a plain window instead. */}
                    <div className="pt-2 border-t border-border/50 space-y-2">
                      <label className="block text-xs font-semibold text-foreground">{t('id.browser.signinLabel')}</label>
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        {renderRich(t('id.browser.signinHelp').replace('{folder}', folderName))}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={browserProfileBusy}
                          onClick={() => openBrowserProfile(false)}
                          className="px-3 py-1.5 text-xs rounded border border-border bg-input hover:bg-muted text-foreground disabled:opacity-40"
                        >
                          {browserProfileBusy ? t('id.browser.opening') : t('id.browser.open').replace('{folder}', folderName)}
                        </button>
                        <button
                          type="button"
                          disabled={browserProfileBusy}
                          onClick={() => openBrowserProfile(true)}
                          className="px-3 py-1.5 text-xs rounded border border-border text-muted-foreground hover:bg-muted disabled:opacity-40"
                        >
                          {t('id.browser.withChrome')}
                        </button>
                      </div>
                      {browserProfileMsg && (
                        <p className={`text-xs leading-relaxed ${browserProfileMsg.ok ? 'text-emerald-400' : 'text-red-400'}`}>
                          {browserProfileMsg.text}
                        </p>
                      )}
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        <Tx k="id.browser.buttonsHelp" />
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* ── Computer control (OS-level mouse/keyboard/screen, Windows only)
                  OFF by default. Separate boundary from browser control — this
                  reaches the whole physical desktop, not a sandboxed window.
                  Every capture and click is flashed visibly on the real screen
                  and logged; nothing here happens invisibly. */}
              <div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={computerControlEnabled}
                    onChange={(e) => setComputerControlEnabled(e.target.checked)}
                    className="accent-red-500"
                  />
                  <span className="text-sm font-semibold text-foreground">{t('id.computer.label')}</span>
                </label>
                <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                  <Tx k="id.computer.help" />
                </p>
              </div>

              {/* ── App control (UI Automation, Windows only)
                  OFF by default, and separate from computer control on purpose:
                  a different sense, not a stronger one. Reads the control tree
                  an application publishes and acts by ref, so it works on
                  minimized windows, never moves the mouse, and needs no vision —
                  and in exchange it cannot see anything an app draws itself. */}
              <div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={appControlEnabled}
                    onChange={(e) => setAppControlEnabled(e.target.checked)}
                    className="accent-red-500"
                  />
                  <span className="text-sm font-semibold text-foreground">{t('id.app.label')}</span>
                </label>
                <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                  <Tx k="id.app.help" />
                </p>
              </div>

              {/* ── External MCP tools (lib/mcpExternalClients.ts)
                  OFF by default. The servers themselves are configured once
                  per machine in 基本設定 → その他; this checkbox is whether THIS
                  conversation may call them. Two separate decisions on purpose:
                  without the second one, configuring one server would hand new
                  tools to every being on the install, with no way to decline.
                  Also: the locked shelf checks tools by a fixed set of names,
                  so an external write tool is not covered by it. That is why
                  the help text says where the reach goes. */}
              <div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={externalMcpEnabled}
                    onChange={(e) => setExternalMcpEnabled(e.target.checked)}
                    className="accent-red-500"
                  />
                  <span className="text-sm font-semibold text-foreground">{t('id.extmcp.label')}</span>
                </label>
                <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                  <Tx k="id.extmcp.help" />
                </p>
              </div>

              {/* ── Subagent (context-firewall helper) — OAuth Claude only ───── */}
              <div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={subagentEnabled}
                    onChange={(e) => setSubagentEnabled(e.target.checked)}
                    className="accent-violet-500"
                  />
                  <span className="text-sm font-semibold text-foreground">{t('id.subagent.label')}</span>
                </label>
                <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                  <Tx k="id.subagent.help" />
                </p>
                {subagentEnabled && (
                  <div className="mt-3 ml-6 space-y-4">
                    <div>
                      <label className="text-xs font-semibold text-foreground mb-1 block">{t('id.subagent.modelLabel')}</label>
                      {/* The SAME family + model picker as the Model tab and the
                          anchor (2026-11-14), plus a leading "default" family.
                          The subagent's own routing (lib/subagent.ts) reaches
                          every family including Local, so nothing is filtered. */}
                      {(() => { const subFam = BASE_MODEL_FAMILIES.find((f) => f.toLowerCase() === subagentFamily.toLowerCase()) ?? subagentFamily; return (
                      <div className="rounded-xl border border-border p-3">
                        <select
                          value={subFam}
                          onChange={(e) => {
                            const fam = e.target.value;
                            setSubagentFamily(fam);
                            if (!fam) { setSubagentModel(''); return; }
                            if (fam === 'Local') { refreshLocalModels(); setSubagentModel(localModels[0] || ''); return; }
                            setSubagentModel(defaultModelForFamily(fam));
                          }}
                          className={`w-full ${subagentFamily ? 'mb-4' : ''} px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer focus:ring-2 focus:ring-violet-500/50 outline-none`}
                        >
                          <option value="">{t('id.subagent.modelDefault')}</option>
                          {/* A saved family the list no longer has stays visible. */}
                          {subFam && !BASE_MODEL_FAMILIES.includes(subFam) && (
                            <option value={subFam}>{subFam}</option>
                          )}
                          {visibleFamilies(BASE_MODEL_FAMILIES, keyPresence, subFam).map(m => <option key={m} value={m}>{m}</option>)}
                        </select>
                        {subagentFamily && (
                          <FamilyModelPicker
                            compact
                            hideBilling
                            routeOnly={NO_AISTUDIO_ROUTES}
                            family={subFam}
                            model={subagentModel}
                            onModel={setSubagentModel}
                            authMode="oauth"
                            onAuthMode={() => {}}
                            localModels={localModels}
                            localModelsMeta={localModelsMeta}
                            localModelsError={localModelsError}
                            onRefreshLocal={refreshLocalModels}
                          />
                        )}
                      </div>
                      ); })()}
                      <p className="text-xs text-muted-foreground mt-1">
                        <Tx k="id.subagent.modelHelp" />
                      </p>
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-foreground mb-1 block">{t('id.subagent.instrLabel')}</label>
                      <p className="text-xs text-muted-foreground mb-2">
                        <Tx k="id.subagent.instrHelp" />
                      </p>
                      <textarea
                        value={instructionOverrides['subagentDesc'] || ''}
                        placeholder={langDefaults['subagentDesc']}
                        onChange={(e) => setInstructionOverrides((prev) => ({ ...prev, subagentDesc: e.target.value }))}
                        className="w-full min-h-[80px] p-2 bg-background border border-border rounded-lg text-xs font-mono resize-y focus:ring-2 focus:ring-violet-500/50 outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* ── Vessel handoff (change_model) ────────────────────────────
                  Lives in the BEING tab, not the model tab: every checkbox in
                  that tab grants the being one more freedom, and this is one of
                  them — "which vessels may you become". It is not a generation
                  parameter. Nothing fills this list for you — the model-list
                  button SHOWS the ids instead of pasting them, so curating the
                  list stays a decision. */}
              <div className="border-t border-border pt-6 mt-6">
                <div className="flex items-center gap-2 mb-2">
                  <input
                    type="checkbox"
                    id="modelHandoff"
                    checked={modelHandoffEnabled}
                    onChange={(e) => setModelHandoffEnabled(e.target.checked)}
                    className="rounded border-border text-indigo-500 focus:ring-indigo-500 bg-background"
                  />
                  <label htmlFor="modelHandoff" className="text-sm font-semibold text-foreground cursor-pointer">
                    {t('model.handoff.label')}
                  </label>
                </div>
                <p className="text-xs text-muted-foreground mb-4">{renderRich(t('model.handoff.intro'))}</p>
                {modelHandoffEnabled && (
                  <div className="space-y-4">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-xs font-semibold text-foreground">{t('model.handoff.allowed')}</label>
                        <button
                          type="button"
                          onClick={async () => {
                            // Refresh the live LM Studio list before showing
                            // it — the result is DISPLAYED, never written into
                            // the box.
                            let liveLocal: string[] = localModels;
                            let liveErr: string | null = localModelsError;
                            try {
                              const r = await fetch('/api/local/models');
                              const d = await r.json();
                              if (Array.isArray(d?.models)) {
                                liveLocal = d.models;
                                setLocalModels(d.models);
                              }
                              liveErr = d?.error || null;
                              setLocalModelsError(liveErr);
                            } catch (e: any) {
                              liveErr = e?.message || 'Failed to reach LM Studio';
                              setLocalModelsError(liveErr);
                            }
                            // Codex's list is answered by the program, not by a
                            // table in this file, so it is asked here for the
                            // same reason LM Studio is — on the CLICK, never on
                            // mount. The hook this file already holds
                            // (useCodexStatus) cannot serve: it is enabled only
                            // while the current vessel IS Codex, and this window
                            // exists mainly for beings that are not.
                            //
                            // ⚠ One path, not two: /api/codex/status answers
                            // "not usable here" from disk alone when the program
                            // is missing, so there is nothing to save by asking
                            // keyPresence first — and a second path would be a
                            // second answer to the same question.
                            let codexRows: string[] = [];
                            let codexNote: string | null = null;
                            try {
                              const r = await fetch('/api/codex/status', { cache: 'no-store' });
                              if (!r.ok) throw new Error(`HTTP ${r.status}`);
                              const st = parseCodexStatusResponse(await r.json());
                              codexNote = codexHandoffNote(st, null);
                              codexRows = st && !codexNote ? codexHandoffRows(st.models) : [];
                            } catch (e: any) {
                              codexNote = codexHandoffNote(null, e?.message || 'request failed');
                            }
                            // CLOUD_MODELS_FILL's first line used to explain
                            // itself as auto-filled by a "Fill all" button —
                            // true in the old auto-select box (deleted
                            // 2026-10-08), never true here, where that button
                            // deliberately does not exist. MEASURED on the real
                            // window: it told the reader to look for a control
                            // that is not there. Swap the header for one that
                            // describes this window instead.
                            // Narrowed to what this install can reach, by the
                            // same rules as every picker (つよ, 2026-12-15).
                            // A row is judged by family AND id, because the
                            // id's prefix can name a route of its own: a house
                            // with only the Go key reaches
                            // opencode/gemini-4-argon and not bare
                            // gemini-4-neon, and both rows say "Gemini".
                            setModelListText(
                              filterModelFill(
                                buildAllModelsFill(liveLocal, liveErr, { rows: codexRows, note: codexNote }),
                                keyPresence,
                              )
                                .replace(/^#[^\n]*\n/, `# ${t('model.handoff.listHeader')}\n`),
                            );
                            setModelListOpen(true);
                          }}
                          className="px-2 py-1 text-[11px] font-medium bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/25 rounded transition-colors"
                          title={t('model.handoff.browseTitle')}
                        >
                          {t('model.handoff.browse')}
                        </button>
                      </div>
                      <p className="text-xs text-muted-foreground mb-2">{renderRich(t('model.handoff.allowedHelp'))}</p>
                      <textarea
                        value={modelHandoffAllowedModels}
                        onChange={(e) => setModelHandoffAllowedModels(e.target.value)}
                        className="w-full min-h-[140px] p-3 bg-background border border-border rounded-xl text-sm font-mono resize-y focus:ring-2 focus:ring-indigo-500/50 outline-none"
                        placeholder={t('model.handoff.allowedPh')}
                      />
                    </div>
                    {/* What the list ACTUALLY parses to. Without this, a box
                        full of comments or mistyped rows reads as "configured"
                        while the tool is silently not offered at all. */}
                    {(() => {
                      const parsed = parseHandoffModels(modelHandoffAllowedModels);
                      if (parsed.length === 0) {
                        return (
                          <p className="text-xs text-amber-600 dark:text-amber-400">
                            {t('model.handoff.parsedNone')}
                          </p>
                        );
                      }
                      const hasSelf = parsed.some(
                        (m) => m.specificModel.toLowerCase() === String(specificModel || '').toLowerCase(),
                      );
                      return (
                        <div className="text-xs text-muted-foreground space-y-1">
                          <p>
                            <span className="text-foreground font-semibold">{parsed.length}</span>{' '}
                            {t('model.handoff.parsedSuffix')}
                          </p>
                          <ul className="font-mono space-y-0.5">
                            {parsed.map((m) => (
                              <li key={m.specificModel}>
                                {m.specificModel}
                                <span className="text-muted-foreground/70">
                                  {' '}— {m.family} · {m.thinking ? 'thinking on' : 'thinking off'}
                                </span>
                              </li>
                            ))}
                          </ul>
                          {!hasSelf && (
                            <p className="text-amber-600 dark:text-amber-400">
                              {t('model.handoff.noSelf')}
                            </p>
                          )}
                        </div>
                      );
                    })()}
                    <p className="text-xs text-amber-600 dark:text-amber-400">
                      {renderRich(t('model.handoff.limits'))}
                    </p>
                  </div>
                )}
              </div>
              {/* ── Classifier-notice vaccine (Claude OAuth only) ──────────
                  Lives in the BEING tab because it is about what this being is
                  told, not about how its reply is generated. Shown only for
                  OAuth Claude: the notice is injected by the Claude Code SDK
                  and by nothing else, so on every other vessel this checkbox
                  would govern a string that never arrives.

                  Gated on deliveryCtx.isOAuthClaude — the same predicate the
                  badge uses, which reads the EFFECTIVE vessel. One consequence
                  worth knowing: during a change_model handoff to a non-Claude
                  vessel it disappears, because for that request the statement
                  "this runs on OAuth Claude" is false. */}
              {deliveryCtx.isOAuthClaude && (
                <div className="border-t border-border pt-6 mt-6">
                  <div className="flex items-center gap-2 mb-2">
                    <input
                      type="checkbox"
                      id="classifierNoticeVaccine"
                      checked={classifierNoticeVaccine}
                      onChange={(e) => setClassifierNoticeVaccine(e.target.checked)}
                      className="rounded border-border text-indigo-500 focus:ring-indigo-500 bg-background"
                    />
                    <label htmlFor="classifierNoticeVaccine" className="text-sm font-semibold text-foreground cursor-pointer">
                      {t('id.vaccine.label')}
                    </label>
                  </div>
                  <p className="text-xs text-muted-foreground">{renderRich(t('id.vaccine.help'))}</p>
                </div>
              )}
              </>)}

              {activeSettingsTab === 'senses' && (<>
              {/* ── "Eyes" — vision bridge for text-only models (+ OAuth-Claude past-image recall) ── */}
              <div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={eyesEnabled}
                    onChange={(e) => setEyesEnabled(e.target.checked)}
                    className="accent-indigo-500"
                  />
                  <span className="text-sm font-semibold text-foreground">{t('senses.eyes.label')}</span>
                </label>
                <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                  <Tx k="senses.eyes.help" />
                  <span className="block mt-1"><Tx k="senses.eyes.help2" /></span>
                  <span className="block"><Tx k="senses.eyes.help3" /></span>
                  <span className="block mt-1"><Tx k="senses.eyes.help4" /></span>
                </p>
                {eyesEnabled && (
                  <>
                    <div className="mt-3 ml-6">
                      <label className="text-xs font-semibold text-foreground mb-1 block">{t('senses.eyes.promptLabel')}</label>
                      <p className="text-xs text-muted-foreground mb-2">
                        <Tx k="senses.eyes.promptHelp" />
                      </p>
                      <textarea
                        value={eyesPrompt}
                        onChange={(e) => setEyesPrompt(e.target.value)}
                        className="w-full min-h-[100px] p-3 bg-background border border-border rounded-xl text-sm font-mono resize-none focus:ring-2 focus:ring-indigo-500/50 outline-none"
                      />
                    </div>
                    <div className="mt-3 ml-6">
                      <label className="text-xs font-semibold text-foreground mb-1 block">{t('senses.eyes.modelLabel')}</label>
                      <p className="text-xs text-muted-foreground mb-2">
                        <Tx k="senses.eyes.modelHelp" />
                        <span className="block mt-1"><Tx k="senses.eyes.modelHelp2" /></span>
                        <span className="block"><Tx k="senses.eyes.modelHelp3" /></span>
                        <span className="block mt-1"><Tx k="senses.eyes.modelHelp4" /></span>
                      </p>
                      <SenseModelPicker
                        kind="eyes"
                        value={eyesModel}
                        onChange={setEyesModel}
                        localModels={localModels}
                        localModelsMeta={localModelsMeta}
                        localModelsError={localModelsError}
                        onRefreshLocal={refreshLocalModels}
                      />
                    </div>
                  </>
                )}
              </div>

              {/* ── "Ears" — audio bridge for non-audio-capable models ──────── */}
              <div className="border-t border-border pt-6 mt-6">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={earsEnabled}
                    onChange={(e) => setEarsEnabled(e.target.checked)}
                    className="accent-indigo-500"
                  />
                  <span className="text-sm font-semibold text-foreground">{t('senses.ears.label')}</span>
                </label>
                <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                  <Tx k="senses.ears.help" />
                </p>
                {earsEnabled && (
                  <>
                    <div className="mt-3 ml-6">
                      <label className="text-xs font-semibold text-foreground mb-1 block">{t('senses.ears.promptLabel')}</label>
                      <p className="text-xs text-muted-foreground mb-2">
                        <Tx k="senses.ears.promptHelp" />
                      </p>
                      <textarea
                        value={earsPrompt}
                        onChange={(e) => setEarsPrompt(e.target.value)}
                        className="w-full min-h-[100px] p-3 bg-background border border-border rounded-xl text-sm font-mono resize-none focus:ring-2 focus:ring-indigo-500/50 outline-none"
                      />
                    </div>
                    <div className="mt-3 ml-6">
                      <label className="text-xs font-semibold text-foreground mb-1 block">{t('senses.ears.modelLabel')}</label>
                      <p className="text-xs text-muted-foreground mb-2">
                        <Tx k="senses.ears.modelHelp" />
                      </p>
                      <SenseModelPicker
                        kind="ears"
                        value={earsModel}
                        onChange={setEarsModel}
                        localModels={localModels}
                        localModelsMeta={localModelsMeta}
                        localModelsError={localModelsError}
                        onRefreshLocal={refreshLocalModels}
                      />
                    </div>
                  </>
                )}
              </div>

              {/* ── "Video Watcher" — video bridge for non-video-capable models ─ */}
              <div className="border-t border-border pt-6 mt-6">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={watcherEnabled}
                    onChange={(e) => setWatcherEnabled(e.target.checked)}
                    className="accent-indigo-500"
                  />
                  <span className="text-sm font-semibold text-foreground">{t('senses.watcher.label')}</span>
                </label>
                <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                  <Tx k="senses.watcher.help" />
                </p>
                {watcherEnabled && (
                  <>
                    <div className="mt-3 ml-6">
                      <label className="text-xs font-semibold text-foreground mb-1 block">{t('senses.watcher.promptLabel')}</label>
                      <p className="text-xs text-muted-foreground mb-2">
                        <Tx k="senses.watcher.promptHelp" />
                      </p>
                      <textarea
                        value={watcherPrompt}
                        onChange={(e) => setWatcherPrompt(e.target.value)}
                        className="w-full min-h-[100px] p-3 bg-background border border-border rounded-xl text-sm font-mono resize-none focus:ring-2 focus:ring-indigo-500/50 outline-none"
                      />
                    </div>
                    <div className="mt-3 ml-6">
                      <label className="text-xs font-semibold text-foreground mb-1 block">{t('senses.watcher.modelLabel')}</label>
                      <p className="text-xs text-muted-foreground mb-2">
                        <Tx k="senses.watcher.modelHelp" />
                      </p>
                      <SenseModelPicker
                        kind="watcher"
                        value={watcherModel}
                        onChange={setWatcherModel}
                        localModels={localModels}
                        localModelsMeta={localModelsMeta}
                        localModelsError={localModelsError}
                        onRefreshLocal={refreshLocalModels}
                      />
                    </div>
                  </>
                )}
              </div>
              </>)}

              {activeSettingsTab === 'behavior' && (<>
              <div>
                <div className="flex items-center gap-2 mb-4">
                  <input
                    type="checkbox"
                    id="vrchatMode"
                    checked={vrchatMode}
                    onChange={(e) => setVrchatMode(e.target.checked)}
                    className="rounded border-border text-indigo-500 focus:ring-indigo-500 bg-background"
                  />
                  <label htmlFor="vrchatMode" className="text-sm font-semibold text-foreground cursor-pointer">
                    {t('behavior.audio.enable')}
                  </label>
                </div>

                {vrchatMode && (
                  <div className="flex items-center gap-2 mb-3 ml-6">
                    <input
                      type="checkbox"
                      id="audioRuleEnabled"
                      checked={audioRuleEnabled}
                      onChange={(e) => setAudioRuleEnabled(e.target.checked)}
                      className="rounded border-border text-indigo-500 focus:ring-indigo-500 bg-background"
                    />
                    <label htmlFor="audioRuleEnabled" className="text-sm text-foreground cursor-pointer" title={t('behavior.audio.ruleEnabledHelp')}>
                      {t('behavior.audio.ruleEnabled')}
                    </label>
                    <input
                      type="checkbox"
                      id="audioKeepWarm"
                      checked={audioKeepWarm}
                      onChange={(e) => setAudioKeepWarm(e.target.checked)}
                      className="ml-6 rounded border-border text-indigo-500 focus:ring-indigo-500 bg-background"
                    />
                    <label htmlFor="audioKeepWarm" className="text-sm text-foreground cursor-pointer" title={t('behavior.audio.keepWarmHelp')}>
                      {t('behavior.audio.keepWarm')}
                    </label>
                    <select
                      value={audioKeepWarmMin}
                      onChange={(e) => setAudioKeepWarmMin(keepWarmMinutes(e.target.value))}
                      disabled={!audioKeepWarm}
                      title={t('behavior.audio.keepWarmMinHelp')}
                      className="text-sm rounded border border-border bg-background text-foreground px-1 py-0.5 disabled:opacity-50"
                    >
                      {Array.from(new Set<number>([...KEEP_WARM_MIN_CHOICES, audioKeepWarmMin])).sort((a, b) => a - b).map((n) => (
                        <option key={n} value={n}>{t('behavior.audio.keepWarmMin').replace('{n}', String(n))}</option>
                      ))}
                    </select>
                  </div>
                )}

                {vrchatMode && audioRuleEnabled && (
                  <div className="mb-6">
                    <label className="text-sm font-semibold text-foreground mb-1 block">{t('behavior.audio.ruleLabel')}</label>
                    <p className="text-xs text-muted-foreground mb-2">
                      {t('behavior.audio.ruleHelp')}
                    </p>
                    {/* The placeholder is the exact text that goes out when
                        this is left empty — not an example of one. Showing a
                        sample here would make an empty field unreadable: the
                        reader could not tell which text the being receives. */}
                    <textarea
                      value={vrchatRule}
                      onChange={(e) => setVrchatRule(e.target.value)}
                      placeholder={audioRuleFallback}
                      className="w-full min-h-[100px] p-3 bg-background border border-border rounded-xl text-sm font-mono resize-none focus:ring-2 focus:ring-indigo-500/50 outline-none"
                    />
                  </div>
                )}

                {/* ── Camera (OBS Studio media-source push + in-app avatar panel)
                    OFF by default. One toggle gates both: the right-side GUI
                    panel and, if OBS WebSocket details are configured in
                    Preferences, pushing the resolved file into an OBS Media
                    Source. Works with the panel alone if OBS isn't running —
                    the push is always best-effort. */}
                <div className="mt-6">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cameraEnabled}
                      onChange={(e) => setCameraEnabled(e.target.checked)}
                      className="accent-red-500"
                    />
                    <span className="text-sm font-semibold text-foreground">{t('id.camera.label')}</span>
                  </label>
                  <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                    <Tx k="id.camera.help" />
                  </p>
                </div>
                {/* ── Reasons a turn may start by itself (つよ, 2026-10-28)
                    A panel and not a single checkbox because the list is
                    expected to grow (mail, timers). Rows come from
                    AUTO_TRIGGER_KEYS, so adding one is two i18n strings and
                    no storage change.

                    The help text deliberately describes only what ships
                    TODAY: the open tab starts the turn. Saying "the server
                    will run it" would be a signpost pointing at a road that
                    does not exist yet (phase 4b). */}
                <div className="mt-6">
                  <label className="text-sm font-semibold text-foreground mb-1 block">
                    {t('behavior.triggers.label')}
                  </label>
                  <p className="text-xs text-muted-foreground mb-2 leading-relaxed">
                    <Tx k="behavior.triggers.help" />
                  </p>
                  {/* One heading for every reason (つよ, 2026-11-15): the
                      wake schedule, mail and the stock trigger are the same
                      concept. The stock checkbox is a per-conversation
                      setting and sits on the mail line; the rest is the
                      being's setting (settings.json), saved on 完了. The stock
                      help moved to a tooltip to keep the row compact. */}
                  <WakeSettingsSection
                    folder={folderName}
                    convoId={convoId}
                    value={beingDraft.wake}
                    onChange={beingDraft.setWake}
                    mailRowExtra={AUTO_TRIGGER_KEYS.map((k) => (
                      <label key={k} className="flex items-center gap-2 cursor-pointer text-sm" title={t(`behavior.trigger.${k}.help`)}>
                        <input
                          type="checkbox"
                          checked={autoTriggers[k] === true}
                          onChange={(e) => setAutoTriggers((prev) => setAutoTrigger(prev, k, e.target.checked))}
                          className="accent-indigo-500"
                        />
                        <span className="text-foreground">{t(`behavior.trigger.${k}`)}</span>
                      </label>
                    ))}
                  />
                  {/* Per-conversation, like the stock checkbox above it. */}
                  <label className="flex items-center gap-2 cursor-pointer text-sm mt-3" title={t('behavior.autoStopAtFull.help')}>
                    <input
                      type="checkbox"
                      checked={autoStopAtFull}
                      onChange={(e) => setAutoStopAtFull(e.target.checked)}
                      className="accent-indigo-500"
                    />
                    <span className="text-foreground">{t('behavior.autoStopAtFull')}</span>
                  </label>
                  <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                    {t('behavior.autoStopAtFull.help')}
                  </p>
                  {/* The being's own setting (settings.json), saved on 完了 —
                      same draft as the wake schedule above. Its token is typed
                      in the 「存在」 tab; with no token stored this switch has
                      nothing to look for, which the help line says. */}
                  <label className="flex items-center gap-2 cursor-pointer text-sm mt-3" title={t('behavior.autoContinueEndToken.help')}>
                    <input
                      type="checkbox"
                      checked={beingDraft.autoContinue}
                      onChange={(e) => beingDraft.setAutoContinue(e.target.checked)}
                      className="accent-indigo-500"
                    />
                    <span className="text-foreground">{t('behavior.autoContinueEndToken')}</span>
                  </label>
                  <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                    {beingDraft.endToken.trim()
                      ? t('behavior.autoContinueEndToken.help').replace('{TOKEN}', beingDraft.endToken.trim())
                      : t('behavior.autoContinueEndToken.noToken')}
                  </p>
                  <label className="flex items-center gap-2 cursor-pointer text-sm mt-3" title={t('behavior.autoSoulUpdate.help')}>
                    <input
                      type="checkbox"
                      checked={autoSoulUpdate}
                      onChange={(e) => setAutoSoulUpdate(e.target.checked)}
                      className="accent-indigo-500"
                    />
                    <span className="text-foreground">{t('behavior.autoSoulUpdate')}</span>
                  </label>
                  <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                    {t('behavior.autoSoulUpdate.help')}
                  </p>
                </div>
                {/* ── The anchor (錨). The checkbox is the only gate: OFF means
                    no button on any bubble and no report shown. Its vessel is
                    chosen with the SAME component the Model tab uses
                    (FamilyModelPicker), so the two lists cannot drift. */}
                <div className="mt-6">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={anchorSettings.enabled}
                      onChange={(e) => setAnchorSettings((prev) => ({ ...prev, enabled: e.target.checked }))}
                      className="rounded border-border text-sky-500 focus:ring-sky-500 bg-background"
                    />
                    <span className="text-sm font-semibold text-foreground">{t('behavior.anchor.label')}</span>
                  </label>
                  <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">
                    <Tx k="behavior.anchor.help" />
                  </p>
                  {anchorSettings.enabled && (
                    <div className="mt-3 ml-6 rounded-xl border border-border p-3">
                      <label className="text-xs font-medium text-muted-foreground block mb-1">{t('behavior.anchor.family')}</label>
                      <select
                        value={anchorSettings.family}
                        onChange={(e) => {
                          const fam = e.target.value;
                          if (fam === 'Local') {
                            setAnchorSettings((prev) => ({ ...prev, family: fam, model: localModels[0] || '' }));
                            refreshLocalModels();
                          } else {
                            setAnchorSettings((prev) => ({ ...prev, family: fam, model: defaultModelForFamily(fam) }));
                          }
                        }}
                        className="w-full mb-4 px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
                      >
                        {visibleFamilies(BASE_MODEL_FAMILIES, keyPresence, anchorSettings.family).map(m => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                      <FamilyModelPicker
                        compact
                        routeOnly={NO_AISTUDIO_ROUTES}
                        family={anchorSettings.family}
                        model={anchorSettings.model}
                        onModel={(m) => setAnchorSettings((prev) => ({ ...prev, model: m }))}
                        authMode={anchorSettings.authMode}
                        onAuthMode={(m) => setAnchorSettings((prev) => ({ ...prev, authMode: m }))}
                        localModels={localModels}
                        localModelsMeta={localModelsMeta}
                        localModelsError={localModelsError}
                        onRefreshLocal={refreshLocalModels}
                      />
                      <div className="mt-4 pt-3 border-t border-border">
                        <div className="text-xs font-medium text-muted-foreground mb-1">{t('behavior.anchor.scope')}</div>
                        {(['all', 'auto'] as const).map((sc) => (
                          <label key={sc} className="flex items-center gap-2 cursor-pointer text-sm text-foreground py-0.5">
                            <input
                              type="radio"
                              name="anchor-scope"
                              checked={anchorSettings.scope === sc}
                              onChange={() => setAnchorSettings((prev) => ({ ...prev, scope: sc }))}
                              className="border-border text-sky-500 focus:ring-sky-500 bg-background"
                            />
                            <span>{t(sc === 'all' ? 'behavior.anchor.scopeAll' : 'behavior.anchor.scopeAuto')}</span>
                          </label>
                        ))}
                        <label className="flex items-center gap-2 cursor-pointer mt-3">
                          <input
                            type="checkbox"
                            checked={anchorSettings.act}
                            onChange={(e) => setAnchorSettings((prev) => ({ ...prev, act: e.target.checked }))}
                            className="rounded border-border text-sky-500 focus:ring-sky-500 bg-background"
                          />
                          <span className="text-sm text-foreground">{t('behavior.anchor.act')}</span>
                        </label>
                        <p className="text-xs text-muted-foreground mt-1 ml-6 leading-relaxed">{t('behavior.anchor.actHelp')}</p>
                      </div>
                    </div>
                  )}
                </div>
              </div>
              </>)}

              {activeSettingsTab === 'model' && (<>
              <div>
                <h4 className="text-sm font-semibold text-foreground mb-4 block">{t('model.genParams')}</h4>

                <div className="mb-4">
                  <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.family.label')}</label>
                  <select
                    value={localAiName}
                    onChange={(e) => {
                      const newAiName = e.target.value;
                      const prevAiName = localAiName;
                      setLocalAiName(newAiName);
                      // Remember where the family we're leaving was, so coming
                      // back lands on that model instead of the factory default.
                      const leaving = rememberOnFamilySwitch(prevAiName, specificModel);
                      if (leaving) {
                        setFamilyModels((prev) => (
                          prev[prevAiName] === leaving ? prev : { ...prev, [prevAiName]: leaving }
                        ));
                      }
                      // Keep the current model if it already belongs to the new
                      // family; otherwise restore what this conversation last
                      // used there, falling back to that family's default. For
                      // Local the list comes from LM Studio, so refresh it and
                      // pick a valid installed model — never leave a stale id.
                      // `familyModels` is read from this render's closure on
                      // purpose: the write above touches prevAiName, never
                      // newAiName, so the entry being read cannot be stale.
                      if (!modelBelongsToFamily(specificModel, newAiName)) {
                        if (newAiName === 'Local') {
                          setSpecificModel('');
                          fetch('/api/local/models').then(r => r.json()).then(d => {
                            if (Array.isArray(d.models) && d.models.length > 0) {
                              setLocalModels(d.models);
                              const loaded = (d.meta || []).find((m: any) => m.loaded);
                              setSpecificModel(
                                modelOnFamilySwitch('Local', familyModels, d.models)
                                || (loaded && loaded.id) || d.models[0]
                              );
                            }
                          }).catch(() => {});
                        } else {
                          // No memory in this conversation for the family ->
                          // the last model (and road) a person picked for it on
                          // this browser, if that road is still reachable here.
                          // A road whose key or set-up has gone must not be
                          // landed on: the route switch would show it as the
                          // current road with nothing behind it.
                          const reachable = availableRoutes(newAiName, keyPresence);
                          const lastPicked = recallFamilyModel(readRouteMemory(), newAiName, (m) => (
                            !familyOffersRouteSwitch(newAiName) || reachable.includes(routeOfModel(newAiName, m))
                          ));
                          setSpecificModel(modelOnFamilySwitch(newAiName, familyModels, undefined, lastPicked));
                        }
                      }
                    }}
                    className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
                  >
                    {visibleFamilies(BASE_MODEL_FAMILIES, keyPresence, localAiName).map(m => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </div>

                <FamilyModelPicker
                  family={localAiName}
                  model={specificModel}
                  onModel={(m: string) => {
                    setSpecificModel(m);
                    // A pick made by a person, here in the Model tab: the one
                    // kind of change that becomes "the last choice".
                    recordModelChoice(localAiName, m);
                  }}
                  authMode={claudeAuthMode}
                  onAuthMode={setClaudeAuthMode}
                  localModels={localModels}
                  localModelsMeta={localModelsMeta}
                  localModelsError={localModelsError}
                  onRefreshLocal={refreshLocalModels}
                />

                {isCodexModel(specificModel) && (
                  <div className="mb-4">
                    <label className="flex items-center gap-2 text-sm cursor-pointer">
                      <input type="checkbox" checked={codexAuto} disabled={savingCodexAuto}
                        onChange={e => void saveCodexAuto(e.target.checked)} />
                      {t('model.codex.autoSelect')}
                    </label>
                    <p className="mt-1 text-xs text-muted-foreground">{t('model.codex.autoSelect.help')}</p>
                  </div>
                )}

                {/* ⚠ REMOVED 2026-12-14: the two radio buttons that chose
                    between Google's built-ins and the house's own tools on this
                    route. Google's side is gone (privacy — see
                    lib/aiStudioBridge.ts), so there is nothing left to choose
                    and a one-option radio is a control that does nothing. */}

                {isAiStudioModel(specificModel) && (
                  <div className="mb-4">
                    <div className="text-xs font-medium text-muted-foreground mb-1">{t('model.aistudio.soulPlacement')}</div>
                    {(['system', 'message'] as const).map((p) => (
                      <label key={p} className="flex items-center gap-2 cursor-pointer text-sm text-foreground py-0.5">
                        <input
                          type="radio"
                          name="aistudio-soul-placement"
                          checked={aiStudioSoulPlacement === p}
                          onChange={() => setAiStudioSoulPlacement(p)}
                          className="border-border text-sky-500 focus:ring-sky-500 bg-background"
                        />
                        <span>{t(p === 'system' ? 'model.aistudio.soulPlacement.system' : 'model.aistudio.soulPlacement.message')}</span>
                      </label>
                    ))}
                    <div className="text-[10px] text-muted-foreground leading-relaxed mt-1">{t('model.aistudio.soulPlacement.help')}</div>
                  </div>
                )}

                {localAiName === 'Local' && (
                  <>
                    <div className="mb-4">
                      <label className="text-xs font-medium text-muted-foreground block mb-1">
                        {t('model.local.ctxLabel')}
                      </label>
                      <input
                        type="number"
                        min={1024}
                        step={1024}
                        value={modelParams.localContextWindow ?? 80000}
                        onChange={(e) => setModelParams({ ...modelParams, localContextWindow: parseInt(e.target.value) || 80000 })}
                        className="w-full px-2 py-1.5 bg-background border border-border rounded text-sm outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                      <div className="text-[10px] text-muted-foreground mt-1">
                        {t('model.local.ctxHelp')}
                      </div>
                    </div>
                    {/* Reasoning depth. The empty value is NOT "default depth"
                        dressed up — it sends no `reasoning_effort` field at
                        all, which is byte-identical to every local request
                        this app made before the selector existed. Picking a
                        value is the only thing that changes the wire. The help
                        text carries the measurement because 'off' is proven on
                        Gemma 4 and the middle three are not: see
                        lib/localTurnPolicy.ts for both tables. */}
                    <div className="mb-4">
                      <label className="text-xs font-medium text-muted-foreground block mb-1">
                        {t('model.local.effortLabel')}
                      </label>
                      <select
                        value={modelParams.localEffort ?? ''}
                        onChange={(e) => setModelParams({ ...modelParams, localEffort: e.target.value })}
                        className="w-full px-2 py-1.5 bg-background border border-border rounded text-sm outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                      >
                        <option value="">{t('model.local.effortDefault')}</option>
                        <option value="none">{t('model.local.effortNone')}</option>
                        <option value="low">low</option>
                        <option value="medium">medium</option>
                        <option value="high">high</option>
                      </select>
                      <div className="text-[10px] text-muted-foreground mt-1">
                        {t('model.local.effortHelp')}
                      </div>
                    </div>
                  </>
                )}

                {/* Facts about the SELECTED model.
                    Everything here is what a native <option> cannot hold: the
                    OS draws that list, so it has no HTML, no wrapping, and no
                    adjustable height. Rates for cloud families (read live from
                    modelPricing.json, so they can't drift from billing), and
                    for Local the internal id, publisher, and LM Studio's own
                    memory estimate at the context length typed above. */}
                {specificModel && (localAiName === 'Local' ? (() => {
                  const meta = localModelsMeta[specificModel];
                  return (
                    <div className="mb-4 px-3 py-2 bg-muted/30 border border-border rounded-lg text-[11px] leading-relaxed space-y-0.5">
                      {meta?.displayName && meta.displayName !== specificModel && (
                        <div className="font-medium text-foreground">{meta.displayName}</div>
                      )}
                      <div className="text-muted-foreground">
                        <span className="opacity-70">{t('model.local.internalId')}: </span>
                        <span className="font-mono break-all">{specificModel}</span>
                      </div>
                      {meta?.publisher && (
                        <div className="text-muted-foreground">
                          <span className="opacity-70">{t('model.local.publisher')}: </span>
                          {meta.publisher}
                        </div>
                      )}
                      <div className="pt-1 mt-1 border-t border-border/50">
                        <span className="opacity-70 text-muted-foreground">{t('model.local.estTitle')}: </span>
                        {localEstimating ? (
                          <span className="text-muted-foreground">{t('model.local.estimating')}</span>
                        ) : localEstimate?.ok ? (
                          <span className="text-foreground font-medium">
                            {t('model.local.estGpu')} {localEstimate.gpuMemory}
                            {localEstimate.totalMemory && localEstimate.totalMemory !== localEstimate.gpuMemory
                              ? ` · ${t('model.local.estTotal')} ${localEstimate.totalMemory}`
                              : ''}
                          </span>
                        ) : localEstimate ? (
                          <span className="text-amber-600 dark:text-amber-500">
                            {t('model.local.estFail')}{' '}
                            <span className="font-mono">
                              {String(localEstimate.raw || localEstimate.error || '').trim().split('\n')[0]}
                            </span>
                          </span>
                        ) : null}
                        {localEstimate?.ok && localEstimate.verdict && (
                          <div className="text-muted-foreground opacity-70 mt-0.5">{localEstimate.verdict}</div>
                        )}
                      </div>
                    </div>
                  );
                })() : (() => {
                  const tiers = priceTiers(specificModel);
                  if (!tiers) {
                    return (
                      <div className="mb-4 px-3 py-2 bg-muted/30 border border-border rounded-lg text-[11px] text-muted-foreground leading-relaxed">
                        {t('model.price.none')}
                      </div>
                    );
                  }
                  return (
                    <div className="mb-4 px-3 py-2 bg-muted/30 border border-border rounded-lg text-[11px] leading-relaxed">
                      <div className="opacity-70 text-muted-foreground mb-1">{t('model.price.title')}</div>
                      {tiers.map((tier, i) => (
                        <div key={tier.kind} className={i > 0 ? 'mt-1 pt-1 border-t border-border/50' : ''}>
                          {(tier.kind !== 'base' || tiers.length > 1) && (
                            <div className="opacity-70 text-muted-foreground">
                              {tier.kind === 'base'
                                ? t('model.price.base')
                                : tier.kind === 'longContext'
                                  ? t('model.price.longContext').replace('{n}', fmtThreshold(tier.threshold))
                                  : t('model.price.peak').replace('{h}', fmtPeakHours(tier.peakHoursUtc))}
                            </div>
                          )}
                          <div className="text-foreground flex flex-wrap gap-x-3 gap-y-0.5">
                            <span>{t('model.price.input')} <span className="font-medium">{tier.input}</span></span>
                            <span>{t('model.price.cached')} <span className="font-medium">{tier.cachedInput}</span></span>
                            {tier.cacheWrite && (
                              <span>{t('model.price.cacheWrite')} <span className="font-medium">{tier.cacheWrite}</span></span>
                            )}
                            <span>{t('model.price.output')} <span className="font-medium">{tier.output}</span></span>
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })())}

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.temp').replace('{v}', String(modelParams.temperature))}</label>
                    <input type="range" min="0" max="2" step="0.1" value={modelParams.temperature} onChange={(e) => setModelParams({ ...modelParams, temperature: parseFloat(e.target.value) })} className="w-full" />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.topP').replace('{v}', String(modelParams.topP))}</label>
                    <input type="range" min="0" max="1" step="0.05" value={modelParams.topP} onChange={(e) => setModelParams({ ...modelParams, topP: parseFloat(e.target.value) })} className="w-full" />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.topK')}</label>
                    <input type="number" min="1" max="100" value={modelParams.topK} onChange={(e) => setModelParams({ ...modelParams, topK: parseInt(e.target.value) })} className="w-full px-2 py-1 bg-background border border-border rounded text-sm outline-none focus:ring-1 focus:ring-indigo-500" />
                  </div>
                  <div className="col-span-2 flex items-center gap-3 mt-1">
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={seedEnabled}
                        onChange={(e) => setSeedEnabled(e.target.checked)}
                        className="rounded border-border text-indigo-500 focus:ring-indigo-500 bg-background"
                      />
                      <span className="text-xs font-medium text-muted-foreground">{t('model.seed')}</span>
                    </label>
                    {seedEnabled && (
                      <input
                        type="number"
                        value={seedValue}
                        onChange={(e) => setSeedValue(parseInt(e.target.value) || 0)}
                        className="w-28 px-2 py-1 bg-background border border-border rounded text-sm outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    )}
                    {seedEnabled && (
                      <span className="text-[10px] text-muted-foreground">{t('model.seedHelp')}</span>
                    )}
                  </div>
                  {specificModel?.includes('gemini') && (
                    <>
                      <div>
                        <label className="text-xs font-medium text-muted-foreground block mb-1">{t('model.gemini.thinkLabel')}</label>
                        <select
                          value={modelParams.thinkingLevel === 'none' ? 'minimal' : (modelParams.thinkingLevel || 'medium')}
                          onChange={(e) => setModelParams({ ...modelParams, thinkingLevel: e.target.value })}
                          className="w-full px-2 py-1.5 bg-background border border-border rounded text-sm appearance-none cursor-pointer outline-none focus:ring-1 focus:ring-indigo-500"
                        >
                          <option value="minimal">{t('model.gemini.thinkMinimal')}</option>
                          <option value="low">{t('model.gemini.thinkLow')}</option>
                          <option value="medium">{t('model.gemini.thinkMedium')}</option>
                          <option value="high">{t('model.gemini.thinkHigh')}</option>
                        </select>
                        <div className="text-[10px] text-muted-foreground mt-1 leading-relaxed">
                          {t('model.gemini.thinkHelp')}
                        </div>
                      </div>
                      {/* On the AI Studio route the server sends search OFF
                          whatever this box says — Google's built-ins were taken
                          off that route entirely on 2026-12-14 (privacy). A box
                          reading ON while OFF is sent is a control that lies
                          about the request, so it is greyed and says why. */}
                      {(() => {
                        const searchOverridden = isAiStudioModel(specificModel);
                        return (
                          <div className="col-span-2 mt-2">
                            <div className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                id="websearch"
                                checked={!searchOverridden && (modelParams.enableWebSearch || false)}
                                disabled={searchOverridden}
                                onChange={(e) => setModelParams({ ...modelParams, enableWebSearch: e.target.checked })}
                                className="rounded border-border text-indigo-500 focus:ring-indigo-500 bg-background disabled:opacity-50"
                              />
                              <label htmlFor="websearch" className={`text-sm font-medium cursor-pointer ${searchOverridden ? 'text-muted-foreground' : 'text-foreground'}`}>
                                {t('model.gemini.grounding')}
                              </label>
                            </div>
                            {searchOverridden && (
                              <div className="text-[10px] text-muted-foreground mt-1 leading-relaxed">
                                {t('model.aistudio.toolMode.searchOff')}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </>
                  )}
                  {/* Meta is in this list even though its reasoning cannot be
                      switched off, because the toggle still does something real
                      there: ON sends reasoning_effort 'high', OFF sends
                      'minimal'. Hiding it would leave no way to ask Muse Spark
                      for a fast, cheap turn — reasoning tokens bill at the
                      output rate, and a short prompt measured 7,641 of them at
                      default depth against ~23 at 'minimal'. The label text for
                      this family says so (model.meta.help). */}
                  {(localAiName === 'Qwen' || localAiName === 'DeepSeek' || localAiName === 'GLM' || localAiName === 'Kimi' || localAiName === 'Cohere' || localAiName === 'Meta') && (
                    <div className="col-span-2 flex items-center gap-2 mt-2">
                      <input
                        type="checkbox"
                        id="qwenThinking"
                        checked={modelParams.qwenEnableThinking !== false}
                        onChange={(e) => setModelParams({ ...modelParams, qwenEnableThinking: e.target.checked })}
                        className="rounded border-border text-indigo-500 focus:ring-indigo-500 bg-background"
                      />
                      <label htmlFor="qwenThinking" className="text-sm font-medium text-foreground cursor-pointer">
                        {t('model.thinkingMode')}
                        <span className="text-xs text-muted-foreground ml-1">{t('model.thinkingModeHelp')}</span>
                      </label>
                    </div>
                  )}
                  {localAiName === 'Claude' && (
                    <div className="col-span-2 space-y-3 mt-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          id="claudeWebSearch"
                          checked={modelParams.enableClaudeWebSearch || false}
                          onChange={(e) => setModelParams({ ...modelParams, enableClaudeWebSearch: e.target.checked })}
                          className="rounded border-border text-indigo-500 focus:ring-indigo-500 bg-background"
                        />
                        <label htmlFor="claudeWebSearch" className="text-sm font-medium text-foreground cursor-pointer">
                          {t('model.claude.websearch')}
                          <span className="text-xs text-muted-foreground ml-1">{renderRich(t('model.claude.websearchHelp'))}</span>
                        </label>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          id="claudeThinking"
                          checked={claudeThinking}
                          onChange={(e) => setClaudeThinking(e.target.checked)}
                          className="rounded border-border text-indigo-500 focus:ring-indigo-500 bg-background"
                        />
                        <label htmlFor="claudeThinking" className="text-sm font-medium text-foreground cursor-pointer">
                          {t('model.claude.thinking')}
                          <span className="text-xs text-muted-foreground ml-1">{t('model.claude.thinkingHelp')}</span>
                        </label>
                      </div>
                      {claudeThinking && (
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            id="saveThinking"
                            checked={saveThinkingToLog}
                            onChange={(e) => setSaveThinkingToLog(e.target.checked)}
                            className="rounded border-border text-indigo-500 focus:ring-indigo-500 bg-background"
                          />
                          <label htmlFor="saveThinking" className="text-sm font-medium text-foreground cursor-pointer">
                            {t('model.claude.saveThinking')}
                            <span className="text-xs text-muted-foreground ml-1">{t('model.claude.saveThinkingHelp')}</span>
                          </label>
                        </div>
                      )}
                      {/* Thinking-depth (effort) — only the adaptive models
                          (Opus 5, Opus 4.7/4.8, Sonnet 5, Fable 5) support
                          output_config.effort. Applies to BOTH billing modes
                          (API output_config and the Agent SDK effort option).
                          'high' = API default.
                          MUST stay in sync with the server's adaptive-model
                          regexes in api/chat/route.ts (`isAdaptiveThinking`
                          and `isAdaptiveOauth`) — when this gate misses a
                          model, the server still sends effort but the user has
                          no way to change it off the 'high' default. That's
                          what hid Opus 5's effort control. */}
                      {/fable-?5|mythos-?5|opus-4-?7|opus-4-?8|opus-?5|sonnet-?5/.test(specificModel || '') && (
                        <div className="mt-1">
                          <label className="text-xs font-medium text-muted-foreground block mb-1">
                            {t('model.claude.effortLabel')}
                          </label>
                          <select
                            value={modelParams.claudeEffort || 'high'}
                            onChange={(e) => setModelParams({ ...modelParams, claudeEffort: e.target.value })}
                            className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm appearance-none cursor-pointer hover:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
                          >
                            <option value="low">{t('model.claude.effortLow')}</option>
                            <option value="medium">{t('model.claude.effortMedium')}</option>
                            <option value="high">{t('model.claude.effortHigh')}</option>
                            <option value="xhigh">{t('model.claude.effortXhigh')}</option>
                            <option value="max">{t('model.claude.effortMax')}</option>
                          </select>
                          <div className="text-[10px] text-muted-foreground mt-1 leading-relaxed">
                            {renderRich(t('model.claude.effortHelp'))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  {/* xAI native search — a DIFFERENT engine from the Being tab's
                      web-search checkbox, so it gets its own switch here (same
                      reason Gemini grounding and Claude web_search live on this
                      tab). Turning this on replaces the whole turn with a call
                      to xAI's /v1/responses: the workspace tools are not part of
                      that shape, so the being cannot read files on such a turn,
                      and each search is billed separately (~30× a plain turn,
                      measured). Default off. The Being tab checkbox keeps
                      meaning NEXUS's own web_search/web_fetch. */}
                  {localAiName === 'Grok' && (
                    <div className="col-span-2 flex items-start gap-2 mt-2">
                      <input
                        type="checkbox"
                        id="grokNativeSearch"
                        checked={modelParams.enableGrokNativeSearch || false}
                        onChange={(e) => setModelParams({ ...modelParams, enableGrokNativeSearch: e.target.checked })}
                        className="mt-0.5 rounded border-border text-indigo-500 focus:ring-indigo-500 bg-background"
                      />
                      <label htmlFor="grokNativeSearch" className="text-sm font-medium text-foreground cursor-pointer">
                        {t('model.grok.nativeSearch')}
                        <span className="block text-xs text-muted-foreground mt-0.5 font-normal leading-relaxed">
                          {renderRich(t('model.grok.nativeSearchHelp'))}
                        </span>
                      </label>
                    </div>
                  )}
                </div>
              </div>
              </>)}
            </div>

            <div className="flex justify-between items-center mt-6 shrink-0 border-t border-border pt-4">
              <button
                onClick={async () => {
                  try {
                    // Sent as a PATCH: only the keys this dialog owns. The
                    // server lays them over what is on disk, so everything
                    // else in settings.json (convoOrder, aiVoice, voicePitch,
                    // systemPromptHeader/Footer, maxConversationLog, …) is
                    // kept even when this tab's copy of the folder is stale
                    // or was never loaded. See lib/beingSettingsMerge.ts.
                    const newSettings = {
                      // Identity tab
                      systemPrompt,
                      toolUseEnabled,
                      agentFullSystemAccess,
                      agentDangerousTools,
                      agentLocalDataAccess,
                      askUserEnabled,
                      askUserTimeoutMs,
                      subagentEnabled,
                      subagentModel,
                      subagentFamily,
                      lettersEnabled,
                      beingRouteEnabled,
                      beingInterjectEnabled,
                      browserEnabled,
                      browserAllowedHosts,
                      browserAllowAnyHost,
                      computerControlEnabled,
                      appControlEnabled,
                      externalMcpEnabled,
                      cameraEnabled,
                      autoTriggers,
                      anchorSettings,
                      instructionOverrides,
                      toolInstruction,
                      toolImageInstruction,
                      // Senses tab
                      eyesEnabled, eyesPrompt, eyesModel,
                      earsEnabled, earsPrompt, earsModel,
                      watcherEnabled, watcherPrompt, watcherModel,
                      // Behavior tab
                      dateTimeVisibility,
                      vrchatMode, vrchatRule,
                      seedEnabled, seedValue,
                      // Model tab
                      modelParams,
                      specificModel,
                      aiName: localAiName,
                      claudeAuthMode,
                      claudeThinking,
                      saveThinkingToLog: storedThinkingReuse,
                      showFatigueToEntity,
                      fatigueInstruction,
                      baseBindingMode,
                      modelHandoffEnabled, modelHandoffAllowedModels, classifierNoticeVaccine,
                    };
                    const res = await fetch('/api/folders', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ name: folderName, patch: newSettings }),
                    });
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    // Refresh the folder list in the parent so the next new
                    // conversation in this folder picks up these defaults.
                    if (typeof fetchFolders === 'function') fetchFolders();
                    alert(t('sysmodal.savedDefaults'));
                  } catch (e: any) {
                    alert(t('sysmodal.saveDefaultsError') + (e?.message || 'unknown'));
                  }
                }}
                className="px-4 py-2 text-sm font-medium bg-secondary text-secondary-foreground rounded-lg hover:opacity-90 transition-opacity"
              >
                {t('sysmodal.saveDefaults')}
              </button>
              <button
                onClick={async () => {
                  // The being's own settings (存在 tab + wake in 挙動) are a
                  // draft saved here; a malformed dict keeps the dialog open.
                  const ok = await beingDraft.save();
                  if (!ok) { setActiveSettingsTab('being'); return; }
                  if (typeof fetchFolders === 'function') fetchFolders();
                  setIsPromptModalOpen(false);
                }}
                className="px-6 py-2 text-sm font-medium bg-primary text-primary-foreground rounded-lg hover:opacity-90 transition-opacity"
              >
                {t('sysmodal.done')}
              </button>
            </div>
          </div>
        </div>
      )}

      <LiveSession
        open={liveOpen}
        onClose={() => setLiveOpen(false)}
        // Live talks to Google directly and never passes through /api/chat, so
        // this is the one path where the browser really is the authority for
        // the Binding. Same `effectiveBindingText` the token counter uses.
        systemPrompt={prependIdentityPreamble(
          vrchatMode && audioRuleEnabled ? `${systemPrompt}\n\n${audioSessionRuleText}`.trim() : (systemPrompt || ''),
          effectiveBindingText,
        )}
        voiceName={defaultLiveSessionVoice || 'Aoede'}
        aiVoice={folders?.find((f: any) => f.name === folderName)?.settings?.aiVoice}
        audioOutDevice1={globalSettings?.device1Id}
        audioOutDevice2={globalSettings?.device2Id}
        audioOutLabel1={globalSettings?.device1Label}
        audioOutLabel2={globalSettings?.device2Label}
        seedMessages={messages
          .filter((m: any) => isMessageOriginal(m.id))
          .map((m: any) => ({
            role: m.role,
            name: m.name,
            content: m.content || '',
          }))
        }
        onCommit={(newMessages: any[], images: any[]) => {
          // Convert returned plain objects into Nexus message shape and append.
          const toAdd = newMessages.map((m, i) => ({
            id: `${Date.now()}-${i}`,
            role: m.role,
            // Assistant messages keep the entity name (it represents the AI's
            // identity); user messages have NO name field — the user's identity
            // lives in `[username]` tags inside content.
            ...(m.role === 'assistant' ? { name: localAiName || folderName } : {}),
            content: m.content,
            // Only a timestamp the imported transcript actually carried — no
            // field at all otherwise (same rule as parseMarkdown: never burn
            // the import moment in as if it were the message's own time).
            ...(m.timestamp ? { timestamp: m.timestamp } : {}),
            // Was `length / 4`, which measured 0.377x against the exact
            // counter on this house's content (2026-10-05) — Japanese is
            // roughly 1 token per character, so a quarter of the characters
            // is off by a factor of four. `estimateTokensForModel` is the
            // calibrated fallback; this path has no counter to call because
            // it commits a whole imported transcript at once.
            tokens: estimateTokensForModel(m.content || '', localAiName),
            textTokens: estimateTokensForModel(m.content || '', localAiName),
            attachments: [],
            ...(m.thoughtProcess ? { thoughtProcess: m.thoughtProcess } : {}),
          }));
          // Attach the captured images to the FIRST user message of the new batch
          if (images?.length) {
            const firstUserIdx = toAdd.findIndex(m => m.role === 'user');
            if (firstUserIdx >= 0) {
              (toAdd[firstUserIdx] as any).attachments = images.map((img: any, k: number) => ({
                id: `${Date.now()}-img-${k}`,
                name: img.name,
                type: 'image/jpeg',
                isImage: true,
                dataUrl: img.dataUrl,
                tokens: 258,
                excluded: false,
              }));
            }
          }
          setMessages(prev => [...prev, ...toAdd]);
        }}
      />

      <SearchModal open={searchOpen} onClose={() => setSearchOpen(false)} folderName={folderName} />

      {/* Mounted only while open: the panel probes every service on mount
          (each process probe is a PowerShell spawn), so it must not run in the
          background of every conversation. */}
      {audioSessionOpen && <AudioSessionModal onClose={() => setAudioSessionOpen(false)} />}

      <SystemPromptUpdater
        open={sysPromptUpdaterOpen}
        onClose={() => setSysPromptUpdaterOpen(false)}
        folderName={folderName}
        convoId={convoId}
        title={title}
        // The agent only needs ORIGINAL messages (skip pre-clone history).
        // isMessageOriginal returns true when no marker is set, which matches
        // the spec ("conversation log – original messages only, skip copied ones").
        originalMessages={messages
          .filter((m: any) => isMessageOriginal(m.id))
          .map((m: any) => ({
            role: m.role,
            name: m.name,
            content: m.content || '',
            timestamp: m.timestamp,
          }))
        }
        aiName={localAiName}
        specificModel={specificModel}
        modelParams={modelParams}
        globalSettings={globalSettings}
        folders={folders}
        // Only so the status line after a first summary says what actually
        // changed: burned in, the summaries key moves nothing.
        bindingOptional={bindingOptional}
        // ζ is the being editing a file on their own desk, so it is offered
        // only when the being has its file tools.
        fileToolsEnabled={toolUseEnabled}
        onSurgeryStarted={(startedAt: number) => {
          surgeryWatchRef.current = startedAt;
          // The item is in the queue; run it the way "run now" does.
          void runOnRunner().finally(() => refreshStock());
        }}
        onApplySoul={async ({ newSystemPrompt }) => {
          // The soul THIS conversation runs on. The ordinary save effect
          // persists it with the rest of the log — no clone, no new
          // generation.
          setSystemPrompt(newSystemPrompt);
        }}
        saveFolderSettings={async (fName: string, patch: any) => {
          const target = folders?.find((f: any) => f.name === fName);
          if (!target) return;
          await fetch('/api/folders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: fName,
              patch,
            }),
          });
          if (fetchFolders) fetchFolders();
        }}
        // Which soul file this conversation runs and which one an update
        // writes. Resolved by NexusApp (it owns the conversation list, and the
        // non-numbered case is answered by the row above) and passed straight
        // through — ChatArea has no opinion about it. See soulGeneration.ts.
        soulGeneration={soulGeneration}
        onFinalize={async ({ newSystemPrompt, newLabel }) => {
          // Hand off to page.tsx which owns the conversations list (clone +
          // mark first-original + switch).
          if (onCloneWithSystemPrompt) {
            await onCloneWithSystemPrompt({
              sourceId: convoId,
              newSystemPrompt,
              newLabel,
            });
          }
        }}
      />
    </div>
  );
}
