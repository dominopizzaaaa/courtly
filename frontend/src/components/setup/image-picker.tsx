'use client';

import { useId, useState, type ReactNode } from 'react';
import { ImagePlus, LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiDelete } from '@/lib/api';
import type { ClubImage } from '@/lib/contract';
import { cn } from '@/lib/utils';
import { uploadImage } from './shrink-image';
import { useSave } from './use-save';

/** One picture: choose, replace or remove. It is saved as soon as it is chosen. */
export function ImagePicker({ slug, kind, memberId, label, hint, imageId, url, onChange, className }: {
  slug: string; kind: ClubImage['kind']; memberId?: string; label: string; hint?: ReactNode; imageId: string | null; url: string | null;
  onChange: (image: ClubImage | null) => void; className: string;
}) {
  const id = useId();
  const save = useSave();
  return <div><p id={`${id}-label`} className="text-sm font-semibold">{label}</p>{hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}
    <div className="mt-2 flex flex-wrap items-center gap-4">
      <div className={cn('grid max-w-full shrink-0 place-items-center overflow-hidden rounded-xl border border-line bg-sunken text-muted', className)}>{save.busy ? <LoaderCircle className="animate-spin" aria-label="Saving the picture" /> : url ? <img src={url} alt="" className="h-full w-full object-cover" /> : <ImagePlus aria-hidden />}</div>
      <div className="flex flex-wrap gap-2">
        <label className="relative inline-flex min-h-9 cursor-pointer pointer-coarse:min-h-11 items-center rounded-xl border border-line bg-surface px-3 text-[.8125rem] font-semibold hover:bg-sunken has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand">
          <input type="file" accept="image/*" className="sr-only" disabled={save.busy} aria-describedby={save.error ? `${id}-error` : undefined} onChange={event => {
            const file = event.target.files?.[0]; event.target.value = '';
            if (file) void save.run(async () => onChange(await uploadImage(slug, file, { kind, memberId })), 'Picture saved');
          }} />{url ? 'Change' : 'Choose a picture'}<span className="sr-only"> for {label}</span></label>
        {url && imageId && <Button size="sm" variant="ghost" disabled={save.busy} aria-label={`Remove ${label}`} onClick={() => void save.run(async () => { await apiDelete(`/clubs/${slug}/manage/images/${imageId}`); onChange(null); }, 'Picture removed')}>Remove</Button>}
      </div>
    </div>{save.error && <p id={`${id}-error`} role="alert" className="mt-2 text-sm text-danger">{save.error}</p>}</div>;
}
