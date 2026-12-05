'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { MapPin, PencilRuler } from 'lucide-react';
import { FloorMap } from '@/components/map/floor-map';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/form';
import { Card, Loading } from '@/components/ui/surface';
import { apiPatch } from '@/lib/api';
import type { ManageOutlet, ManageTier } from '@/lib/contract';
import { Closures } from './closures';
import { HoursDialog, hoursSummary } from './opening-hours';

// The editor is the heaviest thing in the club tools and rarely opened.
const MapEditor = dynamic(() => import('../map/map-editor'), { ssr: false, loading: () => <div className="fixed inset-0 z-50 grid place-items-center bg-surface"><Loading label="Opening the map…" /></div> });

export function OutletCard({ slug, outlet, tiers, timezone, reload, onChange, onEdit }: {
  slug: string; outlet: ManageOutlet; tiers: ManageTier[]; timezone: string; reload: () => unknown; onChange: (outlet: ManageOutlet) => void; onEdit: () => void;
}) {
  const [roomId, setRoomId] = useState(outlet.floors[0]?.id ?? '');
  const [hours, setHours] = useState(false);
  const [mapping, setMapping] = useState(false);
  const room = outlet.floors.find(floor => floor.id === roomId) ?? outlet.floors[0];
  const count = outlet.floors.reduce((sum, floor) => sum + floor.tables.length, 0);
  const tier = (id: string) => tiers.find(candidate => candidate.id === id);
  return <Card className="p-0">
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line p-5"><div className="min-w-0"><h3 className="text-lg font-semibold">{outlet.name}</h3>
      <p className="mt-1 flex items-start gap-1.5 text-sm text-muted"><MapPin size={16} className="mt-0.5 shrink-0" aria-hidden />{outlet.address || 'No address yet'}</p>{outlet.directions && <p className="mt-1 text-sm text-muted">{outlet.directions}</p>}</div>
      <Button size="sm" variant="outline" onClick={onEdit}>Edit<span className="sr-only"> {outlet.name}</span></Button></div>
    <div className="grid grid-cols-1 lg:grid-cols-[17rem_1fr]">
      <div className="space-y-6 border-b border-line p-5 lg:border-b-0 lg:border-r">
        <div><h4 className="text-sm font-semibold">Opening hours</h4>
          {outlet.openingHours.length ? <dl className="mt-1 space-y-0.5 text-sm">{hoursSummary(outlet.openingHours).map(group => <div key={group.days} className="flex gap-2"><dt className="w-24 shrink-0 text-muted">{group.days}</dt><dd>{group.text}</dd></div>)}</dl> : <p className="mt-1 text-sm text-muted">Not set, so players can’t book here yet.</p>}
          <Button size="sm" variant={outlet.openingHours.length ? 'outline' : 'default'} className="mt-3" onClick={() => setHours(true)}>{outlet.openingHours.length ? 'Change hours' : 'Set opening hours'}</Button></div>
        <Closures slug={slug} outlet={outlet} timezone={timezone} canEdit onChange={onChange} />
      </div>
      <div className="min-w-0 p-5"><div className="mb-3 flex flex-wrap items-center justify-between gap-3"><h4 className="text-sm font-semibold">Map <span className="font-normal text-muted">({count === 1 ? '1 table' : `${count} tables`})</span></h4>
        {tiers.length > 0 ? <Button size="sm" variant={count ? 'outline' : 'default'} onClick={() => setMapping(true)}><PencilRuler size={16} aria-hidden />{count ? 'Edit map' : 'Place your tables'}</Button> : <p className="text-sm text-muted"><a href="#prices" className="font-medium underline">Set a table price</a> first.</p>}</div>
        {outlet.floors.length > 1 && <Segmented label="Room" className="mb-3" value={room?.id ?? ''} options={outlet.floors.map(floor => ({ value: floor.id, label: floor.name }))} onChange={setRoomId} />}
        {room && (count > 0 || room.decorations.length > 0 ? <div className="mx-auto" style={{ maxWidth: `${(28 * room.width) / room.height}rem` }}><FloorMap floor={room} look={table => ({ color: tier(table.tierId)?.color ?? '#566459', label: `Table ${table.number}, ${tier(table.tierId)?.name ?? 'no price'}` })} /></div>
          : <p className="rounded-2xl border border-dashed border-line px-6 py-12 text-center text-sm text-muted">Tell us how many tables you have and drag them to where they are. Players pick their table from this map.</p>)}
      </div>
    </div>
    {hours && <HoursDialog outletName={outlet.name} hours={outlet.openingHours} reload={reload} onClose={() => setHours(false)} onSave={async input => onChange(await apiPatch<ManageOutlet>(`/clubs/${slug}/manage/outlets/${outlet.id}`, input))} />}
    {mapping && <MapEditor slug={slug} outlet={outlet} tiers={tiers} onSaved={onChange} onClose={() => setMapping(false)} />}
  </Card>;
}
