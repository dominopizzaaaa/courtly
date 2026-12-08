import type { CalendarBooking } from '@/lib/contract';
import { SLOT } from './shared';

/** The arithmetic of dragging a booking on the day grid, kept apart from the
 * pointer so it can be tested. Times are minutes after the start of that day. */
export type Span = { from: number; to: number };
export type DragMode = 'move' | 'resize';

/** Where a block lands after the pointer moved `dy` pixels: whole half hours,
 * at least half an hour long, and inside the hours the grid shows. */
export function draggedSpan(span: Span, mode: DragMode, dy: number, rowPx: number, bounds: Span): Span {
  const delta = Math.round(dy / rowPx) * SLOT;
  if (mode === 'resize') return { from: span.from, to: Math.min(bounds.to, Math.max(span.from + SLOT, span.to + delta)) };
  const length = span.to - span.from;
  const from = Math.min(bounds.to - length, Math.max(bounds.from, span.from + delta));
  return { from, to: from + length };
}

/** The other booking already there, if any. A booking never blocks itself. */
export const clashAt = (rows: Array<{ booking: CalendarBooking } & Span>, booking: CalendarBooking, tableIds: string[], span: Span) =>
  rows.find(row => row.booking.id !== booking.id && row.from < span.to && row.to > span.from && row.booking.tables.some(table => tableIds.includes(table.id)))?.booking ?? null;
