'use client';

import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { Card, Notice } from '@/components/ui/surface';
import { apiDelete, apiPatch } from '@/lib/api';
import { brandStyle } from '@/lib/brand';
import type { ClubImage, ClubSettings, UpdateClubSettingsInput } from '@/lib/contract';
import { ColorField } from '../color-field';
import { FormDialog } from '../form-dialog';
import { ImagePicker } from '../image-picker';
import { uploadImage } from '../shrink-image';
import { useSave } from '../use-save';
import { SectionForm } from './section-form';
import { asTyped } from '../use-item-form';
import { useSection } from './use-section';

export type SettingsProps = { settings: ClubSettings; update: (input: UpdateClubSettingsInput) => Promise<ClubSettings> };
const brandColors = [['#1f6f5c', 'Green'], ['#1d4f91', 'Blue'], ['#7a3b8f', 'Purple'], ['#b3261e', 'Red'], ['#c2570c', 'Orange'], ['#22303c', 'Navy']] as const;
const colourName = (hex: string) => brandColors.find(([value]) => value === hex)?.[1] ?? hex;

export function ClubPageForm({ settings, update }: SettingsProps) {
  const { name, tagline, description, brandColor, publicEmail, publicPhone, whatsapp, websiteUrl } = settings;
  const saved = { name, tagline, description, brandColor, publicEmail, publicPhone, whatsapp: whatsapp && `+${whatsapp}`, websiteUrl };
  const { value, changed, dirty, edit, stored, sending, changedMeanwhile } = useSection(saved, {
    name: ['Club name', asTyped], tagline: ['One short line', asTyped], description: ['About your club', asTyped], brandColor: ['Your colour', colourName],
    publicEmail: ['Email', asTyped], publicPhone: ['Phone', asTyped], whatsapp: ['WhatsApp number', asTyped], websiteUrl: ['Website', asTyped],
  });
  const field = (key: keyof typeof value) => ({ value: value[key], onChange: (event: { target: { value: string } }) => edit({ [key]: event.target.value }) });
  return <SectionForm id="club-page" title="Club page" description="What players see on your page." dirty={dirty} changedMeanwhile={changedMeanwhile} onSave={async () => { await sending(() => update(changed)); stored(changed); }}>
    <Field label="Club name"><input {...field('name')} maxLength={80} required /></Field>
    <Field label="One short line" optional hint="Shown under your name"><input {...field('tagline')} maxLength={120} placeholder="Eight tables near Redhill MRT" /></Field>
    <Field label="About your club" hint="Who it is for, what you offer, anything people ask"><textarea rows={6} {...field('description')} maxLength={4000} /></Field>
    <p className="text-sm text-muted">Give players at least one way to reach you: WhatsApp, phone or email.</p>
    <div className="grid gap-5 sm:grid-cols-2">
      <Field label="WhatsApp number" hint="Players get a button to message you"><input inputMode="tel" {...field('whatsapp')} maxLength={40} placeholder="+65 8123 4567" /></Field>
      <Field label="Phone" hint="Shown on your page"><input inputMode="tel" {...field('publicPhone')} maxLength={40} /></Field>
      <Field label="Email" hint="Shown on your page"><input type="email" {...field('publicEmail')} maxLength={254} /></Field>
      <Field label="Website" optional hint="If you have another one"><input inputMode="url" {...field('websiteUrl')} maxLength={500} placeholder="https://" /></Field>
    </div>
    <ColorField label="Your colour" value={value.brandColor} colors={brandColors} onChange={brandColor => edit({ brandColor })} />
    <Preview settings={settings} name={value.name} tagline={value.tagline} brandColor={value.brandColor} />
  </SectionForm>;
}

function Preview({ settings, name, tagline, brandColor }: { settings: ClubSettings; name: string; tagline: string; brandColor: string }) {
  const picture = (kind: ClubImage['kind']) => settings.images.find(image => image.kind === kind)?.url;
  return <figure aria-label="Preview of your page"><figcaption className="text-sm font-semibold">How it will look</figcaption>
    <div style={brandStyle(brandColor)} className="mt-2 overflow-hidden rounded-2xl border border-line bg-surface"><div className="h-24 bg-brand bg-cover bg-center sm:h-32" style={picture('COVER') ? { backgroundImage: `url(${picture('COVER')})` } : undefined} />
      <div className="flex flex-wrap items-center gap-4 p-4"><div className="-mt-12 grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-xl border-4 border-surface bg-brand text-xl font-bold text-brand-ink">{picture('LOGO') ? <img src={picture('LOGO')} alt="" className="h-full w-full object-cover" /> : (name.trim()[0] ?? '?').toUpperCase()}</div>
        <div className="min-w-0 flex-1"><p className="wrap-anywhere font-semibold">{name || 'Your club'}</p><p className="wrap-anywhere text-sm text-muted">{tagline || 'Your short line'}</p></div><span aria-hidden className="rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-brand-ink">Book a table</span></div></div></figure>;
}

