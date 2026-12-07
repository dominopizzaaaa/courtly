'use client';

import { CheckRow, Field, Segmented } from '@/components/ui/form';
import type { ClubSettings } from '@/lib/contract';
import type { SettingsProps } from './club-page';
import { SectionForm } from './section-form';
import { asTyped } from '../use-item-form';
import { useSection } from './use-section';

type Gst = ClubSettings['business']['gstRegistrationStatus'];
const yesNo = (yes: boolean) => (yes ? 'Yes' : 'No');

export function BusinessForm({ settings, update }: SettingsProps) {
  const { business } = settings;
  const saved = { ...business, registrationNumber: business.registrationNumber ?? '', gstRegistrationNumber: business.gstRegistrationNumber ?? '', pricesIncludeGst: business.pricesIncludeGst ?? false };
  const { value, changed, dirty, edit, stored, sending, changedMeanwhile } = useSection(saved, {
    legalName: ['Legal name', asTyped], registrationNumber: ['Registration number', asTyped], supportEmail: ['Email for questions about payments', asTyped], supportAddress: ['Business address', asTyped],
    gstRegistrationStatus: ['Registered for GST', status => (status === 'REGISTERED' ? 'Yes' : status === 'NOT_REGISTERED' ? 'No' : 'Not answered')],
    gstRegistrationNumber: ['GST registration number', asTyped], pricesIncludeGst: ['All our prices already include GST', yesNo],
  });
  const field = (key: 'legalName' | 'registrationNumber' | 'supportEmail' | 'supportAddress' | 'gstRegistrationNumber') => ({ value: value[key], onChange: (event: { target: { value: string } }) => edit({ [key]: event.target.value }) });
  const registered = value.gstRegistrationStatus === 'REGISTERED';
  return <SectionForm id="business" title="Business details" description="Your club is the seller, so players see this before they pay and on their receipts." dirty={dirty} changedMeanwhile={changedMeanwhile}
    // Nobody has answered "do your prices include GST" before saying they are registered, and an empty box is an answer.
    onSave={async () => { await sending(() => update({ business: { ...changed, ...(changed.gstRegistrationStatus === 'REGISTERED' ? { pricesIncludeGst: value.pricesIncludeGst } : {}) } })); stored(changed); }}>
    <div className="grid gap-5 sm:grid-cols-2">
      <Field label="Legal name" hint="The company, society or person who runs the club"><input {...field('legalName')} maxLength={160} autoComplete="organization" /></Field>
      <Field label="Registration number" optional hint="UEN, if you have one"><input {...field('registrationNumber')} maxLength={40} /></Field>
      <Field label="Email for questions about payments"><input type="email" {...field('supportEmail')} maxLength={254} /></Field>
      <Field label="Business address"><input {...field('supportAddress')} maxLength={300} autoComplete="street-address" /></Field>
    </div>
    <div><h3 className="mb-2 text-sm font-semibold">Are you registered for GST?</h3><Segmented<Gst> label="Are you registered for GST?" value={value.gstRegistrationStatus} onChange={gstRegistrationStatus => edit({ gstRegistrationStatus })}
      options={[{ value: 'NOT_REGISTERED', label: 'No' }, { value: 'REGISTERED', label: 'Yes' }]} /></div>
    {registered && <><Field label="GST registration number"><input {...field('gstRegistrationNumber')} maxLength={40} /></Field>
      <CheckRow label="All our prices already include GST" hint="Needed before you can take payments online" checked={value.pricesIncludeGst} onChange={event => edit({ pricesIncludeGst: event.target.checked })} /></>}
  </SectionForm>;
}
