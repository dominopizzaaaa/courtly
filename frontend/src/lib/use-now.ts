'use client';

import { useEffect, useState } from 'react';

/** The current time, refreshed while the page is open. Null until the browser
 * takes over, so the server and the first paint always agree. */
export function useNow(everyMs = 60_000) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}
