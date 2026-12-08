'use client';

import { BookingBar } from './booking-bar';
import { CoachingChooser } from './coaching-chooser';
import { confirmHref, readCoachingChoices } from '@/lib/booking/choices';
import { useChoices } from '@/lib/booking/use-choices';
import { moment } from '@/lib/booking/words';
import type { ClubSite } from '@/lib/contract';
import { duration, money } from '@/lib/utils';

export function BookCoaching({ club, today }: { club: ClubSite; today: string }) {
  const [params, set] = useChoices();
  const choices = readCoachingChoices(params, club, today);
  const coach = club.coaches.find(item => item.memberId === choices.memberId);
  return <CoachingChooser club={club} today={today} choices={choices} onChange={set}>{choice =>
    <BookingBar empty={coach ? 'Pick a time to go on.' : 'Pick a coach to go on.'}
      title={choice && moment(choice.startAt, club.timezone)}
      detail={choice && `${duration(choices.minutes)} with ${coach!.name} · ${money(choice.price, club.currency)}, table included`}
      href={choice && confirmHref(club.slug, {
        kind: 'COACHING', memberId: choices.memberId!, outletId: choices.outletId, startAt: choice.startAt,
        ...(choices.coachingTypeId ? { coachingTypeId: choices.coachingTypeId } : { minutes: choices.minutes }),
      }, choices.date)} />}</CoachingChooser>;
}
