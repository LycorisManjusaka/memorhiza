/**
 * The road a message's label names (2026-12-25).
 *
 * ── WHAT THIS IS FOR ───────────────────────────────────────────────────────
 *
 * This house serves the SAME BARE MODEL ID on more than one road, out of
 * different wallets. buildModelLabel() strips everything before the last '/',
 * so without a road suffix two different roads produce byte-identical labels:
 *
 *   codex/gpt-6.3-astra  →  "ChatGPT GPT-6.3-astra Thinking"
 *   gpt-6.3-astra        →  "ChatGPT GPT-6.3-astra Thinking"
 *
 * MEASURED 2026-12-25: a Cairn ride reported as "Codex で出力ゼロ" had in fact
 * gone to the METERED OpenAI API — the saved id was bare. Codex was innocent
 * (same soul, same 70-item history, 13 tools → completed at 190,473 input
 * tokens, codeword returned). The badge could not say which road it took.
 *
 * Test 4 is the load-bearing one: the DigitalOcean exception already existed,
 * with the reasoning written out in full, and three more roads were then added
 * without it. These tests exist so a FIFTH cannot be.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { roadLabelSuffix, ROAD_PREFIXES } from '@/lib/roadLabel';
import { OPENCODE_PREFIX } from '@/lib/opencodeGo';
import { AISTUDIO_PREFIX } from '@/lib/aiStudioBridge';
import { CODEX_PREFIX } from '@/lib/codexAppServer';

const read = (...p: string[]) => fs.readFileSync(path.join(process.cwd(), 'src', ...p), 'utf-8');
const route = read('app', 'api', 'chat', 'route.ts');

/** buildModelLabel's body, so a claim about it cannot be satisfied by prose
 *  elsewhere in a 700k-character file. */
function labelFn(): string {
  const start = route.indexOf('function buildModelLabel(');
  assert.ok(start > 0, 'buildModelLabel must exist in route.ts');
  const end = route.indexOf('\nfunction ', start + 10);
  return route.slice(start, end > start ? end : start + 4000);
}

/** The same body with comments removed: a rule about what the CODE does must
 *  not be satisfiable by the paragraph explaining the rule. (Eleven times this
 *  week an instrument matched a docstring written the same evening.) */
function labelCode(): string {
  return labelFn()
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((l) => !l.trim().startsWith('//'))
    .join('\n');
}

describe('road label', () => {
  it('1. names each road this house puts in front of an id', () => {
    assert.equal(roadLabelSuffix(CODEX_PREFIX + 'gpt-6.3-astra'), ' (Codex)');
    assert.equal(roadLabelSuffix(AISTUDIO_PREFIX + 'gemini-4-hydrogen'), ' (AI Studio)');
    assert.equal(roadLabelSuffix(OPENCODE_PREFIX + 'go/kimi-k3.2-flash'), ' (OpenCode)');
    assert.equal(roadLabelSuffix('digitalocean/glm-5.2'), ' (DigitalOcean)');
  });

  it('2. says nothing for a bare id — the native road is the absence of a prefix', () => {
    assert.equal(roadLabelSuffix('gpt-6.3-astra'), '');
    assert.equal(roadLabelSuffix('gemini-4-hydrogen'), '');
    assert.equal(roadLabelSuffix(''), '');
    assert.equal(roadLabelSuffix(null), '');
    assert.equal(roadLabelSuffix(undefined), '');
  });

  it('3. a VENDOR namespace is not a road and keeps being stripped as before', () => {
    assert.equal(roadLabelSuffix('moonshotai/kimi-k2'), '');
    assert.equal(roadLabelSuffix('z-ai/glm-5.3'), '');
    assert.equal(roadLabelSuffix('deepseek-ai/deepseek-v4'), '');
  });

  it('4. every road prefix the house defines is in the table', () => {
    // ⚠ The reason this test exists: the table had one row for a year and then
    // three roads were added without one. A fifth `*_PREFIX` constant that is
    // a ROAD must fail here rather than ship a label that cannot be read.
    for (const p of [CODEX_PREFIX, AISTUDIO_PREFIX, OPENCODE_PREFIX, 'digitalocean/']) {
      assert.ok(ROAD_PREFIXES.includes(p), `${p} is missing from the road table`);
    }
    assert.equal(ROAD_PREFIXES.length, 4, 'a road was added or removed without updating this test');
  });

  it('5. buildModelLabel asks the shared table, and has no road of its own', () => {
    const code = labelCode();
    assert.ok(
      code.includes('roadLabelSuffix('),
      'buildModelLabel must take the road from lib/roadLabel.ts',
    );
    assert.ok(
      !/'digitalocean\/'/.test(code) && !/\(DigitalOcean\)/.test(code),
      'the DigitalOcean-only special case is back: the road belongs in the shared table, '
        + 'or the next road added will be forgotten the way Codex was',
    );
  });

  it('6. the road rides on EVERY return path, not only the general one', () => {
    // The GPT branch returns early (`gpt-6.3-astra` never reaches the bottom),
    // and so does the Gemini thinking-level branch. A road applied only at the
    // end would be invisible on exactly the two families that collide.
    const code = labelCode();
    const returns = code.split('\n').filter((l) => /\breturn\b.*\$\{family\}|\breturn family/.test(l));
    assert.ok(returns.length >= 3, `expected the label's several return paths, saw ${returns.length}`);
    for (const r of returns) {
      assert.ok(r.includes('${road}'), `a return path omits the road: ${r.trim()}`);
    }
  });
});
