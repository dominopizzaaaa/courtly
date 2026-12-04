'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from './api';

/**
 * Load one GET endpoint. Keeps the last answer on screen while reloading, drops
 * answers that arrive for an older path, and reloads when the tab is looked at
 * again. Pass null to wait.
 */
export function useApi<T>(path: string | null, options: { refreshMs?: number } = {}) {
  const [state, setState] = useState<{ path: string | null; data: T | null; error: string | null }>({ path: null, data: null, error: null });
  const latest = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    const turn = ++latest.current;
    try {
      const data = await api<T>(path);
      if (turn === latest.current) setState({ path, data, error: null });
    } catch (cause) {
      if (turn === latest.current) setState(current => ({ path, data: current.path === path ? current.data : null, error: errorMessage(cause) }));
    }
  }, [path]);
  useEffect(() => {
    void reload();
    const onVisible = () => { if (document.visibilityState === 'visible') void reload(); };
    document.addEventListener('visibilitychange', onVisible);
    const timer = options.refreshMs ? setInterval(onVisible, options.refreshMs) : undefined;
    return () => { latest.current += 1; document.removeEventListener('visibilitychange', onVisible); clearInterval(timer); };
  }, [reload, options.refreshMs]);
  const current = state.path === path;
  return {
    data: current ? state.data : null, error: current ? state.error : null, loading: path !== null && !current, reload,
    /** Show the answer of a write without another request. */
    setData: useCallback((data: T) => { latest.current += 1; setState({ path, data, error: null }); }, [path]),
  };
}
