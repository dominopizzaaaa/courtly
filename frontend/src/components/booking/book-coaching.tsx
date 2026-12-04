'use client';

import { BookingBar } from './booking-bar';
import { CoachingChooser } from './coaching-chooser';
import { confirmHref, readCoachingChoices } from '@/lib/booking/choices';
import { useChoices } from '@/lib/booking/use-choices';
import type { ClubSite } from '@/lib/contract';
import { money, shortDate, timeRange } from '@/lib/utils';

export function BookCoaching({ club, today }: { club: ClubSite; today: string }) {
  const [params, set] = useChoices();
  const choices = readCoachingChoices(params, club, today);
  const type = club.coachingTypes.find(item => item.id === choices.coachingTypeId);
  const coach = club.coaches.find(item => item.memberId === choices.memberId);
  return <CoachingChooser club={club} today={today} choices={choices} onChange={set}>{choice =>
    <BookingBar empty={coach ? 'Pick a time to go on.' : 'Pick a coach to go on.'}
      title={choice && `${shortDate(choice.startAt, club.timezone)}, ${timeRange(choice.startAt, new Date(Date.parse(choice.startAt) + type!.minutes * 60_000).toISOString(), club.timezone)}`}
      detail={choice && `${coach!.name} · ${money(choice.price, club.currency)}, table included`}
      href={choice && confirmHref(club.slug, { kind: 'COACHING', coachingTypeId: choices.coachingTypeId, memberId: choices.memberId!, outletId: choices.outletId, startAt: choice.startAt }, choices.date)} />}</CoachingChooser>;
}
