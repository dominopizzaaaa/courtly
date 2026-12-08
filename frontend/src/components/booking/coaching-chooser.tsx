'use client';

import type { ReactNode } from 'react';
import { DayPicker, useWeek } from './day-picker';
import { Step } from './step';
import { TimePicker } from './time-picker';
import { EmptyState, Loading, LoadError, Notice } from '@/components/ui/surface';
import { Segmented } from '@/components/ui/form';
import { query } from '@/lib/api';
import { lastDate, outletsWithTables, type CoachingChoices } from '@/lib/booking/choices';
import type { ClubSite, CoachCard, CoachingSlots, CoachingType } from '@/lib/contract';
import { useApi } from '@/lib/use-api';
import { cn, duration, initials, money, shortDateKey } from '@/lib/utils';

export const coachingPrice = (type: CoachingType, memberId: string | null) => type.coachPrices.find(item => item.memberId === memberId)?.price ?? type.price;
export function CoachPhoto({ coach, className }: { coach: Pick<CoachCard, 'name' | 'photoUrl'>; className?: string }) {
  return coach.photoUrl ? <img src={coach.photoUrl} alt="" loading="lazy" className={cn('shrink-0 rounded-full object-cover', className)} />
    : <span aria-hidden className={cn('grid shrink-0 place-items-center rounded-full bg-brand-soft font-semibold', className)}>{initials(coach.name)}</span>;
}

/** Which session, which coach, where, which day, what time. Moving a 1-1 fixes
 * everything except the day and the time. */
export function CoachingChooser({ club, today, choices, onChange, moving, children }: {
  club: ClubSite; today: string; choices: CoachingChoices; /** The place being moved. */ moving?: string;
  onChange: (changes: Partial<Record<'session' | 'coach' | 'outlet' | 'date' | 'start', string | null>>) => void;
  children: (choice: { startAt: string; price: number } | null) => ReactNode;
}) {
  const outlets = outletsWithTables(club);
  const type = club.coachingTypes.find(item => item.id === choices.coachingTypeId);
  const coach = club.coaches.find(item => item.memberId === choices.memberId);
  const [week, setWeek] = useWeek(today, choices.date);
  const slots = useApi<CoachingSlots>(type && choices.memberId && choices.outletId
    ? `/public/clubs/${club.slug}/coaching-slots${query({ coachingTypeId: type.id, memberId: choices.memberId, outletId: choices.outletId, date: choices.date, moving })}` : null, { refreshMs: 60_000 });
  if (!type) return <EmptyState title="1-1 coaching can’t be booked online yet">Ask the club about coaching.</EmptyState>;
  const chosen = slots.data?.slots.find(slot => slot.startAt === choices.startAt);
  return <div>
    {!moving && club.coachingTypes.length > 1 && <Step title="Which session"><Segmented label="Which session" value={type.id} onChange={session => onChange({ session, start: null })}
      options={club.coachingTypes.map(item => ({ value: item.id, label: `${item.name}, ${duration(item.minutes)}` }))} />{type.description && <p className="mt-3 max-w-2xl whitespace-pre-line text-sm text-muted">{type.description}</p>}</Step>}
    {!moving && <Step title="Which coach" hint={club.coachingTypes.length === 1 ? [duration(type.minutes), type.description].filter(Boolean).join('. ') : undefined}>
      <fieldset className="min-w-0"><legend className="sr-only">Coach</legend><div className="grid gap-3 md:grid-cols-2">{club.coaches.map(item => <label key={item.memberId}
        className={cn('relative flex items-start gap-4 rounded-2xl border p-4 font-normal transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand', item.memberId === choices.memberId ? 'border-brand bg-brand-soft' : 'border-line bg-surface hover:bg-sunken')}>
        <input type="radio" name="coach" className="sr-only" checked={item.memberId === choices.memberId} onChange={() => onChange({ coach: item.memberId, start: null })} />
        <CoachPhoto coach={item} className={cn('h-14 w-14 text-base', item.memberId === choices.memberId && 'bg-surface')} />
        <span className="min-w-0 flex-1"><span className="flex flex-wrap items-baseline justify-between gap-x-3"><span className="min-w-0 text-base font-semibold wrap-anywhere">{item.name}</span><span className="font-semibold">{money(coachingPrice(type, item.memberId), club.currency)}</span></span>
          {(item.tierName || item.title) && <span className="block text-muted wrap-anywhere">{[item.tierName, item.title].filter(Boolean).join(' · ')}</span>}{item.bio && <span className="mt-1.5 block whitespace-pre-line leading-relaxed">{item.bio}</span>}</span>
      </label>)}</div></fieldset>
    </Step>}
    {!moving && outlets.length > 1 && <Step title="Where"><Segmented label="Where" value={choices.outletId} options={outlets.map(item => ({ value: item.id, label: item.name }))} onChange={outlet => onChange({ outlet, start: null })} /></Step>}
    {choices.memberId ? <div className="border-t border-line pt-6 lg:grid lg:grid-cols-2 lg:items-start lg:gap-14">
      <Step className="lg:border-t-0 lg:pt-0" title="Which day"><DayPicker value={choices.date} min={today} max={lastDate(club, today)} week={week} onWeek={setWeek} onChange={date => onChange({ date, start: null })} /></Step>
      <Step className="lg:border-t-0 lg:pt-0" title="What time" hint={`${shortDateKey(choices.date)}, ${duration(type.minutes)}${coach ? ` with ${coach.name}` : ''}`}>
        {slots.loading ? <Loading label="Looking for free times…" /> : slots.error && !slots.data ? <LoadError message={slots.error} retry={() => void slots.reload()} />
          : slots.data?.slots.length ? <TimePicker timezone={club.timezone} value={chosen?.startAt ?? null} onChange={start => onChange({ start })} options={slots.data.slots.map(slot => ({ startAt: slot.startAt, available: true }))} />
            : <EmptyState title="No free times on this day" action={slots.data?.nextDate && slots.data.nextDate <= lastDate(club, today) && <button type="button" className="min-h-11 font-semibold underline underline-offset-4" onClick={() => onChange({ date: slots.data!.nextDate, start: null })}>Go to {shortDateKey(slots.data.nextDate)}</button>}>Try another day{club.coaches.length > 1 && !moving ? ' or another coach' : ''}.</EmptyState>}
        {choices.startAt && !chosen && slots.data && <Notice tone="warning" className="mt-4">That time isn’t free any more. Pick another one.</Notice>}
      </Step>
    </div> : <p className="border-t border-line py-6 text-muted">Choose a coach to see free times.</p>}
    {children(chosen && slots.data ? { startAt: chosen.startAt, price: slots.data.price } : null)}
  </div>;
}
