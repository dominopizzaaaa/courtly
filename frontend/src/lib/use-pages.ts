'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from './api';
import type { Page } from './contract';
import { useApi } from './use-api';

/** A list that grows with "Show more". A reload starts again from the top.
 * `first` is the first answer, for anything it says about the whole list. */
export function usePages<T, First extends Page<T> = Page<T>>(path: string | null) {
  const first = useApi<First>(path);
  const [more, setMore] = useState<{ after: First; items: T[]; nextCursor: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  useEffect(() => { setMore(null); setMoreError(null); }, [first.data]);
  const extra = more && more.after === first.data ? more : null;
  const cursor = extra ? extra.nextCursor : first.data?.nextCursor ?? null;
  const loadMore = useCallback(async () => {
    if (!path || !cursor || !first.data) return;
    setBusy(true); setMoreError(null);
    try {
      const next = await api<Page<T>>(`${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}`);
      setMore({ after: first.data, items: [...(extra?.items ?? []), ...next.items], nextCursor: next.nextCursor });
    } catch (cause) { setMoreError(errorMessage(cause)); }
    finally { setBusy(false); }
  }, [path, cursor, first.data, extra]);
  return { first: first.data, items: first.data ? [...first.data.items, ...(extra?.items ?? [])] : null, hasMore: cursor !== null, loadMore, loadingMore: busy, loading: first.loading, error: first.error, moreError, reload: first.reload };
}
