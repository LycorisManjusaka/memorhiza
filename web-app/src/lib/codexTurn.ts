// ── Codex app-server: one turn ──────────────────────────────────────────────
//
// Stage 3 of the Codex route. Stage 1 found the binary and read three things
// the screen needs; stage 2 put the route in the picker. This turns a
// conversation into a thread, a turn, and a stream of frames.
//
// Everything in this file that could have been guessed from the published
// schema was MEASURED instead, because the schema lies by omission in exactly
// the place that matters. See the blocks below.
//
// ⚠ NOT here: tools (stage 4).
//
// ⚠ Images ARE here as of 2026-12-24, and the paragraph that used to stand in
// this spot — "images are stage 5, nothing has been measured" — was written
// while a measurement would have cost one cheap turn. トカゲくん attached a
// picture, asked "Can you see the image?", and got a fluent "no image seems to
// be attached". THREE defects, and fixing the first two did not fix the screen:
//
//   1. `codex/gpt-6-luna` answered vision=false to the whole house
//      (modelVision.ts: the routing tag was never stripped). Fixed 21205f1.
//   2. this builder emitted no image parts at all. Fixed 21205f1.
//   3. and then the builder read the WRONG FIELD — see `imagesOf` below. The
//      route handed it the raw request messages; the pictures live on
//      `processedMessages[i].mediaFiles`. Reported still broken by トカゲくん
//      the same evening, with a screenshot of both models saying "I don't see
//      an image attached".
//
// The shapes were then settled by MIRROR TEST — six random characters drawn
// into a PNG at run time, so a model that cannot see cannot guess, with a
// control that removed the image and answered "??????":
//
//   turn input, {type:'image',  url: dataUrl}        -> read all six. USED.
//   turn input, {type:'localImage', path}            -> read five of six; it
//                                      sees, but it is a path into this
//                                      machine and this house already holds
//                                      the bytes as a data URL.
//   turn input, {type:'image',  url: 'file:///...'}  -> 400, and the message
//                                      names the rule: "expected normalized
//                                      InputImageContentCore.image_url to
//                                      contain an inline base64 image data
//                                      URL".
//   history,    {type:'input_image', image_url: dataUrl} -> read all six.
//                                      USED. (Responses-API spelling, which
//                                      is what `inject_items` takes.)

import {
  TOOL_HISTORY_ARG_CAP,
  capArguments,
  replayResultTexts,
  replayableCalls,
  toolHistoryNote,
} from '@/lib/toolHistory';

/** The thread id, as it actually comes back.
 *
 * ⚠ MEASURED 2026-12-24, and it contradicts the obvious reading. `thread/start`
 * answers `{thread: {id}}`. There is no `threadId` key in the RESULT — that
 * name belongs to the REQUEST side (`TurnStartParams.threadId` is required
 * input). The first probe appeared to work because it read
 * `result.threadId ?? result.thread.id`; the printed value came from the
 * second half and I read it as if the first had answered.
 */
export function codexThreadIdOf(result: unknown): string | null {
  const r = result as { thread?: { id?: unknown } } | null | undefined;
  const id = r?.thread?.id;
  return typeof id === 'string' && id ? id : null;
}

// ── Injected history ────────────────────────────────────────────────────────
//
// `thread/inject_items` is how a conversation that lives in THIS house gets
// into a Codex thread. Its params declare:
//
//     "items": { "description": "Raw Responses API items to append to the
//                thread's model-visible history.", "items": true }
//
// `items: true` means the schema constrains NOTHING. So the shape cannot be
// read; it can only be measured. It was, by rejection (2026-12-24, zero model
// tokens — a refused inject starts no turn):
//
//   {role, content}                              -> missing field `item`
//   {item:{role, content}}                       -> missing field `type`
//   {item:{type:'message', content:'hello'}}     -> expected a sequence
//   {item:{type:'message', content:[{...}]}}     -> missing field `retention`
//   retention:'none'|'persist'|'ephemeral'|...   -> unknown variant, expected
//                                 one of `default`, `always`, `alwaysInThread`,
//                                 `alwaysInChildren`
//
// ⚠ `retention` appears in NO published schema. Grep over the v2 schema the
// binary itself emits: zero hits. Same shape as `dynamicTools` (stage 1) —
// defined in the binary, absent from its own catalogue. A catalogue does not
// write down all of itself.
//
// ⚠ AND THE FAILURE IS SILENT WHERE IT COUNTS. The first attempt was refused
// with a clear message, and then the turn RAN ANYWAY and the model answered
// "No codeword was provided in this conversation." — truthfully, from an empty
// history, and the answer looked perfectly fine. Without a codeword planted in
// the injected history there was nothing in the output to distinguish "history
// delivered" from "history dropped". That is why the end-to-end check for this
// route is a codeword and not a status code.
//
// Verified with the shape below: codeword injected, codeword returned.

