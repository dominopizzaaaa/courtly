'use client';

import { useState } from 'react';
import { CheckRow, Field, Segmented } from '@/components/ui/form';
import type { ClubSettings } from '@/lib/contract';
import type { SettingsProps } from './club-page';
import { differs, SectionForm } from './section-form';

type Gst = ClubSettings['business']['gstRegistrationStatus'];

export function BusinessForm({ settings, update }: SettingsProps) {
  const { business } = settings;
  const saved = { ...business, registrationNumber: business.registrationNumber ?? '', gstRegistrationNumber: business.gstRegistrationNumber ?? '', pricesIncludeGst: business.pricesIncludeGst ?? false };
  const [value, setValue] = useState(saved);
  const field = (key: 'legalName' | 'registrationNumber' | 'supportEmail' | 'supportAddress' | 'gstRegistrationNumber') => ({ value: value[key], onChange: (event: { target: { value: string } }) => setValue({ ...value, [key]: event.target.value }) });
  const registered = value.gstRegistrationStatus === 'REGISTERED';
  return <SectionForm id="business" title="Business details" description="Your club is the seller, so players see this before they pay and on their receipts." dirty={differs(value, saved)}
    onSave={async () => { const next = (await update({ business: { ...value, pricesIncludeGst: registered ? value.pricesIncludeGst : null } })).business; setValue({ ...next, registrationNumber: next.registrationNumber ?? '', gstRegistrationNumber: next.gstRegistrationNumber ?? '', pricesIncludeGst: next.pricesIncludeGst ?? false }); }}>
    <div className="grid gap-5 sm:grid-cols-2">
      <Field label="Legal name" hint="The company, society or person who runs the club"><input {...field('legalName')} maxLength={160} autoComplete="organization" /></Field>
      <Field label="Registration number" optional hint="UEN, if you have one"><input {...field('registrationNumber')} maxLength={40} /></Field>
      <Field label="Email for questions about payments"><input type="email" {...field('supportEmail')} maxLength={254} /></Field>
      <Field label="Business address"><input {...field('supportAddress')} maxLength={300} autoComplete="street-address" /></Field>
    </div>
    <div><h3 className="mb-2 text-sm font-semibold">Are you registered for GST?</h3><Segmented<Gst> label="Are you registered for GST?" value={value.gstRegistrationStatus} onChange={gstRegistrationStatus => setValue({ ...value, gstRegistrationStatus })}
      options={[{ value: 'NOT_REGISTERED', label: 'No' }, { value: 'REGISTERED', label: 'Yes' }]} /></div>
    {registered && <><Field label="GST registration number"><input {...field('gstRegistrationNumber')} maxLength={40} /></Field>
      <CheckRow label="All our prices already include GST" hint="Needed before you can take payments online" checked={value.pricesIncludeGst} onChange={event => setValue({ ...value, pricesIncludeGst: event.target.checked })} /></>}
  </SectionForm>;
}
