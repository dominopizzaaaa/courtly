'use client';

import { useId, useMemo, useState, type ReactNode } from 'react';
import { List, Map } from 'lucide-react';
import { DayPicker, useWeek } from './day-picker';
import { Step } from './step';
import { TierDot } from './tier-dot';
import { TimePicker } from './time-picker';
import { FloorMap, type TableLook } from '@/components/map/floor-map';
import { Segmented } from '@/components/ui/form';
import { EmptyState, Loading, LoadError, Notice } from '@/components/ui/surface';
import { query } from '@/lib/api';
import { bookingLengths, lastDate, outletsWithTables, type TableChoices } from '@/lib/booking/choices';
import { cheapestTable, previewTablePrice } from '@/lib/booking/price-preview';
import { tableName } from '@/lib/booking/words';
import type { ClubSite, MapTable, OpenDates, TableSlots } from '@/lib/contract';
import { useApi } from '@/lib/use-api';
import { cn, duration, money, shortDateKey } from '@/lib/utils';

/** What the page around the chooser needs to know about the choice. */
export type TableChoice = { startAt: string; table: MapTable | null; tableName: string | null; price: number | null; /** There is more than one free table to pick from. */ canPick: boolean };
export const TABLE_STEP = 'which-table';

/**
 * Where, how long, which day, what kind, what time, which table. Booking and
 * moving use the same one; moving fixes the place and the length.
 */