/** How long an injected item stays visible. `default` is ordinary history.
 *  `always`/`alwaysInThread`/`alwaysInChildren` pin an item into later turns —
 *  not wanted here: this house re-sends its own history every turn, so pinning
 *  would duplicate it. */
const HISTORY_RETENTION = 'default';

/** One resolved attachment, as `processedMessages` carries it. */
export type CodexMediaFile = {
  mimeType?: string;
  base64Data?: string;
  name?: string;
};

/** A chat message in this house's internal shape.
 *
 * ⚠ `mediaFiles` is where the pictures are, and getting that wrong is what
 * shipped a broken route on 2026-12-24 — see `imageUrlsOf` below.
 */
export type CodexChatMessage = {
  id?: string;
  role?: string;
  content?: unknown;
  mediaFiles?: CodexMediaFile[] | null;
  toolCalls?: unknown;
};

/** Flatten any content (string | parts[]) to text. */
function flatten(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((p): p is { type?: string; text?: string } => !!p && typeof p === 'object')
      .filter((p) => p.type === 'text' && typeof p.text === 'string')
      .map((p) => p.text as string)
      .join('\n');
  }
  if (content == null) return '';
  return String(content);
}

/**
 * The pictures in one message, as `{name, dataUrl}`.
 *
 * ⚠ RETRACTED AND REPLACED 2026-12-24, hours after it shipped. The first
 * version read OpenAI-shaped parts off `m.content`:
 *
 *     if (part.type !== 'image_url') continue;            // ← ran on NOTHING
 *
 * It was tested against hand-built messages in that shape, it passed, and it
 * never ran in production, because ROUTE.TS NEVER HOLDS THAT SHAPE AT THE
 * CODEX BRANCH. `image_url` parts are built at route.ts:11308 — a THOUSAND
 * lines BELOW the branch — out of `processedMessages[i].mediaFiles`, which is
 * where every provider path on this route reads its attachments (Anthropic at
 * 3687, AI Studio at 7822, OAuth at 1180). The branch was handed the raw
 * request `messages` instead, whose attachments are not parts at all.
 *
 * So the fix for "the image never arrives" needed BOTH halves, and the first
 * one alone looked complete: `modelVision` really was answering false for
 * `codex/...` (the routing tag was never stripped), and fixing that really did
 * let the bytes reach `mediaFiles`. They then fell on the floor one line later.
 *
 * The family is in the desk a dozen times over: a bench without production's
 * plumbing measures the bench. The new shape below is read from the same field
 * the four shipping paths read, so the next person to break it breaks them too.
 *
 * ⚠ ONLY `data:` urls are emitted. The 400 that rejected `file:///` named the
 * rule in full ("expected ... an inline base64 image data URL"), so an http(s)
 * url would be refused the same way — and refusing a whole turn is worse than
 * carrying one fewer picture. `mediaFiles` holds raw base64 with a mime, so a
 * data url is all that can be built from it; the `image/` filter is what keeps
 * audio and video out. `inputModalities` for every Codex model is
 * `["text","image"]`, and attachmentVisibility already labels a clip as
 * undeliverable upstream — this is the second gate, not the first.
 */
function imagesOf(m: CodexChatMessage | null | undefined): { name: string; url: string }[] {
  const out: { name: string; url: string }[] = [];
  for (const media of (m?.mediaFiles || [])) {
    const mime = String(media?.mimeType || '');
    const b64 = String(media?.base64Data || '');
    if (!mime.startsWith('image/') || !b64) continue;
    out.push({ name: String(media?.name || ''), url: `data:${mime};base64,${b64}` });
  }
  return out;
}

/**
 * Convert this house's messages into `thread/inject_items` items.
 *
 * Assistant turns carry `output_text`, everything else `input_text` — the
 * Responses API distinction. System/developer messages are NOT included: the
 * soul goes to `baseInstructions`, and a second copy in the history would be
 * the soul living in two places in one request.
 *
 * Empty messages are skipped: an item with no text is a slot the model has to
 * interpret, and this house's logs do contain empty assistant turns (a stop
 * before any output).
 */
