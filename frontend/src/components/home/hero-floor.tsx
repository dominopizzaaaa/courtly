'use client';

import { useState } from 'react';
import { FloorMap } from '@/components/map/floor-map';
import type { FloorMap as Floor } from '@/lib/contract';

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
  return <figure>
    <FloorMap floor={floor} className="rounded-3xl" look={item => ({
      color: kind(item.tierId).color, label: `${kind(item.tierId).name} Table ${item.number}${taken.has(item.number) ? ', taken' : ''}`,
      state: item.id === chosen ? 'selected' : taken.has(item.number) ? 'busy' : 'free',
    })} onTable={item => setChosen(item.id)} />
    <figcaption aria-live="polite" className="mt-3 flex flex-wrap items-baseline justify-between gap-x-4 text-sm"><span className="font-semibold">You picked {kind(table.tierId).name} Table {table.number}</span><span className="text-muted">An example floor. Try it.</span></figcaption>
  </figure>;
}
