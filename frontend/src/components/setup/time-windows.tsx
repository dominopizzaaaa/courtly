'use client';

import { Plus, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import type { TimeWindow } from '@/lib/contract';
import { clockTime, cn, weekdayNames } from '@/lib/utils';

/** Weeks start on Monday here, while the API counts Sunday as 0. */
export const weekOrder = [1, 2, 3, 4, 5, 6, 0] as const;
export const timeLabel = (minute: number) => (minute === 1440 ? 'midnight' : clockTime(minute));

export function TimeSelect({ value, onChange, from = 0, to = 1440, ...props }: { value: number; onChange: (minute: number) => void; from?: number; to?: number; id?: string; 'aria-label'?: string }) {
  const times = Array.from({ length: (to - from) / 30 + 1 }, (_, index) => from + index * 30);
  return <select {...props} value={value} onChange={event => onChange(Number(event.target.value))}>{times.map(minute => <option key={minute} value={minute}>{minute === 0 ? '12 am (start of day)' : minute === 1440 ? '12 am (end of day)' : timeLabel(minute)}</option>)}</select>;
}

export function WeekdayPicker({ value, onChange, label = 'Days' }: { value: number[]; onChange: (days: number[]) => void; label?: string }) {
  return <fieldset><legend className="text-sm font-semibold">{label}</legend><div className="mt-1.5 flex flex-wrap gap-1.5">{weekOrder.map(day => {
    const on = value.includes(day);
    return <label key={day} className={cn('relative grid h-11 min-w-11 cursor-pointer place-items-center rounded-lg border px-2 text-sm font-medium has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand', on ? 'border-brand bg-brand text-brand-ink' : 'border-line bg-surface hover:bg-sunken')}>
      <input type="checkbox" className="sr-only" checked={on} onChange={() => onChange(on ? value.filter(other => other !== day) : [...value, day])} /><span aria-hidden>{weekdayNames[day]!.slice(0, 3)}</span><span className="sr-only">{weekdayNames[day]}</span>
    </label>;
  })}</div></fieldset>;
}

/** A list of "these days, these hours", each with whatever else it needs. */
export function WindowsEditor<Item extends TimeWindow>({ value, onChange, create, addLabel, itemLabel, children }: {
  value: Item[]; onChange: (value: Item[]) => void; create: () => Item; addLabel: string; itemLabel: string;
  children?: (item: Item, change: (next: Partial<Item>) => void) => ReactNode;
}) {
  return <div className="space-y-3">{value.map((item, index) => {
    const change = (next: Partial<Item>) => onChange(value.map((other, at) => (at === index ? { ...other, ...next } : other)));
    return <fieldset key={index} className="space-y-3 rounded-xl border border-line p-3"><legend className="sr-only">{itemLabel} {index + 1}</legend>
      <div className="flex items-start justify-between gap-2"><WeekdayPicker value={item.weekdays} onChange={weekdays => change({ weekdays } as Partial<Item>)} />
        <Button size="icon" variant="ghost" aria-label={`Remove ${itemLabel.toLowerCase()} ${index + 1}`} onClick={() => onChange(value.filter((_, at) => at !== index))}><Trash2 size={17} aria-hidden /></Button></div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="From"><TimeSelect value={item.startMinute} to={1410} onChange={startMinute => change({ startMinute, ...(item.endMinute <= startMinute ? { endMinute: startMinute + 30 } : {}) } as Partial<Item>)} /></Field>
        <Field label="To"><TimeSelect value={item.endMinute} from={item.startMinute + 30} onChange={endMinute => change({ endMinute } as Partial<Item>)} /></Field>
        {children?.(item, change)}
      </div>
    </fieldset>;
  })}
  <Button variant="outline" size="sm" onClick={() => onChange([...value, create()])}><Plus size={16} aria-hidden />{addLabel}</Button></div>;
}
