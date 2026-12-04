'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { CheckRow } from '@/components/ui/form';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Badge, Card, Loading, Notice, type Tone } from '@/components/ui/surface';
import { beginGoogleCalendarConnection, disconnectGoogleCalendar, loadCalendarConnection, syncGoogleCalendar, updateCalendarConnection } from '@/lib/account-api';
import type { CalendarConnectionStatus } from '@/lib/account-types';
import { errorCode, errorMessage } from '@/lib/api';

const when = (value: string) => new Intl.DateTimeFormat('en-SG', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
function state(status: CalendarConnectionStatus): { label: string; tone: Tone; text: string } {
  if (status.state === 'ACTIVE') return status.error ? { label: 'Needs a look', tone: 'warning', text: status.error } : { label: 'Connected', tone: 'success', text: 'Your Courtly bookings are copied to Google Calendar.' };
  if (status.state === 'REAUTH_REQUIRED' || status.state === 'ERROR') return { label: 'Not working', tone: 'warning', text: status.error || 'Google needs your permission again.' };
  if (status.state === 'DISCONNECTING') return { label: 'Disconnecting', tone: 'neutral', text: 'We’re removing the connection. Your bookings stay as they are.' };
  return { label: 'Off', tone: 'neutral', text: status.configured ? 'Copy your Courtly bookings to your own calendar, and keep them up to date.' : 'Courtly can’t connect to Google Calendar yet. You can add a booking to any calendar from its page.' };
}

/** One person's Google Calendar. Courtly stays the record; Google is a copy. */
export function CalendarConnectionCard() {
  const [status, setStatus] = useState<CalendarConnectionStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const load = useCallback(async () => { setError(null); try { setStatus(await loadCalendarConnection()); } catch (cause) { setError(errorMessage(cause)); } }, []);
  useEffect(() => {
    void load();
    // Google sends people back here with the result in the address.
    const url = new URL(window.location.href);
    const result = url.searchParams.get('calendar');
    if (result !== 'connected' && result !== 'error') return;
    if (result === 'connected') toast.success('Google Calendar connected'); else toast.error('Google Calendar didn’t connect. Try again.');
    url.searchParams.delete('calendar');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, [load]);
  async function run(key: string, action: () => Promise<string | null>) {
    if (busy) return;
    setBusy(key); setError(null);
    try { const text = await action(); if (text) toast.success(text); }
    catch (cause) { if (errorCode(cause) !== 'RECENT_AUTH_CANCELLED') setError(errorMessage(cause)); }
    finally { setBusy(null); }
  }
  const connect = () => run('connect', async () => { window.location.assign((await beginGoogleCalendarConnection()).authorizationUrl); return null; });
  const prefer = (key: 'syncEnabled' | 'busyCheckEnabled', on: boolean) => run(key, async () => { setStatus(await updateCalendarConnection({ [key]: on })); return 'Saved'; });
  const disconnect = () => run('disconnect', async () => { const next = await disconnectGoogleCalendar(); if (next) setStatus(next); else await load(); setAsking(false); return 'Google Calendar disconnected'; });
  const now = status && state(status);
  const connected = status && status.state !== 'DISCONNECTED' && status.state !== 'DISCONNECTING';
  return <Card className="sm:p-6"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold tracking-tight">Google Calendar</h2>{now && <Badge tone={now.tone}>{now.label}</Badge>}</div>
    {!status || !now ? error ? <div className="mt-3"><p role="alert" className="text-muted">{error}</p><Button variant="outline" className="mt-3" onClick={() => void load()}>Try again</Button></div> : <Loading /> : <>
      <p className="mt-2 text-muted">{now.text}</p>
      {connected && status.email && <p className="mt-1 break-all text-sm">{status.email}{status.lastSyncedAt && <span className="text-muted">, last copied {when(status.lastSyncedAt)}</span>}</p>}
      {connected && status.configured && <div className="mt-4 space-y-3">
        <CheckRow label="Copy my bookings" hint="New, moved and cancelled bookings follow." checked={status.syncEnabled} disabled={busy !== null} onChange={event => void prefer('syncEnabled', event.target.checked)} />
        <CheckRow label="Don’t let players book me when I’m busy in Google" hint="For coaches. Courtly sees only when you’re busy, never what it is." checked={status.busyCheckEnabled} disabled={busy !== null} onChange={event => void prefer('busyCheckEnabled', event.target.checked)} /></div>}
      <div className="mt-4 flex flex-wrap gap-2 empty:hidden">
        {status.configured && status.eligible && ['DISCONNECTED', 'REAUTH_REQUIRED', 'ERROR'].includes(status.state) && <Button busy={busy === 'connect'} onClick={() => void connect()}>{status.state === 'DISCONNECTED' ? 'Connect' : 'Connect again'}</Button>}
        {status.state === 'ACTIVE' && status.syncEnabled && <Button variant="outline" busy={busy === 'sync'} onClick={() => void run('sync', async () => { setStatus(await syncGoogleCalendar()); return 'Copying your bookings now'; })}>Copy now</Button>}
        {connected && <Button variant="outline" onClick={() => setAsking(true)}>Disconnect</Button>}
      </div>
      {error && !asking && <Notice tone="danger" className="mt-4">{error}</Notice>}</>}
    <Dialog open={asking} onOpenChange={open => { if (busy !== 'disconnect') { setAsking(open); setError(null); } }}><DialogContent>
      <DialogTitle className="text-xl font-semibold tracking-tight">Disconnect Google Calendar?</DialogTitle><DialogDescription className="mt-2 text-muted">Courtly stops copying your bookings. They stay in Courtly, and events already in Google may stay there.</DialogDescription>
      {error && <Notice tone="danger" className="mt-4">{error}</Notice>}
      <div className="mt-6 grid gap-2 sm:flex sm:justify-end"><Button variant="outline" disabled={busy === 'disconnect'} onClick={() => setAsking(false)}>Keep it</Button><Button variant="destructive" busy={busy === 'disconnect'} onClick={() => void disconnect()}>Disconnect</Button></div>
    </DialogContent></Dialog>
  </Card>;
}
