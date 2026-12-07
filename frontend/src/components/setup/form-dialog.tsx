'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useUnsaved } from '@/components/shell/unsaved-guard';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Notice } from '@/components/ui/surface';
import type { useSave } from './use-save';

/** Why saving failed, and what someone else saved meanwhile, from `useItemForm`. */
export const SaveProblem = ({ error, news }: { error: string; news: Array<{ label: string; text: string }> }) => <Notice tone="danger">{error}
  {news.length > 0 && <div className="mt-3"><p className="font-semibold">Saved now</p><dl>{news.map(({ label, text }) => <div key={label} className="mt-1"><dt className="inline">{label}: </dt><dd className="inline whitespace-pre-line wrap-anywhere font-semibold">{text}</dd></div>)}</dl></div>}</Notice>;

/** A form in a dialog. It stays open, with the reason, when saving fails. */
export function FormDialog({ open, onClose, title, description, saveLabel = 'Save', save, news = [], onSave, children, extra, wide }: {
  open: boolean; onClose: () => void; title: string; description?: ReactNode; saveLabel?: string;
  save: Pick<ReturnType<typeof useSave>, 'busy' | 'error'>; onSave: () => void; children: ReactNode;
  /** What someone else changed while this was open, from `useItemForm`. */
  news?: Array<{ label: string; text: string }>;
  /** Another action, shown apart from Save, such as Archive. */
  extra?: ReactNode; wide?: boolean;
}) {
  // Back, a link to another page and closing the tab ask before they drop what was
  // typed here, as for any form with its own Save: on a phone Back is one press away.
  const [typed, setTyped] = useState(false);
  useEffect(() => { if (!open) setTyped(false); }, [open]);
  useUnsaved(open && typed);
  return <Dialog open={open} onOpenChange={next => { if (!next && !save.busy) onClose(); }}>
    <DialogContent className={wide ? 'max-w-2xl' : undefined} {...(description ? {} : { 'aria-describedby': undefined })}>
      <DialogTitle className="text-xl font-semibold">{title}</DialogTitle>
      {description && <DialogDescription className="mt-1 text-sm text-muted">{description}</DialogDescription>}
      <form className="mt-5 space-y-5" onChange={() => setTyped(true)} onSubmit={event => { event.preventDefault(); event.stopPropagation(); onSave(); }}>
        {children}
        {save.error && <SaveProblem error={save.error} news={news} />}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
          {extra && <div className="mr-auto">{extra}</div>}
          <Button variant="outline" onClick={onClose} disabled={save.busy}>Cancel</Button>
          <Button type="submit" busy={save.busy}>{saveLabel}</Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

/** Ask before something that is hard to take back, and say what will happen. */
export function ConfirmDialog({ open, onClose, title, children, confirmLabel, destructive = true, save, onConfirm }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; confirmLabel: string; destructive?: boolean;
  save: Pick<ReturnType<typeof useSave>, 'busy' | 'error'>; onConfirm: () => void;
}) {
  return <Dialog open={open} onOpenChange={next => { if (!next && !save.busy) onClose(); }}>
    <DialogContent>
      <DialogTitle className="text-xl font-semibold">{title}</DialogTitle>
      <DialogDescription asChild><div className="mt-2 text-sm leading-relaxed text-muted">{children}</div></DialogDescription>
      {save.error && <Notice tone="danger" className="mt-4">{save.error}</Notice>}
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={onClose} disabled={save.busy}>Go back</Button>
        <Button variant={destructive ? 'destructive' : 'default'} busy={save.busy} onClick={onConfirm}>{confirmLabel}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
