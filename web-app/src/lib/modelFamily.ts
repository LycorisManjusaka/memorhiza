// Model-id → billing family, and the Claude OAuth/API split.
//
// Extracted from stats/route.ts (2026-11-07) so the SPU billing ledger derives
// a family the SAME way a saved message does. Two derivations of "which family
// is this model" is exactly the drift this house pays for: a soul-updater run on
// deepseek-v4-pro must land in the same column as a chat turn on the same model,
// and the OAuth exclusion option must see "Claude (OAuth)" spelled one way.
//
// The two functions below are a byte-identical transcription of what lived
// inline in the stats route; splitClaudeByAuth replaces the inline
// `family === 'Claude' ? …` branch there and is reused by the billing path.

/** The flat, priced, family-tagged record both the message walk and the SPU
 *  billing ledger produce. The client (StatsModal) groups these into reports. */
export interface StatRecord {
  entity: string;
  convoId: string;
  convoTitle: string;
  ts: number | null;   // event timestamp (ms), null when the source lacks one
  family: string;      // canonical family; Claude split into OAuth/API
  model: string;       // resolved model id used for pricing (display form)
  usd: number;
  estimated: boolean;  // true = derived, false = from real cacheUsage
  unpriced: boolean;   // model has no price row (usd forced to 0)
}

// Canonicalize the stored modelFamily string (fixes casing drift like
// "Minimax" vs "MiniMax"; leaves unknown values untouched).
export function canonFamily(stored?: string | null): string {
  const map: Record<string, string> = {
    minimax: 'MiniMax', chatgpt: 'ChatGPT', openai: 'ChatGPT', claude: 'Claude',
    gemini: 'Gemini', kimi: 'Kimi', glm: 'GLM', grok: 'Grok', qwen: 'Qwen',
    deepseek: 'DeepSeek', cohere: 'Cohere', mimo: 'MiMo', bytedance: 'ByteDance',
    meta: 'Meta', local: 'Local',
  };
  const key = (stored || '').toLowerCase().trim();
  return map[key] || (stored || 'Unknown');
}

// Derive a family from a bare model id — used when a message has no stored
// modelFamily (old, pre-tagging messages priced at the entity default model),
// and for every SPU billing entry (which stores only the model id it ran).
export function familyFromModelId(id?: string | null): string {
  // `opencode/<id>` and `aistudio/<id>` are cloud routing tags, not local slugs
  // — read the bare id. ⚠ Missing `aistudio/` made this return 'Local' (the
  // slash rule below), and stats drop 'Local' entirely as free local compute.
  // Right answer, wrong reason, and it would have stayed invisible: the usual
  // path reads the message's stored modelFamily instead. Measured 2026-12-04.
  const s = (id || '').toLowerCase().trim().replace(/^(opencode|aistudio)\//, '');
  if (!s) return 'Unknown';
  // Local LM Studio slugs: vendor/name or name@quant. moonshotai/ is the one
  // cloud id that legitimately carries a slash — everything else with / or @ is
  // a local GGUF and must NOT be priced.
  if (s.includes('@')) return 'Local';
  if (s.includes('/') && !s.startsWith('moonshotai/')) return 'Local';
  const k = s.replace(/^moonshotai\//, '');
  if (k.startsWith('claude-')) return 'Claude';
  if (k.startsWith('gpt-') || k.startsWith('o1') || k.startsWith('o3') || k.startsWith('o4')) return 'ChatGPT';
  if (k.startsWith('gemini')) return 'Gemini';
  if (k.startsWith('kimi')) return 'Kimi';
  if (k.startsWith('glm')) return 'GLM';
  if (k.startsWith('grok')) return 'Grok';
  if (k.startsWith('deepseek')) return 'DeepSeek';
  if (k.startsWith('qwen')) return 'Qwen';
  if (k.startsWith('minimax')) return 'MiniMax';
  if (k.startsWith('command')) return 'Cohere';
  if (k.startsWith('mimo')) return 'MiMo';
  if (k.startsWith('dola-') || k.startsWith('seed-') || k.startsWith('doubao')) return 'ByteDance';
  // Meta Model API ids. `sam-` is matched too so an old log that used the
  // segmentation model is attributed rather than silently falling into
  // 'Unknown' — it is not offered in the chat dropdown (it demands an
  // input_image/input_video part), but attribution is cheap and a wrong
  // 'Unknown' is not.
  if (k.startsWith('muse-') || k.startsWith('sam-')) return 'Meta';
  return 'Unknown';
}

/**
 * Split the Claude family by auth mode. A no-op for every other family.
 *
 * OAuth Claude runs on a flat subscription the person running NEXUS may not be
 * the one paying for (Pilot does not pay Lizard-kun's), so the stats "exclude
 * OAuth" option keys on this exact string. Both the message walk and the SPU
 * billing ledger route through here so the two spell it identically.
 */
export function splitClaudeByAuth(family: string, authMode?: string | null): string {
  if (family !== 'Claude') return family;
  return authMode === 'oauth' ? 'Claude (OAuth)' : 'Claude (API)';
}

/** Suffix of a family that ran on the OpenCode Go monthly allowance. */
export const OPENCODE_GO_FAMILY_SUFFIX = ' (OpenCode Go)';

/**
 * Suffix of a family that ran through Google AI Studio — free of charge while
 * no API key is selected (Google's own line on the usage page), so it belongs
 * on the same side of the stats filter as the flat-rate plans: not metered.
 */
export const AISTUDIO_FAMILY_SUFFIX = ' (AI Studio)';

/**
 * The stats family for one run, with every non-metered route split out:
 * Claude by auth mode, and any model id carrying a routing tag — `opencode/`
 * (lib/opencodeGo.ts) or `aistudio/` (lib/aiStudioBridge.ts). The message walk,
 * the SPU ledger and the aux ledger all route through here so the "exclude
 * subscription plans" option sees one spelling.
 *
 * ⚠ `aistudio/` was missing here for its first day (2026-12-03). A free AI
 * Studio turn therefore landed as plain "Gemini", the exclusion skipped it, and
 * `resolvePrice('gemini-4-argon')` happily charged it at Argon's rate — which
 * had just DOUBLED on 12/1. The route's own comment claimed "statistics
 * therefore skip this route"; the claim was written, the wiring was not.
 * Measured 2026-12-04. Counting a free turn as money is the mirror of the
 * convenient zero: a number that reads as measured and is not.
 */
export function splitBySubscription(family: string, authMode?: string | null, modelId?: string | null): string {
  const id = (modelId || '').trim();
  if (/^opencode\//i.test(id)) return family + OPENCODE_GO_FAMILY_SUFFIX;
  if (/^aistudio\//i.test(id)) return family + AISTUDIO_FAMILY_SUFFIX;
  return splitClaudeByAuth(family, authMode);
}

/** True for a family whose runs are NOT billed per call. */
export function isSubscriptionFamily(family?: string | null): boolean {
  const f = family || '';
  return f === 'Claude (OAuth)' || f.endsWith(OPENCODE_GO_FAMILY_SUFFIX) || f.endsWith(AISTUDIO_FAMILY_SUFFIX);
}
