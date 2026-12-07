'use client';

import { type ReactNode } from 'react';
import { useUnsaved } from '@/components/shell/unsaved-guard';
import { Button } from '@/components/ui/button';
import { Card, Notice } from '@/components/ui/surface';
import { SaveProblem } from '../form-dialog';
import { useSave } from '../use-save';
import type { ChangedMeanwhile } from './use-section';

/** One part of the settings with its own Save, so a mistake in one part never
 * holds up another. Leaving with something unsaved asks first. When someone else
 * saved the same part meanwhile, it says what is saved now and offers the
 * "cancel" the refusal speaks of. */
export function SectionForm({ id, title, description, dirty, onSave, changedMeanwhile, children }: { id: string; title: string; description?: ReactNode; dirty: boolean; onSave: () => Promise<unknown>; changedMeanwhile?: ChangedMeanwhile; children: ReactNode }) {
  const save = useSave();
  useUnsaved(dirty);
  const refused = save.error ? changedMeanwhile : undefined;
  return <Card className="scroll-mt-20 p-0" id={id}><form aria-labelledby={`${id}-title`} onSubmit={event => { event.preventDefault(); void save.run(onSave, `${title} saved`); }}>
    <div className="border-b border-line p-5"><h2 id={`${id}-title`} className="text-lg font-semibold">{title}</h2>{description && <p className="mt-0.5 text-sm text-muted">{description}</p>}</div>
    <div className="space-y-5 p-5">{children}</div>
    <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line p-4">{save.error && (refused ? <div className="mr-auto min-w-0 basis-full"><SaveProblem error={save.error} news={refused.news} /></div> : <Notice tone="danger" className="mr-auto">{save.error}</Notice>)}{dirty && !save.error && <span className="text-sm text-muted">Not saved yet</span>}
      {refused && <Button variant="outline" disabled={save.busy} onClick={() => { refused.cancel(); save.setError(null); }}>Cancel my change</Button>}<Button type="submit" busy={save.busy} disabled={!dirty}>Save<span className="sr-only"> {title.toLowerCase()}</span></Button></div>
  </form></Card>;
}