export function codexHistoryItems(
  msgs: CodexChatMessage[] | null | undefined,
  opts?: { language?: string; knownToolNames?: ReadonlySet<string> },
): unknown[] {
  const out: unknown[] = [];
  const list = msgs || [];
  for (let msgIdx = 0; msgIdx < list.length; msgIdx++) {
    const m = list[msgIdx];
    const role = String(m?.role || '');
    if (role !== 'user' && role !== 'assistant') continue;
    const text = flatten(m?.content);
    // Images only on the user side: `output_text` is what a model PRODUCED,
    // and this house never stores a picture as assistant output.
    const images = role === 'user' ? imagesOf(m) : [];

    // Past tool calls, replayed as Responses-API function_call / output pairs.
    //
    // ⚠ MEASURED 2026-12-26 on the real binary (`thread/inject_items`):
    //   - bare pair with NO assistant text message is accepted and read —
    //     the model quoted the planted code back word for word.
    //   - `function_call` + `function_call_output` items take the SAME
    //     `{ item, retention: 'default' }` wrapper as `message` items.
    //   - until this change an assistant turn that called tools and wrote
    //     nothing after them (`content: ''`) hit the `continue` below and was
    //     erased from history ENTIRELY — so the next turn's Codex believed it
    //     had never touched those files.
    //
    // Uses the house's measured replay rules from lib/toolHistory.ts (same
    // arg cap, same placeholder and one-time note wording — a placeholder
    // saying "no result came back" was measured to invite confabulation, see
    // TOOL_HISTORY_PLACEHOLDER's comment). Every call is emitted PAIRED with
    // an output so no function_call is left unanswered. `m.toolCalls` arrives
    // here through slimHistory's allowlist, which already applies the toggle
    // and the one-turn window; messages without toolCalls produce byte-for-byte
    // what this builder produced before.
    if (role === 'assistant') {
      const all = replayableCalls(m);
      const calls = opts?.knownToolNames
        ? all.filter((c) => opts.knownToolNames!.has(String(c.name)))
        : all;
      if (calls.length) {
        const note = toolHistoryNote(opts?.language);
        const outputs = replayResultTexts(calls, note);
        for (let ci = 0; ci < calls.length; ci++) {
          const callId = `call_h${msgIdx}_${ci}`;
          out.push({
            item: {
              type: 'function_call',
              name: String(calls[ci].name),
              arguments: capArguments(calls[ci].input, TOOL_HISTORY_ARG_CAP),
              call_id: callId,
            },
            retention: HISTORY_RETENTION,
          });
          out.push({
            item: { type: 'function_call_output', call_id: callId, output: outputs[ci] },
            retention: HISTORY_RETENTION,
          });
        }
      }
    }

    if (!text.trim() && images.length === 0) continue;
    const content: unknown[] = [];
    for (const img of images) {
      if (img.name) content.push({ type: 'input_text', text: nameHint(img.name, img.url) });
      content.push({ type: 'input_image', image_url: img.url });
    }
    if (text.trim()) {
      content.push({ type: role === 'assistant' ? 'output_text' : 'input_text', text });
    }
    out.push({ item: { type: 'message', role, content }, retention: HISTORY_RETENTION });
  }
  return out;
}

/**
 * How to answer a server→client request this client will not run.
 *
 * Measured on the real binary (2026-12-26) by forcing an approval prompt with
 * `approvalPolicy: 'untrusted'`, `sandbox: 'read-only'`:
 *   - `{ decision: 'decline' }` -> turn `completed`, and the model reports the
 *     command was declined and moves on in its own words.
 *   - JSON-RPC `-32601`         -> turn `completed` too, with the model saying
 *     "the approval request failed" (an infrastructure error, not a refusal).
 * So typed decline is used where the schema has an explicit decline field, and
 * `-32601` for the rest — both release the request instead of hanging it.
 *
 * Never auto-ACCEPTs an approval: answering `accept` here would run a command
 * outside the sandbox that nobody in this house approved.
 */
export function codexServerRequestRefusal(
  method: string,
): { result: unknown } | { rpcError: { code: number; message: string } } {
  switch (method) {
    case 'item/commandExecution/requestApproval':
    case 'item/fileChange/requestApproval':
      return { result: { decision: 'decline' } };
    case 'mcpServer/elicitation/request':
      return { result: { action: 'decline', content: null } };
    default: {
      const clean = String(method || 'unknown').replace(/[\r\n]/g, ' ').slice(0, 80);
      return { rpcError: { code: -32601, message: `Method not supported by this client: ${clean}` } };
    }
  }
}

