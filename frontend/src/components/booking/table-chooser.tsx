'use client';

import { useId, useMemo, useState, type ReactNode } from 'react';
import { DayPicker, useWeek } from './day-picker';
import { Step } from './step';
import { TimePicker } from './time-picker';
import { FloorMap, type TableLook } from '@/components/map/floor-map';
import { Segmented } from '@/components/ui/form';
import { EmptyState, Loading, LoadError, Notice } from '@/components/ui/surface';
import { query } from '@/lib/api';
import { bookingLengths, lastDate, outletsWithTables, type TableChoices } from '@/lib/booking/choices';
import { previewTablePrice } from '@/lib/booking/price-preview';
import type { ClubSite, MapTable, OpenDates, TableSlots } from '@/lib/contract';
import { useApi } from '@/lib/use-api';
import { cn, duration, money, shortDateKey } from '@/lib/utils';

/** What the page around the chooser needs to know about the choice. */
export type TableChoice = { startAt: string; table: MapTable | null; price: number | null };

/**
 * Where, how long, which day, what kind, what time, which table. Booking and
 * moving use the same one; moving fixes the place and the length.
 */
export function TableChooser({ club, today, choices, onChange, fixed = false, children }: {
  club: ClubSite; today: string; choices: TableChoices;
  onChange: (changes: Partial<Record<'outlet' | 'minutes' | 'date' | 'tier' | 'start' | 'table', string | number | null>>) => void;
  fixed?: boolean; children: (choice: TableChoice | null) => ReactNode;
}) {
  const outlets = outletsWithTables(club);
  const outlet = outlets.find(item => item.id === choices.outletId) ?? outlets[0];
  const [week, setWeek] = useWeek(today, choices.date);
  const base = `/public/clubs/${club.slug}`;
  const open = useApi<OpenDates>(outlet ? `${base}/open-dates${query({ outletId: outlet.id, minutes: choices.minutes, tierId: choices.tierId, from: week, days: 7 })}` : null);
  const slots = useApi<TableSlots>(outlet ? `${base}/outlets/${outlet.id}/table-slots${query({ date: choices.date, minutes: choices.minutes })}` : null, { refreshMs: 60_000 });
  const closed = useMemo(() => new Set(open.data?.dates.filter(day => !day.open).map(day => day.date)), [open.data]);
  const tables = useMemo(() => new Map(outlet?.floors.flatMap(floor => floor.tables).map(table => [table.id, table])), [outlet]);
  const tierIds = new Set([...tables.values()].map(table => table.tierId));
  const tiers = club.tiers.filter(tier => tierIds.has(tier.id));
  if (!outlet) return <EmptyState title="Tables can’t be booked online yet">Ask the club how to book one.</EmptyState>;

  const matches = (id: string) => tables.has(id) && (!choices.tierId || tables.get(id)!.tierId === choices.tierId);
  const options = (slots.data?.slots ?? []).map(slot => ({ startAt: slot.startAt, free: slot.freeTableIds.filter(matches) }));
  const chosen = options.find(slot => slot.startAt === choices.startAt && slot.free.length);
  const table = chosen && choices.tableId && chosen.free.includes(choices.tableId) ? tables.get(choices.tableId)! : null;
  const price = (item: MapTable, startAt: string) => {
    const tier = club.tiers.find(candidate => candidate.id === item.tierId);
    return tier ? previewTablePrice(tier, startAt, choices.minutes, club.timezone) : null;
  };
  const prices = chosen ? chosen.free.map(id => price(tables.get(id)!, chosen.startAt)).filter(value => value !== null) : [];
  const cheapest = prices.length ? Math.min(...prices) : null;
  const choice: TableChoice | null = chosen ? { startAt: chosen.startAt, table, price: table ? price(table, chosen.startAt) : cheapest === Math.max(...prices) ? cheapest : null } : null;
  const nextOpen = open.data?.dates.find(day => day.open && day.date > choices.date)?.date;

  return <div>
    {!fixed && outlets.length > 1 && <Step title="Where"><Segmented label="Where" value={outlet.id} options={outlets.map(item => ({ value: item.id, label: item.name }))} onChange={id => onChange({ outlet: id, start: null, table: null })} /></Step>}
    {!fixed && <Step title="How long"><Segmented label="How long" value={choices.minutes} options={bookingLengths(club.rules).map(minutes => ({ value: minutes, label: duration(minutes) }))} onChange={minutes => onChange({ minutes })} /></Step>}
    <Step title="Which day"><DayPicker value={choices.date} min={today} max={lastDate(club, today)} week={week} onWeek={setWeek} closed={closed} onChange={date => onChange({ date, start: null, table: null })} /></Step>
    {tiers.length > 1 && <Step title="What kind of table"><Segmented label="What kind of table" value={choices.tierId ?? ''} onChange={tier => onChange({ tier: tier || null, table: null })}
      options={[{ value: '', label: 'Any' }, ...tiers.map(tier => ({ value: tier.id, label: <span className="flex items-center gap-2"><TierDot color={tier.color} />{tier.name}</span> }))]} /></Step>}
    <Step title="What time" hint={`${shortDateKey(choices.date)}, ${duration(choices.minutes)}`}>
      {slots.loading ? <Loading label="Looking for free tables…" /> : slots.error && !slots.data ? <LoadError message={slots.error} retry={() => void slots.reload()} />
        : options.some(option => option.free.length) ? <TimePicker timezone={club.timezone} value={chosen?.startAt ?? null} onChange={start => onChange({ start })}
          options={options.map(option => ({ startAt: option.startAt, available: option.free.length > 0, note: `${option.free.length} free` }))} />
          : <EmptyState title={closed.has(choices.date) || !options.length ? 'No times on this day' : 'Every table is taken'} action={nextOpen && <button type="button" className="min-h-11 font-semibold underline underline-offset-4" onClick={() => onChange({ date: nextOpen, start: null, table: null })}>Go to {shortDateKey(nextOpen)}</button>}>
            {choices.tierId ? 'Try another kind of table, a shorter time or another day.' : 'Try a shorter time or another day.'}</EmptyState>}
      {choices.startAt && !chosen && slots.data && <Notice tone="warning" className="mt-4">That time isn’t free any more. Pick another one.</Notice>}
    </Step>
    {chosen && <Step title="Which table" hint="Tap one on the map or in the list, or let us pick.">
      <TablePick key={outlet.id} outlet={outlet} tiers={tiers} free={new Set(chosen.free)} selected={table} cheapest={cheapest} samePrice={cheapest === Math.max(...prices)}
        tierFilter={choices.tierId} price={item => price(item, chosen.startAt)} currency={club.currency} onSelect={item => onChange({ table: item?.id ?? null })} />
      {choices.tableId && !table && <Notice tone="warning" className="mt-4">The table you picked isn’t free at this time. Pick another, or we’ll choose one.</Notice>}
    </Step>}
    {children(choice)}
  </div>;
}

