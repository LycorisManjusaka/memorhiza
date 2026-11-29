'use client';

import { useSyncExternalStore } from 'react';
import { getHouseTimeZone, setHouseTimeZone, subscribeHouseTimeZone } from '@/lib/houseClock';

let asked = false;

/** One request per page load; a failure leaves the browser's zone in use. */
function askOnce(): void {
  if (asked || typeof window === 'undefined') return;
  asked = true;
  fetch('/api/clock')
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      if (j && typeof j.timeZone === 'string') setHouseTimeZone(j.timeZone);
    })
    .catch(() => {});
}

/**
 * Subscribes a component to the house clock (lib/houseClock) so it re-renders
 * once the server's time zone is known. Returns the zone name, or undefined
 * while unknown. Call it in any component that prints a clock time.
 */
export function useHouseTimeZone(): string | undefined {
  askOnce();
  return useSyncExternalStore(subscribeHouseTimeZone, getHouseTimeZone, () => undefined);
}