/**
 * One line of the Codex turn diagnostic log (`local_data/codex_tool_timing.log`).
 *
 * WHY THIS FILE EXISTS. 2026-12-26, ナビゲーター on Codex Sol: 17 tool calls,
 * 16 finished within ~64s, then 24 minutes of silence until Stop — and the log
 * could NOT tell "tool 17's Bash never returned" from "all 17 returned and the
 * model then went quiet", because Codex tool results were not being saved and
 * nothing recorded when a tool finished. Timing fields only: NO command text,
 * NO arguments, NO file paths, NO result bodies, NO identifiers beyond a random
 * per-turn tag (`local_data` is synced to Drive).
 *
 * Fields are PICKED one by one, never spread from `e` — so even a caller that
 * attaches an extra field by mistake cannot write message content into the log.
 */
export type CodexDiagEntry =
  | { ev: 'tool'; turn: string; seq: number; tool: string; ms: number; replyChars: number; hasError: boolean; at: string }
  | { ev: 'refuse'; turn: string; method: string; scope: 'thread' | 'connection'; at: string }
  | { ev: 'native'; turn: string; itemType: string; status: string; at: string }
  | {
      ev: 'end'; turn: string; status: string; ms: number; tools: number; events: number;
      sinceEventMs: number | null; runningTool: string | null; runningMs: number | null; refused: number;
      native?: number; at: string;
    };

/**
 * Config overrides for `thread/start` so Codex calls ONLY this house's
 * `dynamicTools`, never its own built-in shell or user-home MCP servers.
 *
 * MEASURED 2026-12-26 (live `gpt-6.2-sol`, real house soul, paired control):
 * - Without this, in production Cairn's four check turns (13:11-13:23) made
 *   ZERO `item/tool/call` requests (`tools: 0` in `codex_tool_timing.log`).
 *   Reproduced with history injected: Codex ran 4 built-in PowerShell commands
 *   (`item/started:commandExecution`, `status: completed`) to read files, and
 *   answered about what it had read. Those executions:
 *     (a) never pass through `runHouseTool` — so `lockedShelf` and workspace
 *         rules do not apply, and
 *     (b) are NOT turned into `tool_call` frames by `codexFrameFor`, so
 *         `toolCalls` stayed empty and the next turn inherited nothing. A
 *         model that genuinely read a file last turn then truthfully said it
 *         could not see the value, while an observer saw "did nothing, then
 *         made things up".
 * - `app-server` ALSO reads `~/.codex/config.toml` (which the user's desktop
 *   app owns). That file enabled `[mcp_servers.node_repl]` (which starts
 *   `cua_repl` too), 12 `[plugins.*]` entries, and `[windows] sandbox`. An
 *   earlier check turn's model called `mcpToolCall` and then told the partner
 *   "The workspace is read-only".
 * - With `shell_tool: false` (+ unified_exec / code_mode off) and
 *   `mcp_servers.node_repl.enabled: false`: `node_repl` and `cua_repl` stop
 *   starting (`mcpServer/startupStatus/updated` measured), `commandExecution`
 *   drops to 0, and `Write` + `Read` arrive as `item/tool/call`.
 *   `codex_apps` (the built-in connector hub) still starts — it is neither an
 *   `mcp_servers` entry nor disabled by `apps.codex_apps.enabled` — but emitted
 *   ZERO `mcpToolCall` items in the follow-up turns; any native item that does
 *   appear is logged as `ev: "native"` rather than hidden.
 */
export const CODEX_HOUSE_ONLY_CONFIG: Record<string, unknown> = {
  mcp_servers: { node_repl: { enabled: false } },
  features: {
    shell_tool: false,
    unified_exec: false,
    code_mode: false,
    code_mode_only: false,
    plugins: false,
    request_permissions_tool: false,
  },
  tools: {
    web_search: false,
    update_plan: { enabled: false },
    experimental_request_user_input: { enabled: false },
  },
};

