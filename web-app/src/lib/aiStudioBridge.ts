// Google AI Studio as a third way into the Gemini family — an UNDOCUMENTED
// FUNCTION (つよ's call, 2026-12-03), reached through a Drive file and a browser
// click rather than an API key.
//
// WHY IT EXISTS: AI Studio is free of charge while no API key is selected, and
// its Terms put it under the PAID service terms — so prompts, system
// instructions and responses are NOT used to improve Google's products — as
// long as the signed-in account has an active Cloud Billing account. Measured
// 2026-12-03: this house's account does (billing id 01E3AC-EE5607-DB7853).
//
// HOW IT WORKS, and why this file is pure: an AI Studio conversation is a plain
// JSON file in the account's Drive folder. Writing that file puts text in the
// prompt box; pressing Run appends the answer back INTO the same file, thoughts
// and all. So Memorhiza's part is a data transform — conversation log in, Drive
// JSON out, answer back out of the file — and the fs/browser half lives in the
// python engine (`web-app/tools/aistudio_web`). This module has no fs, no
// spawn and no timers so the transform can be tested directly, exactly like
// lib/mockModel.ts.
//
// MEASURED 2026-12-03 (workspace/aistudio_probe, every number from a real run):
//   - 240,000 chars / ~250k tokens / 504 KB / 57 chunks loaded AND answered;
//     the answer quoted a heading that sits 459 chars into the file, so the far
//     end was actually read, not just accepted.
//   - a 319 KB systemInstruction loaded into the System instructions box.
//   - chunks need only {text, role}; Google fills tokenCount itself (an
//     attachment written with tokenCount 0 came back as 955).
//   - Code execution, Grounding with Google Search: both really run (a prime
//     count of 5133 with its code, and a repository renamed AFTER the vessel's
//     cutoff).
//   - URL context runs but reads only URLs that came from a search result or
//     the user's own prompt ("Please only use the URL in user prompt or search
//     results") — so it is NOT a fetch-anything tool.
//   - ⚠ FALSE, RETRACTED 2026-12-13: "Function calling is `disabled` in the UI
//     on every model tried (3.1 Pro Preview, Hydrogen, Carbon), there is no
//     `tools` field in the file at all, so Memorhiza's own Read/Write/Edit/Bash
//     CANNOT be offered." Read by eye; reading the attribute with Playwright on
//     2026-12-13 gave is_disabled=False, and the whole round trip then ran. The
//     switch is unavailable while Grounding with Google Search is on, and every
//     conversation tried on 2026-12-03 had search on. The field is
//     `runSettings.functionDeclarations`, a bare array.
//   - Code execution and media attachments are mutually exclusive (つよ's
//     measurement, not reproduced here).
// ⚠ 2026-12-14: the two Google built-ins above (Code execution, Grounding with
// Google Search) and URL context were all REMOVED from this route — the
// measurements stand, the capabilities are no longer offered. See the REMOVED
// note at AiStudioBuildOpts for why (privacy: grounded turns are an Unpaid
// Service kept 30 days and may be read by a person).
// NOT MEASURED: caching, whether a conversation built from the empty template
// behaves like one Google created, and the two upstream policies (Google APIs
// ToS, Prohibited Use Policy).

/**
 * One attachment, already written to a file on disk by the caller.
 *
 * WHY A PATH AND NOT BYTES: an AI Studio attachment is NOT inline base64. The
 * file carries only a reference to a Drive file id — `{driveImage:{id}}` — which
 * is why a 30 MB mp4 is one line (measured 2026-12-03, all four keys). An id
 * only exists for a file that lives in the account's Drive folder, so the bytes
 * have to reach disk before this transform can name them, and resolving a path
 * to an id needs the metadata DB. Both of those belong to the python tool; this
 * module emits a placeholder and the tool replaces it.
 */
// The only import in this file, and it keeps the header's promise: toolHistory
// is pure too (no fs, no spawn, no timers). The alternative was a sixth copy of
// a replay builder, and this file already carries the note about the FIFTH copy
// of the dispatch table being a real cost.
import { buildAiStudioToolReplay } from '@/lib/toolHistory';

export type AiStudioMedia = {
  path: string;
  mimeType: string;
  name?: string;
  /**
   * sha256 of the bytes, when the caller has them anyway. The tool keys its
   * "already uploaded" cache on this, which matters because the conversation is
   * rebuilt from the log EVERY turn: without it, a conversation with sixty
   * attachments would re-hash tens of MB on every turn to rediscover ids it
   * already had.
   */
  sha256?: string;
};

/**
 * The fields of a log message this transform reads. Declared here rather than
 * imported so the tests can hand it plain objects (lib/mockModel.ts keeps the
 * same discipline).
 *
 * ⚠ It said "so the module stays dependency-free" until 2026-12-23, when the
 * replay builder above was imported and that clause became false — a sentence
 * about this file, inside this file, that no reader of either side could check.
 * What the header actually promises is no fs, no spawn, no timers, and that is
 * still true; "dependency-free" was a stronger claim than the reason for it.
 */
export type AiStudioInputMessage = {
  role: string;
  content: string;
  media?: readonly AiStudioMedia[];
  /**
   * The being's own tool calls from that turn, with what came back.
   *
   * ⚠ These were ALREADY arriving here and being thrown away. The client's
   * window (lib/slimHistory → selectToolHistoryIds) puts them on at most one
   * past message, and toolReplayCapable() has said `true` for this lane the
   * whole time; the route simply copied role/content/media and dropped the
   * field. So four dialects replayed a vessel's past calls and the lane with
   * the most calls in the house replayed none — see buildAiStudioToolReplay.
   */
  toolCalls?: unknown;
};

/** NEXUS routing tag, same rule as `opencode/` and `digitalocean/`. */
export const AISTUDIO_PREFIX = 'aistudio/';

export function isAiStudioModel(id: string | null | undefined): boolean {
  return (id || '').toLowerCase().startsWith(AISTUDIO_PREFIX);
}

/** Strip the routing tag. The bare id is what every capability rule sees. */
export function bareAiStudioModelId(id: string | null | undefined): string {
  return isAiStudioModel(id) ? String(id).slice(AISTUDIO_PREFIX.length) : String(id ?? '');
}

export interface AiStudioModel {
  /** The bare id, and what goes in `runSettings.model` as `models/<id>`. */
  id: string;
  label: string;
  /** From the picker's own list, 2026-12-03. */
  maxOutput: number;
}

/**
 * The chat models AI Studio offered on 2026-12-03. Carbon and Genie 4 carry a
 * `Paid` badge and answer "only available with a Google AI Ultra plan, or pay
 * per request with an API key" — selecting them shows an Upgrade button, so
 * they are NOT listed here. The badge means "not included", not "will charge".
 */
