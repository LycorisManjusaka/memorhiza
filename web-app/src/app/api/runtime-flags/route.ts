import { NextResponse } from 'next/server';
import { isBaseBindingOptional } from '@/lib/baseBinding';
import { refusalFallbackModelEnvValue } from '@/lib/agentEnv';
import { aiStudioReadiness } from '@/lib/aiStudioReady';
import { readGoRates } from '@/lib/openCodeRatesStore';
import { DATA_DIR } from '@/lib/beingPaths';
import { machineDefaults } from '@/lib/machineDefaults';
import { resolveCodexExe } from '@/lib/codexAppServerClient';
import { CODEX_PRESENCE_KEY } from '@/lib/providerAccess';

// GET /api/runtime-flags → process-level switches the interface needs to know
// about. Read-only, no arguments, nothing cached.
//
// These are NOT user settings. User settings live in localStorage
// (globalSettings) or in local_data (folder settings); these are properties of
// the process the server is running in, so the browser cannot read them and
// has to ask.
//
// Deliberate shape: a switch that is OFF is ABSENT from the response, not
// `false`/`null`. On an ordinary install this endpoint returns `{}` — so the
// developer override for the Absolute Base Binding leaves no trace in the
// network tab of a machine that isn't using it. That is not a security
// property (the source says what the variable is called); it just avoids
// advertising, in every single session, a door that is almost never open.
//
// refusalFallbackModel is a STRING, not a boolean: the .bat override value, so
// the Settings UI can show the real effective retry target instead of the stale
// "claude-opus-4-8" placeholder while the launcher quietly wins. Same absence
// discipline — unset .bat means the key is simply not here, and `{}` stands.
// aiStudioReady is the third kind here: not an env var but a property of the
// MACHINE (a Drive folder, a browser profile, a template conversation). It
// belongs with these and not in /api/keys for the reason written in
// /api/keys' own caller: the settings window POSTs keys.json back whole, so a
// synthesised field mixed into that response gets baked into the file
// (2026-11-11, the refusalFallbackModel lesson). Same absence discipline — if
// the route is not usable, the key is simply not here.
//
// openCodeRates is the fourth kind: not a switch but a MEASUREMENT this install
// made (how fast each Go model drains the one shared allowance, read off each
// turn's own `opencode` usage block — see openCodeRates.ts). It is here for the
// same two reasons: the browser cannot read local_data, and this is already the
// endpoint the Model tab polls. Absence discipline holds — a model nobody has
// run on Go yet simply is not in the table, because an invented rate would be
// worse than no rate.
export async function GET() {
  const flags: Record<string, true | string | unknown> = {};
  if (isBaseBindingOptional()) flags.bindingOptional = true;
  const refusalFallbackModel = refusalFallbackModelEnvValue();
  if (refusalFallbackModel) flags.refusalFallbackModel = refusalFallbackModel;
  try {
    const r = await aiStudioReadiness(DATA_DIR);
    if (r.ok) flags.aiStudioReady = true;
  } catch { /* a readiness probe must never break the flags */ }
  try {
    const rates = readGoRates();
    if (rates && Object.keys(rates.models).length) flags.openCodeRates = rates;
  } catch { /* same: a meter must never break the flags */ }
  // The sixth kind, and the cheapest: is the Codex program on this machine.
  // DISK ONLY — existsSync over an override, PATH and the hashed install dir.
  // It deliberately does NOT ask whether the account is signed in, because
  // that answer lives behind account/read (measured 2026-12-24: 1.57s cold,
  // 0.55s warm, it starts the app-server and talks to ChatGPT's back end) and
  // every picker on the page polls this endpoint. The reasoning, and why this
  // differs from aiStudioReady above, is written at codexPresenceMeaning().
  try {
    if (resolveCodexExe().exe) flags[CODEX_PRESENCE_KEY] = true;
  } catch { /* same: a probe must never break the flags */ }
  // The fifth kind, and the one place the absence discipline does NOT apply:
  // these are not switches but facts about the account this process runs as,
  // so they are always present. (A missing home directory is not a thing that
  // happens; an omitted one would just send the interface back to guessing.)
  flags.machineDefaults = machineDefaults();
  return NextResponse.json(flags);
}
