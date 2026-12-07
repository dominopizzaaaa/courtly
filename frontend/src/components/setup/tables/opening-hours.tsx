'use client';

import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CheckRow } from '@/components/ui/form';
import type { EditInput, OpeningHour } from '@/lib/contract';
import { weekdayNames } from '@/lib/utils';
import { FormDialog } from '../form-dialog';
import { timeLabel, TimeSelect, weekOrder } from '../time-windows';
import { useItemForm } from '../use-item-form';

/** Days with the same hours are said once: "Mon to Fri: 9 am to 10 pm". */
export function hoursSummary(hours: OpeningHour[]) {
  const day = (weekday: number) => hours.filter(hour => hour.weekday === weekday).sort((a, b) => a.startMinute - b.startMinute).map(hour => `${timeLabel(hour.startMinute)} to ${timeLabel(hour.endMinute)}`).join(', ') || 'Closed';
  const groups: Array<{ from: number; to: number; text: string }> = [];
  for (const weekday of weekOrder) {
    const last = groups.at(-1); const text = day(weekday);
    if (last?.text === text) last.to = weekday; else groups.push({ from: weekday, to: weekday, text });
  }
  const short = (weekday: number) => weekdayNames[weekday]!.slice(0, 3);
  return groups.map(({ from, to, text }) => ({ days: groups.length === 1 ? 'Every day' : from === to ? short(from) : `${short(from)} to ${short(to)}`, text }));
}

const usual = { startMinute: 9 * 60, endMinute: 22 * 60 };
type Hours = { openingHours: OpeningHour[] };

export function HoursDialog({ outletName, hours, reload, onSave, onClose }: { outletName: string; hours: OpeningHour[]; reload: () => unknown; onSave: (input: EditInput<Hours>) => Promise<unknown>; onClose: () => void }) {
  const { value: { openingHours: value }, edit, save, news, store } = useItemForm<Hours, Hours>({
    // A new outlet starts with the usual hours filled in. They count once they are saved.
    item: { openingHours: hours }, read: ({ openingHours }) => ({ openingHours: openingHours.length ? openingHours : weekOrder.map(weekday => ({ weekday, ...usual })) }), write: form => form,
    say: { openingHours: ['Opening hours', saved => hoursSummary(saved).map(group => `${group.days} ${group.text}`).join('; ')] }, reload,
  });
  // In the order they are saved, so a day put back as it was is no change.
  const setDays = (weekdays: readonly number[], next: Array<Omit<OpeningHour, 'weekday'>>) => edit({ openingHours: [
    ...value.filter(hour => !weekdays.includes(hour.weekday)), ...weekdays.flatMap(weekday => next.map(({ startMinute, endMinute }) => ({ weekday, startMinute, endMinute }))),
  ].sort((a, b) => a.weekday - b.weekday) });
  const setDay = (weekday: number, next: Array<Omit<OpeningHour, 'weekday'>>) => setDays([weekday], next);
  const ofDay = (weekday: number) => value.filter(hour => hour.weekday === weekday);
  return <FormDialog open wide onClose={onClose} title={`Opening hours of ${outletName}`} description="Players can only book inside these hours. Your team can book outside them." saveLabel="Save hours" save={save} news={news}
    onSave={() => void store(onSave, 'Opening hours saved').then(done => { if (done) onClose(); })}>
    <ul className="divide-y divide-line">{weekOrder.map((weekday, index) => {
      const day = ofDay(weekday); const name = weekdayNames[weekday]!;
      return <li key={weekday} className="grid gap-2 py-3 sm:grid-cols-[8.5rem_1fr]">
        <div className="pt-2.5"><CheckRow label={name} checked={day.length > 0} onChange={event => setDay(weekday, event.target.checked ? [usual] : [])} /></div>
        <div className="space-y-2">{!day.length && <p className="py-2.5 text-sm text-muted">Closed</p>}
          {day.map((hour, at) => {
            const change = (next: Partial<OpeningHour>) => setDay(weekday, day.map((other, position) => (position === at ? { ...other, ...next } : other)));
            // The row wraps before a menu gets too narrow to show its time, as it would with enlarged text.
            return <div key={at} className="flex flex-wrap items-center gap-2 [&>select]:w-0 [&>select]:min-w-26 [&>select]:flex-1">
              <TimeSelect aria-label={`${name} opens`} value={hour.startMinute} to={1410} onChange={startMinute => change({ startMinute, ...(hour.endMinute <= startMinute ? { endMinute: startMinute + 30 } : {}) })} /><span className="text-sm text-muted">to</span>
              <TimeSelect aria-label={`${name} closes`} value={hour.endMinute} from={hour.startMinute + 30} onChange={endMinute => change({ endMinute })} />
              {day.length > 1 ? <Button size="icon" variant="ghost" aria-label={`Remove ${name} ${timeLabel(hour.startMinute)}`} onClick={() => setDay(weekday, day.filter((_, position) => position !== at))}><Trash2 size={16} aria-hidden /></Button>
                : <Button size="icon" variant="ghost" aria-label={`Add a second opening time on ${name}`} title="Closed in between? Add a second opening time" disabled={hour.endMinute > 1380} onClick={() => setDay(weekday, [...day, { startMinute: hour.endMinute + 30, endMinute: Math.min(hour.endMinute + 120, 1440) }])}><Plus size={16} aria-hidden /></Button>}
            </div>;
          })}
          {index === 0 && day.length > 0 && <Button size="sm" variant="ghost" onClick={() => setDays(weekOrder.slice(1), day)}>Use {name}’s hours every day</Button>}
        </div></li>;
    })}</ul>
  </FormDialog>;
}
