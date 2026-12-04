'use client';

import { Field } from '@/components/ui/form';
import { clockTime, duration } from '@/lib/utils';
import { halfHours, lengths } from './shared';

/** Date, start time and (where it can be chosen) length, on the club's clock. */
export function WhenFields({ date, minute, minutes, longest = 24 * 60, onDate, onMinute, onMinutes, fixedLength }: {
  date: string; minute: number; minutes: number; longest?: number; onDate: (date: string) => void; onMinute: (minute: number) => void; onMinutes?: (minutes: number) => void; fixedLength?: string;
}) {
  return <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
    <Field label="Date" className="col-span-2 sm:col-span-1"><input type="date" required value={date} onChange={event => { if (event.target.value) onDate(event.target.value); }} /></Field>
    <Field label="Start"><select value={minute} onChange={event => onMinute(Number(event.target.value))}>{halfHours.map(value => <option key={value} value={value}>{clockTime(value)}</option>)}</select></Field>
    {onMinutes ? <Field label="Length"><select value={minutes} onChange={event => onMinutes(Number(event.target.value))}>
      {[...new Set([...lengths(longest), minutes])].sort((a, b) => a - b).map(value => <option key={value} value={value}>{duration(value)}</option>)}</select></Field>
      : <div><p className="text-sm font-semibold">Length</p><p className="mt-1.5 flex min-h-11 items-center">{fixedLength ?? duration(minutes)}</p></div>}
  </div>;
}
