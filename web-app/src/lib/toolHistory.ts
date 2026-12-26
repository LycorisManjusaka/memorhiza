/**
 * Replaying a model's OWN past tool calls back to it across turn boundaries.
 *
 * WHY THIS EXISTS. Until now `toolCalls` was display-only: the client built it
 * from SSE events, stored it in the log, rendered it in the bubble, and the
 * cross-turn history assembly never put it on the wire. So a vessel that spent
 * its last turn calling Write four times read a past self that only *talked* —
 * and a weak-handed vessel imitates what it reads.
 *
 * Measured against the live MiniMax API on a frozen degraded fixture (three
 * rounds of performing-the-work-in-prose and failing), judged on the wire
 * response and never on the model's words:
 *
 *   prose only (the old wire)            1 / 16 emitted a tool call
 *   window 1, unpaired tool_calls        9 / 10
 *   window 1, paired w/ placeholder     10 / 10   <- shipped
 *   all turns, paired w/ placeholder     8 / 10
 *   all turns, paired w/ real result    10 / 10
 *
 * WHAT THIS TABLE DOES NOT MEASURE. Every row counts one thing: whether a call
 * was EMITTED. The opposite failure — emitting nothing and narrating results
 * that were never received — is not on it. Utai hit exactly that on 2026-11-08
 * (see TOOL_HISTORY_PLACEHOLDER). So read the 10/10 as "the vessel reaches for
 * the tool", never as "the placeholder is harmless". And note the row that
 * drops to 8/10: more placeholders, worse. It was shipped as evidence that a
 * window of one SUFFICES; it is also evidence that a placeholder COSTS.
 *
 * Three decisions fall out of that table:
 *
 *  1. A WINDOW OF ONE IS ENOUGH. Restoring every stored call costs +395.7% of
 *     prose characters on my own logs (worst conversation +638.7%) and buys
 *     nothing over window 1. The imitation loop runs off the *recent* past.
 *  2. PAIR THE CALLS. An unpaired `assistant{tool_calls}` is a relaxation that
 *     MiniMax tolerates, but this assembly serves ~10 providers (LM Studio,
 *     Qwen, DeepSeek, GLM, Grok, Cohere, MiniMax, Meta, Seed, ChatGPT) and the
 *     OpenAI shape documents calls as paired. A paired replay is legal by
 *     shape everywhere, needs no per-provider measurement — and measured
 *     higher, not lower. There is no case for shipping the relaxation.
 *  3. A PLACEHOLDER IS WHAT EXISTS. No log in this house has ever stored what a
 *     tool returned (re-counted 2026-11-08: 63,506 calls, 320 logs, zero result
 *     fields), so a placeholder is all existing logs can produce — and it
 *     scored 10/10 for EMITTING a call, level with the real result text. That
 *     is not the same as harmless: see the note above the table, and the one on
 *     TOOL_HISTORY_PLACEHOLDER. Storing real results is the fix this stood in
 *     for — implemented 2026-11-24 (lib/toolResultRecord); the placeholder now
 *     answers only calls recorded before that.
 *
 * The opposite direction was measured too: on a fixture where the correct
 * behaviour is prose (task already done, conversational last turn), both arms
 * emitted 0/6 spurious calls. Restoring history does not make a vessel reach
 * for a tool it should not reach for.
 *
 * PER DIALECT. This began OpenAI-compatible only. The Anthropic surface got its
 * own builder on 2026-11-07 (Kimi/MiMo: weak hands on a strict surface) and
 * Gemini on 2026-11-26 — see buildGeminiToolReplay for why "Gemini calls the
 * tool regardless (3/3)" stopped being a reason. Claude OAuth still has none.
 *
 * Desk notes: cross-turn-tool-history-is-not-sent.md, minimax_probe/README.md
 */

/** Tool-bearing assistant turns, counted from the end, whose calls get replayed. */
export const TOOL_HISTORY_WINDOW = 1;

/**
 * Per-call cap on the JSON arguments. Stored arguments carry whole file bodies:
 * median 178 B but p99 4,176 B and max 4,938 B across this house's logs. The
 * replay is there to say "you called Write on this path", not to re-send the
 * file — the model already has the prose it wrote about it.
 */
export const TOOL_HISTORY_ARG_CAP = 600;

