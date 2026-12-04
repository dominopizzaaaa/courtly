'use client';

import { useId } from 'react';
import { formatInTimeZone } from 'date-fns-tz';
import { groupTimes } from '@/lib/booking/choices';
import { cn, time } from '@/lib/utils';

export type TimeOption = { startAt: string; available: boolean; note?: string };

/** Start times as one group of radio buttons, split into parts of the day. */
export function TimePicker({ options, value, onChange, timezone, label = 'Start time' }: {
  options: TimeOption[]; value: string | null; onChange: (startAt: string) => void; timezone: string; label?: string;
}) {
  const name = useId();
  return <fieldset className="space-y-4">
    <legend className="sr-only">{label}</legend>
    {groupTimes(options, startAt => Number(formatInTimeZone(startAt, timezone, 'H'))).map(group => <div key={group.label}>
      <p className="mb-1.5 text-sm text-muted">{group.label}</p>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">{group.slots.map(option => <label key={option.startAt}
        className={cn('relative flex min-h-12 flex-col items-center justify-center rounded-xl border px-1 text-center font-semibold tabular-nums transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand',
          option.startAt === value && option.available ? 'border-brand bg-brand text-brand-ink' : 'border-line bg-surface hover:bg-sunken', !option.available && 'pointer-events-none border-transparent bg-sunken font-normal text-muted')}>
        <input type="radio" name={name} className="sr-only" checked={option.startAt === value && option.available} disabled={!option.available} onChange={() => onChange(option.startAt)} />
        <span className={option.available ? undefined : 'line-through'}>{time(option.startAt, timezone)}</span>
        <span className="text-xs font-normal">{option.available ? option.note : 'Full'}</span>
      </label>)}</div>
    </div>)}
  </fieldset>;
}
