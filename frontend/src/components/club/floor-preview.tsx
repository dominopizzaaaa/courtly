'use client';

import { FloorMap } from '@/components/map/floor-map';
import type { FloorMap as Floor, Tier } from '@/lib/contract';
import { tableName } from '@/lib/booking/words';

/** The club's real floor as a picture, coloured by tier. */
export function FloorPreview({ floor, tiers, className }: { floor: Floor; tiers: Tier[]; className?: string }) {
  return <FloorMap floor={floor} className={className} look={table => {
    const tier = tiers.find(item => item.id === table.tierId);
    return { color: tier?.color ?? '#4b6357', label: tableName(table, tier?.name) };
  }} />;
}
