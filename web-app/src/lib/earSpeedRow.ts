/**
 * The two decisions behind the GPU/CPU row in the audio session.
 *
 * They live here, away from the component, for the reason every gate in this
 * house eventually moves out of its JSX: a condition written inside a render
 * can only be checked by rendering, and this repo's test loader cannot read
 * `.tsx` at all. A rule nobody can disagree with is not a rule, it is a habit.
 *
 * ⚠ IMPORTS NOTHING. `EarSpeedRow` is a `'use client'` component, and a client
 * component that reaches a module pulling in `fs` or `path` is what broke the
 * 3000 build on 2026-12-18 — `tsc` passes and `node --test` passes, because
 * the tests run on the Node side.
 *
 * Both functions exist because of トカゲくん's 2026-12-24 report, where the
 * row had been correct and unreachable:
 *
 *   「耳を実行してから、タブをリロードして基本設定をもう一度見る。
 *     新規ユーザーは、そこは絶対見つからない」
 */

export type CudaJobView = {
  phase?: string;
  model?: string;
  startedAt?: number;
} | null | undefined;

/**
 * How often to re-ask the server, or `null` for "nothing will change".
 *
 * ⚠ The answer is never a plain interval. A row about a live process polled
 * forever is a cost with no reading, and a row fetched once is the defect this
 * whole file exists for. So each cadence is tied to a window that closes:
 *
 *   installing  → 2000  pip is running; ends when the job does
 *   booting     → 3000  the engine answers 503 for ~18 s while it loads the
 *                       model, reporting an empty device, which
 *                       `describeEarSpeed` correctly calls 'unknown'
 *   otherwise   → null  a stopped ear cannot change its mind, and the panel
 *                       re-fetches on the `running` flip anyway
 *
 * ⚠ Installing wins over booting. Both can be true at once — the restart after
 * an install starts an ear while the job is still settling — and the install's
 * cadence is the one with pip's own lines moving behind it.
 */
export function earSpeedPollMs(
  job: CudaJobView,
  running: boolean,
  speedCode: string | null | undefined,
): number | null {
  if (job?.model === 'cublas' && job?.phase === 'running') return 2000;
  if (running && speedCode === 'unknown') return 3000;
  return null;
}

export type RestartAct = 'restart' | 'idle' | 'none';

/**
 * Whether a finished cuBLAS install should stop-and-start the ear.
 *
 * `restartedFor` is the `startedAt` of the install this caller has already
 * acted on, or `null`. Returning `claim` means "remember this one" — the
 * caller stores it whether it restarts or not, which is the whole point of
 * the 'idle' case: an install that finished while no ear was up must not be
 * able to restart one somebody starts an hour later.
 *
 * ⚠ 'none' for a job that is merely `done` again on the next poll. Without the
 * claim, a 2-second poll would restart the ear every 2 seconds, forever.
 *
 * ⚠ REVERSAL, 2026-12-24. Both the route and the old panel said in prose that
 * restarting from here had been "considered and rejected: an audio session is
 * somebody's live microphone". トカゲくん asked for it, and his reading was
 * better than mine — the ear being interrupted is one taking nine seconds per
 * utterance, which is not a conversation anybody is having, and the person who
 * pressed the button has just waited minutes for 630 MB.
 */
export function cudaRestartDecision(
  job: CudaJobView,
  running: boolean,
  restartedFor: number | null,
): { act: RestartAct; claim?: number } {
  if (job?.model !== 'cublas' || job?.phase !== 'done') return { act: 'none' };
  const id = job.startedAt ?? 0;
  if (restartedFor === id) return { act: 'none' };
  // Claimed in both remaining branches: 'idle' is a decision taken, not a
  // decision postponed. The next Start reads the DLLs by itself.
  return { act: running ? 'restart' : 'idle', claim: id };
}
