'use client';

import { useId, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { addDaysKey, cn, monthLabelForKey, shortDateKey } from '@/lib/utils';

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
/** The seven days on screen when `date` is chosen, counting from today. */
export const weekOf = (min: string, date: string) => addDaysKey(min, Math.floor(Math.max(0, daysBetween(min, date)) / 7) * 7);

/**
 * Seven days at a time, today first, so nothing scrolls sideways on a phone.
 * `closed` marks days with no free time; they stay visible but can't be chosen.
 */
export function DayPicker({ value, min, max, onChange, week, onWeek, closed }: {
  value: string; min: string; max: string; onChange: (date: string) => void;
  week: string; onWeek: (from: string) => void; closed?: ReadonlySet<string>;
}) {
  const name = useId();
  const days = Array.from({ length: 7 }, (_, index) => addDaysKey(week, index));
  return <fieldset className="min-w-0">
    <legend className="sr-only">Day</legend>
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <p aria-live="polite" className="text-sm font-semibold">{monthLabelForKey(days.includes(value) ? value : week)}</p>
      <div className="flex gap-1">
        <Button variant="outline" size="icon" aria-label="Earlier days" disabled={week <= min} onClick={() => onWeek(addDaysKey(week, -7))}><ChevronLeft size={18} aria-hidden /></Button>
        <Button variant="outline" size="icon" aria-label="Later days" disabled={addDaysKey(week, 7) > max} onClick={() => onWeek(addDaysKey(week, 7))}><ChevronRight size={18} aria-hidden /></Button>
      </div>
    </div>
    <div className="grid grid-cols-7 gap-1 sm:gap-2">{days.map(day => {
      const isClosed = closed?.has(day) ?? false;
      const disabled = day > max || isClosed;
      const [weekday, rest] = shortDateKey(day).split(', ') as [string, string];
      return <label key={day} className={cn('relative flex min-h-16 flex-col items-center justify-center rounded-xl border text-center font-medium transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand',
        day === value ? 'border-brand bg-brand text-brand-ink' : 'border-line bg-surface hover:bg-sunken', disabled && 'pointer-events-none border-transparent bg-transparent text-muted line-through decoration-1')}>
        <input type="radio" name={name} className="sr-only" checked={day === value} disabled={disabled} onChange={() => onChange(day)} aria-label={`${weekday} ${rest}${isClosed ? ', no free times' : ''}`} />
        <span aria-hidden className="text-xs">{weekday}</span><span aria-hidden className="text-lg font-semibold leading-tight">{rest.split(' ')[0]}</span>
      </label>;
    })}</div>
  </fieldset>;
}

/** Which week is on screen. It follows the chosen day until someone pages. */
export function useWeek(min: string, value: string) {
  const [paged, setPaged] = useState<{ from: string; value: string } | null>(null);
  const week = paged && paged.value === value ? paged.from : weekOf(min, value);
  return [week, (from: string) => setPaged({ from, value })] as const;
}