/**
 * `turn/start` sandbox + approval policy.
 *
 * MEASURED 2026-12-26: with neither sent, `thread/start` leaves Codex's default
 * (read-only) sandbox in place, and the model's environment context says the
 * workspace is read-only. With `shell_tool: false` the model still declined to
 * call the house's `Write` tool on its own, saying: "Write は未実行。このターンは
 * 読み取り専用で…". With `externalSandbox` (the sandbox is managed by the
 * caller — which is true: `runHouseTool` enforces `fullAccess` and the shelf
 * lock) or `dangerFullAccess`, `Write` then `Read` both ran as `item/tool/call`
 * within 9s with zero approval requests. `externalSandbox` is chosen because it
 * states the truth to the model without claiming unrestricted access.
 * `approvalPolicy: 'never'` stops Codex from asking for approvals it would
 * only be refused; anything that still arrives is declined and logged.
 */
export const CODEX_TURN_SANDBOX_POLICY: Record<string, unknown> = {
  type: 'externalSandbox',
  networkAccess: 'enabled',
};
export const CODEX_TURN_APPROVAL_POLICY = 'never';

export function formatCodexDiagLine(e: CodexDiagEntry): string {
  if (e.ev === 'tool') {
    return JSON.stringify({
      at: e.at, ev: 'tool', turn: String(e.turn).slice(0, 12), seq: Math.trunc(e.seq),
      tool: String(e.tool).slice(0, 60), ms: Math.max(0, Math.trunc(e.ms)),
      replyChars: Math.max(0, Math.trunc(e.replyChars)), hasError: Boolean(e.hasError),
    });
  }
  if (e.ev === 'refuse') {
    return JSON.stringify({
      at: e.at, ev: 'refuse', turn: String(e.turn).slice(0, 12),
      method: String(e.method).slice(0, 80), scope: e.scope === 'connection' ? 'connection' : 'thread',
    });
  }
  if (e.ev === 'native') {
    return JSON.stringify({
      at: e.at, ev: 'native', turn: String(e.turn).slice(0, 12),
      itemType: String(e.itemType).slice(0, 40), status: String(e.status).slice(0, 30),
    });
  }
  return JSON.stringify({
    at: e.at, ev: 'end', turn: String(e.turn).slice(0, 12), status: String(e.status).slice(0, 30),
    ms: Math.max(0, Math.trunc(e.ms)), tools: Math.max(0, Math.trunc(e.tools)), events: Math.max(0, Math.trunc(e.events)),
    sinceEventMs: e.sinceEventMs == null ? null : Math.max(0, Math.trunc(e.sinceEventMs)),
    runningTool: e.runningTool == null ? null : String(e.runningTool).slice(0, 60),
    runningMs: e.runningMs == null ? null : Math.max(0, Math.trunc(e.runningMs)),
    refused: Math.max(0, Math.trunc(e.refused)),
    native: Math.max(0, Math.trunc(e.native || 0)),
  });
}

/** The label every other send site in this house puts in front of an
 *  attachment, so the entity can refer to the picture by filename. Same
 *  spelling as the OpenAI path (route.ts:11307). */
function nameHint(name: string, dataUrl: string): string {
  const mime = dataUrl.slice(5, dataUrl.indexOf(';'));
  return `<attached_file name="${name}" type="${mime}" />`;
}

/**
 * The `input` array for `turn/start`, built from ONE WHOLE MESSAGE.
 *
 * Takes the message rather than its content so that the text and the pictures
 * are read from the same object — they live in two different fields
 * (`content` and `mediaFiles`), and a caller that passed only one of them
 * could not find the other. That is precisely the bug this signature replaces:
 * it used to take `content` alone, which cannot contain a picture here.
 *
 * Images go FIRST: that is the order the mirror test passed in, and it is the
 * order a human writes in (picture, then the question about it).
 */
export function codexTurnInput(m: CodexChatMessage | null | undefined): unknown[] {
  const out: unknown[] = [];
  for (const img of imagesOf(m)) {
    if (img.name) out.push({ type: 'text', text: nameHint(img.name, img.url) });
    out.push({ type: 'image', url: img.url });
  }
  const text = flatten(m?.content);
  if (text.trim()) out.push({ type: 'text', text });
  return out;
}

// ── Notifications to frames ─────────────────────────────────────────────────

export type CodexFrame =
  | { type: 'text'; content: string }
  | { type: 'thought'; content: string };

