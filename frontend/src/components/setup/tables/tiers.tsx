'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, MoneyInput } from '@/components/ui/form';
import { Badge, EmptyState, LoadError, Loading } from '@/components/ui/surface';
import type { ManageTier, TierInput } from '@/lib/contract';
import { windowText } from '@/lib/money-text';
import { money } from '@/lib/utils';
import { ArchiveButton, ArchivedList, ItemCard, Section } from '../catalogue-ui';
import { ColorField, TIER_COLORS } from '../color-field';
import { FormDialog } from '../form-dialog';
import { WindowsEditor } from '../time-windows';
import type { useCatalogue } from '../use-catalogue';
import { asTyped, useItemForm, type Say } from '../use-item-form';

type Tiers = ReturnType<typeof useCatalogue<ManageTier, TierInput>>;

export function TierSection({ tiers }: { tiers: Tiers }) {
  const [editing, setEditing] = useState<ManageTier | 'new' | null>(null);
  const { items } = tiers;
  return <Section id="prices" title="Table prices" description="Give each kind of table its own hourly price, such as Normal and Premium."
    action={items && items.length > 0 && <Button variant="outline" onClick={() => setEditing('new')}><Plus size={17} aria-hidden />Add a price</Button>}>
    {tiers.error && !items ? <LoadError message={tiers.error} retry={tiers.reload} /> : !items ? <Loading />
      : !items.length ? <EmptyState title="What does a table cost?" action={<Button onClick={() => setEditing('new')}>Set your first price</Button>}>Most clubs start with one price for every table. You can add dearer or cheaper tables later.</EmptyState>
        : <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{items.map(tier => <ItemCard key={tier.id} title={tier.name} swatch={tier.color} price={`${money(tier.hourlyPrice)} an hour`} onEdit={() => setEditing(tier)}
          badges={<Badge>{tier.tableCount === 1 ? '1 table' : `${tier.tableCount} tables`}</Badge>}
          lines={[tier.description, ...tier.peakPrices.map(peakText)]} />)}</div>}
    <ArchivedList items={tiers.archived} restore={tiers.restore} />
    {editing && <TierDialog tier={editing === 'new' ? null : editing} count={items?.length ?? 0} tiers={tiers} onClose={() => setEditing(null)} />}
  </Section>;
}

/** A price box can be empty while someone types. */
type TierForm = Omit<TierInput, 'hourlyPrice' | 'peakPrices'> & { hourlyPrice: number | null; peakPrices: Array<Omit<TierInput['peakPrices'][number], 'hourlyPrice'> & { hourlyPrice: number | null }> };
const peakText = (peak: TierInput['peakPrices'][number]) => `${money(peak.hourlyPrice)} an hour: ${windowText(peak)}`;
const sayTier: Say<TierInput> = {
  name: ['Name', asTyped], description: ['Description', asTyped], color: ['Colour on the map', color => TIER_COLORS.find(([value]) => value === color)?.[1] ?? 'Another colour'],
  hourlyPrice: ['Price per hour', money], peakPrices: ['Busy times', peaks => peaks.map(peakText).join('; ') || 'None'],
};

function TierDialog({ tier, count, tiers, onClose }: { tier: ManageTier | null; count: number; tiers: Tiers; onClose: () => void }) {
  const { value, edit, save, news, store: send } = useItemForm<TierInput, TierForm>({
    item: tier, blank: { name: count ? '' : 'Normal', description: '', color: TIER_COLORS[count % TIER_COLORS.length]![0], hourlyPrice: null, peakPrices: [] },
    read: ({ name, description, color, hourlyPrice, peakPrices }) => ({ name, description, color, hourlyPrice, peakPrices }),
    write: form => ({ ...form, hourlyPrice: form.hourlyPrice!, peakPrices: form.peakPrices.map(peak => ({ ...peak, hourlyPrice: peak.hourlyPrice! })) }),
    say: sayTier, reload: tiers.reload,
  });
  async function store() {
    if (value.hourlyPrice === null || value.peakPrices.some(peak => peak.hourlyPrice === null)) return save.setError('Enter a price. Use 0 if it is free.');
    if (await send(input => tiers.save(tier?.id ?? null, input), tier ? 'Price saved' : 'Price added')) onClose();
  }
  return <FormDialog open wide onClose={onClose} title={tier ? `Edit ${tier.name}` : 'Add a table price'} save={save} news={news} onSave={() => void store()}
    extra={tier && <ArchiveButton name={tier.name} archive={() => tiers.archive(tier.id)} onDone={onClose} explain="Players will no longer see this price. Past bookings keep it. You can bring it back later." />}>
    <div className="grid gap-5 sm:grid-cols-2">
      <Field label="Name" hint="Players see this, such as Normal or Premium"><input value={value.name} onChange={event => edit({ name: event.target.value })} maxLength={40} required /></Field>
      <Field label="Price per hour" hint="Half an hour costs half of this"><MoneyInput value={value.hourlyPrice} onChange={hourlyPrice => edit({ hourlyPrice })} required /></Field>
    </div>
    <Field label="Description" optional><input value={value.description} onChange={event => edit({ description: event.target.value })} maxLength={300} placeholder="New tables with more space around them" /></Field>
    <ColorField label="Colour on the map" value={value.color} onChange={color => edit({ color })} />
    <div><h3 className="text-sm font-semibold">Another price at busy times <span className="font-normal text-muted">(optional)</span></h3><p className="mb-3 mt-0.5 text-sm text-muted">A booking that runs into busy time pays the busy price for that part only.</p>
      <WindowsEditor value={value.peakPrices} onChange={peakPrices => edit({ peakPrices })} addLabel="Add a busy time" itemLabel="Busy time" create={() => ({ weekdays: [1, 2, 3, 4, 5], startMinute: 1080, endMinute: 1320, hourlyPrice: null })}>
        {(peak, change) => <Field label="Price per hour"><MoneyInput value={peak.hourlyPrice} onChange={hourlyPrice => change({ hourlyPrice })} /></Field>}
      </WindowsEditor></div>
  </FormDialog>;
}
