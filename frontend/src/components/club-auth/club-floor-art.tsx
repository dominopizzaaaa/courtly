import { cn } from '@/lib/utils';

/** Booked tables are filled, free ones drawn in outline, like the club's own map. */
const tables = [
  { x: 34, y: 34, booked: true }, { x: 104, y: 34, booked: false }, { x: 174, y: 34, booked: true },
  { x: 34, y: 136, booked: false }, { x: 104, y: 136, booked: true }, { x: 174, y: 136, booked: true },
];

/**
 * A quiet drawing of a club floor for club surfaces on ink. Decorative only:
 * the words beside it say the same, so screen readers skip it.
 */
export function ClubFloorArt({ className }: { className?: string }) {
  return <svg viewBox="0 0 300 250" aria-hidden="true" focusable="false" className={cn('h-auto w-full', className)}>
    <rect x="6" y="6" width="288" height="238" rx="18" className="fill-none stroke-current opacity-25" strokeWidth="2" />
    <path d="M240 6v150h54" className="fill-none stroke-current opacity-25" strokeWidth="2" />
    <path d="M240 120a36 36 0 0 1 36 36" className="fill-none stroke-current opacity-25" strokeWidth="2" strokeDasharray="4 5" />
    <rect x="250" y="196" width="34" height="30" rx="6" className="fill-current opacity-10" />
    {tables.map((table, index) => <g key={index}>
      <rect x={table.x} y={table.y} width="44" height="78" rx="6" className={table.booked ? 'fill-brand-soft' : 'fill-none stroke-current opacity-50'} strokeWidth="2" />
      <path d={`M${table.x - 4} ${table.y + 39}h52`} className={table.booked ? 'stroke-brand opacity-60' : 'stroke-current opacity-40'} strokeWidth="2" />
      {/* Someone playing, at the end of the table away from the aisle. */}
      {table.booked && <circle cx={table.x + 22} cy={table.y < 100 ? table.y - 12 : table.y + 90} r="5" className="fill-current opacity-80" />}
    </g>)}
  </svg>;
}
