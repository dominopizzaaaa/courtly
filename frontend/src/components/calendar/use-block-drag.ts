'use client';

import { useEffect, useRef, useState, type HTMLAttributes, type PointerEvent, type RefObject } from 'react';
import type { CalendarBooking } from '@/lib/contract';
import { draggedSpan, type DragMode, type Span } from './drag';

export type Drag = { booking: CalendarBooking; mode: DragMode; origin: Span; span: Span; /** The table column it was picked up from, and the one under the pointer. */ fromColumn: number; column: number };
type Pressed = Drag & { active: boolean; x: number; y: number; scroll: number };

/** A pointer drag of a booking block on the day grid: the block itself moves it
 * in time (and to another table when it has one), its bottom edge (`data-resize`)
 * changes its length. It only counts after a few pixels, so a plain press still
 * opens the booking. Escape puts it back. */
export function useBlockDrag({ grid, rowPx, bounds, enabled, onDrop }: {
  grid: RefObject<HTMLDivElement | null>; rowPx: number; bounds: Span;
  enabled: (booking: CalendarBooking) => boolean; onDrop: (drag: Drag) => void;
}) {
  const pressed = useRef<Pressed | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  // The click that ends a drag must not also open the booking.
  const swallowClick = useRef(false);
  const dragging = drag !== null;

  useEffect(() => {
    if (!dragging) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation();
      pressed.current = null; swallowClick.current = true; setDrag(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [dragging]);

  const columnAt = (x: number, fallback: number) => {
    const columns = [...(grid.current?.querySelectorAll<HTMLElement>('[data-table-column]') ?? [])];
    const found = columns.findIndex(column => { const box = column.getBoundingClientRect(); return x >= box.left && x < box.right; });
    return found < 0 ? fallback : found;
  };

  /** For the block of `booking` drawn in table column `column`. */
  const handlers = (booking: CalendarBooking, column: number, span: Span): HTMLAttributes<HTMLButtonElement> => !enabled(booking) ? {} : {
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) return;
      swallowClick.current = false;
      const mode: DragMode = (event.target as HTMLElement).closest('[data-resize]') ? 'resize' : 'move';
      event.currentTarget.setPointerCapture?.(event.pointerId);
      pressed.current = { booking, mode, origin: span, span, fromColumn: column, column, active: false, x: event.clientX, y: event.clientY, scroll: grid.current?.scrollTop ?? 0 };
    },
    onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
      const now = pressed.current;
      if (!now || now.booking.id !== booking.id) return;
      const dx = event.clientX - now.x; const dy = event.clientY - now.y;
      if (!now.active && Math.hypot(dx, dy) < 5) return;
      event.preventDefault();
      const scrolled = (grid.current?.scrollTop ?? 0) - now.scroll;
      const next: Pressed = { ...now, active: true,
        span: draggedSpan(now.origin, now.mode, dy + scrolled, rowPx, bounds),
        // Several tables move together, in time only.
        column: now.mode === 'move' && booking.tables.length === 1 ? columnAt(event.clientX, now.column) : now.fromColumn };
      pressed.current = next;
      setDrag(next);
    },
    onPointerUp: event => {
      const now = pressed.current;
      pressed.current = null;
      if (!now?.active) return;
      swallowClick.current = true;
      setDrag(null);
      if (now.span.from !== now.origin.from || now.span.to !== now.origin.to || now.column !== now.fromColumn) {
        // The dialog returns focus to this block, even in browsers that did not focus it on press.
        event.currentTarget.focus({ preventScroll: true });
        onDrop(now);
      }
    },
    onPointerCancel: () => { pressed.current = null; setDrag(null); },
  };

  /** Wraps opening a booking so the click that ends a drag does nothing. */
  const unlessDragged = (open: () => void) => () => {
    if (swallowClick.current) { swallowClick.current = false; return; }
    open();
  };
  return { drag, handlers, unlessDragged };
}
