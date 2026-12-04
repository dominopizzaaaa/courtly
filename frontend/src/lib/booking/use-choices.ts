'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback } from 'react';

/** Choices kept in the address. Changing one replaces the address in place, so
 * Back leaves the page instead of undoing taps one by one. */
export function useChoices() {
  const params = useSearchParams();
  const set = useCallback((changes: Record<string, string | number | null>) => {
    const next = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(changes)) if (value === null || value === '') next.delete(key); else next.set(key, String(value));
    window.history.replaceState(null, '', `${window.location.pathname}${next.size ? `?${next}` : ''}`);
  }, []);
  return [params, set] as const;
}