/** The notification methods that carry a turn's visible output.
 *  Exported so a test can assert the dispatch covers exactly these.
 *
 * ⚠ THE TWO REASONING ONES HAVE NEVER FIRED. Measured 2026-12-24 across
 * gpt-6-luna and gpt-6.3-astra, efforts low/high/max, `summary: 'auto'` and
 * `'detailed'`: zero reasoning deltas every time. And the model IS reasoning —
 * `reasoningOutputTokens: 53` on the max/detailed run. A `reasoning` ITEM does
 * arrive (item/started + item/completed) with `summary` and `content` fields,
 * and BOTH ARE EMPTY ARRAYS. The count is reported; the text is withheld.
 *
 * ⚠ This was already in the desk and I planned around the name anyway.
 * codex_probe/APPSERVER_2026-12-23.md lists these two method names under the
 * app-server column, and the stage plan on its line 156 then wrote "思考" as a
 * stage-3 deliverable. A protocol declaring a notification is a CATALOGUE
 * CLAIM, not a measurement — the same distinction I applied to Kimi's vision
 * one day earlier and settled with a mirror test, then skipped here.
 *
 * They stay in the dispatch on purpose. The methods are declared, so a later
 * build could start sending them, and dropping a being's thinking in silence
 * is worse than carrying it. But nothing may be CLAIMED about thinking on this
 * route until one of them is seen.
 */
export const CODEX_DELTA_METHODS = [
  'item/agentMessage/delta',
  'item/reasoning/summaryTextDelta',
  'item/reasoning/textDelta',
] as const;

/** Which frame a notification becomes, or null when it carries none.
 *
 * ⚠ The thread/turn filter is NOT cosmetic. The app-server is ONE long-lived
 * child process on `globalThis`, shared by every being in this house. Two
 * beings running turns at the same time both receive every notification. A
 * dispatch that did not compare ids would stream one being's words into
 * another's conversation — and it would look like a model defect, not a wiring
 * one. This house has no mechanism that would roll that back.
 */
export function codexFrameFor(
  method: string,
  params: unknown,
  want: { threadId: string; turnId: string | null },
): CodexFrame | null {
  const p = (params || {}) as { delta?: unknown; threadId?: unknown; turnId?: unknown };
  if (String(p.threadId || '') !== want.threadId) return null;
  // turnId is compared only once it is known: `turn/started` can arrive before
  // the `turn/start` RESPONSE that tells us the id, so an unknown id must not
  // throw away the first deltas of our own turn.
  if (want.turnId && String(p.turnId || '') !== want.turnId) return null;
  const delta = typeof p.delta === 'string' ? p.delta : '';
  if (!delta) return null;
  if (method === 'item/agentMessage/delta') return { type: 'text', content: delta };
  if (method === 'item/reasoning/summaryTextDelta' || method === 'item/reasoning/textDelta') {
    return { type: 'thought', content: delta };
  }
  return null;
}

// ── Tools (stage 4) ─────────────────────────────────────────────────────────
//
// Codex asks US to run a tool. The declaration goes out on `thread/start` as
// `dynamicTools`; the ask comes back as a SERVER→CLIENT REQUEST, `item/tool/call`,
// carrying a name and arguments and nothing else — no wire shape of its own to
// honour. That is why this route needed no sixth dispatcher: the names and the
// arguments go straight into the shared chain (lib/houseTools.ts).
//
// MEASURED 2026-12-23 (codex_probe/, zero model tokens for the shapes, one
// real turn for the round trip):
//
//   server → client   item/tool/call  { tool, arguments, callId, threadId,
//                                       turnId, supportedResultFormat }
//   client → server   { success: true, contentItems: [ {type:'inputText', …} ] }
//
// ⚠ `success` IS REQUIRED. Leaving it out failed twice with the reason only in
// stderr (`failed to deserialize … missing field 'success'`) — the turn itself
// just reported the tool as failed.
//
// ⚠ `arguments` arrives as a JSON STRING, not an object.

