'use client';

import { useEffect, useRef, useState, type Dispatch } from 'react';
import { Copy, RotateCw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { decorationName } from '@/components/map/decoration-name';
import { Field } from '@/components/ui/form';
import type { ManageTier, MapDecoration, MapTable } from '@/lib/contract';
import { cn, money } from '@/lib/utils';
import { CommitNumber } from '../number-field';
import { openRoom, selectedItems, type EditorAction, type EditorState } from './editor-state';
import { ADMIN_AREA_MIN, isTable, ROOM_LIMITS } from './geometry';

const metres = (centimetres: number) => Math.round(centimetres) / 100;

/** Everything the canvas does, as a plain list. It is also where exact numbers go. */
export function MapPanel({ state, dispatch, tiers }: { state: EditorState; dispatch: Dispatch<EditorAction>; tiers: ManageTier[] }) {
  const room = openRoom(state);
  const picked = selectedItems(state);
  const tables = [...room.tables].sort((a, b) => a.number - b.number);
  const tier = (id: string) => tiers.find(candidate => candidate.id === id);
  // Pressing something on the map shows its details here, however long the list is.
  const list = useRef<HTMLDivElement>(null);
  const chosen = picked.length === 1 ? picked[0]!.id : picked.length ? 'several' : null;
  useEffect(() => { if (chosen) list.current?.querySelector('[data-open]')?.scrollIntoView({ block: 'nearest' }); }, [chosen]);
  return <div ref={list} className="space-y-6 p-4">
    {picked.length > 1 && <Several items={picked} dispatch={dispatch} tiers={tiers} />}
    <section aria-labelledby="map-tables"><h2 id="map-tables" className="font-semibold">Tables in {room.name || 'this room'} <span className="font-normal text-muted">({tables.length})</span></h2>
      {!tables.length && <p className="mt-2 text-sm text-muted">No tables here yet.</p>}
      <ul className="mt-2 space-y-1">{tables.map(table => {
        const open = picked.length === 1 && picked[0]!.id === table.id;
        const chosen = state.selected.includes(table.id);
        return <li key={table.id} data-open={open || undefined} className={cn('rounded-xl', open && 'border border-line bg-canvas')}>
          <button type="button" aria-pressed={chosen} onClick={event => dispatch(event.shiftKey ? { type: 'toggle', id: table.id } : { type: 'select', ids: open ? [] : [table.id] })}
            className={cn('flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm hover:bg-sunken', chosen && !open && 'bg-brand-soft')}>
            <span aria-hidden className="h-4 w-4 shrink-0 rounded" style={{ background: tier(table.tierId)?.color ?? '#566459' }} /><span className="font-medium">Table {table.number}</span><span className="ml-auto text-muted">{tier(table.tierId)?.name ?? 'No price'}</span>
          </button>
          {open && <TableFields table={table} state={state} dispatch={dispatch} tiers={tiers} />}
        </li>;
      })}</ul>
    </section>
    {room.decorations.length > 0 && <section aria-labelledby="map-drawings"><h2 id="map-drawings" className="font-semibold">Map features</h2>
      <ul className="mt-2 space-y-1">{room.decorations.map(item => {
        const open = picked.length === 1 && picked[0]!.id === item.id;
        return <li key={item.id} data-open={open || undefined} className={cn('rounded-xl', open && 'border border-line bg-canvas')}>
          <button type="button" aria-pressed={state.selected.includes(item.id)} onClick={() => dispatch({ type: 'select', ids: open ? [] : [item.id] })} className="flex min-h-11 w-full items-center rounded-xl px-3 text-left text-sm font-medium hover:bg-sunken">{decorationName(item)}</button>
          {open && <DrawingFields item={item} dispatch={dispatch} />}
        </li>;
      })}</ul>
    </section>}
    <RoomFields key={room.id} state={state} dispatch={dispatch} />
  </div>;
}

function TierSelect({ value, tiers, onChange, id }: { value: string; tiers: ManageTier[]; onChange: (tierId: string) => void; id?: string }) {
  return <select id={id} value={value} onChange={event => onChange(event.target.value)}>
    {!tiers.some(tier => tier.id === value) && <option value={value} disabled>Choose…</option>}
    {tiers.map(tier => <option key={tier.id} value={tier.id}>{tier.name}, {money(tier.hourlyPrice)} an hour</option>)}
  </select>;
}
function Actions({ dispatch, turn = true, noun }: { dispatch: Dispatch<EditorAction>; turn?: boolean; noun: string }) {
  return <div className="flex flex-wrap gap-2">
    {turn && <Button size="sm" variant="outline" onClick={() => dispatch({ type: 'turn', by: 90 })}><RotateCw size={15} aria-hidden />Turn</Button>}
    <Button size="sm" variant="outline" onClick={() => dispatch({ type: 'duplicate' })}><Copy size={15} aria-hidden />Copy</Button>
    <Button size="sm" variant="destructive" aria-label={`Remove ${noun}`} onClick={() => dispatch({ type: 'remove' })}><Trash2 size={15} aria-hidden />Remove</Button>
  </div>;
}

function Several({ items, dispatch, tiers }: { items: Array<MapTable | MapDecoration>; dispatch: Dispatch<EditorAction>; tiers: ManageTier[] }) {
  const tables = items.filter(isTable);
  const same = tables.every(table => table.tierId === tables[0]!.tierId) ? tables[0]?.tierId ?? '' : '';
  return <section aria-label="Selected things" data-open className="space-y-4 rounded-xl border border-line bg-canvas p-4">
    <h2 className="font-semibold" aria-live="polite">{items.length} selected</h2>
    {tables.length > 0 && <Field label={tables.length === items.length ? 'Price for all of them' : `Price for the ${tables.length} tables`}><TierSelect value={same} tiers={tiers} onChange={tierId => dispatch({ type: 'setTier', ids: tables.map(table => table.id), tierId })} /></Field>}
    <Actions dispatch={dispatch} noun="everything selected" />
  </section>;
}

function TableFields({ table, state, dispatch, tiers }: { table: MapTable; state: EditorState; dispatch: Dispatch<EditorAction>; tiers: ManageTier[] }) {
  const room = openRoom(state);
  return <div className="space-y-3 px-3 pb-3 pt-1">
    <div className="grid grid-cols-2 gap-3">
      <Field label="Number" hint="A used number swaps"><CommitNumber value={table.number} min={1} max={999} onCommit={number => dispatch({ type: 'setNumber', id: table.id, number })} /></Field>
      <Field label="Turned" hint="Degrees"><CommitNumber value={table.rotation} step={15} onCommit={rotation => dispatch({ type: 'place', id: table.id, rotation })} /></Field>
    </div>
    <Field label="Price"><TierSelect value={table.tierId} tiers={tiers} onChange={tierId => dispatch({ type: 'setTier', ids: [table.id], tierId })} /></Field>
    <div className="grid grid-cols-2 gap-3">
      <Field label="From the left" hint="Metres"><CommitNumber value={metres(table.x)} step={0.1} min={0} max={metres(room.width)} onCommit={value => dispatch({ type: 'place', id: table.id, x: value * 100 })} /></Field>
      <Field label="From the top" hint="Metres"><CommitNumber value={metres(table.y)} step={0.1} min={0} max={metres(room.height)} onCommit={value => dispatch({ type: 'place', id: table.id, y: value * 100 })} /></Field>
    </div>
    {state.rooms.length > 1 && <Field label="Room"><select value={room.id} onChange={event => dispatch({ type: 'moveToRoom', id: table.id, roomId: event.target.value })}>{state.rooms.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.name || 'Unnamed room'}</option>)}</select></Field>}
    <Actions dispatch={dispatch} noun={`Table ${table.number}`} />
  </div>;
}

