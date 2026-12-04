'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';

/**
 * Choices kept in the address. Changing one replaces the address in place, so
 * Back leaves the page instead of undoing taps one by one. The copy in state
 * makes a tap show at once: Next reports address changes a moment later.
 */
export function useChoices() {
  const address = useSearchParams().toString();
  const [current, setCurrent] = useState(address);
  // The address bar is the truth, so a late report can't undo a newer tap.
  useEffect(() => { setCurrent(new URLSearchParams(window.location.search).toString()); }, [address]);
  const set = useCallback((changes: Record<string, string | number | null>) => {
    const next = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(changes)) if (value === null || value === '') next.delete(key); else next.set(key, String(value));
    setCurrent(next.toString());
    window.history.replaceState(null, '', `${window.location.pathname}${next.size ? `?${next}` : ''}`);
  }, []);
  return [useMemo(() => new URLSearchParams(current), [current]), set] as const;
}