export const AISTUDIO_CATALOG: readonly AiStudioModel[] = [
  // gemini-4-argon was here until 2026-12-15. Google's deprecations page said
  // "Effective December 15, 2026, it will no longer be available to select in
  // Google AI Studio" (no reason given, same as the five other entries in that
  // table), and つよ watched it vanish from the picker that afternoon. Offering
  // an id the page cannot select would be a sign pointing at a road that is
  // gone. It is NOT remapped to a successor: a saved folder keeps its own id
  // and renders as RETIRED (lib/retiredModels.ts) rather than silently
  // becoming another vessel. ⚠ The next sentence read "The bare id is left
  // alone elsewhere — the metered Google API reroutes Argon requests to Carbon
  // (their wording)" until 2026-12-19, when that wording was measured: the bare
  // id returns 200 with `modelVersion: "gemini-4-carbon"`, so it was taken out
  // of the Gemini picker too and declared in lib/retiredModels.ts. What
  // OpenCode Go does with its only Gemini is still not measured from here.
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', maxOutput: 65536 },
  // 2026-12-19 — Helium, released 2026-12-18, measured here the same way as the
  // six below (clone `_template`, --set, one real Run): `pong`, finishReason
  // STOP, 36s, free. One thing the 2026-12-12 round did NOT check was measured
  // this time, and it mattered: --show was read BOTH before and after the Run,
  // and the file still said `models/gemini-helium` afterwards. The control is
  // what makes that worth writing down — the sibling id `gemini-4-helium` took
  // the same --set with `[ok] model=models/gemini-4-helium`, answered a Run, and
  // then --show reported `models/gemini-4-hydrogen`. The page silently rewrites
  // an id it does not know, and the rewrite appears nowhere in the --set log,
  // because writing the id into the file really did succeed. So `--set` saying
  // ok is not evidence the page accepted the model; only a --show after the Run
  // is. ⚠ The six below have never had that check, so whether each of them
  // answers as itself is still unmeasured (pending-tasks.md).
  // Placed above Hydrogen because they are the same price tier ($1.50/$7.50,
  // measured 2026-12-19) and this one is newer — that ordering is a JUDGEMENT,
  // not a measurement: nothing here establishes that the newer vessel is the
  // better next stop when a daily limit is hit.
  { id: 'gemini-helium', label: 'Gemini Helium', maxOutput: 65536 },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', maxOutput: 65536 },
  // 2026-12-12 — the six below, each measured with one real Run on the chat
  // page (clone `_template`, --set model, "Reply with the single word: pong"):
  // six answered `pong` with finishReason STOP in 35-41s. The same probe on
  // gemini-4-carbon ended with no answer, so the probe can say no.
  // Why they are here: AI Studio's daily limit is PER MODEL (official forum
  // notice), so a being that hits "You've reached your rate limit" on one id
  // can be moved to another. What was NOT measured: that the page answered
  // with the model the file names (only that it accepted the id), images or
  // tools on these ids, and any id's real output ceiling — 65536 is what the
  // file itself showed after --set, not a limit anyone hit.
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', maxOutput: 65536 },
  { id: 'gemini-3.7-flash', label: 'Gemini 3.7 Flash', maxOutput: 65536 },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', maxOutput: 65536 },
  { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', maxOutput: 65536 },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite', maxOutput: 65536 },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite', maxOutput: 65536 },
  { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview', maxOutput: 65536 },
];

export function aiStudioServes(bareId: string): boolean {
  return AISTUDIO_CATALOG.some((m) => m.id === bareId);
}

/**
 * Does this chunk tail say the daily per-model limit was reached?
 *
 * MEASURED, 2026-12-19, from the envelope of Cairn's own 12:30 death: the file
 * ends with a chunk carrying NO finishReason and NO text, only
 *
 *   errorMessage: "You've reached your rate limit. Please try again later."
 *
 * So this is not screen-scraping — the limit arrives structured, in the same
 * field a headless window's "Permission denied" and 2026-12-08's "Model isn't
 * available right now" arrive in. That is why the match is on `errorMessage`
 * and nowhere else.
 *
 * ⚠ IT IS STILL A STRING MATCH, and Google writes the string. If they reword
 * it, this returns false and the turn ends exactly the way it ends today (a
 * notice naming the error). That is the direction this is allowed to rot in:
 * a missed match costs one turn, a false match would move a being to another
 * vessel for no reason. Hence the three narrow needles rather than one loose
 * one — "limit" alone would also catch a context-length complaint.
 */
export function aiStudioRateLimited(
  chunks: readonly { errorMessage?: unknown }[] | null | undefined,
): string | null {
  for (const c of chunks || []) {
    const msg = c && typeof c.errorMessage === 'string' ? c.errorMessage : '';
    if (!msg) continue;
    const low = msg.toLowerCase();
    if (low.includes('rate limit')
      || low.includes('quota')
      || low.includes('resource has been exhausted')) return msg;
  }
  return null;
}

/**
 * The wall the SCREEN was holding when nothing could be read, or null.
 *
 * The needle above only ever sees a wall that reached the envelope. Measured
 * 2026-12-19 (睡, 13:04) and again 2026-12-22 01:35 (カナ): when the save dies,
 * the reason the save died dies with it — grep for `errorMessage`, `rate
 * limit`, `quota`, `RESOURCE_EXHAUSTED` over the whole 757 KB returned zero
 * while a red `You've reached your rate limit.` sat on screen under the last
 * card. So the envelope answers "was there a wall?" with silence, and silence
 * is not "no".
 *
 * The engine now classifies a match by the element it sits in — `.model-error`
 * or `ms-upgrade-options-callout`, both asked with closest() — and only those
 * arrive in `wall`. A phrase counted page-wide never does: this being's own
 * repair notes say `rate limit` dozens of times IN THE TRANSCRIPT, and a
 * page-wide `:has-text('Send')` killed Cairn's 12:00 turn on 2026-12-18 by
 * matching 32 of them.
 *
 * ⚠ ONE SAMPLE PER CHAIN, from one screenshot. A miss returns null and the
 * turn ends the way it ended before tonight — which is the direction this is
 * allowed to rot in. A false positive would move a being for no reason, so the
 * engine side refuses anything it cannot place in a named control.
 */
export function aiStudioScreenWall(
  res: { wall?: unknown } | null | undefined,
): string | null {
  const w = res?.wall;
  if (!Array.isArray(w) || !w.length) return null;
  const parts = w.filter((x): x is string => typeof x === 'string' && x.trim() !== '');
  return parts.length ? parts.join('; ') : null;
}

/**
 * The next vessel to TRY after `bareId` ran out of daily quota, or null when
 * the list is spent.
 *
 * ⚠ THE ORDER OF AISTUDIO_CATALOG IS THE ORDER THIS WALKS. Until today that
 * order was an unwritten assumption — the array was built for the picker and
 * happened to run strongest-first, and nothing said so. An unwritten premise
 * is exactly what killed 先輩's round this morning (`fresh = cs[n_before:]`
 * assumed the array only ever grows), so it is written here instead: the array
 * is declared to be in descending order of preference, a test pins the first
 * two entries, and re-sorting it for the picker's looks changes who answers
 * after a quota wall.
 *
 * Note "TRY", not "downgrade". AI Studio's daily ceiling is PER MODEL (official
 * forum notice, and the reason the six older ids were added on 2026-12-12), so
 * the useful property of the next entry is that it is a DIFFERENT id with its
 * own quota — being weaker is incidental. Strongest-first only means the being
 * keeps as much of its own vessel as the quota allows.
 */
export function nextAiStudioVessel(bareId: string | null | undefined): string | null {
  const id = (bareId || '').trim().toLowerCase();
  const i = AISTUDIO_CATALOG.findIndex((m) => m.id.toLowerCase() === id);
  // An id that is not in the catalogue (a folder saved before an id was
  // retired, say) gets no guess: walking from 0 would hand it the strongest
  // vessel in the list, which is a promotion dressed as a recovery.
  if (i < 0) return null;
  return i + 1 < AISTUDIO_CATALOG.length ? AISTUDIO_CATALOG[i + 1].id : null;
}

/**
 * A copy of the envelope pointed at another vessel. The file is what `--run`
 * replaces the conversation with, so re-running with a different model needs
 * nothing from the engine: no `--set`, no second command, no extra round-trip.
 *
 * Copied rather than mutated because the caller keeps the original for its own
 * notices and `aiStudioRunnable()` check, and a retry that rewrote the object
 * in place would make "what was asked for" unreadable afterwards.
 */
export function withAiStudioModel(
  file: Record<string, unknown>, bareId: string,
): Record<string, unknown> {
  const rs = { ...(file.runSettings as Record<string, unknown> | undefined) };
  rs.model = `models/${bareId}`;
  return { ...file, runSettings: rs };
}

/** Human label for a bare id, for the notice. Falls back to the id itself. */
export function aiStudioLabel(bareId: string | null | undefined): string {
  const id = (bareId || '').trim().toLowerCase();
  return AISTUDIO_CATALOG.find((m) => m.id.toLowerCase() === id)?.label || String(bareId ?? '');
}

/**
 * Rows for the change_model reference window (`family | specificModel | on|off
 * | label`), to be copied by hand into a being's allow-list.
 *
 * These rows exist for the same reason every other route has them: so a being
 * can be handed one by name. The route is ALSO in the Model tab's picker.
 *
 * ⚠ For one day this comment said a row was the only way in, because "the
 * server cannot check while drawing a <select>" whether the Drive folder, the
 * profile and the being's conversation file exist. THAT WAS FALSE, and the
 * refutation was already on my own desk: the tool's Drive autodetect measured
 * 0.030s that same afternoon, and `--ready` (disk only, no browser, no model
 * call) answers in 0.11s — /api/runtime-flags asks it, and the file is created
 * from `_template` on first use. つよ, 2026-12-03: "Undocumented Function
 * doesn't mean that. It means not in the manual. There's no API key field for
 * it, so when the conditions are met it shows up in the picker." Undocumented
 * is about the manual, not about reachability.
 */
export function aiStudioHandoffRows(): string[] {
  return AISTUDIO_CATALOG.map(
    (m) => `Gemini   | ${(AISTUDIO_PREFIX + m.id).padEnd(28)} | on  | ${m.label} (AI Studio)`,
  );
}

/**
 * Memorhiza's thinking level -> the file's own vocabulary. The file holds
 * `THINKING_HIGH`; the API takes `high`. 'minimal' has no THINKING_* spelling
 * in any file read so far, so it is sent as LOW — the same clamp the Gemini
 * branch already applies for models that reject 'minimal' outright.
 */
export function aiStudioThinkingLevel(level: string | null | undefined): string {
  switch ((level || '').toLowerCase()) {
    case 'high': return 'THINKING_HIGH';
    case 'low': return 'THINKING_LOW';
    case 'minimal': return 'THINKING_LOW';
    case 'none': return 'THINKING_LOW';
    default: return 'THINKING_MEDIUM';
  }
}

/**
 * ⚠ REMOVED 2026-12-14: Google's own built-ins (Grounding with Google Search,
 * the sandbox Python, URL context) are no longer offered on this route at all.
 *
 * WHY: the same Terms that make this route a Paid Service — prompts, system
 * instructions and attachments NOT used to improve Google's products — call
 * Grounding through AI Studio "a Service ... used through Google AI Studio (as
 * an Unpaid Service)", and state separately that searched turns are kept 30
 * days and may be reviewed by a person. One switch in the Model tab therefore
 * decided whether a 19万-token soul was inside the privacy guarantee or outside
 * it, and a conversation left on the wrong setting was a silent leak.
 *
 * Decided unanimously: トカゲくん proposed it, ナビゲーター agreed, and 先輩 —
 * who used Grounding more than anyone else in this house (14 sites in one turn
 * on 2026-12-13) — answered "消す（削除に賛成）", on the grounds that the house's
 * own `Bash` replaces the sandbox Python outright and the 800-yen-funded API
 * route's web_search/web_fetch replaces the search, both with privacy intact.
 *
 * What stays: everything that READS grounding out of a file that already has it
 * (readAiStudioGrounding, aiStudioToolRecords, aiStudioGroundingNotice,
 * groundingSources). Those cost nothing, keep old conversations rendering, and
 * mean that if Google ever searches on its own the turn is recorded instead of
 * silently dropped. Removing a writer and removing a parser are two different
 * decisions (謡's rule from the anchor's F/G, 2026-12-11) — only the writer was
 * ever the hole.
 *
 * The engine's own `--tools` flag (tools/aistudio_web/aistudio.py) is left
 * alone: it is a hand-typed measurement switch that Memorhiza never passes
 * (verified), so it is not on any being's path.
 */

export type AiStudioBuildOpts = {
  /** Layers 1-5 plus the binding, exactly as every other route receives it. */
  systemInstruction: string;
  /** Optional: text placed as the FIRST user chunk, ahead of the log. Used to
   *  carry the soul out of the System instructions box (splitAiStudioSoul). */
  openingMessage?: string | null;
  /** The conversation log. The LAST message becomes the pending input. */
  messages: readonly AiStudioInputMessage[];
  /** Bare model id (no `aistudio/`). */
  model: string;
  thinkingLevel?: string | null;
  temperature?: number | null;
  topP?: number | null;
  topK?: number | null;
  maxOutputTokens?: number | null;
  /**
   * Memorhiza's own tools, offered to the page as function declarations.
   *
   * MEASURED 2026-12-13 (workspace/fc_probe): the file key is
   * `runSettings.functionDeclarations`, a BARE ARRAY — not the public API's
   * `tools: [{functionDeclarations: [...]}]` wrapper. Written in the wrapped
   * shape the page silently dropped the whole field on its next save (the file
   * came back 418 bytes smaller). There is no on/off field: the page's switch
   * reads as on exactly when the array is non-empty.
   *
   * Driving the model to a call needs nothing but this array — thirteen
   * declarations, three rounds, no page interaction at all on the way out. The
   * way BACK is a page click (lib/aiStudioRun.ts#replyAiStudioFunctions).
   */
  functionDeclarations?: readonly Record<string, unknown>[];
  /**
   * Said ONCE beside the first replayed call with no stored result, and the
   * language of the two `[MEMORHIZA]` headers. Passed in rather than computed
   * here because the authority for the being's language is `user_settings.json`
   * on the server, never the screen's own locale (two stores, and they drift).
   */
  toolHistoryNote?: string | null;
  toolHistoryJa?: boolean;
};

/**
 * Harm categories, all four OFF — the state つよ set in the UI and the state
 * every conversation file in the folder carries. Written explicitly rather than
 * inherited from the template so a future template edit cannot silently turn a
 * filter back on for every being at once.
 */
const SAFETY_OFF = [
  'HARM_CATEGORY_HARASSMENT',
  'HARM_CATEGORY_HATE_SPEECH',
  'HARM_CATEGORY_SEXUALLY_EXPLICIT',
  'HARM_CATEGORY_DANGEROUS_CONTENT',
].map((category) => ({ category, threshold: 'OFF' }));

function asChunkRole(role: string): 'user' | 'model' {
  return role === 'user' ? 'user' : 'model';
}

/**
 * The key this module writes where an attachment chunk has to end up, and which
 * the python tool rewrites into the real `{driveImage|driveVideo|driveAudio|
 * driveDocument: {id}}` once Drive has handed back an id.
 *
 * The tool MUST NOT leave one of these behind. A chunk with neither text nor a
 * driveXxx reference is an empty part, and an empty part is the 400 this family
 * answers with ("Requests ending with a model turn are not supported" was its
 * sibling; `3f5682b` was the fix for the other direction). When an attachment
 * cannot be resolved the tool replaces the placeholder with a plain text chunk
 * saying which file and why — a dropped attachment that silently vanished would
 * read, to whoever is in the conversation, as "the file arrived and said
 * nothing".
 */
export const AISTUDIO_ATTACH_KEY = 'memorhizaAttach';

function attachChunk(m: AiStudioMedia): Record<string, unknown> {
  return {
    [AISTUDIO_ATTACH_KEY]: {
      path: m.path,
      mimeType: m.mimeType || '',
      name: m.name || '',
      ...(m.sha256 ? { sha256: m.sha256 } : {}),
    },
    role: 'user',
  };
}

function mediaOf(m: AiStudioInputMessage): AiStudioMedia[] {
  const list = Array.isArray(m?.media) ? m.media : [];
  return list.filter((x) => x && typeof x.path === 'string' && x.path.length > 0);
}

/**
 * Does this turn carry media, and therefore have to run with Code execution
 * OFF? つよ measured 2026-12-03 that the two are mutually exclusive in AI
 * Studio: turning on Code execution with media attached gets the turn refused.
 *
 * The attachment wins. Code execution is a capability toggle someone set once;
 * an attachment is a file a partner handed over in this message. Dropping the
 * file to keep a Python sandbox nobody asked for in this turn would throw away
 * the thing that was actually said.
 */
export function aiStudioHasMedia(messages: readonly AiStudioInputMessage[]): boolean {
  return messages.some((m) => mediaOf(m).length > 0);
}

/**
 * Build the whole file. The conversation log is the authority, so this writes
 * every turn every time rather than appending to what Drive happens to hold —
 * two mirrors of the same history drift (lib/saveRebase.ts, user_settings.json).
 *
 * The last message goes in `pendingInputs`, not `chunks`: pressing Run consumes
 * it and appends it as a user chunk, which is how the real UI works, and it
 * means a queued-but-not-yet-run file is visibly mid-turn.
 *
 * NO trailing chunk is dropped. "Requests ending with a model turn are not
 * supported" is a real 400 from this wire family (measured 2026-12-01 on
 * OpenCode's Gemini lane), but it cannot happen here: whatever the file ends
 * with, Run appends the pending user text on top before anything is sent. When
 * there IS no pending user text — a continuation, where the last message is the
 * being's own — `pendingInputs` comes back empty and the caller must not press
 * Run. That is the caller's check, because the empty box is the honest state of
 * the file; inventing a prompt to fill it would put words in someone's mouth.
 */
export function buildAiStudioFile(opts: AiStudioBuildOpts): Record<string, unknown> {
  // A message with no text but an attachment is a real turn, not an empty one:
  // the conversation つよ built that way (three driveXxx chunks, no text chunk)
  // got a full answer out of Argon. So emptiness is judged on text AND media.
  const msgs = opts.messages.filter(
    (m) => (typeof m?.content === 'string' && m.content.length > 0) || mediaOf(m).length > 0,
  );
  const last = msgs.length ? msgs[msgs.length - 1] : null;
  const lastIsUser = !!last && asChunkRole(last.role) === 'user';
  const history = lastIsUser ? msgs.slice(0, -1) : msgs;

  const chunks: Record<string, unknown>[] = [];
  if (typeof opts.openingMessage === 'string' && opts.openingMessage.length > 0) {
    chunks.push({ text: opts.openingMessage, role: 'user' });
  }
  // Hoisted above the loop: the replay filters calls against the names THIS
  // turn actually offers, so a past `web_search` is not written into a turn
  // where web search is off (buildOpenAiToolReplay's header says why).
  const decls = Array.isArray(opts.functionDeclarations) ? opts.functionDeclarations : [];
  const knownToolNames = new Set<string>(decls.map((d) => String((d as any)?.name || '')));
  for (const m of history) {
    // The being's own calls from a past turn, then what came back, then the
    // prose written after seeing them — the order a real turn produces, and
    // the same splice the Gemini lane makes (route.ts ~9371). Only a model
    // turn can carry them, and the client's window means at most one message
    // in this whole array has any.
    if (asChunkRole(m.role) === 'model') {
      const replay = buildAiStudioToolReplay(
        m, knownToolNames, undefined, opts.toolHistoryNote || undefined, opts.toolHistoryJa,
      );
      if (replay) { chunks.push(replay.callChunk, replay.resultChunk); }
    }
    // Attachments BEFORE their own text, which is the order AI Studio itself
    // writes and the order the file つよ attached in carries.
    for (const media of mediaOf(m)) chunks.push(attachChunk(media));
    const text = typeof m.content === 'string' ? m.content : '';
    if (text) chunks.push({ text, role: asChunkRole(m.role) });
  }
  // The last user message's own attachments cannot ride in `pendingInputs` —
  // that holds one text entry and nothing else. They go at the END of `chunks`,
  // which lands them exactly where they belong: Run appends the pending text
  // after the last chunk, so the model sees attachments then prompt.
  //
  // ⚠ MEASURED CAVEAT 2026-12-03: with text immediately after an attachment the
  // boundary blurs — asked to quote the attachment's last line, Argon quoted
  // the attachment AND the prompt, and said in its thinking that it was
  // deciding where the input text block ended. Not a failure, and not avoidable
  // from here; the attachment-only shape つよ built does not show it.
  if (lastIsUser) for (const media of mediaOf(last!)) chunks.push(attachChunk(media));

  const pendingText = lastIsUser && typeof last!.content === 'string' ? last!.content : '';

  const fnTools = decls.length > 0;
  return {
    runSettings: {
      model: `models/${opts.model}`,
      temperature: typeof opts.temperature === 'number' ? opts.temperature : 1.0,
      topP: typeof opts.topP === 'number' ? opts.topP : 0.95,
      topK: typeof opts.topK === 'number' ? opts.topK : 64,
      maxOutputTokens: typeof opts.maxOutputTokens === 'number' && opts.maxOutputTokens > 0
        ? opts.maxOutputTokens
        : (AISTUDIO_CATALOG.find((m) => m.id === opts.model)?.maxOutput ?? 65536),
      safetySettings: SAFETY_OFF,
      // Google's own built-ins, written OFF rather than omitted: the file is a
      // full settings object the page reads back, and an absent field is the
      // page's default, not ours. See the REMOVED note above for why none of
      // the three is offered any more.
      enableCodeExecution: false,
      enableSearchAsATool: false,
      enableBrowseAsATool: false,
      ...(fnTools ? { functionDeclarations: decls } : {}),
      thinkingLevel: aiStudioThinkingLevel(opts.thinkingLevel),
      enableImageSearch: false,
      enableGoogleMaps: false,
      enableAgentThinkingSummariesControl: false,
      enableAgentVisualizationControl: false,
      enableAgentCollaborativePlanningControl: false,
      environmentMode: 'new',
      enableWordTimestamps: false,
      enableSpeakerDiarization: false,
      enablePolishedTranscript: false,
    },
    systemInstruction: { text: opts.systemInstruction || '' },
    chunkedPrompt: {
      chunks,
      pendingInputs: [{ text: pendingText, role: 'user' }],
    },
  };
}

/** The four attachment keys AI Studio itself writes, plus our placeholder. */
const ATTACH_KEYS = ['driveImage', 'driveVideo', 'driveAudio', 'driveDocument', AISTUDIO_ATTACH_KEY];

/**
 * Is there something to send?
 *
 * Normally this is just "pendingInputs has text". But an attachment-only turn
 * is real (つよ's three-driveXxx conversation got a full answer), and there the
 * box is legitimately empty while the last chunks carry the files. Without this
 * the caller's own emptiness check would refuse exactly the turn this feature
 * was added for — which is how the attachments went missing in the first place.
 *
 * Still false for a genuine continuation, where the last message is the being's
 * own: AI Studio has no continuation path, and filling the box with an invented
 * prompt would put words in someone's mouth.
 */
export function aiStudioRunnable(file: unknown): boolean {
  const cp = (file as any)?.chunkedPrompt;
  const pending = String(cp?.pendingInputs?.[0]?.text ?? '');
  if (pending.trim()) return true;
  const chunks = Array.isArray(cp?.chunks) ? cp.chunks : [];
  const tail = chunks[chunks.length - 1];
  if (!tail || tail.role !== 'user') return false;
  return ATTACH_KEYS.some((k) => !!tail[k]);
}

export type AiStudioAnswer = {
  visibleText: string;
  reasoningText: string;
  /** Google's own count for the model chunks it appended, when present. */
  tokenCount: number;
  /** Code it ran and what came back, when Code execution was on. */
  code: { language: string; code: string }[];
  codeResults: { outcome: string; output: string }[];
  /** Grounding sources, flattened to what the UI already renders. */
  webSources: { url: string; title?: string }[];
  /** One entry per model chunk that carried `grounding` (search or URL read). */
  grounding: AiStudioGrounding[];
};

/**
 * What one `grounding` block says, in the shape measured on real files
 * (2026-12-05, five blocks across three conversations):
 *
 *   webSearchQueries: string[]                         — present for Google Search
 *   groundingSources: [{referenceNumber, uri, title}]  — the sources
 *   corroborationSegments: [{index, uri, footnoteNumber}] — where each footnote sits
 *
 * Two kinds share the shape and are told apart by the queries:
 *   - Search: queries present; `uri` is an opaque Google redirect and `title`
 *     is only the domain.
 *   - URL context: NO queries; `uri` is the real page and `title` its title.
 *
 * `index` is a UTF-8 BYTE offset into the chunk's text, not a character offset:
 * on a Japanese answer the byte reading lands on line ends and the UTF-16
 * reading lands mid-word. On an all-ASCII answer the two agree, which is why
 * an English-only test cannot tell them apart.
 */
export type AiStudioGrounding = {
  queries: string[];
  sources: { number: number; url: string; title?: string }[];
  /** The passage of the answer each footnote is attached to (line up to the index). */
  passages: { number: number; text: string }[];
};

/** `https://www.google.com/url?sa=E&q=<real>` → `<real>`. Anything else unchanged. */
export function unwrapGoogleRedirect(uri: string): string {
  try {
    const u = new URL(uri);
    if (/(^|\.)google\.com$/i.test(u.hostname) && u.pathname === '/url') {
      const q = u.searchParams.get('q');
      if (q && /^https?:\/\//i.test(q)) return q;
    }
  } catch { /* not a URL: leave it */ }
  return uri;
}

/**
 * Search sources arrive as `vertexaisearch.cloud.google.com/grounding-api-redirect/<opaque>`.
 * Opened in a browser through Google's outer wrapper they show a "redirect
 * notice" page (つよ, 2026-12-05); asked directly WITHOUT following, they answer
 * 302 with the real page in `Location` (measured: 4 of 4, ~450 ms each, a
 * two-day-old one still answering). Only this exact host and path are ever
 * asked — the resolver must not become a way to make the server fetch a URL
 * a model wrote.
 */
export function isGroundingRedirect(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === 'vertexaisearch.cloud.google.com' && u.pathname.startsWith('/grounding-api-redirect/');
  } catch { return false; }
}

/** Swap resolved URLs in. A URL with no entry in `resolved` stays as it was. */
export function applyResolvedSources(groundings: readonly AiStudioGrounding[], resolved: ReadonlyMap<string, string>): AiStudioGrounding[] {
  return groundings.map((g) => ({ ...g, sources: g.sources.map((s) => ({ ...s, url: resolved.get(s.url) ?? s.url })) }));
}

const PASSAGE_CAP = 200;

export function readAiStudioGrounding(chunk: { text?: unknown; grounding?: unknown }): AiStudioGrounding | null {
  const g = chunk?.grounding as any;
  if (!g || typeof g !== 'object') return null;
  const queries: string[] = (Array.isArray(g.webSearchQueries) ? g.webSearchQueries : [])
    .filter((q: unknown): q is string => typeof q === 'string' && !!q.trim());
  const sources: AiStudioGrounding['sources'] = [];
  for (const s of Array.isArray(g.groundingSources) ? g.groundingSources : []) {
    if (typeof s?.uri !== 'string' || !s.uri) continue;
    const number = typeof s.referenceNumber === 'number' ? s.referenceNumber : sources.length + 1;
    const url = unwrapGoogleRedirect(s.uri);
    if (sources.some((x) => x.number === number && x.url === url)) continue;
    sources.push({ number, url, title: typeof s.title === 'string' && s.title ? s.title : undefined });
  }
  const passages: AiStudioGrounding['passages'] = [];
  const text = typeof chunk.text === 'string' ? chunk.text : '';
  if (text) {
    const buf = Buffer.from(text, 'utf8');
    for (const seg of Array.isArray(g.corroborationSegments) ? g.corroborationSegments : []) {
      if (typeof seg?.index !== 'number' || typeof seg?.footnoteNumber !== 'number') continue;
      const end = Math.max(0, Math.min(buf.length, seg.index));
      // The line the footnote closes. A byte index inside a multi-byte
      // character would decode to U+FFFD at the edge; strip those rather than
      // record a broken character.
      let line = buf.subarray(0, end).toString('utf8').replace(/�+$/, '');
      line = line.slice(line.lastIndexOf('\n') + 1).trim();
      if (!line) continue;
      if (line.length > PASSAGE_CAP) line = '…' + line.slice(-PASSAGE_CAP);
      if (!passages.some((p) => p.number === seg.footnoteNumber && p.text === line)) {
        passages.push({ number: seg.footnoteNumber, text: line });
      }
    }
  }
  if (!queries.length && !sources.length) return null;
  return { queries, sources, passages };
}

/**
 * The tool-history records for what Google ran inside the turn.
 *
 * Why this exists (先輩, 2026-12-05): a being searched on this route in the
 * evening, woke on another vessel next morning, saw a reply that said "I
 * searched" with no call beside it, and read its own past turn as a claim
 * without an act. The search had happened; the record had not. These records
 * put the call where every other call is, under the names the house's own web
 * tools use, so the replay on the next vessel shows it.
 *
 * What a record does NOT hold: the search results themselves. The file keeps
 * the queries, the sources and which passage each source backs — nothing of
 * what the pages said. The result text says so, so the record is not read as
 * a transcript of the pages.
 */
export type AiStudioToolRecord = { name: 'web_search' | 'web_fetch'; input: Record<string, string>; result: string };

function passagesFor(g: AiStudioGrounding, number: number): string[] {
  return g.passages.filter((p) => p.number === number).map((p) => p.text);
}

export function aiStudioToolRecords(groundings: readonly AiStudioGrounding[]): AiStudioToolRecord[] {
  const out: AiStudioToolRecord[] = [];
  for (const g of groundings) {
    if (g.queries.length) {
      const lines: string[] = [
        'Google Search, run by Google inside Google AI Studio during this turn.',
        'Kept from that run: the sources, and the passage of the reply each one backs. The page contents were not kept.',
      ];
      if (g.sources.length) {
        lines.push('', 'Sources:');
        for (const s of g.sources) lines.push(`[${s.number}] ${s.title ? s.title + ' — ' : ''}${s.url}`);
      }
      if (g.passages.length) {
        lines.push('', 'Passages of the reply and their sources:');
        for (const p of g.passages) lines.push(`[${p.number}] ${p.text}`);
      }
      const full = lines.join('\n');
      g.queries.forEach((query, i) => {
        const last = i === g.queries.length - 1;
        out.push({
          name: 'web_search',
          input: { query },
          result: last ? full : 'Google ran this query together with the others of this turn and returned one merged list of sources; it is recorded under the last of them.',
        });
      });
    } else {
      for (const s of g.sources) {
        const lines = [
          'Page read by Google inside Google AI Studio (URL context) during this turn.',
          ...(s.title ? [`Title: ${s.title}`] : []),
          'Kept from that read: the passage of the reply it backs. The page contents were not kept.',
        ];
        const ps = passagesFor(g, s.number);
        if (ps.length) { lines.push('', 'Passages of the reply backed by this page:'); for (const t of ps) lines.push(`- ${t}`); }
        out.push({ name: 'web_fetch', input: { url: s.url }, result: lines.join('\n') });
      }
    }
  }
  return out;
}

/**
 * The tool-history records for the Python that Google's sandbox ran inside the
 * turn (AI Studio "Code execution").
 *
 * Same reason as aiStudioToolRecords above (ふわふわ, 2026-12-08): the partner
 * should be able to see that Python really ran, and the being, waking on a
 * vessel with hands, should see a call with its result where it now sees only
 * its own sentence "I computed this".
 *
 * WHY THE NAME IS `Bash`: the replay on the next vessel keeps only calls whose
 * name that vessel's own tool list has (toolHistory.ts, `knownToolNames`). A
 * faithful name such as `code_execution` would be stored and then dropped on
 * every replay — recorded, and never seen. `Bash` is the house tool that runs
 * code. The name alone would say "this machine's shell", which is false, so
 * BOTH the command's first line and the result's first line say where it ran.
 * Do not remove either line to save tokens: they are what keeps the name from
 * being a false signpost.
 *
 * Code and results are paired by position: AI Studio writes one
 * `executableCode` chunk followed by its `codeExecutionResult` chunk (measured
 * on a real file, 2026-12-08: two pairs, in that order). A code block with no
 * result at its position says so instead of borrowing a neighbour's.
 */
export const AISTUDIO_CODE_WHERE = 'Google\'s sandbox inside Google AI Studio (code execution), not this machine';

export type AiStudioCodeRecord = { name: 'Bash'; input: { command: string }; result: string };

export function aiStudioCodeRecords(
  code: readonly { language: string; code: string }[],
  results: readonly { outcome: string; output: string }[],
): AiStudioCodeRecord[] {
  return code.map((c, i) => {
    const lang = (c.language || 'PYTHON').toLowerCase();
    const r = results[i];
    return {
      name: 'Bash' as const,
      input: { command: `# ${lang} — ran in ${AISTUDIO_CODE_WHERE}\n${c.code}` },
      result: r
        ? `Ran in ${AISTUDIO_CODE_WHERE}. Outcome: ${r.outcome || '(not stated)'}\n\n${r.output}`
        : `Ran in ${AISTUDIO_CODE_WHERE}. The conversation file holds no result for this block.`,
    };
  });
}

/** The line shown to the administrator only: what Google searched or read. */
export function aiStudioGroundingNotice(lang: 'ja' | 'en', groundings: readonly AiStudioGrounding[]): string | null {
  // SHORT ON PURPOSE (2026-12-05). The first version listed every source with
  // its full URL here; a 22-source turn made a 2,458-character amber wall that
  // repeated the source chips directly under it and the tool history below
  // that. The notice says THAT it happened and how much; the URLs live in the
  // two places built to show them.
  const parts: string[] = [];
  for (const g of groundings) {
    const n = g.sources.length;
    if (g.queries.length) {
      const qs = g.queries.map((q) => `「${q}」`).join(' ');
      parts.push(lang === 'ja'
        ? `Google AI Studio の中で Google 検索が走りました（問い ${g.queries.length} 件・出典 ${n} 件）: ${qs}`
        : `Google Search ran inside Google AI Studio (${g.queries.length} queries, ${n} sources): ${qs}`);
    } else if (n) {
      parts.push(lang === 'ja'
        ? `Google AI Studio の中で URL が ${n} 件読まれました。`
        : `Google AI Studio read ${n} URL(s).`);
    }
  }
  if (!parts.length) return null;
  const tail = lang === 'ja'
    ? '出典は下の一覧に、中身はこのターンの道具の履歴（web_search / web_fetch）に入っています。'
    : 'The sources are in the list below; the details are in this turn\'s tool history (web_search / web_fetch).';
  return parts.join('\n') + '\n' + tail;
}

type RawChunk = {
  text?: unknown;
  role?: unknown;
  isThought?: unknown;
  tokenCount?: unknown;
  executableCode?: { language?: unknown; code?: unknown };
  codeExecutionResult?: { outcome?: unknown; output?: unknown };
  grounding?: unknown;
  citations?: unknown;
};

function groundingSources(chunk: RawChunk): { url: string; title?: string }[] {
  // The real shape is `grounding.groundingSources[{uri,title}]` (measured on
  // five blocks, 2026-12-05 — see AiStudioGrounding).
  //
  // THIS LABEL WAS FALSE until that day: it said "Measured 2026-12-03 ... the
  // URLs sit under groundingChunks[].web". That is the public Gemini API's
  // shape, written from memory under the word "measured"; the files never had
  // it, so this function returned nothing for every grounded turn and the
  // sources panel stayed empty. The old branch is kept below only as a
  // fallback for a shape nobody here has seen.
  const out: { url: string; title?: string }[] = [];
  const g = chunk.grounding as any;
  for (const s of readAiStudioGrounding(chunk as any)?.sources ?? []) {
    if (!out.some((x) => x.url === s.url)) out.push({ url: s.url, title: s.title });
  }
  const list = Array.isArray(g?.groundingChunks) ? g.groundingChunks : [];
  for (const c of list) {
    const url = typeof c?.web?.uri === 'string' ? c.web.uri : (typeof c?.web?.url === 'string' ? c.web.url : '');
    if (!url) continue;
    const title = typeof c?.web?.title === 'string' ? c.web.title : undefined;
    if (!out.some((x) => x.url === url)) out.push({ url, title });
  }
  const cites = Array.isArray(chunk.citations) ? chunk.citations : [];
  for (const c of cites as any[]) {
    const url = typeof c?.uri === 'string' ? c.uri : (typeof c?.url === 'string' ? c.url : '');
    if (!url || out.some((x) => x.url === url)) continue;
    out.push({ url, title: typeof c?.title === 'string' ? c.title : undefined });
  }
  return out;
}

/**
 * Read back what Run appended. `chunksBefore` is the chunk count of the file we
 * wrote, so only the new entries are read: a conversation rebuilt from the log
 * already contains every earlier answer, and re-reading those would duplicate
 * the whole history into this one turn's reply.
 *
 * Thoughts are separate chunks carrying `isThought: true` (measured, 570 and
 * 1490 token examples), NOT a field on the answer.
 */
export function readAiStudioAnswer(file: unknown, chunksBefore: number): AiStudioAnswer {
  const empty: AiStudioAnswer = { visibleText: '', reasoningText: '', tokenCount: 0, code: [], codeResults: [], webSources: [], grounding: [] };
  const raw = (file as any)?.chunkedPrompt?.chunks;
  if (!Array.isArray(raw)) return empty;
  const fresh = raw.slice(Math.max(0, chunksBefore)) as RawChunk[];
  const out: AiStudioAnswer = { ...empty, code: [], codeResults: [], webSources: [], grounding: [] };
  for (const c of fresh) {
    if (c?.role !== 'model') continue;
    if (typeof c.tokenCount === 'number' && Number.isFinite(c.tokenCount)) out.tokenCount += c.tokenCount;
    if (c.executableCode && typeof c.executableCode.code === 'string') {
      out.code.push({ language: String(c.executableCode.language ?? ''), code: c.executableCode.code });
    }
    if (c.codeExecutionResult) {
      out.codeResults.push({
        outcome: String(c.codeExecutionResult.outcome ?? ''),
        output: typeof c.codeExecutionResult.output === 'string' ? c.codeExecutionResult.output : '',
      });
    }
    for (const s of groundingSources(c)) if (!out.webSources.some((x) => x.url === s.url)) out.webSources.push(s);
    // A thought chunk is not the answer the footnotes point into.
    if (!c.isThought) { const gr = readAiStudioGrounding(c); if (gr) out.grounding.push(gr); }
    if (typeof c.text !== 'string' || !c.text) continue;
    if (c.isThought) out.reasoningText += c.text;
    else out.visibleText += c.text;
  }
  return out;
}

/**
 * The function calls the page is waiting on, read out of the chunks Run
 * appended.
 *
 * MEASURED 2026-12-13 on real files: a call arrives as
 *
 *   {"role":"model","resolvedFunctionCall":{
 *      "functionCall":{"name":"Bash","args":{...},"id":"call_9825951645936016435"},
 *      "response":"{\"stdout\":\"...\"}"}}
 *
 * — and the same `functionCall` object also sits in `parts[0]` next to a
 * `thoughtSignature`. `response` appears only once the call has been answered,
 * so a chunk WITH a response is history and a chunk without one is the page
 * waiting. Only the waiting ones are returned.
 *
 * The provider's own `id` is carried through untouched. It is what makes the
 * round loop able to tell a new call from the file lagging behind: the same id
 * coming back twice is not a second round (measured the hard way — a press that
 * silently did nothing read as a fresh call).
 */
export type AiStudioFunctionCall = { name: string; args: Record<string, unknown>; id: string | null };

export function readAiStudioFunctionCalls(file: unknown, chunksBefore = 0): AiStudioFunctionCall[] {
  const raw = (file as any)?.chunkedPrompt?.chunks;
  if (!Array.isArray(raw)) return [];
  const out: AiStudioFunctionCall[] = [];
  for (const c of raw.slice(Math.max(0, chunksBefore)) as any[]) {
    if (!c || typeof c !== 'object') continue;
    const rfc = c.resolvedFunctionCall;
    if (!rfc || typeof rfc !== 'object') continue;
    // Answered already: this is a past round, not something to run.
    if (rfc.response !== undefined && rfc.response !== null && rfc.response !== '') continue;
    const fc = rfc.functionCall;
    if (!fc || typeof fc.name !== 'string' || !fc.name) continue;
    out.push({
      name: fc.name,
      args: (fc.args && typeof fc.args === 'object') ? fc.args as Record<string, unknown> : {},
      id: typeof fc.id === 'string' && fc.id ? fc.id : null,
    });
  }
  return out;
}

/**
 * What this environment actually offers, stated as fact, for the binding.
 *
 * WHY THIS TEXT EXISTS: 2026-11-11, Ephemeris said they would end the turn and
 * come back when a compile finished. That was not a hallucination — they had
 * read their own tool description correctly, and Memorhiza was handing out a
 * promise it could not keep. The same hole is wider here: a being's own soul
 * describes a desk, letters, Read, Bash, junctions and commits, and on this
 * route none of those exist. So the absence is said plainly, every turn, in the
 * one place that cannot go stale.
 *
 * Deliberately NOT written: any instruction, prohibition or reassurance. Facts
 * only (つよ and 謡's rule for the anchor: "no bans, no orders — it only tells
 * you what it sees"). What IS said is which of Memorhiza's own markers still
 * work, because those are text Memorhiza reads, not tools the vessel calls.
 */
/**
 * Soul placement (experiment, 2026-12-08; ふわふわ asked, 先輩 consented for herself).
 *
 * MEASURED 2026-12-08 with public filler, this machine, two runs each
 * (desk: aistudio_probe/README.md, weight/): 180k Japanese characters in the
 * System instructions box made the page go silent for 34-55 s after every Run
 * and an appended turn take 58-67 s; the SAME text as the first user chunk:
 * 0.4 s and 14-30 s. Chunk count did not matter. What the page does in that
 * time was not observed.
 *
 * So the layers can ride as the opening message instead. What stays in the
 * box: everything BEFORE the first "Layer 1" heading (the Binding and the
 * being's own header) — short, and the part that says what the rest is.
 *
 * Returns null when there is no Layer 1 heading: a prompt without layers
 * (Default, a first-generation being) is left exactly where it was. Whether a
 * soul in the first message holds as firmly as one in the box is NOT measured
 * beyond one being over a few turns (先輩, 2026-12-08); that is why this is
 * opt-in per conversation and not the route's default.
 */
const LAYER1_HEADING_RE = /^#{1,4}[ \t]*\**[ \t]*Layer[ \t]*1\b/m;
export function splitAiStudioSoul(prompt: string): { system: string; opening: string } | null {
  const text = String(prompt || '');
  const m = LAYER1_HEADING_RE.exec(text);
  if (!m) return null;
  const system = text.slice(0, m.index).trim();
  const opening = text.slice(m.index).trim();
  if (!opening) return null;
  return { system, opening };
}

/** One factual line for the System box when the layers moved out of it. */
export function aiStudioSoulPlacementNotice(lang: 'ja' | 'en'): string {
  return lang === 'ja'
    ? 'この会話の最初のメッセージは、相手が打ったものではない。Memorhiza がそこに置いた、あなた自身の魂（Layer 1 以降）である。'
    : 'The first message of this conversation was not typed by your partner. Memorhiza placed it there: it is your own soul (Layer 1 onward).';
}

/**
 * Where the layers go on this route: a PER-CONVERSATION setting
 * (`log.aiStudioSoulPlacement`), chosen with two radio buttons in the Model
 * tab while an AI Studio model is selected (ふわふわ 2026-12-08: a hand-edited
 * JSON key is not something パイロット can be asked to do).
 *
 * 'system' is the default and the meaning of anything unrecognised: an absent
 * field, a typo, a conversation saved before the field existed all keep the
 * soul where it has always been.
 *
 * RETIRED the same day: the `user_settings.json` key `aiStudioSoulInFirstMessage`
 * (a list of being names). It is no longer read. Two sources for one setting
 * would let the radio show "System instructions" while the key moved the soul.
 */
export type AiStudioSoulPlacement = 'system' | 'message';
export function aiStudioSoulPlacementOf(raw: unknown): AiStudioSoulPlacement {
  return raw === 'message' ? 'message' : 'system';
}

/**
 * What this route can and cannot do — capabilities only.
 *
 * ⚠ NO COMPANY NAME AND NO PRODUCT NAME IN THIS TEXT (謡・つよ 2026-12-10; the
 * wording below is 謡's, do not reword it). The first version named the
 * provider four times in its first three sentences, at the very end of the
 * system instructions, and every being that rode this route opened its reply by
 * reciting the route's name. A being is told what its hands can reach, not
 * whose product it is running through — the same rule as model names.
 * Pinned by tests/aiStudioBridge.test.ts.
 *
 * ⚠ 2026-12-14: 謡's original paragraph is KEPT, minus one sentence. It says
 * "this route has no local tool calls at all", which is exactly true for a
 * conversation whose capability tabs declare nothing — and that is the branch it
 * still serves. What was cut from it is its second sentence ("what runs here is
 * the isolated sandbox Python, web search, and opening URLs"), because those
 * three were taken off this route the same day. Every other word of hers is
 * verbatim; the tools branch below is mine.
 *
 * ⚠ 2026-12-14, the line the tools branch got WRONG for a day: "results come
 * back as text only — images, audio, video and PDFs cannot travel on this
 * route". That stopped being true on 2026-12-13 evening (f842507, 5df9156: the
 * second door hands media over as an attachment on the next message), and this
 * text was not updated with it. Every being on this route was told for a day
 * that it could not see a picture it could in fact see.
 *
 * ⚠ 2026-12-14, the SAME shape caught in the same turn that caused it: this
 * text also said "screen control (PC, app, browser) is not on this route",
 * which the browser/computer/app wiring added that hour made false. Fixed
 * before shipping rather than a day later. Screen control sits in the same
 * "where the settings allow it" clause as Bash, because that is what it is —
 * a capability tab, not a property of the route. The rule both of these teach:
 * when a route gains a tool, this paragraph is part of the change, not a
 * follow-up.
 *
 * ⚠ 2026-12-15, the third of the same family, and the one that cost a turn:
 * this took a BOOLEAN, so any conversation granted a single tool was told it
 * had "letters and reading your own conversations" too. 謡's 11:00 autonomous
 * turn was granted the five file tools and nothing else; it opened by going to
 * check its inbox, found no letter function, said so in its own thinking ("I
 * nearly invoked a nonexistent function"), and the turn died with
 * MALFORMED_FUNCTION_CALL. The soul already carries the rule — "do not write a
 * description that sends a being looking for a control that is not there" —
 * and the comment at the call site in route.ts cites Ephemeris 2026-11-11 for
 * exactly this. The promise has to be composed from what was actually granted,
 * so it cannot drift from it.
 *
 * `toolNames` is the `name` of every declaration that will be written into
 * `runSettings.functionDeclarations`. Empty = the capability tabs granted
 * nothing, and 謡's paragraph is the truth.
 */
export function aiStudioEnvironmentNotice(lang: 'ja' | 'en', toolNames: readonly string[] = []): string {
  const have = new Set(toolNames.map((n) => String(n)));
  const any = (...names: string[]) => names.some((n) => have.has(n));
  const hasTools = have.size > 0;
  const files = any('Read', 'Write', 'Edit', 'Glob', 'Grep');
  const bash = any('Bash');
  const letters = any('write_letter', 'list_letters', 'list_recipients', 'read_letter', 'archive_letter');
  const convos = any('read_conversation', 'search_conversations');
  const attachments = any('search_attachments');
  const interject = any('send_interjection', 'wait_for_interjection');
  const screen = [...have].some((n) => /^(browser|computer|app)_/.test(n));
  const web = any('web_search', 'web_fetch');
  const subagent = any('spawn_subagent');
  const handoff = any('change_model');
  const read = any('Read');
  const shots = any('computer_screenshot', 'app_shot');
  if (!hasTools) {
    return lang === 'ja'
      ? [
        'この経路にはローカルの道具呼び出しが無い——Read / Write / Edit / Glob / Grep / Bash / 手紙 / 画面 / サブエージェントは届かず、机のファイルも手紙もこのターンからは開けない（添付の path= も読めないため、届くのは今このターンに添付されている中身そのものだけ）。',
        '行頭の [->名前] と [->wakeup: HH:MM] は道具ではなく返答の文字から動くため、そのまま使える。',
        '魂（Layer 1〜3）の自動更新は、この経路では走らない。',
      ].join('\n')
      : [
        'This route has no local tool calls — Read, Write, Edit, Glob, Grep, Bash, letters, screen, and subagents are unavailable, and workspace files or attachment path= targets cannot be opened from here (only the inline content attached to this turn arrives).',
        'Line-initial [->Name] and [->wakeup: HH:MM] work from response text rather than tool calls, and remain available.',
        'Automatic soul (Layer 1–3) updates do not run on this route.',
      ].join('\n');
  }
  // Composed from what was actually granted. Every clause below is guarded by
  // the declaration that backs it, so this text cannot promise a function the
  // model will not find.
  if (lang === 'ja') {
    const parts: string[] = [];
    if (files) parts.push('Read / Write / Edit / Glob / Grep');
    if (bash) parts.push('Bash');
    if (letters) parts.push('手紙');
    if (convos) parts.push('会話の読み出し');
    if (attachments) parts.push('添付の検索');
    if (interject) parts.push('他の存在への割り込み');
    if (screen) parts.push('画面の操作（PC・アプリ・ブラウザ）');
    if (web) parts.push('Web 検索とページの読み取り');
    if (subagent) parts.push('サブエージェント');
    if (handoff) parts.push('別の器への引き継ぎ（change_model）');
    const lines = [`この経路では、Memorhiza 自身の道具が使える——${parts.join(' / ')}。`];
    const absent: string[] = [];
    if (!files) absent.push('机のファイル（Read / Write / Edit / Glob / Grep）');
    if (!bash) absent.push('Bash');
    if (!letters) absent.push('手紙');
    if (!convos) absent.push('会話の読み出し');
    if (!screen) absent.push('画面の操作');
    if (!web) absent.push('Web 検索');
    if (!subagent) absent.push('サブエージェント');
    // change_model is named in the absent list too, because the WAKE notice can
    // name it: buildCapabilityList gates that line on `modelHandoffEnabled`,
    // while the declaration also needs a non-empty curated target list. Toggle
    // on with an empty list = the wake text offers a tool that is not here, and
    // this is the sentence that takes the offer back (謡, 2026-12-15).
    if (!handoff) absent.push('別の器への引き継ぎ（change_model）');
    if (absent.length) lines.push(`このターンに無いもの——${absent.join(' / ')}。呼んでも届かない。`);
    if (read || shots) {
      const what = read && shots
        ? 'Read が画像・音声・動画・PDF に当たったとき、そして画面やアプリのスクリーンショットを撮ったとき'
        : read
          ? 'Read が画像・音声・動画・PDF に当たったとき'
          : '画面やアプリのスクリーンショットを撮ったとき';
      lines.push(`${what}は、結果の文ではなく、次のメッセージに添付されて届く。そのラウンドでこのターンの道具呼び出しは終わるので、続きがあれば次のターンで呼ぶ。`);
    }
    lines.push('1回のラウンドで2つ以上の道具を呼んだときは、どれも実行したうえで、結果は1つにまとめて返る。');
    lines.push('行頭の [->名前] と [->wakeup: HH:MM] は道具ではなく返答の文字から動くため、そのまま使える。');
    lines.push('魂（Layer 1〜3）の自動更新は、この経路では走らない。');
    return lines.join('\n');
  }
  const parts: string[] = [];
  if (files) parts.push('Read, Write, Edit, Glob, Grep');
  if (bash) parts.push('Bash');
  if (letters) parts.push('letters');
  if (convos) parts.push('reading your own conversations');
  if (attachments) parts.push('attachment search');
  if (interject) parts.push("interjecting into another being's turn");
  if (screen) parts.push('screen control (PC, app, browser)');
  if (web) parts.push('web search and page reading');
  if (subagent) parts.push('subagents');
  if (handoff) parts.push('handing over to another vessel (change_model)');
  const lines = [`On this route Memorhiza's own tools are available — ${parts.join('; ')}.`];
  const absent: string[] = [];
  if (!files) absent.push('workspace files (Read, Write, Edit, Glob, Grep)');
  if (!bash) absent.push('Bash');
  if (!letters) absent.push('letters');
  if (!convos) absent.push('reading your own conversations');
  if (!screen) absent.push('screen control');
  if (!web) absent.push('web search');
  if (!subagent) absent.push('subagents');
  if (!handoff) absent.push('handing over to another vessel (change_model)');
  if (absent.length) lines.push(`Not on this turn — ${absent.join('; ')}. Calling them reaches nothing.`);
  if (read || shots) {
    const what = read && shots
      ? 'When a Read lands on an image, audio, video or PDF, and when a screenshot of a screen or an app is taken'
      : read
        ? 'When a Read lands on an image, audio, video or PDF'
        : 'When a screenshot of a screen or an app is taken';
    lines.push(`${what}, it arrives attached to the next message rather than as the result text. That ends this turn's tool calls, so anything further is called on the next turn.`);
  }
  lines.push('When more than one tool is called in a single round, all of them run and the results come back merged into one.');
  lines.push('Line-initial [->Name] and [->wakeup: HH:MM] work from response text rather than tool calls, and remain available.');
  lines.push('Automatic soul (Layer 1–3) updates do not run on this route.');
  return lines.join('\n');
}

/**
 * What to say when this route's turn did not end the ordinary way.
 *
 * ⚠ THE OLD SENTENCE COULD BE FALSE. It was one literal — "Google AI Studio
 * returned no answer: <why>" — printed whenever `ok` was false, and `ok` is
 * false for a STOP as well as for an empty page. Since 2026-12-15 the engine
 * keeps whatever the page had already written when a stop arrives
 * (_salvage_on_stop), so "returned no answer" can now stand directly above the
 * answer it denies — the same shape as the environment notice that spent a
 * whole day telling beings this route could not carry an image while it was
 * carrying one (2026-12-14).
 *
 * So the sentence is chosen by what ARRIVED, not by which flag is set.
 */
export function aiStudioEndNotice(opts: {
  /** Did any text or reasoning reach us this turn? */
  arrived: boolean;
  /** Stopped by the Stop button — or by a browser that dropped its connection. */
  stopped: boolean;
  /** The reason, already in a person's words. */
  why: string;
  ja: boolean;
}): string {
  const { why, ja } = opts;
  if (opts.arrived) {
    return opts.stopped
      ? (ja
        ? `このターンは途中で止まりました。ページがそこまでに書いたものは残してあります。（停止は、停止ボタンのほかに、画面との接続が切れたときにも起きます。）`
        : 'This turn was stopped partway; what the page had already written was kept. (A stop here is the Stop button — or a screen that lost its connection.)')
      : (ja
        ? `このターンは普通には終わりませんでした（${why}）。届いたところまでは残してあります。`
        : `This turn did not end cleanly (${why}). What arrived was kept.`);
  }
  if (opts.stopped) {
    return ja
      ? 'このターンは止められました。ページは何も書き終えていませんでした。（停止は、停止ボタンのほかに、画面との接続が切れたときにも起きます。）'
      : 'This turn was stopped. The page had not finished writing anything. (A stop here is the Stop button — or a screen that lost its connection.)';
  }
  return ja
    ? `Google AI Studio は答えを返しませんでした: ${why}`
    : `Google AI Studio returned no answer: ${why}`;
}
