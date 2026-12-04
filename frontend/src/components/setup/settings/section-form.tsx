'use client';

import { useEffect, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Card, Notice } from '@/components/ui/surface';
import { useSave } from '../use-save';

/** One part of the settings with its own Save, so a mistake in one part never
 * holds up another. Closing the tab with something unsaved asks first. */
export function SectionForm({ id, title, description, dirty, onSave, children }: { id: string; title: string; description?: ReactNode; dirty: boolean; onSave: () => Promise<unknown>; children: ReactNode }) {
  const save = useSave();
  useEffect(() => {
    if (!dirty) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [dirty]);
  return <Card className="scroll-mt-20 p-0" id={id}><form aria-labelledby={`${id}-title`} onSubmit={event => { event.preventDefault(); void save.run(onSave, `${title} saved`); }}>
    <div className="border-b border-line p-5"><h2 id={`${id}-title`} className="text-lg font-semibold">{title}</h2>{description && <p className="mt-0.5 text-sm text-muted">{description}</p>}</div>
    <div className="space-y-5 p-5">{children}</div>
    <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line p-4">{save.error && <Notice tone="danger" className="mr-auto">{save.error}</Notice>}{dirty && !save.error && <span className="text-sm text-muted">Not saved yet</span>}<Button type="submit" busy={save.busy} disabled={!dirty}>Save<span className="sr-only"> {title.toLowerCase()}</span></Button></div>
  </form></Card>;
}
/** True when any of these values differs from what is saved. */
export const differs = <T extends object>(value: T, saved: T) => (Object.keys(value) as Array<keyof T>).some(key => value[key] !== saved[key]);
