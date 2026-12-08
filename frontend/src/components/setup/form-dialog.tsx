'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useUnsaved } from '@/components/shell/unsaved-guard';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Notice } from '@/components/ui/surface';
import { cn } from '@/lib/utils';
import type { useSave } from './use-save';

/** Why saving failed, and what someone else saved meanwhile, from `useItemForm`. */
export const SaveProblem = ({ error, news }: { error: string; news: Array<{ label: string; text: string }> }) => <Notice tone="danger">{error}
  {news.length > 0 && <div className="mt-3"><p className="font-semibold">Saved now</p><dl>{news.map(({ label, text }) => <div key={label} className="mt-1"><dt className="inline">{label}: </dt><dd className="inline whitespace-pre-line wrap-anywhere font-semibold">{text}</dd></div>)}</dl></div>}</Notice>;

/** A form in a dialog. It stays open, with the reason, when saving fails. */
export function FormDialog({ open, onClose, title, description, saveLabel = 'Save', save, news = [], onSave, children, extra, wide, pinnedActions }: {
  open: boolean; onClose: () => void; title: string; description?: ReactNode; saveLabel?: string;
  save: Pick<ReturnType<typeof useSave>, 'busy' | 'error'>; onSave: () => void; children: ReactNode;
  /** What someone else changed while this was open, from `useItemForm`. */
  news?: Array<{ label: string; text: string }>;
  /** Another action, shown apart from Save, such as Archive. */
  extra?: ReactNode; wide?: boolean; pinnedActions?: boolean;
}) {
  // Back, a link to another page and closing the tab ask before they drop what was
  // typed here, as for any form with its own Save: on a phone Back is one press away.
  const [typed, setTyped] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const problem = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!open) setTyped(false); }, [open]);
  useEffect(() => {
    if (pinnedActions && save.error) problem.current?.focus();
  }, [pinnedActions, save.error]);
  useUnsaved(open && typed);
  return <Dialog open={open} onOpenChange={next => { if (!next && !save.busy) onClose(); }}>
    <DialogContent className={cn(wide && 'max-w-2xl', pinnedActions && 'flex flex-col overflow-hidden p-0')}
      {...(pinnedActions && { onOpenAutoFocus: (event: Event) => { event.preventDefault(); heading.current?.focus(); } })}
      {...(description ? {} : { 'aria-describedby': undefined })}>
      <div className={pinnedActions ? 'shrink-0 border-b border-line px-5 pb-4 pt-5 sm:px-7 sm:pt-6' : undefined}>
        <DialogTitle ref={heading} tabIndex={pinnedActions ? -1 : undefined} className={cn('text-xl font-semibold', pinnedActions && 'text-2xl tracking-tight focus:outline-none')}>{title}</DialogTitle>
        {description && <DialogDescription className={cn('mt-1 text-sm text-muted', pinnedActions && 'pr-10')}>{description}</DialogDescription>}
      </div>
      <form className={pinnedActions ? 'flex min-h-0 flex-col' : 'mt-5 space-y-5'} onChange={() => setTyped(true)} onSubmit={event => { event.preventDefault(); event.stopPropagation(); onSave(); }}>
        {pinnedActions ? <div className="min-h-0 space-y-5 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7">
          {children}
          {save.error && <div ref={problem} tabIndex={-1}><SaveProblem error={save.error} news={news} /></div>}
        </div> : <>{children}{save.error && <SaveProblem error={save.error} news={news} />}</>}
        <div className={cn('flex flex-wrap items-center justify-end gap-2 border-t border-line', pinnedActions
          ? 'shrink-0 px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-7 [&_button[type=submit]]:grow sm:[&_button[type=submit]]:grow-0'
          : 'pt-4')}>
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
