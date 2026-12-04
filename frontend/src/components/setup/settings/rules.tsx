'use client';

import { useState } from 'react';
import { CheckRow, Field } from '@/components/ui/form';
import type { BookingRules, ClubSettings } from '@/lib/contract';
import { duration } from '@/lib/utils';
import { WholeNumber } from '../number-field';
import type { SettingsProps } from './club-page';
import { differs, SectionForm } from './section-form';

const lengths = Array.from({ length: 16 }, (_, index) => (index + 1) * 30);
const notices = [0, 30, 60, 120, 240, 720, 1440, 2880];
const noticeText = (minutes: number) => (minutes === 0 ? 'Right up to the start' : minutes % 1440 === 0 ? `${minutes / 1440} ${minutes === 1440 ? 'day' : 'days'} before` : `${duration(minutes)} before`);
const withCurrent = (options: number[], value: number) => [...new Set([...options, value])].sort((a, b) => a - b);

export function RulesForm({ settings, update }: SettingsProps) {
  const { tableCancelHours: _t, classCancelHours: _c, coachingCancelHours: _o, ...saved } = settings.rules;
  const [value, setValue] = useState<Omit<BookingRules, 'tableCancelHours' | 'classCancelHours' | 'coachingCancelHours' | 'advanceDays'> & { advanceDays: number | null }>(saved);
  return <SectionForm id="rules" title="Booking rules" description="These are for players. Your team can book outside them." dirty={differs(value, saved)}
    onSave={async () => { if (!value.advanceDays) throw new Error('Enter how many days ahead players can book.'); await update({ rules: { ...value, advanceDays: value.advanceDays } }); }}>
    <div className="grid gap-5 sm:grid-cols-2">
      <Field label="Shortest table booking"><select value={value.minBookingMinutes} onChange={event => { const minBookingMinutes = Number(event.target.value); setValue({ ...value, minBookingMinutes, maxBookingMinutes: Math.max(value.maxBookingMinutes, minBookingMinutes) }); }}>{withCurrent(lengths, value.minBookingMinutes).map(minutes => <option key={minutes} value={minutes}>{duration(minutes)}</option>)}</select></Field>
      <Field label="Longest table booking"><select value={value.maxBookingMinutes} onChange={event => setValue({ ...value, maxBookingMinutes: Number(event.target.value) })}>{withCurrent(lengths, value.maxBookingMinutes).filter(minutes => minutes >= value.minBookingMinutes).map(minutes => <option key={minutes} value={minutes}>{duration(minutes)}</option>)}</select></Field>
      <Field label="Latest time to book"><select value={value.noticeMinutes} onChange={event => setValue({ ...value, noticeMinutes: Number(event.target.value) })}>{withCurrent(notices, value.noticeMinutes).map(minutes => <option key={minutes} value={minutes}>{noticeText(minutes)}</option>)}</select></Field>
      <Field label="Players can book up to"><WholeNumber value={value.advanceDays} onChange={advanceDays => setValue({ ...value, advanceDays })} suffix="days ahead" required /></Field>
    </div>
  </SectionForm>;
}

const limits = [['tableCancelHours', 'Tables'], ['classCancelHours', 'Classes'], ['coachingCancelHours', '1-1 coaching']] as const;
const days = (hours: number | null) => (hours === null ? '' : hours === 0 ? 'Free until it starts' : hours >= 24 && hours % 24 === 0 ? `${hours / 24} ${hours === 24 ? 'day' : 'days'} before` : `${hours} ${hours === 1 ? 'hour' : 'hours'} before`);

export function CancellationForm({ settings, update }: SettingsProps) {
  const { tableCancelHours, classCancelHours, coachingCancelHours } = settings.rules;
  const saved = { tableCancelHours, classCancelHours, coachingCancelHours, payCoachForLateCancel: settings.payCoachForLateCancel };
  const [value, setValue] = useState<{ [Key in keyof typeof saved]: Key extends 'payCoachForLateCancel' ? boolean : number | null }>(saved);
  return <SectionForm id="cancelling" title="Cancelling" description="Until this many hours before the start, players can cancel and get their credits back. Later than that they get nothing back, unless your team decides otherwise. People who have already booked keep the limit they booked under, unless the new one is kinder." dirty={differs<Partial<ClubSettings['rules']> & object>(value as typeof saved, saved)}
    onSave={async () => {
      const { payCoachForLateCancel, ...rules } = value;
      if (Object.values(rules).some(hours => hours === null)) throw new Error('Enter the hours for each one. Use 0 to allow it until the start.');
      await update({ payCoachForLateCancel, rules: rules as Partial<BookingRules> });
    }}>
    <div className="grid gap-5 sm:grid-cols-3">{limits.map(([key, label]) => <Field key={key} label={label} hint={days(value[key]) || ' '}><WholeNumber value={value[key]} onChange={hours => setValue({ ...value, [key]: hours })} suffix="hours" required /></Field>)}</div>
    <CheckRow label="Pay the coach when a player cancels late or doesn’t come" hint="You can still decide for each session" checked={value.payCoachForLateCancel} onChange={event => setValue({ ...value, payCoachForLateCancel: event.target.checked })} />
  </SectionForm>;
}
