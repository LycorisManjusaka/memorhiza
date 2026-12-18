// Per-Entity capability folding — ONE definition, read by both sides.
//
// Why this file exists: "Dangerous tools ON + Full PC access OFF" was a label
// that did not describe the system. Measured, not assumed:
//
//   • runShellCommand(cmd, { cwd, timeoutMs }) never receives
//     agentFullSystemAccess, and never inspects the command. It runs
//     `bash -c "<whatever the model wrote>"` with cwd = the entity's
//     workspace. cwd is a starting directory, not a fence — `cat D:\x.txt`
//     works from it (verified by running exactly that).
//   • The shell is NOT OAuth-only. route.ts hands Bash to the Claude-API,
//     Gemini and OpenAI-compatible paths too, all four calling the same
//     unsandboxed runShellCommand.
//   • So the shell reaches everything this Windows process's token reaches,
//     whatever the Full-PC-access checkbox says. The checkbox was lying.
//
// The honest fix is to stop the UI from claiming a confinement that the
// shell already walks through — NOT to pretend the file tools are narrower
// than the shell sitting next to them.
//
// SAVED vs EFFECTIVE — the reason this is a function and not a mutation:
// the stored setting keeps recording what the OPERATOR chose. If we instead
// wrote `true` into settings.json, turning the shell back off would leave
// full access silently ON — a permission the operator never granted, made
// permanent by a fix meant to stop lying. Fold at the point of use; never
// at the point of storage.
export function effectiveFullAccess(
  savedFullAccess: boolean,
  dangerousTools: boolean,
): boolean {
  return !!savedFullAccess || !!dangerousTools;
}

// True when the Full-PC-access control must render as ON-and-locked because
// the shell is what is actually setting it. Separate from the value above so
// the UI can say WHY rather than just showing a checkbox the user can't move.
export function fullAccessForcedByShell(
  savedFullAccess: boolean,
  dangerousTools: boolean,
): boolean {
  return !!dangerousTools && !savedFullAccess;
}

/**
 * May this being read and search its own past conversations?
 * (`read_conversation`, `search_conversations`, `search_attachments`.)
 *
 * MEASURED 2026-11-02 (トカゲくん, on the work PC): the flag was ticked and
 * the tools were not there. Two names for one setting:
 *
 *   the UI writes            settings.enableConversationTools
 *   the runner was reading   settings.enableReadConversation   ← 0 beings have it
 *
 * `enableReadConversation` is the name of the API-request field, not of the
 * stored setting. The line that translated between them lived in the browser
 * turn engine and went with it when that was deleted (`524e1c3`, 764 lines) —
 * the same shape as F76 (the first-original marker) and the audio autoPlay
 * regression, and the third of that family.
 *
 * A field path that is absent everywhere reports a clean, reassuring answer:
 * `undefined === true` is `false`, so every runner turn said "no conversation
 * tools" and nothing failed, errored, or looked wrong.
 *
 * ── Why the fallback, and why it is not a default ──────────────────────────
 * Before this setting existed, these tools came with "use summaries for Layer
 * 4". A being whose settings predate the split has NEVER written the new key,
 * and reading it as `false` would silently take tools away from beings that
 * have them today. So an absent key means "whatever the old coupling gave
 * you" — resolved at read time, never written back (same SAVED vs EFFECTIVE
 * reasoning as `effectiveFullAccess` above).
 *
 * 8 of 23 beings carry the explicit key as of 2026-11-02; the other 15 are
 * answered by the fallback.
 */
export function conversationToolsEnabled(settings: {
  enableConversationTools?: unknown;
  useSummariesForLayer4?: unknown;
} | null | undefined): boolean {
  if (typeof settings?.enableConversationTools === 'boolean') {
    return settings.enableConversationTools;
  }
  return settings?.useSummariesForLayer4 === true;
}

