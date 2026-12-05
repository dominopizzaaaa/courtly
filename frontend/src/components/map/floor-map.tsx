'use client';

import type { KeyboardEvent, PointerEvent, ReactNode, Ref } from 'react';
import type { FloorMap as FloorMapData, MapDecoration, MapTable } from '@/lib/contract';
import { cn } from '@/lib/utils';
import { readableInk, visibleEdge } from '@/lib/brand';

/** Real size in centimetres. */
export const TABLE_LENGTH = 274;
export const TABLE_WIDTH = 152.5;
const NUMBER_SIZE = 78;

export type TableLook = {
  color: string; label: string;
  /** Extra line under the number, such as a name or "until 8 pm". */
  caption?: string;
  state?: 'free' | 'busy' | 'selected' | 'blocked';
};

/**
 * The one drawing of a club's floor. Players pick from it, staff watch it live
 * and the editor drags on it, so a table looks the same everywhere. It only
 * draws and reports presses; what a table means comes from `look`.
 */
export function FloorMap({ floor, look, onTable, onTablePointerDown, children, underlay, className, svgRef, label }: {
  floor: Pick<FloorMapData, 'width' | 'height' | 'tables' | 'decorations' | 'name'>;
  look: (table: MapTable) => TableLook;
  /** Makes tables pressable, by pointer and keyboard. Busy ones are skipped. */
  onTable?: (table: MapTable) => void;
  onTablePointerDown?: (table: MapTable, event: PointerEvent<SVGGElement>) => void;
  /** Extra SVG drawn on top, such as drag handles, and beneath, such as a grid. */
  children?: ReactNode; underlay?: ReactNode;
  className?: string; svgRef?: Ref<SVGSVGElement>; label?: string;
}) {
  return <svg ref={svgRef} viewBox={`0 0 ${floor.width} ${floor.height}`} role="group" aria-label={label ?? `Map of ${floor.name}`} className={cn('block h-auto w-full select-none rounded-2xl border border-line bg-surface', className)}>
    <rect width={floor.width} height={floor.height} fill="var(--sunken)" opacity=".45" />
    {underlay}
    {floor.decorations.map(decoration => <Decoration key={decoration.id} decoration={decoration} />)}
    {floor.tables.map(table => {
      const { color, label: tableLabel, caption, state = 'free' } = look(table);
      const pressable = Boolean(onTable) && state !== 'busy' && state !== 'blocked';
      const faded = state === 'busy' || state === 'blocked';
      const fill = faded ? '#b9c1b8' : color;
      const numberFill = faded ? '#7d887d' : color;
      const edge = visibleEdge(fill);
      const numberInk = readableInk(numberFill);
      return <g key={table.id} data-table={table.id} transform={`translate(${table.x} ${table.y})`} aria-label={tableLabel}
        role={onTable ? 'button' : 'img'} aria-pressed={onTable ? state === 'selected' : undefined} aria-disabled={onTable && !pressable ? true : undefined} tabIndex={pressable ? 0 : undefined}
        className={cn('group outline-none', pressable && 'cursor-pointer')}
        onClick={pressable ? () => onTable!(table) : undefined}
        onKeyDown={pressable ? (event: KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onTable!(table); } } : undefined}
        onPointerDown={onTablePointerDown ? event => onTablePointerDown(table, event) : undefined}>
        <g transform={`rotate(${table.rotation})`}>
          <rect x={-TABLE_LENGTH / 2 - 14} y={-TABLE_WIDTH / 2 - 14} width={TABLE_LENGTH + 28} height={TABLE_WIDTH + 28} rx="22" fill="none" strokeWidth="9"
            className={cn('stroke-transparent group-focus-visible:stroke-ink', state === 'selected' && 'stroke-ink')} />
          <rect x={-TABLE_LENGTH / 2} y={-TABLE_WIDTH / 2} width={TABLE_LENGTH} height={TABLE_WIDTH} rx="8" fill={fill} stroke={edge} strokeWidth="6" />
          <g stroke={readableInk(fill)} opacity={faded ? .5 : .85} fill="none"><rect x={-TABLE_LENGTH / 2 + 4} y={-TABLE_WIDTH / 2 + 4} width={TABLE_LENGTH - 8} height={TABLE_WIDTH - 8} strokeWidth="3" /><path d={`M${-TABLE_LENGTH / 2} 0H${TABLE_LENGTH / 2}`} strokeWidth="2" /><path d={`M0 ${-TABLE_WIDTH / 2 - 10}V${TABLE_WIDTH / 2 + 10}`} strokeWidth="6" /></g>
        </g>
        <circle r={NUMBER_SIZE * .62} fill={numberFill} stroke={numberInk} strokeWidth="5" />
        <text textAnchor="middle" dominantBaseline="central" fontSize={table.number > 99 ? 46 : 58} fontWeight="700" fill={numberInk}>{table.number}</text>
        {caption && <text y={table.rotation % 180 ? TABLE_LENGTH / 2 + 48 : TABLE_WIDTH / 2 + 48} textAnchor="middle" fontSize="38" fontWeight="600" fill="var(--ink)">{caption}</text>}
      </g>;
    })}
    {children}
  </svg>;
}

function Decoration({ decoration }: { decoration: MapDecoration }) {
  if (decoration.type === 'WALL') return <line x1={decoration.x1} y1={decoration.y1} x2={decoration.x2} y2={decoration.y2} stroke="var(--ink)" strokeWidth="14" strokeLinecap="round" />;
  if (decoration.type === 'DOOR') return <g transform={`translate(${decoration.x} ${decoration.y}) rotate(${decoration.rotation})`}>
    <line x1={-decoration.width / 2} x2={decoration.width / 2} stroke="var(--surface)" strokeWidth="18" /><path d={`M${-decoration.width / 2} 0V${-decoration.width}A${decoration.width} ${decoration.width} 0 0 1 ${decoration.width / 2} 0`} fill="none" stroke="var(--muted)" strokeWidth="5" />
  </g>;
  return <text x={decoration.x} y={decoration.y} textAnchor="middle" dominantBaseline="central" fontSize="44" fontWeight="600" fill="var(--muted)">{decoration.text}</text>;
}
