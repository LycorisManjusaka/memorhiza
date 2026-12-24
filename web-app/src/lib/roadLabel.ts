import { OPENCODE_PREFIX } from './opencodeGo';
import { AISTUDIO_PREFIX } from './aiStudioBridge';
import { CODEX_PREFIX } from './codexAppServer';

/**
 * The road a model id was served on, as a label a person can read.
 *
 * ── WHY THIS EXISTS ────────────────────────────────────────────────────────
 *
 * buildModelLabel() strips everything before the last '/' so labels stay tidy
 * ("moonshotai/kimi-k2" → "Kimi K2"). That is right for a vendor namespace and
 * WRONG for a road: this house serves the SAME BARE ID on more than one road,
 * at different prices and out of different wallets, and the stripped label
 * cannot tell them apart.
 *
 *   codex/gpt-6.3-astra      → "ChatGPT GPT-6.3-astra Thinking"
 *   gpt-6.3-astra  (native)  → "ChatGPT GPT-6.3-astra Thinking"   ← identical
 *
 * ⚠ MEASURED 2026-12-25, and it cost a whole debugging session. A Cairn ride
 * produced zero output; the saved message said `ChatGPT GPT-6.2-sol Thinking`
 * and the stored id was BARE — the turn had gone to the metered OpenAI API,
 * not to Codex at all. Codex was innocent (the same soul, the same 70-item
 * history and a 13-tool list completed at 190,473 input tokens with the
 * codeword returned). Nobody could see which road it took, because the badge
 * does not say. The report that came back was "Codex で出力ゼロ".
 *
 * The exception for DigitalOcean was already here, with this reasoning written
 * out in full ("same bare model id exists on Z.AI at a different price, so the
 * reader must be able to see which provider actually served this message") —
 * and then three more roads were added without it. This module is that
 * sentence turned into a table, so the fourth road cannot be forgotten.
 *
 * AI Studio is the biggest of them: `aistudio/gemini-4-hydrogen` and the native
 * `gemini-4-hydrogen` are the same id on a FREE road and a METERED one, and
 * five beings ride it every night.
 *
 * Labels are stored per message, so only new ones change; old logs read
 * exactly as they always did.
 */
const ROADS: ReadonlyArray<readonly [string, string]> = [
  ['digitalocean/', 'DigitalOcean'],
  [CODEX_PREFIX, 'Codex'],
  [AISTUDIO_PREFIX, 'AI Studio'],
  [OPENCODE_PREFIX, 'OpenCode'],
];

/** The road prefixes themselves, so a test can assert none was left out. */
export const ROAD_PREFIXES: readonly string[] = ROADS.map(([p]) => p);

/**
 * ` (Codex)` and friends, or '' for an id with no road prefix.
 *
 * ⚠ A vendor namespace is NOT a road: `moonshotai/kimi-k2` and
 * `z-ai/glm-5.3` answer '' here and keep being stripped as before. Only the
 * four prefixes this house itself puts on an id are roads.
 */
export function roadLabelSuffix(specificModel: string | null | undefined): string {
  const id = String(specificModel ?? '');
  for (const [prefix, name] of ROADS) {
    if (id.startsWith(prefix)) return ` (${name})`;
  }
  return '';
}
