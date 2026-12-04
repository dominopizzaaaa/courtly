'use client';

import { cn } from '@/lib/utils';
import type { TableOption } from './shared';

/** Choose one table or several by name. Taken ones stay visible but off. */
export function TablePicker({ tables, value, taken, onChange, legend = 'Tables', hint }: {
  tables: TableOption[]; value: string[]; taken: Set<string>; onChange: (ids: string[]) => void; legend?: string; hint?: string;
}) {
  const tiers = [...new Set(tables.map(table => table.tierName))];
  return <fieldset><legend className="text-sm font-semibold">{legend}</legend>{hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}
    {!tables.length && <p className="mt-1.5 text-sm text-muted">This outlet has no tables yet.</p>}
    <div className="mt-1.5 space-y-2">{tiers.map(tier => <div key={tier} className="flex flex-wrap items-center gap-1.5"><span className="w-20 truncate text-sm text-muted">{tier}</span>
      {tables.filter(table => table.tierName === tier).map(table => {
        const chosen = value.includes(table.id); const off = taken.has(table.id) && !chosen;
        return <label key={table.id} className={cn('relative grid h-11 min-w-11 place-items-center rounded-lg border px-2 text-base font-semibold has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand',
          chosen ? 'border-brand bg-brand text-brand-ink' : off ? 'border-line bg-sunken text-muted line-through' : 'cursor-pointer border-line bg-surface hover:bg-sunken')}>
          <input type="checkbox" className="sr-only" checked={chosen} disabled={off} aria-label={`${tier} Table ${table.number}${off ? ', taken' : ''}`}
            onChange={() => onChange(chosen ? value.filter(id => id !== table.id) : [...value, table.id])} />{table.number}</label>;
      })}</div>)}</div>
  </fieldset>;
}
