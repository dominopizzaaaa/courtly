'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from './api';

/**
 * Load one GET endpoint. Keeps the last answer on screen while reloading, drops
 * answers that arrive for an older path, and reloads when the tab is looked at
 * again or the connection returns. Pass null to wait. `load` replaces the plain
 * request; it gets what is on screen for this path, if anything.
 */
export function useApi<T>(path: string | null, options: { refreshMs?: number; load?: (path: string, shown: T | null) => Promise<T> } = {}) {
  const [state, setState] = useState<{ path: string | null; data: T | null; error: string | null }>({ path: null, data: null, error: null });
  const latest = useRef(0);
  /** The turn that is still on its way, or 0. */
  const running = useRef(0);
  const shown = useRef<{ path: string | null; data: T | null }>({ path: null, data: null });
  const load = useRef(options.load);
  load.current = options.load;
  const show = useCallback((path: string, data: T) => { shown.current = { path, data }; setState({ path, data, error: null }); }, []);
  const reload = useCallback(async () => {
    if (!path) return;
    const turn = ++latest.current;
    running.current = turn;
    try {
      const data = await (load.current ?? (one => api<T>(one)))(path, shown.current.path === path ? shown.current.data : null);
      if (turn === latest.current) show(path, data);
    } catch (cause) {
      if (turn === latest.current) setState(current => ({ path, data: current.path === path ? current.data : null, error: errorMessage(cause) }));
    } finally { if (running.current === turn) running.current = 0; }
  }, [path, show]);
  useEffect(() => {
    void reload();
    // One at a time: a request can wait for hours for someone to sign in again.
    const onVisible = () => { if (document.visibilityState === 'visible' && !running.current) void reload(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    const timer = options.refreshMs ? setInterval(onVisible, options.refreshMs) : undefined;
    return () => { latest.current += 1; document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('online', onVisible); clearInterval(timer); };
  }, [reload, options.refreshMs]);
  const current = state.path === path;
  return {
    data: current ? state.data : null, error: current ? state.error : null, loading: path !== null && !current, reload,
    /** Show the answer of a write without another request. */
    setData: useCallback((data: T) => { latest.current += 1; if (path) show(path, data); }, [path, show]),
  };
}
