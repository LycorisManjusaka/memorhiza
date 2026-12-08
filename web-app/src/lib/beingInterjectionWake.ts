// The disk side of "woken by an interjection" (rules: lib/beingInterjection.ts,
// the wake itself: lib/wakeClock.wakeByInterjection).
//
// Its own file so lib/beingInterjection.ts stays free of the wake clock: that
// module is pure memory and its tests must never be able to queue a real wake.
// Only the chat route imports this.

import type { WakeFn } from '@/lib/beingInterjection';

export const wakeForInterjection: WakeFn = async (name, from, text, waitSeconds) => {
  try {
    const { wakeByInterjection } = await import('@/lib/wakeClock');
    const r = await wakeByInterjection(name, from, text, waitSeconds);
    if (!r.ok) return null;
    return { heldMs: r.waitMs, canInterject: r.canInterject };
  } catch (e) {
    console.warn(`[interjection] waking ${name} for ${from} failed:`, e);
    return null;
  }
};