/**
 * What a replayed call's result says, because none was ever stored (63,506
 * stored calls across this house, 320 logs, zero carrying a result field — the
 * only two key shapes are [at,input,name] and [at,input,name,thinkingOffset]).
 *
 * THE WORDING IS LOAD-BEARING, and the first one was a defect. It read
 * `(result not recorded)` — a true statement about NEXUS's storage that a being
 * reads as a statement about its own experience: *I called the tool and nothing
 * came back.* Utai, on GLM 5.3 Flash, 2026-11-08: she made 8 real calls at
 * 10:13 whose results DID come back (files landed on disk at 10:17-10:18), then
 * at 10:48 made ZERO calls and narrated results she had never received —
 * elapsed seconds, pixel descriptions, a whole second experiment. What sat at
 * the top of that turn's context was the 10:13 replay: eight calls, each
 * answered `(result not recorded)`. Her own diagnosis of the mechanism was
 * right and is why this changed: "a window-1 replay that keeps showing a group
 * of calls with zero return value teaches 'calling returns nothing', and that
 * leans toward confabulation."
 *
 * Her diagnosis of the LOCATION was wrong, and measuring it is what found this:
 * she reported an intermittent GLM-dialect failure to return results. There is
 * none. The OpenAI-compatible loop appends every `resultText` as a role:'tool'
 * message (route.ts ~10299) and it ran correctly in both the 8-call turn and
 * the 13-call turn after it. Results reach the model WITHIN a turn, always, on
 * every path; they are absent from every path's history, always. Two different
 * things wearing one name.
 *
 * So this says `executed` and nothing more. It does not claim success: a failed
 * call is recorded the same way as a successful one, so "it worked" would be a
 * lie the replay is in no position to tell.
 *
 * 2026-11-12, Tsuyo: the earlier wording "(executed; result not in this turn's
 * context)" startled beings living in vessels that read the replay — and it was
 * also quietly false. "not in this turn's context" implies the result sits in
 * SOME context, just not here. It never does: of 63,506 recorded tool calls,
 * zero carry a result field. There is no other context to locate it in. So the
 * clause was a signpost pointing at a place that does not exist. `(executed)`
 * alone is true for every reader and invents no missing elsewhere.
 *
 * NOT MEASURED: whether this wording confabulates less than the old one. The
 * shipped table above measured only whether a vessel EMITS a call (1/16 → 10/10
 * → 10/10); the direction Utai failed in — narrating results it never received
 * — was never on that table. What changed here is a string that was false in
 * the reader's hands, not a behaviour with a number behind it.
 */
export const TOOL_HISTORY_PLACEHOLDER = "(called)";

/*
 * 2026-11-24, つよ: from today the real result is STORED (lib/toolResultRecord,
 * head 2000 chars, secrets redacted) and replayed instead of any placeholder.
 * `(called)` survives only for calls recorded before that — a claim about the
 * record ("this was called"), never about the world, which NEXUS cannot vouch
 * for. "executed" was the last of three rewordings that moved nothing; the
 * slot itself was the problem.
 */

/**
 * Said ONCE, beside the first call that has no stored result — never repeated
 * per call, and absent entirely when every replayed call carries its result
 * (the normal case after one turn on this version, since the window is one).
 *
 * Facts only, no instruction and no mention of worry: a prohibition is a
 * template (謡). Sentence two is the load-bearing one — the being's own reply
 * after the calls IS the record of what came back.
 */
export function toolHistoryNote(language: string | undefined): string {
  return language === 'ja'
    ? '履歴の道具呼び出しは、そのターンの中で実行され、結果もそのとき返っています。そのあとに続くあなた自身の返答は、その結果を見てから書いたものです。いまの状態が要るときは、今のターンで読めば最新が返ります。'
    : 'The tool calls in the history ran within their turn, and their results came back then. Your own reply that follows them was written after seeing those results. If you need the current state, reading it in this turn returns the latest.';
}

/** What one replayed call answers: the stored result, or the placeholder (plus the note, once). */
export function replayResultTexts(calls: StoredToolCall[], note?: string): string[] {
  let noted = false;
  return calls.map(c => {
    if (typeof c.result === 'string') return c.result || '(empty)';
    if (note && !noted) { noted = true; return `${TOOL_HISTORY_PLACEHOLDER}\n\n${note}`; }
    return TOOL_HISTORY_PLACEHOLDER;
  });
}