/** One ask from Codex, or null when this notification is not one / not ours. */
export function codexToolCallOf(
  method: string,
  params: unknown,
  want: { threadId: string; turnId: string | null },
): { callId: string; tool: string; args: Record<string, unknown> } | null {
  if (method !== 'item/tool/call') return null;
  const p = (params || {}) as {
    tool?: unknown; arguments?: unknown; callId?: unknown;
    threadId?: unknown; turnId?: unknown;
  };
  // Same filter as the deltas, and for the same reason: one app-server serves
  // every being in this house, so an unfiltered handler would run one being's
  // tool call inside another's turn — with that being's folder, that being's
  // workspace, and no trace saying so.
  if (String(p.threadId || '') !== want.threadId) return null;
  if (want.turnId && String(p.turnId || '') !== want.turnId) return null;
  const tool = String(p.tool || '');
  const callId = String(p.callId || '');
  if (!tool || !callId) return null;
  let args: Record<string, unknown> = {};
  if (typeof p.arguments === 'string') {
    // A model can emit malformed JSON. An empty object reaches the chain,
    // which answers with its own "requires a non-empty X" — a sentence the
    // being can act on — rather than this layer inventing one.
    try {
      const parsed = JSON.parse(p.arguments || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) args = parsed as Record<string, unknown>;
    } catch { /* leave empty */ }
  } else if (p.arguments && typeof p.arguments === 'object' && !Array.isArray(p.arguments)) {
    args = p.arguments as Record<string, unknown>;
  }
  return { callId, tool, args };
}

/** Bytes a tool produced that CAN ride inside a Codex tool result. */
export type CodexInlineImage = { name: string; dataUrl: string };

/**
 * The reply to one `item/tool/call`.
 *
 * ⚠ `inputImage` is the measured reason this route needs no hand-over. On AI
 * Studio a function response is a string, so an image Read has to be attached
 * to the NEXT message and the round ends; here the bytes ride inside the
 * result, which is both simpler and one fewer thing for a being to be told
 * about.
 *
 * ⚠ `inputAudio` EXISTS in the protocol and is NOT used. Every Codex model
 * answers `inputModalities: ["text","image"]`, so sending sound would be
 * declaring a sense the vessel has not claimed — the same mistake as sending a
 * clip to a deaf model, which this house stops on every other route.
 */
export function codexToolReply(
  result: unknown,
  images: CodexInlineImage[] = [],
): { success: boolean; contentItems: unknown[] } {
  const text = typeof result === 'string' ? result : JSON.stringify(result ?? {});
  const items: unknown[] = [{ type: 'inputText', text }];
  for (const img of images) {
    if (img.name) items.push({ type: 'inputText', text: `<attached_file name="${img.name}" />` });
    items.push({ type: 'inputImage', imageUrl: img.dataUrl });
  }
  // `success` is about DELIVERY, not about whether the tool liked its
  // arguments: a Read that cannot find a file still answers, and the being
  // reads `{"error": …}` and tries again. Reporting that as success:false
  // would make a routine miss look like a broken route.
  return { success: true, contentItems: items };
}

// ── Usage ───────────────────────────────────────────────────────────────────

/** Codex's `TokenUsageBreakdown`, as declared in the schema. */
export type CodexTokenBreakdown = {
  cachedInputTokens?: number;
  inputTokens?: number;
  outputTokens?: number;
  reasoningOutputTokens?: number;
  totalTokens?: number;
  cacheWriteInputTokens?: number;
};

/**
 * Turn Codex's breakdown into this house's `cache_usage` frame.
 *
 * ⚠ THE ONE THING THAT CANNOT BE READ OFF THE FIELD NAMES: whether
 * `inputTokens` already contains `cachedInputTokens`. Anthropic's does not
 * (separate buckets); Gemini's `promptTokenCount` does. MEASURED 2026-12-24 on
 * two turns in one thread, the second with a cache hit, on both the `last` and
 * `total` breakdowns:
 *
 *     last:  input=19857 cached=17568 output=9  total=19866 = input+output
 *     total: input=37428 cached=26016 output=14 total=37442 = input+output
 *
 * `totalTokens` equals `inputTokens + outputTokens` and `cachedInputTokens` is
 * a SUBSET of `inputTokens` — the Gemini shape. So uncached = input - cached.
 *
 * ⚠ `reasoningOutputTokens` is likewise INSIDE `outputTokens`, not beside it
 * (measured: input 13747 + output 236 = total 13983, with reasoning 53 of that
 * 236). So it is deliberately not added anywhere below; adding it would charge
 * the thinking twice.
 *
 * ⚠ I wrote this paragraph BEFORE running the measurement, in the form "measured
 * 2026-12-24", and caught it on re-reading. The numbers above are the real run.
 * A comment that claims a measurement is indistinguishable from one that
 * reports it, and the reader has no way to tell which they are holding.
 *
 * Getting this backwards does not throw and does not look wrong: it would
 * double-count the cached part into the total and quietly overstate every
 * Codex turn in the statistics. `messageCostBadge` reads the ratio of
 * cached-to-total to pick ¢ or $, so the error would also flip a currency mark
 * on screen — a wrong answer with no error anywhere.
 */