export function TableChooser({ club, today, choices, onChange, moving, keepTableId, fixedKind = false, children }: {
  club: ClubSite; today: string; choices: TableChoices;
  onChange: (changes: Partial<Record<'outlet' | 'minutes' | 'date' | 'tier' | 'start' | 'table', string | number | null>>) => void;
  /** The place being moved. */
  moving?: string; /** The table it has now, kept unless they pick another. */ keepTableId?: string;
  /** A booking the club made free stays on its kind of table, so there is no kind to choose. */ fixedKind?: boolean; children: (choice: TableChoice | null) => ReactNode;
}) {
  const outlets = outletsWithTables(club);
  const outlet = outlets.find(item => item.id === choices.outletId) ?? outlets[0];
  const [week, setWeek] = useWeek(today, choices.date);
  const base = `/public/clubs/${club.slug}`;
  const open = useApi<OpenDates>(outlet ? `${base}/open-dates${query({ outletId: outlet.id, minutes: choices.minutes, tierId: choices.tierId, from: week, days: 7, moving })}` : null);
  const slots = useApi<TableSlots>(outlet ? `${base}/outlets/${outlet.id}/table-slots${query({ date: choices.date, minutes: choices.minutes, moving })}` : null, { refreshMs: 60_000 });
  const closed = useMemo(() => new Set(open.data?.dates.filter(day => !day.open).map(day => day.date)), [open.data]);
  const tables = useMemo(() => new globalThis.Map(outlet?.floors.flatMap(floor => floor.tables).map(table => [table.id, table])), [outlet]);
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
  const keep = chosen && keepTableId && chosen.free.includes(keepTableId) ? tables.get(keepTableId)! : null;
  const anyPrice = !chosen ? null : keep ? price(keep, chosen.startAt) : cheapestTable(club, chosen.free.map(id => tables.get(id)!), chosen.startAt, choices.minutes)?.price ?? null;
  const choice: TableChoice | null = chosen ? { startAt: chosen.startAt, table, tableName: table && tableName(table, club.tiers.find(tier => tier.id === table.tierId)?.name), price: table ? price(table, chosen.startAt) : anyPrice, canPick: chosen.free.length > 1 } : null;
  const nextOpen = open.data?.dates.find(day => day.open && day.date > choices.date)?.date;

  return <div>
    <div className="lg:grid lg:grid-cols-2 lg:items-start lg:gap-14"><div>
    {!moving && outlets.length > 1 && <Step title="Where"><Segmented label="Where" value={outlet.id} options={outlets.map(item => ({ value: item.id, label: item.name }))} onChange={id => onChange({ outlet: id, start: null, table: null })} /></Step>}
    {!moving && <Step title="How long"><Segmented label="How long" value={choices.minutes} options={bookingLengths(club.rules).map(minutes => ({ value: minutes, label: duration(minutes) }))} onChange={minutes => onChange({ minutes })} /></Step>}
    <Step title="Which day"><DayPicker value={choices.date} min={today} max={lastDate(club, today)} week={week} onWeek={setWeek} closed={closed} onChange={date => onChange({ date, start: null, table: null })} /></Step>
    {tiers.length > 1 && !fixedKind && <Step title="What kind of table" hint="Prices are for one hour."><Segmented label="What kind of table" value={choices.tierId ?? ''} onChange={tier => onChange({ tier: tier || null, table: null })}
      options={[{ value: '', label: 'Any' }, ...tiers.map(tier => ({ value: tier.id, label: <span className="flex items-center gap-2"><TierDot color={tier.color} /><span>{tier.name} <span className="font-normal text-muted">{hourPrice(tier, club.currency)}</span></span></span> }))]} /></Step>}
    </div>
    <Step className="lg:border-t-0 lg:pt-0" title="What time" hint={`${shortDateKey(choices.date)}, ${duration(choices.minutes)}`}>
      {slots.loading ? <Loading label="Looking for free tables…" /> : slots.error && !slots.data ? <LoadError message={slots.error} retry={() => void slots.reload()} />
        : options.some(option => option.free.length) ? <TimePicker timezone={club.timezone} value={chosen?.startAt ?? null} onChange={start => onChange({ start })}
          options={options.map(option => ({ startAt: option.startAt, available: option.free.length > 0, note: `${option.free.length} free` }))} />
          : <EmptyState title={closed.has(choices.date) || !options.length ? 'No times on this day' : 'Every table is taken'} action={nextOpen && <button type="button" className="min-h-11 font-semibold underline underline-offset-4" onClick={() => onChange({ date: nextOpen, start: null, table: null })}>Go to {shortDateKey(nextOpen)}</button>}>
            {choices.tierId ? 'Try another kind of table, a shorter time or another day.' : 'Try a shorter time or another day.'}</EmptyState>}
      {choices.startAt && !chosen && slots.data && <Notice tone="warning" className="mt-4">That time isn’t free any more. Pick another one.</Notice>}
    </Step></div>
    {chosen && <Step id={TABLE_STEP} title="Which table" hint={keep ? 'Keep the one you have, or choose another on the map or by name.' : 'Choose it on the map or by name, or take any and we’ll pick the cheapest.'}>
      <TablePick key={outlet.id} outlet={outlet} tiers={tiers} free={new Set(chosen.free)} selected={table} keep={keep} anyPrice={anyPrice}
        tierFilter={choices.tierId} price={item => price(item, chosen.startAt)} currency={club.currency} onSelect={item => onChange({ table: item?.id ?? null })} />
      {choices.tableId && !table && <Notice tone="warning" className="mt-4">The table you picked isn’t free at this time. Pick another, or we’ll choose one.</Notice>}
    </Step>}
    {children(choice)}
  </div>;
}

/** "S$12", or "from S$12" when some hours cost something else. */
const hourPrice = (tier: ClubSite['tiers'][number], currency: string) => {
  const prices = [tier.hourlyPrice, ...tier.peakPrices.map(peak => peak.hourlyPrice)];
  const lowest = Math.min(...prices);
  return `${prices.some(value => value !== lowest) ? 'from ' : ''}${money(lowest, currency)}`;
};

const VIEW_KEY = 'courtly:table-view';
type View = 'map' | 'list';
/** Map or list on a phone, remembered on this device. */
function useTableView() {
  // Free tables are only known in the browser, so this never renders on the server.
  const [view, setView] = useState<View>(() => { try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'map'; } catch { /* Storage can be switched off. */ return 'map'; } });
  return [view, (next: View) => { setView(next); try { localStorage.setItem(VIEW_KEY, next); } catch { /* It just isn't remembered. */ } }] as const;
}

/** The map and the list do the same job and always show the same choice. A
 * computer has both side by side; a phone switches between them. */
