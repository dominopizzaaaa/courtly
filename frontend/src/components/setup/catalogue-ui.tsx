'use client';

import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, Notice } from '@/components/ui/surface';
import { ConfirmDialog } from './form-dialog';
import { useSave } from './use-save';

export function Section({ title, description, action, children, id }: { title: string; description?: ReactNode; action?: ReactNode; children: ReactNode; id?: string }) {
  return <section id={id} aria-label={title} className="scroll-mt-20"><div className="mb-4 flex flex-wrap items-end justify-between gap-3">
    <div className="min-w-0"><h2 className="text-lg font-semibold">{title}</h2>{description && <p className="mt-0.5 max-w-2xl text-sm text-muted">{description}</p>}</div>{action}
  </div>{children}</section>;
}

/** One thing a club sells: what it is, what it costs, and Edit. */
export function ItemCard({ title, price, lines, badges, onEdit, swatch }: { title: string; price: ReactNode; lines: ReactNode[]; badges?: ReactNode; onEdit: () => void; swatch?: string }) {
  return <Card className="flex flex-col"><div className="flex items-start gap-3">
    {swatch && <span aria-hidden className="mt-1 h-5 w-5 shrink-0 rounded-md" style={{ background: swatch }} />}
    <div className="min-w-0 flex-1"><h3 className="wrap-anywhere font-semibold">{title}</h3><p className="mt-0.5 font-medium">{price}</p></div>
  </div>
  {badges && <div className="mt-3 flex flex-wrap gap-1.5">{badges}</div>}
  <ul className="mb-4 mt-3 space-y-1 text-sm text-muted">{lines.filter(Boolean).map((line, index) => <li key={index} className="wrap-anywhere">{line}</li>)}</ul>
  <Button size="sm" variant="outline" className="mt-auto self-start" onClick={onEdit}>Edit<span className="sr-only"> {title}</span></Button></Card>;
}

/** Archive, with what that means spelled out, inside an edit form. */
export function ArchiveButton({ name, explain, archive, onDone }: { name: string; explain: ReactNode; archive: () => Promise<unknown>; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const save = useSave();
  return <><Button variant="ghost" onClick={() => setOpen(true)}>Archive</Button>
    <ConfirmDialog open={open} onClose={() => setOpen(false)} title={`Archive ${name}?`} confirmLabel="Archive" save={save}
      onConfirm={() => void save.run(archive, `${name} archived`).then(done => { if (done) { setOpen(false); onDone(); } })}>{explain}</ConfirmDialog></>;
}

/** Archived things, tucked away, each with a way back. */
export function ArchivedList({ items, restore, label = 'Archived' }: { items: Array<{ id: string; name: string }>; restore: (id: string) => Promise<unknown>; label?: string }) {
  const save = useSave();
  if (!items.length) return null;
  return <details className="group mt-4"><summary className="flex min-h-11 w-fit list-none items-center gap-1.5 text-sm font-medium text-muted"><ChevronDown size={16} aria-hidden className="transition-transform group-open:rotate-180" />{label} ({items.length})</summary>
    {save.error && <Notice tone="danger" className="mb-2">{save.error}</Notice>}
    <ul className="divide-y divide-line rounded-xl border border-line bg-surface">{items.map(item => <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm"><span className="min-w-0 wrap-anywhere">{item.name}</span>
      <Button size="sm" variant="outline" disabled={save.busy} onClick={() => void save.run(() => restore(item.id), `${item.name} is back`)}>Bring back<span className="sr-only"> {item.name}</span></Button></li>)}</ul></details>;
}
