'use client';

// Beside the conversation title, next to the wake chip: how long until this tab
// starts the next turn by itself to keep the provider's prompt cache warm
// (トカゲくん 2026-12-04; the rule lives in lib/audioKeepWarm.ts and this chip
// computes the due time with the same function the timer uses, so the two
// cannot disagree). Ticks inside itself so the chat screen is not re-rendered
// every second. Renders nothing when no keep-warm turn is coming.

import { useEffect, useMemo, useState } from 'react';
import { Flame } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { lastTurnTimes, keepWarmWaitMs, keepWarmMs, keepWarmMinutes } from '@/lib/audioKeepWarm';

export default function KeepWarmChip({ messages, minutes }: { messages: readonly any[]; minutes: number }) {
  const t = useT();
  const last = useMemo(() => lastTurnTimes(messages), [messages]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [last?.id]);
  const wait = keepWarmWaitMs(last, now, keepWarmMs(minutes));
  if (wait === null) return null;
  const s = Math.ceil(wait / 1000);
  const at = new Date(now + wait).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return (
    <span
      className="shrink-0 inline-flex items-center gap-1 text-xs font-normal tabular-nums text-orange-400"
      title={t('chat.keepWarm.tip').replace('{at}', at).replace('{n}', String(keepWarmMinutes(minutes)))}
    >
      <Flame size={12} />
      {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}
    </span>
  );
}
