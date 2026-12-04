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
import { useSave } from '../use-save';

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
          lines={[tier.description, ...tier.peakPrices.map(peak => `${money(peak.hourlyPrice)} an hour: ${windowText(peak)}`)]} />)}</div>}
    <ArchivedList items={tiers.archived} restore={tiers.restore} />
    {editing && <TierDialog tier={editing === 'new' ? null : editing} count={items?.length ?? 0} tiers={tiers} onClose={() => setEditing(null)} />}
  </Section>;
}

function TierDialog({ tier, count, tiers, onClose }: { tier: ManageTier | null; count: number; tiers: Tiers; onClose: () => void }) {
  const [name, setName] = useState(tier?.name ?? (count ? '' : 'Normal'));
  const [description, setDescription] = useState(tier?.description ?? '');
  const [color, setColor] = useState(tier?.color ?? TIER_COLORS[count % TIER_COLORS.length]![0]);
  const [hourlyPrice, setPrice] = useState<number | null>(tier?.hourlyPrice ?? null);
  const [peaks, setPeaks] = useState<Array<Omit<ManageTier['peakPrices'][number], 'hourlyPrice'> & { hourlyPrice: number | null }>>(tier?.peakPrices ?? []);
  const save = useSave();
  async function store() {
    if (hourlyPrice === null || peaks.some(peak => peak.hourlyPrice === null)) return save.setError('Enter a price. Use 0 if it is free.');
    const input: TierInput = { name, description, color, hourlyPrice, peakPrices: peaks.map(peak => ({ ...peak, hourlyPrice: peak.hourlyPrice! })) };
    if (await save.run(() => tiers.save(tier?.id ?? null, input), tier ? 'Price saved' : 'Price added')) onClose();
  }
  return <FormDialog open wide onClose={onClose} title={tier ? `Edit ${tier.name}` : 'Add a table price'} save={save} onSave={() => void store()}
    extra={tier && <ArchiveButton name={tier.name} archive={() => tiers.archive(tier.id)} onDone={onClose} explain="Players will no longer see this price. Past bookings keep it. You can bring it back later." />}>
    <div className="grid gap-5 sm:grid-cols-2">
      <Field label="Name" hint="Players see this, such as Normal or Premium"><input value={name} onChange={event => setName(event.target.value)} maxLength={40} required /></Field>
      <Field label="Price per hour" hint="Half an hour costs half of this"><MoneyInput value={hourlyPrice} onChange={setPrice} required /></Field>
    </div>
    <Field label="Description" optional><input value={description} onChange={event => setDescription(event.target.value)} maxLength={300} placeholder="New tables with more space around them" /></Field>
    <ColorField label="Colour on the map" value={color} onChange={setColor} />
    <div><h3 className="text-sm font-semibold">Another price at busy times <span className="font-normal text-muted">(optional)</span></h3><p className="mb-3 mt-0.5 text-sm text-muted">A booking that runs into busy time pays the busy price for that part only.</p>
      <WindowsEditor value={peaks} onChange={setPeaks} addLabel="Add a busy time" itemLabel="Busy time" create={() => ({ weekdays: [1, 2, 3, 4, 5], startMinute: 1080, endMinute: 1320, hourlyPrice: null })}>
        {(peak, change) => <Field label="Price per hour"><MoneyInput value={peak.hourlyPrice} onChange={value => change({ hourlyPrice: value })} /></Field>}
      </WindowsEditor></div>
  </FormDialog>;
}
