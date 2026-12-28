import { CODEX_PREFIX, codexGaugeWindows, isCodexModel, type CodexStatus } from './codexAppServer';
import { viewWindow } from './claudeUsage';
import { windowPace } from './opencodeGo';

// Resolve once for the request, never write the result into the conversation's fallback.
export async function selectCodexForTurn(
  manual: string, enabled: boolean, read: () => Promise<CodexStatus>, now = Date.now,
): Promise<string> {
  if (!enabled || !isCodexModel(manual)) return manual;
  const status = await read().catch(() => null);
  if (!status?.available || !status.account?.loggedIn) return manual;
  const plans = [status.account.planType, status.rateLimits?.planType]
    .map(p => p?.trim().toLowerCase()).filter(Boolean);
  if (!plans.length || plans.includes('free') || plans.includes('unknown')) return manual;

  const week = codexGaugeWindows(status.rateLimits).week;
  const time = now();
  if (!week || week.startsAt === null || time < week.startsAt) return manual;
  const pace = windowPace(viewWindow(week, time), time, week.startsAt);
  if (!pace) return manual;

  const tier = pace.ahead ? 'sol' : 'astra';
  let best = '';
  for (const { id } of status.models) {
    const match = /^gpt-\d+(?:\.\d+)*-(astra|sol)$/i.exec(id);
    if (match?.[1].toLowerCase() !== tier) continue;
    // Compare all numeric components: 6.10 > 6.9, and 7 > 6.10.
    if (!best || id.localeCompare(best, 'en', { numeric: true }) > 0) best = id;
  }
  return best ? CODEX_PREFIX + best : manual;
}