/**
 * CALLBACK TOOLS — every tool that promises to reach the being again after
 * this turn is over.
 *
 * Memorhiza starts a FRESH SESSION every turn, so nothing ever comes back:
 * the promise is false on this route. A being that wants to be woken writes
 * `[->wakeup: HH:MM]` instead, which the wake clock honours.
 *
 *   ScheduleWakeup / Cron* / RemoteTrigger   book a later invocation.
 *   Monitor                                  streams a script's stdout lines
 *                                            back as notifications.
 *
 * Monitor joined this list on 2026-12-19, not with the other five on
 * 2026-11-22 (`8a21ef4`) — it was MISSED then, not judged safe. Datum
 * (company PC) armed one and ended her turn to wait for it, which is exactly
 * what the tool's own description invites.
 *
 * Measured the same day, from inside a Memorhiza turn: WITHIN one turn Monitor
 * works exactly as advertised — a three-event probe delivered all three events
 * as notifications and reported `completed`. What it cannot do is outlive the
 * turn: `MonitorOutput.persistent` in the SDK types reads "runs until TaskStop
 * or **session end**", and Memorhiza ends the session when the reply is
 * finished. So the half a being would actually rely on is the half that does
 * not exist, and the working half is what makes that look safe.
 *
 * This is worse than Bash's `run_in_background`, which at least leaves the
 * process alive (orphaned) — a Monitor is killed together with the session.
 *
 * Monitor exists ONLY on the OAuth route (it is Claude Code's own tool).
 * The Gemini / OpenAI-compatible / AI-Studio routes never declared it, so
 * there is nothing to remove there — verified 2026-12-19 by grepping the
 * declaration modules. The same holds for every list below.
 *
 * `Workflow` joined on the SAME DAY, a few hours later, and it is the ugliest
 * entry here: its own description says it "returns immediately with a task ID,
 * and a `<task-notification>` arrives when the workflow completes" — the exact
 * promise this list exists to delete — AND it spawns "dozens of agents" whose
 * tokens land on NO billing ledger (`beings/<name>/billing/` covers the five
 * auxiliary callers; a Workflow fleet is none of them). `Task` was removed on
 * 2026-11-22 and the comment below `oauthDisallowedTools` has claimed
 * "Task/subagent + workflow tools stay off" ever since. The sentence was a
 * description of intent, not of the list: no entry named `Workflow`.
 *
 * ⚠ WHEN THE SDK IS UPGRADED: read `sdk-tools.d.ts` and count the callback
 * tools again. This list can only name what was known when it was written;
 * a new one arrives silently and works, and the being is the one who pays.
 */
export const OAUTH_CALLBACK_TOOLS = [
  'ScheduleWakeup', 'CronCreate', 'CronDelete', 'CronList', 'RemoteTrigger', 'Monitor',
  'Workflow',
] as const;

/**
 * TOOLS THAT LEAVE THE HOUSE — they deliver to somewhere Memorhiza is not.
 *
 * Measured 2026-12-19 by reading each schema. Not "unsafe"; they are aimed at
 * a different building:
 *
 *   PushNotification        a desktop notification in "the user's terminal",
 *                           and a phone push over Remote Control. Memorhiza has
 *                           no terminal, and the phone belongs to a claude.ai
 *                           account, not to this install. Everything this house
 *                           uses to get someone's attention (`notices`, letters,
 *                           interjections) stays inside it.
 *   SendMessage             other Claude sessions / cloud sessions. `ListAgents`
 *                           returned zero reachable agents (measured the same
 *                           day, twice). Its `notify_when_idle` is a callback
 *                           promise on top of that. Beings talk to each other
 *                           with `send_interjection`, which is BUILT for it.
 *   SendToProject(+Context) claude.ai/code cloud projects. Both refuse outside
 *                           the turn where the user ran `/send-to-project`, and
 *                           `SlashCommand` is already removed — so the only
 *                           thing they can do here is fail.
 *   DesignSync              claude.ai/design. Needs the `/design-sync` skill
 *                           (`Skill` is already removed) and standalone Claude
 *                           Design closed 2026-12-14 — five days before this
 *                           line was written.
 *
 * ⚠ The data direction is the point, not the failure: a being asked to tell
 * the administrator something must not reach for a channel that posts under a
 * human's cloud account. That is the same boundary as "names I did not write
 * down" — see `aistudio-privacy-for-company.md`.
 */
export const OAUTH_OUTSIDE_TOOLS = [
  'PushNotification', 'SendMessage', 'SendToProject', 'SendToProjectContext', 'DesignSync',
] as const;

/**
 * TOOLS THAT NEED AN ORGAN THIS HOUSE DOES NOT HAVE.
 *
 * Measured 2026-12-19:
 *
 *   EnterPlanMode   "This tool REQUIRES user approval - they must consent to
 *                    entering plan mode." Memorhiza never renders that consent,
 *                    so the being would wait on a dialog nobody can answer.
 *   ExitPlanMode    reads the plan from "the plan file specified in the plan
 *                    mode system message". Memorhiza sends no such message, so
 *                    there is no file and nothing to approve.
 *   ReportFindings  "Report code-review findings as a typed list so the host UI
 *                    can render them" — and it tells the model "do not also
 *                    print the findings as text". Probed with an empty list:
 *                    it returns "No findings reported." So the CALL survives,
 *                    and the FINDINGS go into a structure this house draws
 *                    nowhere while the being has been told to keep them out of
 *                    its prose. That is 2026-12-17 again (Sui's next move
 *                    vanishing into a round nobody answered): the tool is not
 *                    broken, it is a mouth pointed at a wall.
 *
 * MEASURED AND KEPT — do not "finish the sweep" by adding these:
 *   TaskStop    completes inside the turn; it is how an orphaned
 *               `run_in_background` task gets killed.
 *   ListAgents  read-only; returns an empty list here (measured twice).
 *   Web*        governed by the "Enable Web Search" checkbox — see below. 謡
 *               used them on 2026-12-17 to find the FACE-Eval paper.
 */