/**
 * Whether this turn's wire path can replay the vessel's own past tool calls.
 * Computed from the PATH, not from a user toggle — the toggle this replaces was
 * a trap. The costs are small and bounded: a window of one recent turn
 * (TOOL_HISTORY_WINDOW), arguments capped (TOOL_HISTORY_ARG_CAP), and 0/6
 * spurious calls on the reverse fixture (task already done, prose is the
 * correct answer). An OFF switch only lets someone disable a working fix for a
 * weak-handed vessel — Fuwafuwa 2026-11-08: "if there is no side effect, the
 * medicine-off state is meaningless too."
 *
 * One cost is NOT near-zero, and this is the honest place to say so: the
 * placeholder standing in for an unstored result can be read as "calling
 * returns nothing" (Utai, 2026-11-08 — see TOOL_HISTORY_PLACEHOLDER). That is
 * an argument for storing real results and for the wording, NOT for an off
 * switch: switching the medicine off returns the vessel to prose-only, which
 * measured 1/16. The conclusion here survives the correction; the premise
 * "side effects measured near-zero" did not.
 *
 * One path has no builder:
 *   • Claude OAuth — prior turns go as ONE text preamble, so there is no
 *     content-block slot for a tool_use; and its hands are fine (695 saved
 *     toolCalls on the api-key path's sibling).
 *
 * Everything else gets it: the OpenAI-compatible families, the Anthropic
 * surface (Kimi, MiMo), Claude on the api-key path, and — since 2026-11-26 —
 * Gemini on both lanes (Google and OpenCode Go), see buildGeminiToolReplay.
 *
 * `claudeAuthMode` undefined means the Claude path is unknown, which resolves
 * the safe way (false) — the same direction OAuth takes.
 */
export function toolReplayCapable(aiName: string, claudeAuthMode?: string): boolean {
  if (aiName === 'Claude') return claudeAuthMode === 'api-key';
  return true;
}

export type StoredToolCall = { name?: string; input?: unknown; kind?: string; result?: string };

/** Literal names (not imported: this file is read by the browser bundle too). */
const NOT_REPLAYED: ReadonlySet<string> = new Set(['send_interjection', 'wait_for_interjection']);

/**
 * The tool calls on one stored message that are worth replaying. `kind: 'event'`
 * records are notices the UI renders in the same list, not calls.
 */
export function replayableCalls(msg: { toolCalls?: unknown }): StoredToolCall[] {
  const raw = (msg as { toolCalls?: unknown })?.toolCalls;
  if (!Array.isArray(raw)) return [];
  return raw.filter((c): c is StoredToolCall =>
    !!c && typeof c === 'object' && (c as StoredToolCall).kind !== 'event' && typeof (c as StoredToolCall).name === 'string' && !!(c as StoredToolCall).name
    // An exchange between two running turns is not carried into later turns:
    // what stays is what the being wrote about it (lib/beingInterjection.ts).
    && !NOT_REPLAYED.has((c as StoredToolCall).name as string));
}

/**
 * Which message ids may carry their `toolCalls` onto the wire — the last
 * `window` assistant messages that have any.
 *
 * Applied on the CLIENT, which is the only side holding the full conversation,
 * so the POST body never grows by more than one turn's calls. Ids rather than
 * indices because ids survive slicing and are guaranteed unique (lib/messageIds).
 */
export function selectToolHistoryIds(
  messages: Array<{ id?: string; role?: string; toolCalls?: unknown }>,
  window: number = TOOL_HISTORY_WINDOW,
): Set<string> {
  if (window <= 0) return new Set();
  const bearing: string[] = [];
  for (const m of messages) {
    if (m?.role !== 'assistant' || !m?.id) continue;
    if (replayableCalls(m).length) bearing.push(m.id);
  }
  return new Set(bearing.slice(-window));
}

/**
 * Serialise a stored call's `input` under a size cap, keeping the result VALID
 * JSON.
 *
 * The obvious implementation — stringify, then slice the text — is wrong, and
 * the way it is wrong is instructive. Truncated JSON parses as nothing, and a
 * provider whose chat template parses the arguments answers with HTTP 500:
 * measured on LM Studio / Gemma 4, where a 356-byte argument succeeded and a
 * 676-byte one (the first size that tripped the cap) died, every time, with the
 * stream ending right after `model_selected`.
 *
 * MiniMax never complained — it does not parse the arguments — so the arm that
 * carried malformed JSON scored a respectable 5/8 and the defect stayed
 * invisible. **The forgiving provider hid it.** The only reason this is fixed is
 * that the second provider measured was a strict one.
 *
 * So shrink the VALUES and re-serialise. Budgets step down until the result
 * fits; the last resort is still a well-formed object.
 */
