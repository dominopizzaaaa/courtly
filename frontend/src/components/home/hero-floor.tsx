'use client';

import { useState } from 'react';
import { FloorMap } from '@/components/map/floor-map';
import { Button } from '@/components/ui/button';
import type { FloorMap as Floor } from '@/lib/contract';
import { tableName } from '@/lib/booking/words';

const kinds = { match: { name: 'Normal', color: '#3c7d5e' }, premium: { name: 'Premium', color: '#2f62a3' }, room: { name: 'Private', color: '#8a4b94' } } as const;
const taken = new Set([2, 5, 8]);
const floor: Floor = {
  id: 'example', name: 'an example club', width: 2060, height: 1500,
  decorations: [
    { id: 'wall', type: 'WALL', x1: 1530, y1: 20, x2: 1530, y2: 1060 }, { id: 'wall-2', type: 'WALL', x1: 1530, y1: 1060, x2: 2040, y2: 1060 },
    { id: 'door', type: 'DOOR', x: 1530, y: 945, width: 160, rotation: 90 }, { id: 'desk', type: 'LABEL', x: 1760, y: 1290, text: 'Front desk' },
  ],
  tables: Array.from({ length: 8 }, (_, index) => ({
    id: String(index + 1), number: index + 1, tierId: index < 3 ? 'match' : index < 6 ? 'premium' : 'room',
    x: index < 6 ? 290 + (index % 3) * 470 : 1785, y: index < 6 ? (index < 3 ? 410 : 1050) : index === 6 ? 300 : 740, rotation: index < 6 ? 90 : 0,
  })),
};

/** The product itself, small enough to try: pick a table on an example floor. */
export function HeroFloor() {
  const [chosen, setChosen] = useState('4');
  const table = floor.tables.find(item => item.id === chosen)!;
  const kind = (tierId: string) => kinds[tierId as keyof typeof kinds];
  return <figure className="min-w-0">
    <FloorMap floor={floor} className="rounded-3xl" look={item => ({
      color: kind(item.tierId).color, label: `${tableName(item, kind(item.tierId).name)}${taken.has(item.number) ? ', taken' : ''}`,
      state: item.id === chosen ? 'selected' : taken.has(item.number) ? 'busy' : 'free',
    })} onTable={item => setChosen(item.id)} />
    <ul aria-label="Example tables" className="mt-4 grid grid-cols-2 gap-2">
      {floor.tables.map(item => <li key={item.id} className="min-w-0">
        <Button variant="outline" className={`h-full w-full min-w-0 flex-col gap-0.5 px-2 py-2 text-center ${item.id === chosen ? 'border-brand bg-brand-soft' : ''}`}
          aria-pressed={item.id === chosen} disabled={taken.has(item.number)} onClick={() => setChosen(item.id)}>
          <span>{tableName(item, kind(item.tierId).name)}</span>
          <span className="text-xs font-normal text-muted">{taken.has(item.number) ? 'Taken' : item.id === chosen ? 'Selected' : 'Free'}</span>
        </Button>
      </li>)}
    </ul>
    <figcaption aria-live="polite" className="mt-3 flex flex-wrap items-baseline justify-between gap-x-4 text-sm"><span className="font-semibold">You picked {tableName(table, kind(table.tierId).name)}</span><span className="text-muted">An example floor. Try it.</span></figcaption>
  </figure>;
}
