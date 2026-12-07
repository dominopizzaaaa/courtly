'use client';

import { CheckRow, Field } from '@/components/ui/form';
import type { BookingRules } from '@/lib/contract';
import { duration } from '@/lib/utils';
import { WholeNumber } from '../number-field';
import type { SettingsProps } from './club-page';
import { SectionForm } from './section-form';
import { useSection } from './use-section';

const lengths = Array.from({ length: 16 }, (_, index) => (index + 1) * 30);
const notices = [0, 30, 60, 120, 240, 720, 1440, 2880];
const noticeText = (minutes: number) => (minutes === 0 ? 'Right up to the start' : minutes % 1440 === 0 ? `${minutes / 1440} ${minutes === 1440 ? 'day' : 'days'} before` : `${duration(minutes)} before`);
const withCurrent = (options: number[], value: number) => [...new Set([...options, value])].sort((a, b) => a - b);

export function RulesForm({ settings, update }: SettingsProps) {
  const { tableCancelHours: _t, classCancelHours: _c, coachingCancelHours: _o, ...saved } = settings.rules;
  // A number someone is still typing can be empty for a moment.
  const { value, changed, dirty, edit, stored, sending, changedMeanwhile } = useSection<Omit<typeof saved, 'advanceDays'> & { advanceDays: number | null }>(saved, {
    minBookingMinutes: ['Shortest table booking', duration], maxBookingMinutes: ['Longest table booking', duration], noticeMinutes: ['Latest time to book', noticeText],
    advanceDays: ['Players can book up to', count => `${count} days ahead`],
  });
  return <SectionForm id="rules" title="Booking rules" description="These are for players. Your team can book outside them." dirty={dirty} changedMeanwhile={changedMeanwhile}
    onSave={async () => { await sending(async () => { if (!value.advanceDays) throw new Error('Enter how many days ahead players can book.'); await update({ rules: changed as Partial<BookingRules> }); }); stored(changed); }}>
    <div className="grid gap-5 sm:grid-cols-2">
      <Field label="Shortest table booking"><select value={value.minBookingMinutes} onChange={event => { const minBookingMinutes = Number(event.target.value); edit({ minBookingMinutes, maxBookingMinutes: Math.max(value.maxBookingMinutes, minBookingMinutes) }); }}>{withCurrent(lengths, value.minBookingMinutes).map(minutes => <option key={minutes} value={minutes}>{duration(minutes)}</option>)}</select></Field>
      <Field label="Longest table booking"><select value={value.maxBookingMinutes} onChange={event => edit({ maxBookingMinutes: Number(event.target.value) })}>{withCurrent(lengths, value.maxBookingMinutes).filter(minutes => minutes >= value.minBookingMinutes).map(minutes => <option key={minutes} value={minutes}>{duration(minutes)}</option>)}</select></Field>
      <Field label="Latest time to book"><select value={value.noticeMinutes} onChange={event => edit({ noticeMinutes: Number(event.target.value) })}>{withCurrent(notices, value.noticeMinutes).map(minutes => <option key={minutes} value={minutes}>{noticeText(minutes)}</option>)}</select></Field>
      <Field label="Players can book up to"><WholeNumber value={value.advanceDays} onChange={advanceDays => edit({ advanceDays })} suffix="days ahead" required /></Field>
    </div>
  </SectionForm>;
}

const limits = [['tableCancelHours', 'Tables'], ['classCancelHours', 'Classes'], ['coachingCancelHours', '1-1 coaching']] as const;
const days = (hours: number | null) => (hours === null ? '' : hours === 0 ? 'Free until it starts' : hours >= 24 && hours % 24 === 0 ? `${hours / 24} ${hours === 24 ? 'day' : 'days'} before` : `${hours} ${hours === 1 ? 'hour' : 'hours'} before`);

export function CancellationForm({ settings, update }: SettingsProps) {
  const { tableCancelHours, classCancelHours, coachingCancelHours } = settings.rules;
  const saved = { tableCancelHours, classCancelHours, coachingCancelHours, payCoachForLateCancel: settings.payCoachForLateCancel };
  const hours = (count: number | null) => (count === null ? '' : `${count} ${count === 1 ? 'hour' : 'hours'}`);
  const { value, changed, dirty, edit, stored, sending, changedMeanwhile } = useSection<{ [Key in keyof typeof saved]: Key extends 'payCoachForLateCancel' ? boolean : number | null }>(saved, {
    tableCancelHours: ['Tables', hours], classCancelHours: ['Classes', hours], coachingCancelHours: ['1-1 coaching', hours],
    payCoachForLateCancel: ['Pay the coach when a player cancels late or doesn’t come', yes => (yes ? 'Yes' : 'No')],
  });
  return <SectionForm id="cancelling" title="Cancelling" description="Until this many hours before the start, players can cancel and get their credits back. Later than that they get nothing back, unless your team decides otherwise. People who have already booked keep the limit they booked under, unless the new one is kinder." dirty={dirty} changedMeanwhile={changedMeanwhile}
    onSave={async () => {
      const { payCoachForLateCancel, ...rules } = changed;
      await sending(async () => {
        if (Object.values(rules).some(count => count === null)) throw new Error('Enter the hours for each one. Use 0 to allow it until the start.');
        await update({ payCoachForLateCancel, rules: rules as Partial<BookingRules> });
      });
      stored(changed);
    }}>
    <div className="grid gap-5 sm:grid-cols-3">{limits.map(([key, label]) => <Field key={key} label={label} hint={days(value[key]) || ' '}><WholeNumber value={value[key]} onChange={hours => edit({ [key]: hours })} suffix="hours" required /></Field>)}</div>
    <CheckRow label="Pay the coach when a player cancels late or doesn’t come" hint="You can still decide for each session" checked={value.payCoachForLateCancel} onChange={event => edit({ payCoachForLateCancel: event.target.checked })} />
  </SectionForm>;
}
