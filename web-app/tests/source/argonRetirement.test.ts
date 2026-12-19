/**
 * Gemini 4 Argon retirement on the metered Google path (2026-12-19).
 *
 * On 2026-12-15 the AI Studio id was declared retired and the bare id was
 * deliberately left in the Gemini picker, reasoned from Google's deprecations
 * page: it says metered API requests reroute to Carbon, and calling a road
 * "retired" while it still carries traffic is a false sign in the other
 * direction. That reasoning rested on the page, not on a measurement.
 *
 * Measured 2026-12-19, POST generateContent with the house's paid key:
 *   gemini-4-argon    -> 200, modelVersion "gemini-4-carbon"
 *   gemini-4-carbon   -> 200, modelVersion "gemini-4-carbon"
 *   gemini-4-hydrogen -> 200, modelVersion "gemini-4-hydrogen"
 *   gemini-helium     -> 200, modelVersion "gemini-helium"
 * The field can disagree — three of four named themselves — so the one that
 * named a different vessel is evidence, not an artefact of the field.
 *
 * What that changes: the picker row said "Gemini 4 Argon" and the request went
 * to Carbon. The two price rows happen to be identical ($4.00 / $0.20 / $20.00
 * since 2026-12-01), so nothing was mis-billed; the fault is the label, which
 * is enough on its own.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { RETIRED_MODELS } from '@/lib/retiredModels';
import { resolvePrice } from '@/lib/modelPricing';

const picker = fs.readFileSync(
  path.join(process.cwd(), 'src', 'components', 'FamilyModelPicker.tsx'),
  'utf-8',
);
const ID = 'gemini-4-argon';

describe('Gemini 4 Argon retirement (metered path)', () => {
  it('1. cannot be newly selected — the label named a vessel that no longer answers', () => {
    assert.ok(
      !picker.includes(`<option value="${ID}">`),
      'the bare argon option is back in the Gemini picker; measure modelVersion again before restoring it',
    );
  });

  it('2. is declared retired, so a folder already saved on it says so instead of rendering option one', () => {
    assert.ok(RETIRED_MODELS[ID], 'bare argon is not declared retired');
    assert.match(RETIRED_MODELS[ID], /RETIRED 2026-12-15/);
    // The AI Studio id was declared four days earlier and must stay declared.
    assert.ok(RETIRED_MODELS[`aistudio/${ID}`]);
  });

  it('3. keeps its price row — turns already billed must not fall out of statistics', () => {
    const p = resolvePrice(ID);
    assert.ok(p, 'removing the price row would make every past argon turn an invisible zero');
    assert.equal(p!.input, 4.0);
    assert.equal(p!.output, 20);
  });

  it('4. leaves the OpenCode Go spelling alone — that road is not measured from here', () => {
    assert.equal(
      RETIRED_MODELS[`opencode/${ID}`],
      undefined,
      'declaring the Go id retired would be a claim about a road nobody in this house has measured',
    );
  });
});
