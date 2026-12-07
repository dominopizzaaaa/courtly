'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Armchair, Copy, DoorOpen, Fence, Grid2x2Plus, Minus, PanelsTopLeft, Plus, Redo2, Refrigerator, RotateCw, SquareDashedMousePointer, Trash2, Type, Undo2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AboveKeyboard, DialogPanel } from '@/components/ui/dialog';
import { Field } from '@/components/ui/form';
import { Notice } from '@/components/ui/surface';
import { apiPut } from '@/lib/api';
import type { ManageOutlet, ManageTier, SaveMapInput } from '@/lib/contract';
import { cn, money } from '@/lib/utils';
import { ConfirmDialog, FormDialog } from '../form-dialog';
import { WholeNumber } from '../number-field';
import { useSave } from '../use-save';
import { initialState, isDirty, MAX_TABLES, openRoom, problemWith, reduce, toSaveInput } from './editor-state';
import { MapCanvas } from './map-canvas';
import { MapPanel } from './map-panel';

/** Full-screen editor for one outlet's rooms. Loaded only when opened. */
export default function MapEditor({ outlet, tiers, slug, onSaved, onClose }: {
  outlet: ManageOutlet; tiers: ManageTier[]; slug: string; onSaved: (outlet: ManageOutlet) => void; onClose: () => void;
}) {
  const [state, dispatch] = useReducer(reduce, outlet.floors, initialState);
  // Of the map the changes are drawn on, which the page behind may already have replaced.
  const [version, setVersion] = useState(outlet.mapVersion);
  const [zoom, setZoom] = useState(1);
  const [several, setSeveral] = useState(false);
  const [adding, setAdding] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const save = useSave();
  const room = openRoom(state);
  const dirty = isDirty(state);
  const changeZoom = useCallback((next: number) => setZoom(Math.min(Math.max(next, 1), 6)), []);

  const leave = useLeaveGuard(dirty, onClose, () => setLeaving(true));
  async function store() {
    const problem = problemWith(state);
    if (problem) { save.setError(problem); return false; }
    return save.run(async () => {
      const saved = await apiPut<ManageOutlet>(`/clubs/${slug}/manage/outlets/${outlet.id}/map`, { version, ...toSaveInput(state) } satisfies SaveMapInput);
      dispatch({ type: 'loaded', floors: saved.floors }); setVersion(saved.mapVersion);
      onSaved(saved);
    }, 'Map saved');
  }
  const askToLeave = () => (dirty ? setLeaving(true) : leave());
  const some = state.selected.length > 0;
  const tableCount = state.rooms.reduce((sum, candidate) => sum + candidate.tables.length, 0);

  return <DialogPrimitive.Root open onOpenChange={open => { if (!open) askToLeave(); }}><DialogPrimitive.Portal><DialogPanel aria-describedby={undefined}
    onEscapeKeyDown={event => event.preventDefault()} onInteractOutside={event => event.preventDefault()}
    onKeyDown={event => {
      if (!(event.metaKey || event.ctrlKey) || (event.target as Element).closest('input, textarea')) return;
      const key = event.key.toLowerCase();
      if (key === 'z' || key === 'y') { event.preventDefault(); dispatch({ type: key === 'y' || event.shiftKey ? 'redo' : 'undo' }); }
      if (key === 's') { event.preventDefault(); if (dirty) void store(); }
    }}
    className="fixed inset-0 z-50 grid grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)] bg-surface outline-none">
    <header className="flex items-center gap-2 border-b border-line px-3 py-2 sm:px-4">
      <DialogPrimitive.Title className="mr-auto min-w-0 truncate font-semibold">Map of {outlet.name}</DialogPrimitive.Title>
      <span role="status" className="hidden text-sm text-muted sm:inline">{dirty ? 'Not saved yet' : 'All changes saved'}</span>
      <Button size="sm" busy={save.busy} disabled={!dirty} onClick={() => void store()}>Save map</Button>
      <Button size="icon" variant="ghost" aria-label="Close the map editor" onClick={askToLeave}><X size={20} aria-hidden /></Button>
    </header>

    <div className="border-b border-line">
      <div role="toolbar" aria-label="Map tools" className="flex items-center gap-1 overflow-x-auto px-2 py-1.5 sm:px-3">
        <Tool icon={Grid2x2Plus} label="Tables" onClick={() => setAdding(true)} />
        <Tool icon={Minus} label="Wall" onClick={() => dispatch({ type: 'addWall' })} />
        <Tool icon={DoorOpen} label="Door" onClick={() => dispatch({ type: 'addDoor' })} />
        <Tool icon={Fence} label="Divider" onClick={() => dispatch({ type: 'addWall', divider: true })} />
        <Tool icon={Armchair} label="Chair" onClick={() => dispatch({ type: 'addFurniture', furniture: 'CHAIR' })} />
        <Tool icon={Refrigerator} label="Fridge" onClick={() => dispatch({ type: 'addFurniture', furniture: 'FRIDGE' })} />
        <Tool icon={PanelsTopLeft} label="Admin area" onClick={() => dispatch({ type: 'addAdminArea' })} />
        <Tool icon={Type} label="Label" onClick={() => dispatch({ type: 'addLabel', text: 'Front desk' })} />
        <Divider />
        <Tool icon={SquareDashedMousePointer} label="Select several" pressed={several} onClick={() => setSeveral(!several)} />
        <Tool icon={RotateCw} label="Turn" disabled={!some} onClick={() => dispatch({ type: 'turn', by: 90 })} />
        <Tool icon={Copy} label="Copy" disabled={!some} onClick={() => dispatch({ type: 'duplicate' })} />
        <Tool icon={Trash2} label="Remove" disabled={!some} onClick={() => dispatch({ type: 'remove' })} />
        <Divider />
        <Tool icon={Undo2} label="Undo" disabled={!state.past.length} onClick={() => dispatch({ type: 'undo' })} />
        <Tool icon={Redo2} label="Redo" disabled={!state.future.length} onClick={() => dispatch({ type: 'redo' })} />
        <Divider />
        <button type="button" onClick={() => changeZoom(zoom / 1.3)} disabled={zoom <= 1} aria-label="Zoom out" className={toolStyle}><Minus size={17} aria-hidden /></button>
        <button type="button" onClick={() => setZoom(1)} className={toolStyle}>Fit</button>
        <button type="button" onClick={() => changeZoom(zoom * 1.3)} disabled={zoom >= 6} aria-label="Zoom in" className={toolStyle}><Plus size={17} aria-hidden /></button>
      </div>
      <div role="group" aria-label="Rooms" className="flex items-center gap-1 overflow-x-auto border-t border-line px-2 py-1.5 sm:px-3">
        {state.rooms.map(candidate => <button key={candidate.id} type="button" aria-pressed={candidate.id === room.id} onClick={() => dispatch({ type: 'openRoom', roomId: candidate.id })}
          className={cn('min-h-9 shrink-0 rounded-lg px-3 text-sm font-medium pointer-coarse:min-h-11', candidate.id === room.id ? 'bg-brand-soft text-ink' : 'text-muted hover:bg-sunken')}>{candidate.name || 'Unnamed room'}</button>)}
        {state.rooms.length < 20 && <button type="button" onClick={() => dispatch({ type: 'addRoom' })} className="flex min-h-9 shrink-0 items-center gap-1 rounded-lg px-3 pointer-coarse:min-h-11 text-sm font-medium text-muted hover:bg-sunken"><Plus size={15} aria-hidden />Add a room</button>}
      </div>
      {save.error && <Notice tone="danger" className="mx-3 mb-2">{save.error}</Notice>}
    </div>

    {/* Nothing may change while it is being saved, or the answer would undo it. */}
    <div inert={save.busy} className="grid min-h-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,55%)_minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_21rem] md:grid-rows-1">
      <div className="relative min-h-0 min-w-0">
        <MapCanvas state={state} dispatch={dispatch} tiers={tiers} zoom={zoom} onZoom={changeZoom} several={several} />
        {!room.tables.length && !room.decorations.length && <div className="absolute inset-0 grid place-items-center p-4"><form className="w-full max-w-sm space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-lg"
          onSubmit={event => { event.preventDefault(); const form = new FormData(event.currentTarget); dispatch({ type: 'layOut', count: Number(form.get('count')), tierId: String(form.get('tier')) }); setZoom(1); }}>
          <Field label={<span className="text-lg">How many tables do you have{state.rooms.length > 1 ? ' in this room' : ''}?</span>} hint="We lay them out in tidy rows. Then drag them to where they really are."><input name="count" inputMode="numeric" type="number" min={1} max={MAX_TABLES - tableCount} defaultValue={8} required /></Field>
          <Field label="Most of them are"><select name="tier" defaultValue={tiers[0]?.id}>{tiers.map(tier => <option key={tier.id} value={tier.id}>{tier.name}, {money(tier.hourlyPrice)} an hour</option>)}</select></Field>
          <Button type="submit" className="w-full">Lay them out</Button>
        </form></div>}
      </div>
      <aside aria-label="Tables and room details" className="min-h-0 overflow-y-auto border-t border-line md:border-l md:border-t-0"><MapPanel state={state} dispatch={dispatch} tiers={tiers} /></aside>
    </div>

    <AddTables open={adding} onClose={() => setAdding(false)} tiers={tiers} space={MAX_TABLES - tableCount} onAdd={(count, tierId) => { dispatch(count === 1 ? { type: 'addTable', tierId } : { type: 'layOut', count, tierId }); setAdding(false); }} />
    <ConfirmDialog open={leaving} onClose={() => setLeaving(false)} title="Leave without saving?" confirmLabel="Leave without saving" save={save} onConfirm={leave}>The changes you made to this map will be lost. Go back and press “Save map” to keep them.</ConfirmDialog>
    {/* The table's number and place are typed in the lower half, where an iPhone's keyboard opens. */}
    <AboveKeyboard gap={0} />
  </DialogPanel></DialogPrimitive.Portal></DialogPrimitive.Root>;
}

