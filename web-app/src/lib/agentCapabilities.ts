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
 * declaration modules.
 *
 * ⚠ WHEN THE SDK IS UPGRADED: read `sdk-tools.d.ts` and count the callback
 * tools again. This list can only name what was known when it was written;
 * a new one arrives silently and works, and the being is the one who pays.
 */
export const OAUTH_CALLBACK_TOOLS = [
  'ScheduleWakeup', 'CronCreate', 'CronDelete', 'CronList', 'RemoteTrigger', 'Monitor',
] as const;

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
  const alwaysOff = ['Task', 'TodoWrite', 'NotebookEdit', 'SlashCommand', 'Skill', ...OAUTH_CALLBACK_TOOLS];
  const dangerousAlwaysDisabled = opts.dangerousTools ? alwaysOff : [...shellTools, ...alwaysOff];
  const webTools = opts.webSearchEnabled ? [] : ['WebFetch', 'WebSearch'];
  const fileTools = opts.toolUseEnabled
    ? (opts.readOnlyTools ? ['Write', 'Edit'] : [])
    : ['Read', 'Write', 'Edit', 'Glob', 'Grep'];
  return [...dangerousAlwaysDisabled, ...webTools, ...fileTools, 'AskUserQuestion'];
}