function DrawingFields({ item, dispatch }: { item: MapDecoration; dispatch: Dispatch<EditorAction> }) {
  return <div className="space-y-3 px-3 pb-3 pt-1">
    {item.type === 'LABEL' && <Field label="Words"><input value={item.text} maxLength={40} onChange={event => dispatch({ type: 'setLabel', id: item.id, text: event.target.value })} /></Field>}
    {item.type === 'DOOR' && <Field label="Width" hint="Metres"><CommitNumber value={metres(item.width)} step={0.1} min={0.5} max={10} onCommit={value => dispatch({ type: 'setDoorWidth', id: item.id, width: value * 100 })} /></Field>}
    {item.type === 'ADMIN_AREA' && <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-3">
      <Field label="Area length" hint="Metres, left to right"><CommitNumber value={metres(item.width)} step={0.1} min={metres(ADMIN_AREA_MIN)} onCommit={value => dispatch({ type: 'setAdminSize', id: item.id, width: value * 100, depth: item.depth })} /></Field>
      <Field label="Area breadth" hint="Metres, top to bottom"><CommitNumber value={metres(item.depth)} step={0.1} min={metres(ADMIN_AREA_MIN)} onCommit={value => dispatch({ type: 'setAdminSize', id: item.id, width: item.width, depth: value * 100 })} /></Field>
    </div>}
    {(item.type === 'CHAIR' || item.type === 'FRIDGE' || item.type === 'ADMIN_AREA') && <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-3">
      <Field label="From the left" hint="Metres"><CommitNumber value={metres(item.x)} step={0.1} min={0} onCommit={value => dispatch({ type: 'place', id: item.id, x: value * 100 })} /></Field>
      <Field label="From the top" hint="Metres"><CommitNumber value={metres(item.y)} step={0.1} min={0} onCommit={value => dispatch({ type: 'place', id: item.id, y: value * 100 })} /></Field>
    </div>}
    {'x1' in item && <p className="text-sm text-muted">Drag either end to stretch it, or use the arrow keys on the map to move it.</p>}
    <Actions dispatch={dispatch} turn={item.type !== 'LABEL' && item.type !== 'ADMIN_AREA'} noun={decorationName(item)} />
  </div>;
}