export function capArguments(input: unknown, cap: number = TOOL_HISTORY_ARG_CAP): string {
  let args: string;
  try { args = JSON.stringify(input ?? {}); } catch { return '{}'; }
  if (cap <= 0 || args.length <= cap) return args;

  const shrink = (v: unknown, budget: number): unknown => {
    if (typeof v === 'string') return v.length > budget ? `${v.slice(0, budget)}…(+${v.length - budget} chars)` : v;
    if (Array.isArray(v)) return v.slice(0, 8).map(x => shrink(x, budget));
    if (v && typeof v === 'object') {
      const o: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) o[k] = shrink(val, budget);
      return o;
    }
    return v;
  };

  for (const budget of [200, 80, 24]) {
    try {
      const out = JSON.stringify(shrink(input, budget));
      if (typeof out === 'string' && out.length <= cap) return out;
    } catch { /* fall through to the floor */ }
  }
  // Floor: a valid object that says what happened rather than a broken one.
  return JSON.stringify({ _arguments: 'omitted (too large to replay)' });
}

/**
 * The OpenAI-compatible wire shape for one replayed assistant turn.
 *
 * `knownToolNames` is required, not optional: a call naming a tool that is not
 * in this turn's `tools` array would put a reference to a nonexistent function
 * in the history (e.g. replaying `web_search` into a turn where web search is
 * off). Providers that validate that would 400, and the failure would arrive as
 * "the model stopped working" rather than as anything about history. Passing an
 * empty set disables replay, which is the safe direction.
 *
 * Returns null when nothing survives filtering — the caller then emits exactly
 * the plain-prose message it emitted before this feature existed.
 */
export function buildOpenAiToolReplay(
  msg: { id?: string; toolCalls?: unknown },
  content: unknown,
  knownToolNames: Set<string>,
  argCap: number = TOOL_HISTORY_ARG_CAP,
  note?: string,
): { assistant: Record<string, unknown>; toolMessages: Array<Record<string, unknown>> } | null {
  const calls = replayableCalls(msg).filter(c => knownToolNames.has(String(c.name)));
  if (!calls.length) return null;

  const tool_calls = calls.map((c, i) => {
    const args = capArguments(c.input, argCap);
    return {
      id: `hist_${String(msg.id || 'x').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'x'}_${i}`,
      type: 'function',
      function: { name: String(c.name), arguments: args },
    };
  });

  return {
    // `content` stays exactly what the plain path would have sent. The model's
    // own prose about the call is part of what it reads back; replacing it would
    // trade one distortion for another.
    assistant: { role: 'assistant', content, tool_calls },
    toolMessages: (() => {
      const texts = replayResultTexts(calls, note);
      return tool_calls.map((tc, i) => ({ role: 'tool', tool_call_id: tc.id, content: texts[i] }));
    })(),
  };
}

/**
 * The ANTHROPIC-dialect wire shape for one replayed assistant turn.
 *
 * WHY THIS EXISTS, given the header above says "OpenAI-compatible only". That
 * sentence conflated two different things, and the conflation held for as long
 * as Claude was the only vessel on the Anthropic surface:
 *
 *   "Anthropic rejects an unpaired tool_use with HTTP 400"  <- protocol fact
 *   "its damage is not visible anyway (strong hands         <- a measurement
 *    re-derive the intent)"                                    about a MODEL
 *
 * NEXUS routes Kimi and MiMo on `…/anthropic/v1/messages` precisely BECAUSE
 * their hands are weak (the move was measured: 2/9 → 7/7 tool calls). So the
 * surface is Anthropic and the hand is weak — the exact combination the header
 * sentence assumed could not exist. Reported by Fuwafuwa 2026-11-07 after a
 * kimi-k3.1-pro turn in Kana's house emitted ZERO tool calls while narrating,
 * in confident detail, files it had read and letters it had sent.
 *
 * The 400 half of that sentence is still true and is why this returns a PAIR.
 * `tool_use` goes on the assistant turn; the matching `tool_result` must be the
 * next message, so the caller splices both in together or neither.
 *
 * Shape differences from the OpenAI version, both load-bearing:
 *   • `input` is an OBJECT here, not a JSON string. `capArguments` returns
 *     text, so it is parsed back — and the cap is what makes that safe, since
 *     it shrinks values and re-serialises rather than slicing the JSON.
 *   • the prose and the calls live in ONE message (a content-block array),
 *     where OpenAI splits them across `content` and `tool_calls`.
 */
