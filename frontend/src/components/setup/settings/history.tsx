'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, LoadError, Loading, Notice } from '@/components/ui/surface';
import { api, query } from '@/lib/api';
import type { AuditItem, Page } from '@/lib/contract';
import { useApi } from '@/lib/use-api';
import { shortDate, time } from '@/lib/utils';
import { useSave } from '../use-save';

/** Who changed what at the club, newest first. */
export function History({ slug }: { slug: string }) {
  const path = `/clubs/${slug}/manage/audit`;
  const first = useApi<Page<AuditItem>>(path);
  const [more, setMore] = useState<Page<AuditItem> | null>(null);
  const load = useSave();
  const items = [...(first.data?.items ?? []), ...(more?.items ?? [])].filter((item, index, all) => all.findIndex(other => other.id === item.id) === index);
  const cursor = more ? more.nextCursor : first.data?.nextCursor;
  return <Card className="scroll-mt-20 p-0" id="history"><div className="border-b border-line p-5"><h2 className="text-lg font-semibold">History of changes</h2><p className="mt-0.5 text-sm text-muted">What your team changed, newest first.</p></div>
    {first.error && !first.data ? <div className="p-5"><LoadError message={first.error} retry={first.reload} /></div> : !first.data ? <Loading />
      : <ol className="divide-y divide-line">{items.map(item => <li key={item.id} className="px-5 py-3"><p className="wrap-anywhere text-sm">{item.summary}</p><p className="mt-0.5 text-xs text-muted">{item.actorName} · {shortDate(item.createdAt)}, {time(item.createdAt)}</p></li>)}{!items.length && <li className="p-5 text-sm text-muted">Nothing yet. Changes your team makes will appear here.</li>}</ol>}
    {load.error && <Notice tone="danger" className="m-4">{load.error}</Notice>}
    {cursor && <div className="border-t border-line p-4 text-center"><Button variant="outline" size="sm" busy={load.busy} onClick={() => void load.run(async () => { const page = await api<Page<AuditItem>>(path + query({ cursor })); setMore({ items: [...(more?.items ?? []), ...page.items], nextCursor: page.nextCursor }); })}>Show older changes</Button></div>}
  </Card>;
}
