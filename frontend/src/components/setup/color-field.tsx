'use client';

import { Check } from 'lucide-react';
import { useId } from 'react';
import { cn } from '@/lib/utils';

/** Dark enough for white table numbers, far enough apart to tell on a map. */
export const TIER_COLORS = [['#2f7d5b', 'Green'], ['#2b5fa8', 'Blue'], ['#8a4fa3', 'Purple'], ['#b0522b', 'Orange'], ['#a12e4b', 'Red'], ['#8a6d1d', 'Gold'], ['#2c7a86', 'Teal'], ['#4d5a64', 'Grey']] as const;

export function ColorField({ label, value, onChange, colors = TIER_COLORS }: { label: string; value: string; onChange: (color: string) => void; colors?: ReadonlyArray<readonly [string, string]> }) {
  const name = useId();
  const custom = !colors.some(([color]) => color === value);
  return <fieldset><legend className="text-sm font-semibold">{label}</legend><div className="mt-2 flex flex-wrap items-center gap-2">
    {colors.map(([color, word]) => <label key={color} className="relative grid h-11 w-11 cursor-pointer place-items-center rounded-full has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink" style={{ background: color }}>
      <input type="radio" name={name} className="sr-only" checked={value === color} onChange={() => onChange(color)} /><span className="sr-only">{word}</span>{value === color && <Check size={18} className="text-white" aria-hidden />}
    </label>)}
    <label className={cn('flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-3 text-sm font-medium', custom ? 'border-ink' : 'border-line')}>
      <input type="color" value={value} onChange={event => onChange(event.target.value.toLowerCase())} className="h-7 w-7 cursor-pointer rounded-full border-0 bg-transparent p-0" />Your own</label>
  </div></fieldset>;
}