const toolStyle = 'inline-flex min-h-10 shrink-0 justify-center pointer-coarse:min-h-11 pointer-coarse:min-w-11 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium hover:bg-sunken disabled:opacity-40 disabled:hover:bg-transparent';
const Divider = () => <span aria-hidden className="mx-1 h-6 w-px shrink-0 bg-line" />;
function Tool({ icon: Icon, label, onClick, disabled, pressed }: { icon: typeof Copy; label: string; onClick: () => void; disabled?: boolean; pressed?: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled} aria-pressed={pressed} className={cn(toolStyle, pressed && 'bg-brand text-brand-ink hover:bg-brand')}><Icon size={17} aria-hidden />{label}</button>;
}

function AddTables({ open, onClose, tiers, space, onAdd }: { open: boolean; onClose: () => void; tiers: ManageTier[]; space: number; onAdd: (count: number, tierId: string) => void }) {
  const [count, setCount] = useState<number | null>(1);
  const [tierId, setTierId] = useState(tiers[0]?.id ?? '');
  const enough = space > 0;
  return <FormDialog open={open} onClose={onClose} title="Add tables" saveLabel={count && count > 1 ? `Add ${count} tables` : 'Add table'} save={{ busy: false, error: enough ? null : `An outlet can have up to ${MAX_TABLES} tables.` }}
    onSave={() => { if (enough && count) onAdd(Math.min(count, space), tierId); }}>
    <Field label="How many?" hint="They take the next free numbers."><WholeNumber value={count} onChange={setCount} required /></Field>
    <Field label="Price"><select value={tierId} onChange={event => setTierId(event.target.value)}>{tiers.map(tier => <option key={tier.id} value={tier.id}>{tier.name}, {money(tier.hourlyPrice)} an hour</option>)}</select></Field>
  </FormDialog>;
}

/**
 * Opening the editor adds one step to the browser's history, so the Back button
 * closes the editor instead of leaving the page, and asks first when something
 * is not saved. Closing the tab asks too. Returns "really leave".
 */
function useLeaveGuard(dirty: boolean, onClose: () => void, ask: () => void) {
  const latest = useRef({ dirty, onClose, ask });
  const decided = useRef(false);
  useEffect(() => { latest.current = { dirty, onClose, ask }; });
  useEffect(() => {
    const step = () => window.history.pushState({ ...window.history.state, courtlyMapEditor: true }, '');
    if (!window.history.state?.courtlyMapEditor) step();
    const back = () => {
      if (!latest.current.dirty || decided.current) return latest.current.onClose();
      step(); latest.current.ask();
    };
    const unload = (event: BeforeUnloadEvent) => { if (latest.current.dirty && !decided.current) event.preventDefault(); };
    window.addEventListener('popstate', back); window.addEventListener('beforeunload', unload);
    return () => { window.removeEventListener('popstate', back); window.removeEventListener('beforeunload', unload); };
  }, []);
  return useCallback(() => { decided.current = true; window.history.back(); }, []);
}
