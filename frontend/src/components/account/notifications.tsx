'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { EmptyState, Loading, LoadError, Notice } from '@/components/ui/surface';
import { safeLocalReturnPath } from '@/lib/account-security';
import { apiPost } from '@/lib/api';
import type { NotificationItem } from '@/lib/contract';
import { notificationSummary } from '@/lib/notification-summary';
import { useSession } from '@/lib/session';
import { usePages } from '@/lib/use-pages';
import { cn, shortDate, time } from '@/lib/utils';

/** Looking at the list marks it read. New ones stay marked until the next visit. */
export function Notifications() {
  const { refresh } = useSession();
  const list = usePages<NotificationItem>('/me/notifications');
  const unread = useRef(new Set<string>());
  const items = list.items ?? [];
  for (const item of items) if (!item.readAt) unread.current.add(item.id);
  const pending = items.filter(item => !item.readAt).map(item => item.id).join(',');
  useEffect(() => {
    if (pending) void apiPost('/me/notifications/read', { ids: pending.split(',').slice(0, 200) }).then(refresh, () => { /* They stay unread and are tried again next time. */ });
  }, [pending, refresh]);
  if (list.loading) return <Loading />;
  if (!list.items) return <LoadError message={list.error ?? ''} retry={() => void list.reload()} />;
  if (!items.length) return <EmptyState title="Nothing yet">News about your bookings, payments and credits shows here.</EmptyState>;
  return <><ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">{items.map(item => <li key={item.id}>
    <Link href={safeLocalReturnPath(item.href) ?? '/bookings'} className={cn('block px-5 py-4 outline-offset-[-2px] hover:bg-sunken', unread.current.has(item.id) && 'bg-brand-soft')}>
      <span className="flex flex-wrap items-baseline justify-between gap-x-4"><span className="font-semibold">{item.title}{unread.current.has(item.id) && <span className="sr-only"> (new)</span>}</span><time dateTime={item.createdAt} className="text-sm text-muted">{shortDate(item.createdAt)}, {time(item.createdAt)}</time></span>
      {item.body && <span className="mt-0.5 block">{notificationSummary(item)}</span>}{item.clubName && <span className="mt-0.5 block text-sm text-muted">{item.clubName}</span>}
    </Link></li>)}</ul>
    {list.moreError && <Notice tone="danger" className="mt-4">{list.moreError}</Notice>}
    {list.hasMore && <Button variant="outline" className="mt-5 w-full" busy={list.loadingMore} onClick={() => void list.loadMore()}>Show more</Button>}</>;
}
