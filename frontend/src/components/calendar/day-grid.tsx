'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { BookingOptions, CalendarBooking, Closure } from '@/lib/contract';
import { clockTime, cn } from '@/lib/utils';
import { BookingBlock } from './booking-block';
import { isOnDate, minuteOn, SLOT, tablesOf } from './shared';

const ROW = 28;

/** One day, a column for each table. Press an empty half hour to book it. The
 * free times are one tab stop; arrow keys move between them. */
export function DayGrid({ options, outletId, date, bookings, closures, onOpen, onCreate }: {
  options: BookingOptions; outletId: string; date: string; bookings: CalendarBooking[]; closures: Closure[]; onOpen: (id: string) => void; onCreate?: (tableId: string, minute: number) => void;
}) {
  const { timezone } = options;
  const tables = tablesOf(options, outletId);
  const hours = options.outlets.find(outlet => outlet.id === outletId)!.openingHours.filter(row => row.weekday === new Date(`${date}T00:00:00Z`).getUTCDay());
  const today = bookings.filter(booking => isOnDate(booking, date, timezone)).map(booking => ({ booking, from: Math.max(0, minuteOn(booking.startAt, date, timezone)), to: Math.min(1440, minuteOn(booking.endAt, date, timezone)) }));
  // Opening hours, stretched to fit anything booked outside them.
  const first = Math.floor(Math.min(...(hours.length ? hours.map(row => row.startMinute) : [9 * 60]), ...today.map(row => row.from)) / 60) * 60;
  const last = Math.ceil(Math.max(...(hours.length ? hours.map(row => row.endMinute) : [18 * 60]), ...today.map(row => row.to)) / 60) * 60;
  const rows = Array.from({ length: (last - first) / SLOT }, (_, index) => first + index * SLOT);
  const shut = closures.map(closure => ({ from: minuteOn(closure.startAt, date, timezone), to: minuteOn(closure.endAt, date, timezone) }));
  const isOpen = (minute: number) => hours.some(row => row.startMinute <= minute && minute < row.endMinute) && !shut.some(row => row.from < minute + SLOT && row.to > minute);
  const isTaken = (tableId: string, minute: number) => today.some(row => row.from < minute + SLOT && row.to > minute && row.booking.tables.some(table => table.id === tableId));

  const grid = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState({ column: 0, row: Math.max(0, rows.findIndex(isOpen)) });
  const cellAt = (column: number, row: number) => grid.current?.querySelector<HTMLButtonElement>(`[data-cell="${column}:${row}"]`);
  const move = (event: KeyboardEvent, column: number, row: number) => {
    const step = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
    if (!step) return;
    event.preventDefault();
    // Skip over booked times to the next free one in that direction.
    for (let [c, r] = [column + step[0], row + step[1]]; c >= 0 && c < tables.length && r >= 0 && r < rows.length; c += step[0], r += step[1]) {
      const cell = cellAt(c, r);
      if (cell) { setCursor({ column: c, row: r }); cell.focus(); return; }
    }
  };
  // When the remembered cell is booked, the first free one takes its place.
  let tabStop = !tables[cursor.column] || isTaken(tables[cursor.column].id, rows[cursor.row] ?? -1) || cursor.row >= rows.length ? null : cursor;
  for (let column = 0; !tabStop && column < tables.length; column += 1) for (let row = 0; !tabStop && row < rows.length; row += 1) if (!isTaken(tables[column].id, rows[row])) tabStop = { column, row };

  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(minuteOn(new Date().toISOString(), date, timezone));
    tick();
    const timer = setInterval(tick, 60_000);
    return () => clearInterval(timer);
  }, [date, timezone]);

  return <div ref={grid} className="max-h-[calc(100dvh-13rem)] min-h-96 overflow-auto rounded-2xl border border-line bg-surface" role="group" aria-label="Tables by time. Use the arrow keys to move between free times.">
    <div className="grid min-w-max" style={{ gridTemplateColumns: `4rem repeat(${tables.length}, minmax(6.5rem, 1fr))` }}>
      <div className="sticky left-0 top-0 z-30 border-b border-r border-line bg-surface" />
      {tables.map(table => <div key={table.id} className="sticky top-0 z-20 border-b border-l border-line bg-surface px-2 py-2 text-center text-sm"><span className="flex items-center justify-center gap-1.5 font-semibold"><span aria-hidden className="size-2.5 rounded-full" style={{ background: table.color }} />Table {table.number}</span>{/* A long kind must not widen the column. */}<span title={table.tierName} className="line-clamp-2 w-0 min-w-full wrap-anywhere text-xs text-muted">{table.tierName}</span></div>)}
      <div className="sticky left-0 z-20 border-r border-line bg-surface" aria-hidden>{rows.map(minute => <div key={minute} style={{ height: ROW }} className="relative">{minute % 60 === 0 && <span className={cn('absolute right-2 text-xs text-muted', minute === first ? 'top-0.5' : '-top-2')}>{clockTime(minute)}</span>}</div>)}</div>
      {tables.map((table, column) => <div key={table.id} className="relative border-l border-line" role="group" aria-label={`${table.tierName} Table ${table.number}`}>
        {rows.map((minute, row) => {
          const look = cn('block w-full', minute % 60 === 0 ? 'border-t border-line' : 'border-t border-line/40', !isOpen(minute) && 'bg-sunken/60');
          return !onCreate || isTaken(table.id, minute) ? <div key={minute} style={{ height: ROW }} className={look} />
            : <button key={minute} type="button" data-cell={`${column}:${row}`} tabIndex={tabStop?.column === column && tabStop.row === row ? 0 : -1} style={{ height: ROW }} className={cn(look, 'hover:bg-brand-soft focus-visible:relative focus-visible:z-10')}
              aria-label={`Book ${table.tierName} Table ${table.number} at ${clockTime(minute)}`} onKeyDown={event => move(event, column, row)} onFocus={() => setCursor({ column, row })} onClick={() => onCreate(table.id, minute)} />;
        })}
        {today.filter(row => row.booking.tables.some(held => held.id === table.id)).map(row => <BookingBlock key={row.booking.id} booking={row.booking} timezone={timezone} top={(row.from - first) / SLOT * ROW} height={(row.to - row.from) / SLOT * ROW} onOpen={() => onOpen(row.booking.id)} />)}
        {now !== null && now > first && now < last && <div aria-hidden className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-danger" style={{ top: (now - first) / SLOT * ROW }} />}
      </div>)}
    </div>
  </div>;
}
