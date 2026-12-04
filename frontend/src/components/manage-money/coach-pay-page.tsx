'use client';

import Link from 'next/link';
import { useClubRole } from '@/components/shell/manage-shell';
import { Card, EmptyState, LoadError, Loading, PageHeader } from '@/components/ui/surface';
import type { CoachPaySummary } from '@/lib/contract';
import { useApi } from '@/lib/use-api';
import { money } from '@/lib/utils';

export function CoachPayPage() {
  const { slug } = useClubRole();
  const coaches = useApi<CoachPaySummary[]>(`/clubs/${slug}/manage/coach-pay`);
  const total = coaches.data?.reduce((sum, coach) => sum + coach.owed, 0) ?? 0;
  return <>
    <PageHeader title="Coach pay" description="Pay your coaches the way you do now, then record it here. Courtly moves no money." />
    {coaches.error && !coaches.data ? <LoadError message={coaches.error} retry={coaches.reload} /> : !coaches.data ? <Loading />
      : !coaches.data.length ? <EmptyState title="No coaches yet">Add a coach under Coaches and staff. Their finished sessions show here.</EmptyState> : <>
        <Card className="mb-5"><p className="text-sm text-muted">Owed in all</p><p className="text-3xl font-semibold tracking-tight">{money(total)}</p></Card>
        <Card className="py-1"><ul className="divide-y divide-line">{coaches.data.map(coach => <li key={coach.memberId}>
          <Link href={`/manage/${slug}/coach-pay/${coach.memberId}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-4 hover:bg-sunken">
            <span><span className="block font-semibold">{coach.name}{!coach.active && <span className="font-normal text-muted"> (no longer on the team)</span>}</span>
              <span className="block text-sm text-muted">{coach.sessionCount ? `${coach.sessionCount} ${coach.sessionCount === 1 ? 'session' : 'sessions'} to pay` : 'Nothing to pay'}. {money(coach.paidThisYear)} paid this year</span></span>
            <span className="text-lg font-semibold">{money(coach.owed)}</span>
          </Link></li>)}</ul></Card></>}
  </>;
}