function RoomFields({ state, dispatch }: { state: EditorState; dispatch: Dispatch<EditorAction> }) {
  const room = openRoom(state);
  const [from, setFrom] = useState(1);
  const limits = { min: ROOM_LIMITS.min / 100, max: ROOM_LIMITS.max / 100, step: 0.5 };
  return <section aria-labelledby="map-room" className="space-y-3 border-t border-line pt-5"><h2 id="map-room" className="font-semibold">This room</h2>
    <Field label="Room name"><input value={room.name} maxLength={60} onChange={event => dispatch({ type: 'renameRoom', name: event.target.value })} /></Field>
    <div className="grid grid-cols-2 gap-3">
      <Field label="Width" hint="Metres"><CommitNumber value={metres(room.width)} {...limits} onCommit={value => dispatch({ type: 'resizeRoom', width: value * 100, height: room.height })} /></Field>
      <Field label="Depth" hint="Metres"><CommitNumber value={metres(room.height)} {...limits} onCommit={value => dispatch({ type: 'resizeRoom', width: room.width, height: value * 100 })} /></Field>
    </div>
    {room.tables.length > 1 && <div className="flex items-end gap-2"><Field label="Number tables in order from" className="flex-1"><CommitNumber value={from} min={1} max={900} onCommit={value => setFrom(Math.round(value))} /></Field><Button variant="outline" onClick={() => dispatch({ type: 'numberInOrder', from })}>Renumber</Button></div>}
    {state.rooms.length > 1 && <Button variant="destructive" size="sm" onClick={() => dispatch({ type: 'removeRoom' })}><Trash2 size={15} aria-hidden />Remove this room{room.tables.length ? ` and its ${room.tables.length} ${room.tables.length === 1 ? 'table' : 'tables'}` : ''}</Button>}
  </section>;
}
