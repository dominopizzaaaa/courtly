'use client';

import { BookingBar } from './booking-bar';
import { TABLE_STEP, TableChooser } from './table-chooser';
import { confirmHref, readTableChoices } from '@/lib/booking/choices';
import { useChoices } from '@/lib/booking/use-choices';
import { moment } from '@/lib/booking/words';
import type { ClubSite } from '@/lib/contract';
import { duration, money } from '@/lib/utils';

export function BookTable({ club, today }: { club: ClubSite; today: string }) {
  const [params, set] = useChoices();
  const choices = readTableChoices(params, club, today);
  return <TableChooser club={club} today={today} choices={choices} onChange={set}>{choice => {
    return <BookingBar empty="Pick a time to go on."
      title={choice && moment(choice.startAt, club.timezone)}
      detail={choice && <>{[duration(choices.minutes), choice.tableName ?? 'Any free table', choice.price !== null && money(choice.price, club.currency)].filter(Boolean).join(' · ')}
        <button type="button" className="tap-around block min-h-7 font-semibold text-ink underline underline-offset-4" onClick={() => {
          const step = document.getElementById(TABLE_STEP);
          step?.focus({ preventScroll: true });
          step?.scrollIntoView();
        }}>{choice.table ? 'Change table' : 'Choose a table'}</button></>}
      href={choice && confirmHref(club.slug, { kind: 'TABLE', outletId: choices.outletId, startAt: choice.startAt, minutes: choices.minutes, tableId: choice.table?.id ?? null, tierId: choices.tierId }, choices.date)} />;
  }}</TableChooser>;
}
