'use client';

import Link from 'next/link';
import { useClubRole } from '@/components/shell/manage-shell';
import { Card, EmptyState, LoadError, Loading, PageHeader } from '@/components/ui/surface';
import type { CoachPaySummary } from '@/lib/contract';
import { useApi } from '@/lib/use-api';
import { money } from '@/lib/utils';
import { HourlyRates, OwedTime } from './coach-pay-terms';

export function CoachPayPage() {
  const { slug } = useClubRole();
  const coaches = useApi<CoachPaySummary[]>(`/clubs/${slug}/manage/coach-pay`);
  const total = coaches.data?.reduce((sum, coach) => sum + coach.owed, 0) ?? 0;
  return <>
    <PageHeader title="Coach pay" description="Set hourly rates, see the hours owed, and record what you pay your coaches." />
    {coaches.error && !coaches.data ? <LoadError message={coaches.error} retry={coaches.reload} /> : !coaches.data ? <Loading />
      : !coaches.data.length ? <EmptyState title="No coaches yet">Add a coach under Coaches and staff. Their finished sessions show here.</EmptyState> : <>
        <Card className="mb-5"><p className="text-sm text-muted">Owed in all</p><p className="text-3xl font-semibold tracking-tight">{money(total)}</p></Card>
        <Card className="py-1"><ul className="divide-y divide-line">{coaches.data.map(coach => <li key={coach.memberId}>
          <Link href={`/manage/${slug}/coach-pay/${coach.memberId}`} className="block space-y-3 py-4 hover:bg-sunken">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <span className="min-w-0 wrap-anywhere font-semibold">{coach.name}{!coach.active && <span className="font-normal text-muted"> (no longer on the team)</span>}</span>
              <span className="text-lg font-semibold">{money(coach.owed)} <span className="text-sm font-normal text-muted">owed</span></span>
            </div>
            {coach.hourlyRates && <HourlyRates rates={coach.hourlyRates} />}
            <div>
              <OwedTime minutes={coach.owedMinutes} />
              <p className="text-sm text-muted">{coach.sessionCount ? `${coach.sessionCount} ${coach.sessionCount === 1 ? 'session' : 'sessions'} to pay` : 'Nothing to pay'}. {money(coach.paidThisYear)} paid this year</p>
            </div>
          </Link></li>)}</ul></Card></>}
  </>;
}