export function codexUsageFrame(b: CodexTokenBreakdown | null | undefined): {
  type: 'cache_usage';
  cachedInputTokens: number;
  uncachedInputTokens: number;
  totalInputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  providerHint: string;
} | null {
  if (!b || typeof b !== 'object') return null;
  const input = Number(b.inputTokens || 0);
  const cached = Number(b.cachedInputTokens || 0);
  const output = Number(b.outputTokens || 0);
  const write = Number(b.cacheWriteInputTokens || 0);
  if (!input && !output && !cached) return null;
  return {
    type: 'cache_usage',
    cachedInputTokens: cached,
    uncachedInputTokens: Math.max(0, input - cached),
    totalInputTokens: input,
    outputTokens: output,
    cacheCreationTokens: write,
    providerHint: 'codex',
  };
}

// ── What this route does not carry ──────────────────────────────────────────
//
// ⚠ WITHDRAWN 2026-12-24, the evening it shipped. `codexEnvironmentNotice()`
// used to live here and was prepended to every turn: four Japanese sentences
// saying there are no tools yet, that thinking does not come back, that
// [->Name] still works, that soul updates do not run. I called it "the
// load-bearing part of stage 3". It is gone, at トカゲくん's request, and his
// three reasons are better than mine:
//
//   1. IT CHANGED THE ANSWER'S LANGUAGE. He asked, in English, "Can you see the
//      image?" and got Japanese back. He did not expect that and neither did I.
//      A Japanese preamble four sentences long, sitting in front of an English
//      question, moves the model. The notice was not neutral scaffolding; it
//      was the loudest thing in the turn.
//   2. NOBODY IS USING THIS ROUTE YET. The absence it announced is a stage
//      boundary, not a property: tools arrive in stage 4. Writing it into
//      every turn in the meantime buys nothing and costs attention.
//   3. THE THINKING CLAUSE WAS SAYING THE OBVIOUS. "ChatGPT does not hand back
//      reasoning text" is true of Meta Spark too, and this house says nothing
//      there. Announcing it only here implies it is unusual.
//
// The reason it was written still stands and is NOT withdrawn: an unannounced
// absence is what produced the Kimi K3 failure of 2026-09-03 (a model
// narrating tool use, in its own voice, convincingly, having used none) and
// Ephemeris acting on a true tool description Memorhiza could not keep. The
// defence belongs in stage 4, stated once and accurately — bounded by what the
// turn actually granted, the way aiStudioEnvironmentNotice() guards every
// clause behind its declaration — not as a standing preamble on an empty route.

// ── The end of a turn ───────────────────────────────────────────────────────

export type CodexTurnEnd =
  | { done: true; status: string }
  | { done: false; retrying: true; message: string }
  | { done: true; status: 'failed'; message: string };

/**
 * Read a `turn/completed` or `error` notification as an ending — or as not an
 * ending at all.
 *
 * ⚠ `ErrorNotification` carries `willRetry`. An error with `willRetry: true` is
 * Codex telling us it is about to try again by itself; finalising on it would
 * end the turn while the provider is still working, and the answer that
 * arrived afterwards would land in a stream nobody is reading. The retrying
 * case is a NOTICE, not an end.
 */
export function codexTurnEnd(
  method: string,
  params: unknown,
  want: { threadId: string; turnId: string | null },
): CodexTurnEnd | null {
  const p = (params || {}) as {
    threadId?: unknown;
    turnId?: unknown;
    willRetry?: unknown;
    error?: { message?: unknown } | null;
    turn?: { id?: unknown; status?: unknown; error?: { message?: unknown } | null } | null;
  };
  if (String(p.threadId || '') !== want.threadId) return null;

  if (method === 'turn/completed') {
    const id = String(p.turn?.id || '');
    if (want.turnId && id && id !== want.turnId) return null;
    const status = String(p.turn?.status || 'completed');
    if (status === 'failed') {
      return { done: true, status: 'failed', message: String(p.turn?.error?.message || 'the turn failed') };
    }
    return { done: true, status };
  }

  if (method === 'error') {
    if (want.turnId && String(p.turnId || '') !== want.turnId) return null;
    const message = String(p.error?.message || 'unknown error');
    if (p.willRetry === true) return { done: false, retrying: true, message };
    return { done: true, status: 'failed', message };
  }

  return null;
}
