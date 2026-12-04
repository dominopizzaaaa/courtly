'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { errorMessage } from '@/lib/api';

/** A question or short form that changes something. It stays open with the
 * reason when the change fails, and closes itself when it worked. */
export function FormDialog({ open, onClose, title, description, submitLabel, danger, disabled, onSubmit, children }: {
  open: boolean; onClose: () => void; title: string; description: ReactNode; submitLabel: string; danger?: boolean; disabled?: boolean;
  onSubmit: () => Promise<unknown>; children?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) setError(null); }, [open]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(null);
    try { await onSubmit(); onClose(); } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  }
  return <Dialog open={open} onOpenChange={next => { if (!next && !busy) onClose(); }}><DialogContent>
    <DialogTitle className="text-xl font-semibold tracking-tight">{title}</DialogTitle>
    <DialogDescription asChild><div className="mt-2 text-sm text-muted">{description}</div></DialogDescription>
    <form onSubmit={event => void submit(event)} className="mt-5 space-y-4">
      {children}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button type="submit" variant={danger ? 'destructive' : 'default'} busy={busy} disabled={disabled}>{submitLabel}</Button>
      </div>
    </form>
  </DialogContent></Dialog>;
}
