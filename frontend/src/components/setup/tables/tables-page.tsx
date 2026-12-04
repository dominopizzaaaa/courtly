'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { EmptyState, LoadError, Loading, PageHeader } from '@/components/ui/surface';
import { apiDelete, apiPatch, apiPost } from '@/lib/api';
import type { ClubSite, ManageOutlet, ManageTier, OutletInput, TierInput } from '@/lib/contract';
import { useApi } from '@/lib/use-api';
import { ArchivedList, Section } from '../catalogue-ui';
import { ConfirmDialog, FormDialog } from '../form-dialog';
import { useCatalogue } from '../use-catalogue';
import { asTyped, useItemForm, type Say } from '../use-item-form';
import { useSave } from '../use-save';
import { OutletCard } from './outlet-card';
import { TierSection } from './tiers';

export function TablesPage() {
  const { slug } = useClubRole();
  const tiers = useCatalogue<ManageTier, TierInput>(slug, 'tiers');
  const outlets = useApi<ManageOutlet[]>(`/clubs/${slug}/manage/outlets`);
  const timezone = useApi<ClubSite>(`/public/clubs/${slug}`).data?.timezone ?? 'Asia/Singapore';
  const [editing, setEditing] = useState<ManageOutlet | 'new' | null>(null);
  const list = outlets.data;
  const open = list?.filter(outlet => outlet.active) ?? [];
  function change(outlet: ManageOutlet) {
    const current = list ?? [];
    outlets.setData(current.some(candidate => candidate.id === outlet.id) ? current.map(candidate => (candidate.id === outlet.id ? outlet : candidate)) : [...current, outlet]);
    // Each price says how many tables use it.
    void tiers.reload();
  }
  const closed = list?.filter(outlet => !outlet.active) ?? [];
  return <><PageHeader title="Outlets and tables" description="Where you are, when you open, what a table costs and where each table stands." />
    <div className="space-y-12">
      <TierSection tiers={tiers} />
      <Section title="Outlets" description="Each address has its own opening hours and map." action={open.length > 0 && <Button variant="outline" onClick={() => setEditing('new')}><Plus size={17} aria-hidden />Add an outlet</Button>}>
        {outlets.error && !list ? <LoadError message={outlets.error} retry={outlets.reload} /> : !list ? <Loading />
          : !open.length ? <EmptyState title="Where do people play?" action={<Button onClick={() => setEditing('new')}>Add your first outlet</Button>}>Add your address. Next you set its opening hours and place its tables.</EmptyState>
            : <div className="space-y-6">{open.map(outlet => <OutletCard key={outlet.id} slug={slug} outlet={outlet} tiers={tiers.items ?? []} timezone={timezone} reload={outlets.reload} onChange={change} onEdit={() => setEditing(outlet)} />)}</div>}
        <ArchivedList label="Closed outlets" items={closed} restore={async id => change(await apiPatch<ManageOutlet>(`/clubs/${slug}/manage/outlets/${id}`, { active: true }))} />
      </Section>
    </div>
    {editing && <OutletDialog slug={slug} outlet={editing === 'new' ? null : editing} first={!open.length} reload={outlets.reload} onChange={change} onClose={() => setEditing(null)} />}
  </>;
}

type Details = Omit<OutletInput, 'active' | 'openingHours'>;
const sayOutlet: Say<Details> = { name: ['Name', asTyped], address: ['Address', asTyped], directions: ['How to find it', asTyped], mapsUrl: ['Google Maps link', asTyped] };

function OutletDialog({ slug, outlet, first, reload, onChange, onClose }: { slug: string; outlet: ManageOutlet | null; first: boolean; reload: () => unknown; onChange: (outlet: ManageOutlet) => void; onClose: () => void }) {
  const { value, edit, save, news, store: send } = useItemForm<Details, Details>({
    item: outlet, blank: { name: '', address: '', directions: '', mapsUrl: '' }, read: ({ name, address, directions, mapsUrl }) => ({ name, address, directions, mapsUrl }), write: form => form, say: sayOutlet, reload,
  });
  const [closing, setClosing] = useState(false);
  const close = useSave();
  const field = (key: keyof typeof value) => ({ value: value[key], onChange: (event: { target: { value: string } }) => edit({ [key]: event.target.value }) });
  const base = `/clubs/${slug}/manage/outlets`;
  const store = () => send(async input => onChange(outlet ? await apiPatch<ManageOutlet>(`${base}/${outlet.id}`, input) : await apiPost<ManageOutlet>(base, { ...value, openingHours: [] } satisfies OutletInput)), outlet ? 'Outlet saved' : 'Outlet added');
  return <FormDialog open onClose={onClose} title={outlet ? `Edit ${outlet.name}` : 'Add an outlet'} save={save} news={news} onSave={() => void store().then(done => { if (done) onClose(); })}
    extra={outlet && <Button variant="ghost" onClick={() => setClosing(true)}>Close for good</Button>}>
    <Field label="Name" hint={first ? 'Often the area, such as Bukit Merah' : 'So players can tell your outlets apart'}><input {...field('name')} maxLength={80} required /></Field>
    <Field label="Address"><input {...field('address')} maxLength={300} required autoComplete="street-address" /></Field>
    <Field label="How to find it" optional hint="Nearest MRT, which entrance, where to park"><textarea rows={2} {...field('directions')} maxLength={1000} /></Field>
    <Field label="Google Maps link" optional><input inputMode="url" {...field('mapsUrl')} maxLength={500} placeholder="https://maps.app.goo.gl/…" /></Field>
    {outlet && <ConfirmDialog open={closing} onClose={() => setClosing(false)} title={`Close ${outlet.name} for good?`} confirmLabel="Close this outlet" save={close}
      onConfirm={() => void close.run(async () => onChange(await apiDelete<ManageOutlet>(`${base}/${outlet.id}`)), `${outlet.name} is closed`).then(done => { if (done) onClose(); })}>
      Players will no longer see it or book there. Its past bookings stay in your records, and you can bring it back later. For a holiday, add closed days instead.</ConfirmDialog>}
  </FormDialog>;
}