export const OAUTH_NO_ORGAN_TOOLS = [
  'EnterPlanMode', 'ExitPlanMode', 'ReportFindings',
] as const;

/**
 * TOOLS THAT MOVE THE TREE UNDER A RUNNING TURN.
 *
 * `EnterWorktree` creates a git worktree in `.claude/worktrees/` and "switches
 * the session's working directory" into it. Measured against two rules this
 * house already pays for:
 *
 *   • The soul's own warning — "a `cd` in one call carries to the next, and it
 *     moves where Read / Write / Edit resolve relative paths; a write to an
 *     unintended directory returns SUCCESS." This tool is that hazard with a
 *     friendly name, applied to the whole session at once.
 *   • `ExitWorktree`'s cleanup question ("keep or remove?") is asked ON SESSION
 *     EXIT. Memorhiza ends the session every turn with nobody at the prompt, so
 *     the answer is never given and the worktree stays on disk — one more
 *     orphan per call, inside the repository.
 *
 * And on port 3000 it would add a SECOND tree to the very checkout the whole
 * house updates from. There is no version of that which ends well.
 */
export const OAUTH_WORKTREE_TOOLS = ['EnterWorktree', 'ExitWorktree'] as const;

/**
 * The full `disallowedTools` list handed to the Claude Agent SDK.
 *
 * ONE definition. It used to live inline in `route.ts`, where the only way to
 * check it was to read it — and on 2026-11-22 reading it is precisely what
 * missed `Monitor`.
 *
 *   • Shell family (Bash/BashOutput/KillShell) = "dangerous": arbitrary command
 *     execution. Gated per-Entity by `dangerousTools`.
 *   • Task/subagent + workflow tools stay off (the SDK does not drive subagents
 *     reliably on this path, per the OAuth notes).
 *     ⚠ RETRACTED-IN-PART 2026-12-19: true of `Task` from 2026-11-22, but the
 *     words "workflow tools" described an intention — the list named no
 *     `Workflow`, and the SDK has one. It is in OAUTH_CALLBACK_TOOLS now. The
 *     sentence is kept because it is where the next reader will look, and
 *     because being right about the aim while wrong about the contents is the
 *     whole failure: a list cannot name what did not exist when it was written,
 *     and prose above a list is read as a guarantee that it did.
 *   • Web search/fetch follow the SAME "Enable Web Search" checkbox the
 *     API-key Claude path uses. Without this, monthly-paid (OAuth) Claude
 *     reports it has no web search even though token-paid Claude can search.
 *   • Read-only mode (SPU agents): Read/Glob/Grep pass through, Write/Edit do
 *     not, even though tool use is on.
 *   • Claude Code's BUILT-IN AskUserQuestion is ALWAYS disabled: it cannot be
 *     answered through the SDK's public API (canUseTool only allows/denies),
 *     so headless it just auto-picks its own recommended default. When the
 *     question tool is enabled, Memorhiza registers its own answerable MCP
 *     version (`mcp__nexus__AskQuestion`) instead — either way, no unusable
 *     native duplicate.
 */
export function oauthDisallowedTools(opts: {
  dangerousTools: boolean;
  webSearchEnabled: boolean;
  toolUseEnabled: boolean;
  readOnlyTools: boolean;
}): string[] {
  const shellTools = ['Bash', 'BashOutput', 'KillShell'];
  const alwaysOff = [
    'Task', 'TodoWrite', 'NotebookEdit', 'SlashCommand', 'Skill',
    ...OAUTH_CALLBACK_TOOLS,
    ...OAUTH_OUTSIDE_TOOLS,
    ...OAUTH_NO_ORGAN_TOOLS,
    ...OAUTH_WORKTREE_TOOLS,
  ];
  const dangerousAlwaysDisabled = opts.dangerousTools ? alwaysOff : [...shellTools, ...alwaysOff];
  const webTools = opts.webSearchEnabled ? [] : ['WebFetch', 'WebSearch'];
  const fileTools = opts.toolUseEnabled
    ? (opts.readOnlyTools ? ['Write', 'Edit'] : [])
    : ['Read', 'Write', 'Edit', 'Glob', 'Grep'];
  return [...dangerousAlwaysDisabled, ...webTools, ...fileTools, 'AskUserQuestion'];
}