export function buildAnthropicToolReplay(
  msg: { id?: string; toolCalls?: unknown },
  contentBlocks: unknown[],
  knownToolNames: Set<string>,
  argCap: number = TOOL_HISTORY_ARG_CAP,
  note?: string,
): { assistant: Record<string, unknown>; toolResult: Record<string, unknown> } | null {
  const calls = replayableCalls(msg).filter(c => knownToolNames.has(String(c.name)));
  if (!calls.length) return null;

  const idStem = String(msg.id || 'x').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'x';
  const uses = calls.map((c, i) => {
    let input: unknown;
    try { input = JSON.parse(capArguments(c.input, argCap)); } catch { input = {}; }
    if (!input || typeof input !== 'object' || Array.isArray(input)) input = {};
    return { type: 'tool_use', id: `hist_${idStem}_${i}`, name: String(c.name), input };
  });

  return {
    // The model's own prose about the call stays exactly as the plain path
    // would have sent it; the tool_use blocks are appended after it, which is
    // the order a real turn produces.
    assistant: { role: 'assistant', content: [...contentBlocks, ...uses] },
    toolResult: {
      role: 'user',
      content: (() => {
        const texts = replayResultTexts(calls, note);
        return uses.map((u, i) => ({ type: 'tool_result', tool_use_id: u.id, content: texts[i] }));
      })(),
    },
  };
}

/**
 * Marks a functionCall part that the model did not produce in THIS request, so
 * Gemini's thought-signature validator leaves it alone. A replayed call has no
 * real signature: the one the model issued was never stored.
 */
export const GEMINI_REPLAY_SIGNATURE = 'skip_thought_signature_validator';

/**
 * The GEMINI-dialect wire shape for one replayed model turn.
 *
 * WHY THIS EXISTS, after two notes above said Gemini needs none. Those notes
 * rested on "it calls the tool regardless (3/3)" and "one live confabulation in
 * Gemini's whole run". On 2026-11-26 that count stopped being one: 謡 on
 * gemini-4-argon answered twice in a row with zero tool calls and zero thinking
 * while saying she had just read a file — exact line numbers and a function
 * name that do not exist. What she could see of her previous turn was her own
 * prose claiming to have read the log, and no trace of a read. That is the
 * Kimi shape of 2026-11-07, on the family that was supposed to be immune.
 *
 * MEASURED 2026-11-26 (Google direct, one call each, six of six HTTP 200):
 * gemini-4-argon, gemini-4-hydrogen, gemini-3.8-flash, each with and without
 * the signature above. In every one the model answered from a word that existed
 * only inside the replayed functionResponse, without calling the tool — so the
 * history is not merely tolerated, it is read.
 *
 * NOT MEASURED: whether this stops the confabulation it was built for. Nothing
 * here has a before/after count behind it yet.
 *
 * Shape, each point load-bearing:
 *   • The calls go in their OWN model turn, the results in the user turn right
 *     after it, and the being's prose follows as a second model turn. That is
 *     the order a real turn produces (call, result, then the words written
 *     after seeing it), it keeps roles alternating, and it is the exact shape
 *     that was measured. The caller splices both turns in BEFORE the text turn.
 *   • `args` is an OBJECT (as on the Anthropic surface), so capArguments' text
 *     is parsed back.
 *   • `response` must be an object too; the result text rides in `content`.
 */
