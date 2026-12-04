'use client';

import { BookingBar } from './booking-bar';
import { TableChooser } from './table-chooser';
import { confirmHref, readTableChoices } from '@/lib/booking/choices';
import { useChoices } from '@/lib/booking/use-choices';
import type { ClubSite } from '@/lib/contract';
import { money, shortDate, timeRange } from '@/lib/utils';

export function BookTable({ club, today }: { club: ClubSite; today: string }) {
  const [params, set] = useChoices();
  const choices = readTableChoices(params, club, today);
  return <TableChooser club={club} today={today} choices={choices} onChange={set}>{choice => {
    const endAt = choice && new Date(Date.parse(choice.startAt) + choices.minutes * 60_000).toISOString();
    return <BookingBar empty="Pick a time to go on."
      title={choice && `${shortDate(choice.startAt, club.timezone)}, ${timeRange(choice.startAt, endAt!, club.timezone)}`}
      detail={choice && [choice.table ? `Table ${choice.table.number}` : 'Any free table', choice.price !== null && money(choice.price, club.currency)].filter(Boolean).join(' · ')}
      href={choice && confirmHref(club.slug, { kind: 'TABLE', outletId: choices.outletId, startAt: choice.startAt, minutes: choices.minutes, tableId: choice.table?.id ?? null, tierId: choices.tierId }, choices.date)} />;
  }}</TableChooser>;
}
