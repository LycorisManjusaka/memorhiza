// "3/27 · ~2 min left" for the AI Studio route's attachment stage.
//
// WHY THIS EXISTS: a turn that carries many attachments sits for minutes with
// nothing on screen but the usual bouncing dots. トカゲくん measured it in
// パイロット家 2026-12-16 ("とんでもない時間がかかる") and asked for a counter
// inside the "<being> is …" line rather than another amber banner.
//
// WHY THE ESTIMATE IS MEASURED, NOT A CONSTANT: the per-file cost is NOT a
// property of Memorhiza. Measured 2026-12-16, writing one 800 KB attachment to
// disk costs 1.13 ms (0.3 s for 272 files) — so the staging half is free and
// the whole wait is Drive handing back an id, which depends on the file size,
// the mount, the network and whether the sha cache already knows the bytes
// (resolve_attachment step 0 answers instantly; step 3 can sit for 90 s). A
// fixed "~7 min" like the compaction chip would be a false signpost on every
// machine but the one it was measured on. So the rate comes from THIS run: the
// time the first N files actually took.
//
// It follows that there is no estimate until one file is done, and the first
// file is the most expensive one (it pays for the browser and the folder
// listing). The estimate therefore starts pessimistic and falls — which is the
// honest direction: a number that only ever grows reads as "stuck".

export type AttachProgress = {
  /** Attachments resolved so far. */
  done: number;
  /** Attachments this message carries. */
  total: number;
  /** Milliseconds since the stage began. */
  elapsedMs: number;
};

/**
 * Seconds left, extrapolated from what this run has already paid, or null when
 * nothing can honestly be said yet (nothing finished, nothing left, or a clock
 * that went backwards).
 */
export function attachEtaSeconds(p: AttachProgress): number | null {
  if (!Number.isFinite(p.done) || !Number.isFinite(p.total)) return null;
  if (p.done <= 0 || p.total <= 0) return null;
  if (p.done >= p.total) return null;
  if (!Number.isFinite(p.elapsedMs) || p.elapsedMs <= 0) return null;
  const perFile = p.elapsedMs / p.done;
  const left = (p.total - p.done) * perFile;
  return Math.max(1, Math.round(left / 1000));
}

/** "~2 min" / "約2分" — minutes above 90 s, seconds below, rounded coarse. */
function humanEta(sec: number, ja: boolean): string {
  if (sec >= 90) {
    const min = Math.max(1, Math.round(sec / 60));
    return ja ? `約${min}分` : `~${min} min`;
  }
  // Coarse on purpose: a per-second countdown invites reading it as a promise.
  const step = sec > 20 ? 10 : 5;
  const rounded = Math.max(step, Math.round(sec / step) * step);
  return ja ? `約${rounded}秒` : `~${rounded}s`;
}

/**
 * The amber sub-line under the busy row: always the count, plus an estimate
 * once one is earned. Returns null when there is nothing to show.
 */
export function formatAttachDetail(p: AttachProgress, ja: boolean): string | null {
  if (!Number.isFinite(p.total) || p.total <= 0) return null;
  const done = Math.max(0, Math.min(p.total, Math.floor(p.done)));
  const count = `${done}/${p.total}`;
  const eta = attachEtaSeconds({ ...p, done });
  if (eta === null) return count;
  return ja ? `${count} · 残り${humanEta(eta, true)}` : `${count} · ${humanEta(eta, false)} left`;
}

/**
 * The engine prints `[progress] attach 3/27` on stdout for the one-shot path
 * and writes the same numbers to a file for the server path. One parser for
 * both, so a change to the wording cannot make the two disagree.
 */
export function parseProgressLine(line: string): { what: string; done: number; total: number } | null {
  const m = /^\[progress\]\s+(\S+)\s+(\d+)\/(\d+)\s*$/.exec(String(line || '').trim());
  if (!m) return null;
  const done = Number(m[2]);
  const total = Number(m[3]);
  if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0) return null;
  return { what: m[1], done, total };
}
