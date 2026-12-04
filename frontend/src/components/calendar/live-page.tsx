'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { FloorMap } from '@/components/map/floor-map';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/form';
import { Loading, LoadError, Notice, PageHeader } from '@/components/ui/surface';
import type { BookingOptions, CalendarBooking, LiveTables } from '@/lib/contract';
import { tableName } from '@/lib/booking/words';
import { useApi } from '@/lib/use-api';
import { cn, dateKey, time } from '@/lib/utils';
import { BookingDialog } from './booking-dialog';
import { BookingDrawer } from './booking-drawer';
import { NoTables } from './no-tables';
import { bookingLabel, minuteOn, SLOT, tablesOf, until, type NewBooking } from './shared';
import { WithOptions } from './with-options';

/** Once a minute at most, and only while someone is looking: the free database
 * sleeps when it is left alone. */
const REFRESH = 60_000;
const IN_USE = '#566459';

export const LivePage = () => <WithOptions>{options => <Live options={options} />}</WithOptions>;

function Live({ options }: { options: BookingOptions }) {
  const role = useClubRole();
  const { timezone } = options;
  const [outletId, setOutletId] = useState(options.outlets[0].id);
  const [floorId, setFloorId] = useState<string | null>(null);
  const [draft, setDraft] = useState<NewBooking | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const { data, error, reload } = useApi<LiveTables>(`/clubs/${role.slug}/manage/live?outletId=${outletId}`, { refreshMs: REFRESH });
  const outlet = options.outlets.find(candidate => candidate.id === outletId)!;
  const floor = outlet.floors.find(candidate => candidate.id === floorId) ?? outlet.floors[0];
  const tables = tablesOf(options, outletId);
  const rowOf = (tableId: string) => data?.tables.find(row => row.tableId === tableId) ?? { current: null, next: null };
  const press = (tableId: string) => {
    const { current } = rowOf(tableId);
    if (current) { setOpenId(current.id); return; }
    const now = new Date().toISOString(); const date = dateKey(now, timezone);
    setDraft({ outletId, date, minute: Math.floor(minuteOn(now, date, timezone) / SLOT) * SLOT, tableIds: [tableId] });
  };
  const nowText = (current: CalendarBooking | null) => current ? `${bookingLabel(current)} until ${until(current.endAt, data!.now, timezone)}` : 'Free';
  const nextText = (next: CalendarBooking | null) => next ? `${time(next.startAt, timezone)} ${bookingLabel(next)}` : 'Nothing else today';

  return <>
    <PageHeader title="Tables now" description={data ? `Who is playing at ${time(data.now, timezone)}. Press a table to book or block it, or to open its booking.` : 'Who is on each table, and who is next.'} />
    <div className="mb-4 flex flex-wrap gap-3">
      {options.outlets.length > 1 && <select aria-label="Outlet" className="!w-auto" value={outletId} onChange={event => { setOutletId(event.target.value); setFloorId(null); }}>{options.outlets.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}</select>}
      {outlet.floors.length > 1 && floor && <Segmented label="Floor" value={floor.id} options={outlet.floors.map(option => ({ value: option.id, label: option.name }))} onChange={setFloorId} />}
    </div>
    {error && data && <Notice tone="warning" className="mb-4">{error} This may be out of date.</Notice>}
    {!data ? (error ? <LoadError message={error} retry={() => void reload()} /> : <Loading />) : !tables.length ? <NoTables />
      : <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
        {floor && <FloorMap floor={floor} onTable={table => press(table.id)} look={table => {
          const { current, next } = rowOf(table.id); const option = tables.find(candidate => candidate.id === table.id);
          return { color: current ? IN_USE : option?.color ?? IN_USE, label: `${option?.tierName ?? ''} Table ${table.number}. ${nowText(current)}. Next: ${nextText(next)}`, caption: current ? `${shorten(bookingLabel(current))} · ${time(current.endAt, timezone)}` : 'Free' };
        }} />}
        <div className="min-w-0 rounded-2xl border border-line bg-surface"><h2 className="border-b border-line px-4 py-3 font-semibold">{data.tables.filter(row => !row.current).length} of {tables.length} tables free</h2>
          <ul className="divide-y divide-line">{tables.map(table => {
            const { current, next } = rowOf(table.id);
            return <li key={table.id} className="flex items-center gap-3 px-4 py-2.5"><span aria-hidden className="size-3 shrink-0 rounded-full" style={{ background: current ? IN_USE : table.color }} />
              <div className="min-w-0 flex-1"><TableTitle name={tableName(table, table.tierName)} /><p className={cn('truncate text-sm', current ? '' : 'font-medium text-success')}>{nowText(current)}</p><p className="truncate text-sm text-muted">Next: {nextText(next)}</p></div>
              <Button size="sm" variant="outline" onClick={() => press(table.id)} aria-label={current ? `Open the booking on Table ${table.number}` : `Book or block Table ${table.number} now`}>{current ? 'Open' : <><Plus size={15} aria-hidden />Book</>}</Button></li>;
          })}</ul></div>
      </div>}
    {draft && <BookingDialog options={options} start={draft} onClose={() => setDraft(null)} onBooked={() => { setDraft(null); void reload(); }} />}
    {openId && <BookingDrawer key={openId} bookingId={openId} options={options} onClose={() => setOpenId(null)} onChanged={() => void reload()} />}
  </>;
}
/** A long kind is cut, never the number people look for. */
function TableTitle({ name }: { name: string }) {
  const number = /\S+ \d+$/u.exec(name)![0];
  return <p className="flex font-bold" title={name}><span className="truncate whitespace-pre">{name.slice(0, -number.length)}</span><span className="shrink-0">{number}</span></p>;
}
const shorten = (name: string) => (name.length > 12 ? `${name.slice(0, 11)}…` : name);
