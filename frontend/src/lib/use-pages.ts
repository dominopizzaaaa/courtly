'use client';

import { useCallback, useRef, useState } from 'react';
import { api, errorMessage } from './api';
import type { Page } from './contract';
import { useApi } from './use-api';

/** How many rows the API gives when nothing is asked, and the most at once. */
const USUAL = 25;
const MOST_AT_ONCE = 100;
const withQuery = (path: string, name: string, value: string | number) => `${path}${path.includes('?') ? '&' : '?'}${name}=${encodeURIComponent(value)}`;

/** The start of a list, with at least as many rows as are on screen already, or
 * all there are. */
export async function loadRows<T, First extends Page<T>>(path: string, shown: number, get: <R>(path: string) => Promise<R> = api): Promise<First> {
  // Whole steps, so a new row at the top doesn't push the last one off the list.
  const wanted = Math.ceil(shown / USUAL) * USUAL;
  const ask = (left: number) => withQuery(path, 'take', Math.min(left, MOST_AT_ONCE));
  const first = await get<First>(wanted > USUAL ? ask(wanted) : path);
  let { items, nextCursor } = first as Page<T>;
  while (nextCursor && items.length < wanted) {
    const next = await get<Page<T>>(withQuery(ask(wanted - items.length), 'cursor', nextCursor));
    items = [...items, ...next.items]; nextCursor = next.nextCursor;
  }
  return { ...first, items, nextCursor };
}

/** A list that grows with "Show more". Loading it again keeps its length, so
 * coming back to the tab never loses anyone's place.
 * `first` is the latest answer, for anything it says about the whole list. */
export function usePages<T, First extends Page<T> = Page<T>>(path: string | null) {
  const { data, setData, loading, error, reload } = useApi<First>(path, { load: (one, shown) => loadRows<T, First>(one, shown?.items.length ?? 0) });
  const latest = useRef({ path, data });
  latest.current = { path, data };
  const [busy, setBusy] = useState(false);
  const [moreError, setMoreError] = useState<{ path: string; message: string } | null>(null);
  const loadMore = useCallback(async () => {
    if (!path || busy) return;
    setBusy(true); setMoreError(null);
    try {
      // A list that was loaded again meanwhile may end at another row: ask from there.
      for (let from = latest.current.data; from?.nextCursor && latest.current.path === path; from = latest.current.data) {
        const next = await api<Page<T>>(withQuery(path, 'cursor', from.nextCursor));
        if (latest.current.data !== from || latest.current.path !== path) continue;
        setData({ ...from, items: [...from.items, ...next.items], nextCursor: next.nextCursor });
        break;
      }
    } catch (cause) { setMoreError({ path, message: errorMessage(cause) }); }
    finally { setBusy(false); }
  }, [path, busy, setData]);
  return {
    first: data, items: data?.items ?? null, hasMore: Boolean(data?.nextCursor), loadMore, loadingMore: busy, loading, error,
    moreError: moreError && moreError.path === path ? moreError.message : null, reload,
  };
}