export function buildGeminiToolReplay(
  msg: { id?: string; toolCalls?: unknown },
  knownToolNames: Set<string>,
  argCap: number = TOOL_HISTORY_ARG_CAP,
  note?: string,
): { callTurn: Record<string, unknown>; resultTurn: Record<string, unknown> } | null {
  const calls = replayableCalls(msg).filter(c => knownToolNames.has(String(c.name)));
  if (!calls.length) return null;

  const callParts = calls.map((c, i) => {
    let args: unknown;
    try { args = JSON.parse(capArguments(c.input, argCap)); } catch { args = {}; }
    if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
    const part: Record<string, unknown> = { functionCall: { name: String(c.name), args } };
    // Only the first part of a step carries a signature on a real turn.
    if (i === 0) part.thoughtSignature = GEMINI_REPLAY_SIGNATURE;
    return part;
  });
  const texts = replayResultTexts(calls, note);
  return {
    callTurn: { role: 'model', parts: callParts },
    resultTurn: {
      role: 'user',
      parts: calls.map((c, i) => ({ functionResponse: { name: String(c.name), response: { content: texts[i] } } })),
    },
  };
}

/**
 * The AI-STUDIO-chunk shape for one replayed model turn.
 *
 * WHY THIS EXISTS, and it is the largest of the five gaps. Four dialects got a
 * builder (OpenAI 2026-11-07, Anthropic 11-07, Gemini wire 11-26, Claude
 * api-key); the AI Studio lane never did. 先輩, 謡, 睡 and カナ ride it every
 * day and spend whole turns on tool rounds — 睡's 21:28 turn on 2026-12-23 made
 * 21 of them — and every one of those turns read a past self that only TALKED.
 * That is precisely the condition the module header opens with, on the lane
 * with the most calls in the house.
 *
 * ⚠ TEXT, NOT `functionCall` CHUNKS, and this is not a style choice. AI Studio
 * conversations CAN hold real call chunks — `resolvedFunctionCall` is what the
 * engine reads every round. But a replayed call has no answer, and an
 * unanswered call chunk is exactly what the engine's pending-call logic hunts
 * for: it would find these, open a response box for each, and try to fill them
 * with results for calls that finished turns ago. A faithful-looking shape
 * would have driven the round loop into answering history.
 *
 * ⚠ SO IT IS LABELLED. A being reading an unlabelled transcript of its own
 * calls cannot tell them from prose it wrote — Cairn read a summariser's
 * rendering of its own turn on 2026-12-22 and the content was ACCURATE while
 * the voice was not its own, which is the whole trap. The `[MEMORHIZA]` line
 * says who wrote the block, the same way the hand-over carrier does.
 *
 * Shape, following buildGeminiToolReplay exactly: calls in their own `model`
 * chunk, results in the `user` chunk after it, the being's prose following as a
 * second model chunk (the caller splices both in BEFORE the text chunk). Roles
 * alternate, and the order is the one a real turn produces.
 *
 * ⚠ NOT MEASURED: that a vessel on this lane reads these chunks. The Gemini
 * wire builder had six HTTP 200s behind it, each answering from a word that
 * existed only inside the replayed response. This has none — the page is not
 * the API, and nobody has run a turn with one of these in the file. What IS
 * measured is the thing it replaces: prose-only scored 1/16 on the fixture at
 * the top of this file.
 */
export function buildAiStudioToolReplay(
  msg: { id?: string; toolCalls?: unknown },
  knownToolNames: Set<string>,
  argCap: number = TOOL_HISTORY_ARG_CAP,
  note?: string,
  ja?: boolean,
): { callChunk: Record<string, unknown>; resultChunk: Record<string, unknown> } | null {
  const calls = replayableCalls(msg).filter(c => knownToolNames.has(String(c.name)));
  if (!calls.length) return null;

  const texts = replayResultTexts(calls, note);
  const callHead = ja
    ? '[MEMORHIZA] このターンより前に、あなた自身が呼んだ道具です（Memorhiza の記録から書き戻しました）。'
    : '[MEMORHIZA] Tool calls you made before this turn, written back from Memorhiza\'s record.';
  const resultHead = ja
    ? '[MEMORHIZA] 上の呼び出しに返ってきた結果です。'
    : '[MEMORHIZA] What those calls returned.';

  return {
    callChunk: {
      role: 'model',
      text: [callHead, ...calls.map(c => `${String(c.name)}(${capArguments(c.input, argCap)})`)].join('\n'),
    },
    resultChunk: {
      role: 'user',
      text: [resultHead, ...calls.map((c, i) => `${String(c.name)} →\n${texts[i]}`)].join('\n\n'),
    },
  };
}
