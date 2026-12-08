'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

/**
 * A filter kept in the address, so the desk's search or dates survive opening a player and
 * pressing Back, a reload, or a link sent to a colleague. The address is replaced rather than
 * pushed: Back still leaves the page instead of stepping through every letter typed.
 */
export function useAddressValue<T extends string = string>(key: string, fallback: NoInfer<T>, allowed?: readonly T[]) {
  const search = useSearchParams();
  const [value, setValue] = useState<T>(() => {
    const asked = search.get(key);
    return asked !== null && (!allowed || allowed.includes(asked as T)) ? asked as T : fallback;
  });
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (value && value !== fallback) params.set(key, value); else params.delete(key);
    const next = `${window.location.pathname}${params.size ? `?${params}` : ''}`;
    if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(window.history.state, '', next);
  }, [key, value, fallback]);
  return [value, setValue] as const;
}