export const TierDot = ({ color }: { color: string }) => <span aria-hidden className="h-3 w-3 shrink-0 rounded-[3px]" style={{ background: color }} />;

/** The map and the list do the same job, side by side. */
function TablePick({ outlet, tiers, free, selected, cheapest, samePrice, tierFilter, price, currency, onSelect }: {
  outlet: ClubSite['outlets'][number]; tiers: ClubSite['tiers']; free: ReadonlySet<string>; selected: MapTable | null; cheapest: number | null; samePrice: boolean;
  tierFilter: string | null; price: (table: MapTable) => number | null; currency: string; onSelect: (table: MapTable | null) => void;
}) {
  const name = useId();
  const floors = outlet.floors.filter(floor => floor.tables.length);
  const holds = (floorId: string, test: (table: MapTable) => boolean) => floors.find(floor => floor.id === floorId)?.tables.some(test) ?? false;
  const [picked, setPicked] = useState(() => (floors.find(floor => selected && holds(floor.id, table => table.id === selected.id)) ?? floors.find(floor => holds(floor.id, table => free.has(table.id))) ?? floors[0])!.id);
  const floor = floors.find(item => item.id === picked) ?? floors[0]!;
  const tierOf = (table: MapTable) => tiers.find(tier => tier.id === table.tierId);
  const cost = (table: MapTable) => { const value = price(table); return value === null ? '' : money(value, currency); };
  const look = (table: MapTable): TableLook => {
    const tier = tierOf(table);
    const what = `Table ${table.number}${tier ? `, ${tier.name}` : ''}`;
    const base = { color: tier?.color ?? '#4b6357' };
    if (table.id === selected?.id) return { ...base, label: `${what}, ${cost(table)}, chosen`, state: 'selected', caption: 'Yours' };
    if (free.has(table.id)) return { ...base, label: `${what}, ${cost(table)}`, state: 'free' };
    return { ...base, label: tierFilter && table.tierId !== tierFilter ? `${what}, not the kind you chose` : `${what}, taken`, state: 'busy' };
  };
  const rowClass = (active: boolean) => cn('relative flex min-h-12 items-center gap-3 rounded-xl border px-3.5 py-2 font-medium transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand', active ? 'border-brand bg-brand-soft' : 'border-line bg-surface hover:bg-sunken');
  const listed = floors.flatMap(item => item.tables.filter(table => free.has(table.id)).map(table => ({ table, room: item.name }))).sort((a, b) => a.table.number - b.table.number);
  return <div className="grid items-start gap-5 lg:grid-cols-[1fr_19rem]">
    <div className="min-w-0">
      {floors.length > 1 && <Segmented label="Room" className="mb-3" value={floor.id} options={floors.map(item => ({ value: item.id, label: item.name }))} onChange={setPicked} />}
      <FloorMap floor={floor} look={look} onTable={table => onSelect(table.id === selected?.id ? null : table)} />
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-muted">{tiers.map(tier => <li key={tier.id} className="flex items-center gap-2"><TierDot color={tier.color} />{tier.name}</li>)}<li className="flex items-center gap-2"><TierDot color="#b9c1b8" />Not free</li></ul>
    </div>
    <fieldset className="min-w-0"><legend className="sr-only">Table</legend><div className="grid gap-2 sm:grid-cols-2 lg:max-h-[34rem] lg:grid-cols-1 lg:overflow-y-auto lg:p-1">
      <label className={cn(rowClass(!selected), 'sm:col-span-2 lg:col-span-1')}><input type="radio" name={name} checked={!selected} onChange={() => onSelect(null)} /><span className="flex-1">Any free table</span>{cheapest !== null && <span className="font-normal text-muted">{samePrice ? '' : 'from '}{money(cheapest, currency)}</span>}</label>
      {listed.map(({ table, room }) => <label key={table.id} className={rowClass(table.id === selected?.id)}>
        <input type="radio" name={name} checked={table.id === selected?.id} onChange={() => { onSelect(table); setPicked(floors.find(item => item.tables.includes(table))!.id); }} />
        <span className="flex-1">Table {table.number}<span className="flex items-center gap-1.5 text-xs font-normal text-muted">{tierOf(table) && <TierDot color={tierOf(table)!.color} />}{tierOf(table)?.name}{floors.length > 1 && `, ${room}`}</span></span>
        <span className="font-normal text-muted">{cost(table)}</span>
      </label>)}
    </div></fieldset>
  </div>;
}