function TablePick({ outlet, tiers, free, selected, keep, anyPrice, tierFilter, price, currency, onSelect }: {
  outlet: ClubSite['outlets'][number]; tiers: ClubSite['tiers']; free: ReadonlySet<string>; selected: MapTable | null; keep: MapTable | null; anyPrice: number | null;
  tierFilter: string | null; price: (table: MapTable) => number | null; currency: string; onSelect: (table: MapTable | null) => void;
}) {
  const name = useId();
  const [view, setView] = useTableView();
  const floors = outlet.floors.filter(floor => floor.tables.length);
  const roomOf = (table: MapTable) => floors.find(floor => floor.tables.some(item => item.id === table.id));
  const [picked, setPicked] = useState(() => ((selected && roomOf(selected)) ?? floors.find(floor => floor.tables.some(table => free.has(table.id))) ?? floors[0])!.id);
  const floor = floors.find(item => item.id === picked) ?? floors[0]!;
  const tierOf = (table: MapTable) => tiers.find(tier => tier.id === table.tierId);
  const cost = (table: MapTable) => { const value = price(table); return value === null ? '' : money(value, currency); };
  const look = (table: MapTable): TableLook => {
    const tier = tierOf(table);
    const what = tableName(table, tier?.name);
    const base = { color: tier?.color ?? '#4b6357' };
    if (table.id === selected?.id) return { ...base, label: `${what}, ${cost(table)}, chosen`, state: 'selected', caption: 'Yours' };
    if (free.has(table.id)) return { ...base, label: `${what}, ${cost(table)}`, state: 'free' };
    return { ...base, label: tierFilter && table.tierId !== tierFilter ? `${what}, not the kind you chose` : `${what}, taken`, state: 'busy' };
  };
  const row = (active: boolean) => cn('relative flex min-h-12 items-center gap-3 rounded-xl border px-3.5 py-2 text-base font-medium transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand', active ? 'border-brand bg-brand-soft' : 'border-line bg-surface hover:bg-sunken');
  const listed = floors.flatMap(item => item.tables).filter(table => free.has(table.id)).sort((a, b) => a.number - b.number);
  return <fieldset className="min-w-0"><legend className="sr-only">Table</legend>
    <label className={row(!selected)}><input type="radio" name={name} checked={!selected} onChange={() => onSelect(null)} /><span className="flex-1">{keep ? `Keep ${tableName(keep, tierOf(keep)?.name)}` : 'Any free table'}</span>{anyPrice !== null && <span className="text-sm font-normal text-muted">{money(anyPrice, currency)}</span>}</label>
    <Segmented label="Show tables as" className="mt-4 md:hidden [&>div]:grid [&>div]:grid-cols-2 [&_label]:justify-center" value={view} onChange={setView} options={[
      { value: 'map', label: <span className="flex items-center gap-2"><Map size={18} aria-hidden />Map</span> }, { value: 'list', label: <span className="flex items-center gap-2"><List size={18} aria-hidden />List</span> },
    ]} />
    <div className="mt-4 grid items-start gap-6 md:grid-cols-[minmax(0,1fr)_17rem]">
      <div className={cn('min-w-0', view === 'list' && 'max-md:hidden')}>
        {floors.length > 1 && <Segmented label="Room" className="mb-3" value={floor.id} options={floors.map(item => ({ value: item.id, label: item.name }))} onChange={setPicked} />}
        <FloorMap floor={floor} look={look} onTable={table => onSelect(table.id === selected?.id ? null : table)} />
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-muted">{tiers.map(tier => <li key={tier.id} className="flex items-center gap-2"><TierDot color={tier.color} />{tier.name}</li>)}<li className="flex items-center gap-2"><TierDot color="#b9c1b8" />Not free</li></ul>
      </div>
      <div className={cn('grid min-w-0 gap-2 md:max-h-[34rem] md:overflow-y-auto md:p-1', view === 'map' && 'max-md:hidden')}>
        {listed.map(table => <label key={table.id} className={row(table.id === selected?.id)}>
          <input type="radio" name={name} checked={table.id === selected?.id} onChange={() => { onSelect(table); setPicked(roomOf(table)!.id); }} />
          <TierDot color={tierOf(table)?.color ?? '#4b6357'} />
          <span className="min-w-0 flex-1">{tableName(table, tierOf(table)?.name)}{floors.length > 1 && <span className="block text-xs font-normal text-muted">{roomOf(table)?.name}</span>}</span>
          <span className="text-sm font-normal text-muted">{cost(table)}</span>
        </label>)}
      </div>
    </div>
  </fieldset>;
}
