'use client';

import { useState } from 'react';
import { FloorMap, type TableLook } from '@/components/map/floor-map';
import { Segmented } from '@/components/ui/form';
import { tableName } from '@/lib/booking/words';
import type { BookingOptions, MapTable } from '@/lib/contract';
import { cn } from '@/lib/utils';
import { tablesOf } from './shared';

/** Choose one table or several on the outlet's map or by number. Both share one
 * selection; taken ones stay visible but off. */
export function TablePicker({ options, outletId, value, taken, onChange, legend = 'Tables', hint }: {
  options: BookingOptions; outletId: string; value: string[]; taken: Set<string>; onChange: (ids: string[]) => void; legend?: string; hint?: string;
}) {
  const tables = tablesOf(options, outletId);
  const floors = (options.outlets.find(outlet => outlet.id === outletId)?.floors ?? []).filter(floor => floor.tables.length);
  const [picked, setPicked] = useState<string | undefined>(() => (floors.find(floor => floor.tables.some(table => value.includes(table.id))) ?? floors[0])?.id);
  const floor = floors.find(item => item.id === picked) ?? floors[0];
  const tiers = [...new Set(tables.map(table => table.tierName))];
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter(other => other !== id) : [...value, id]);
  const look = (table: MapTable): TableLook => {
    const tier = options.tiers.find(candidate => candidate.id === table.tierId);
    const what = tableName(table, tier?.name);
    const base = { color: tier?.color ?? '#566459' };
    if (value.includes(table.id)) return { ...base, label: `${what}, chosen`, state: 'selected' };
    if (taken.has(table.id)) return { ...base, label: `${what}, taken`, state: 'busy' };
    return { ...base, label: what, state: 'free' };
  };
  return <fieldset className="min-w-0"><legend className="text-sm font-semibold">{legend}</legend>{hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}
    {!tables.length && <p className="mt-1.5 text-sm text-muted">This outlet has no tables yet.</p>}
    {floor && <div className="mt-2">
      {floors.length > 1 && <Segmented label="Room" className="mb-2" value={floor.id} options={floors.map(item => ({ value: item.id, label: item.name }))} onChange={setPicked} />}
      <FloorMap floor={floor} look={look} onTable={table => toggle(table.id)} label={`Map of ${floor.name}. Press a table to choose it.`} />
    </div>}
    <div className="mt-2 space-y-2">{tiers.map(tier => <div key={tier} className="flex items-start gap-1.5"><span className="w-20 shrink-0 truncate pt-3 text-sm leading-5 text-muted">{tier}</span>
      {/* The numbers wrap among themselves, so a fifth table never drops under the kind's name on a phone. */}
      <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">{tables.filter(table => table.tierName === tier).map(table => {
        const chosen = value.includes(table.id); const off = taken.has(table.id) && !chosen;
        return <label key={table.id} className={cn('relative grid h-11 min-w-11 place-items-center rounded-lg border px-2 text-base font-semibold has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand',
          chosen ? 'border-brand bg-brand text-brand-ink' : off ? 'border-line bg-sunken text-muted line-through' : 'cursor-pointer border-line bg-surface hover:bg-sunken')}>
          <input type="checkbox" className="sr-only" checked={chosen} disabled={off} aria-label={`${tier} Table ${table.number}${off ? ', taken' : ''}`}
            onChange={() => { toggle(table.id); setPicked(floors.find(item => item.tables.some(candidate => candidate.id === table.id))?.id); }} />{table.number}</label>;
      })}</div></div>)}</div>
  </fieldset>;
}