export function PicturesCard({ settings, onImages }: { settings: ClubSettings; onImages: (images: ClubImage[]) => void }) {
  const { images, slug } = settings;
  const one = (kind: 'LOGO' | 'COVER') => images.find(image => image.kind === kind) ?? null;
  const gallery = images.filter(image => image.kind === 'GALLERY');
  const replace = (kind: 'LOGO' | 'COVER') => (image: ClubImage | null) => onImages([...images.filter(candidate => candidate.kind !== kind), ...(image ? [image] : [])]);
  const [adding, setAdding] = useState<File | null>(null);
  const [alt, setAlt] = useState('');
  const upload = useSave(); const remove = useSave();
  return <Card className="scroll-mt-20 p-0" id="pictures"><div className="border-b border-line p-5"><h2 className="text-lg font-semibold">Pictures</h2><p className="mt-0.5 text-sm text-muted">Photos from your phone are fine. We make them the right size. They are saved as soon as you choose them.</p></div>
    <div className="space-y-6 p-5">
      <ImagePicker slug={slug} kind="LOGO" label="Logo" hint="Square works best" imageId={one('LOGO')?.id ?? null} url={one('LOGO')?.url ?? null} onChange={replace('LOGO')} className="h-20 w-20" />
      <ImagePicker slug={slug} kind="COVER" label="Cover photo" hint="Wide, at the top of your page" imageId={one('COVER')?.id ?? null} url={one('COVER')?.url ?? null} onChange={replace('COVER')} className="h-24 w-48" />
      <div><h3 className="text-sm font-semibold">Gallery</h3><p className="mt-0.5 text-sm text-muted">{gallery.length ? `${gallery.length} of 12 photos` : 'Show your hall, tables and classes. Up to 12 photos.'}</p>
        {gallery.length > 0 && <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">{gallery.map(image => <li key={image.id} className="relative"><img src={image.url} alt={image.alt} className="aspect-[4/3] w-full rounded-xl border border-line object-cover" />
          <Button size="icon" variant="outline" className="absolute right-1.5 top-1.5" disabled={remove.busy} aria-label={`Remove photo: ${image.alt || 'no description'}`} onClick={() => void remove.run(async () => { await apiDelete(`/clubs/${slug}/manage/images/${image.id}`); onImages(images.filter(candidate => candidate.id !== image.id)); }, 'Photo removed')}><Trash2 size={16} aria-hidden /></Button></li>)}</ul>}
        {remove.error && <Notice tone="danger" className="mt-3">{remove.error}</Notice>}
        {gallery.length < 12 && <label className="relative mt-3 inline-flex min-h-11 cursor-pointer items-center rounded-xl border border-line px-4 text-sm font-semibold hover:bg-sunken has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand"><input type="file" accept="image/*" className="sr-only" onChange={event => { setAdding(event.target.files?.[0] ?? null); setAlt(''); upload.setError(null); event.target.value = ''; }} />Add a photo</label>}
      </div>
    </div>
    <FormDialog open={adding !== null} onClose={() => setAdding(null)} title="Add this photo" saveLabel="Add photo" save={upload}
      onSave={() => void upload.run(async () => { const image = await uploadImage(slug, adding!, { kind: 'GALLERY', alt }); onImages([...images, image]); }, 'Photo added').then(done => { if (done) setAdding(null); })}>
      <p className="break-all text-sm text-muted">{adding?.name}</p>
      <Field label="What does it show?" optional hint="Read aloud to people who can’t see it"><input value={alt} maxLength={200} onChange={event => setAlt(event.target.value)} placeholder="Eight blue tables in a bright hall" /></Field>
    </FormDialog>
  </Card>;
}

export function WebAddress({ settings, origin }: { settings: ClubSettings; origin: string }) {
  const [open, setOpen] = useState(false);
  const [slug, setSlug] = useState(settings.slug);
  const save = useSave();
  return <Card className="flex flex-wrap items-center justify-between gap-4"><div className="min-w-0"><h2 className="text-lg font-semibold">Web address</h2><p className="mt-0.5 break-all text-sm text-muted">{origin}/c/{settings.slug}</p></div><Button variant="outline" onClick={() => { setSlug(settings.slug); setOpen(true); }}>Change address</Button>
    <FormDialog open={open} onClose={() => setOpen(false)} title="Change your web address" description="The old address stops working, so update any links, posters and QR codes that use it." saveLabel="Change address" save={save}
      // Every address in the club tools contains the old one, so load the page
      // again at the new one instead of patching each part of the screen.
      onSave={() => void save.run(async () => { const next = await apiPatch<ClubSettings>(`/clubs/${settings.slug}/manage/settings`, { slug, was: { slug: settings.slug } }); window.location.assign(`/manage/${next.slug}/settings`); })}>
      <Field label="New address" hint={`${origin}/c/${slug || '…'}`}><input value={slug} maxLength={60} required autoCapitalize="none" spellCheck={false} onChange={event => setSlug(event.target.value.toLowerCase().replace(/\s+/gu, '-'))} /></Field>
    </FormDialog></Card>;
}
