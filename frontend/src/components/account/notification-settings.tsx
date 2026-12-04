'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { CheckRow } from '@/components/ui/form';
import { Loading, LoadError } from '@/components/ui/surface';
import { saveNotificationPreferences } from '@/lib/account-api';
import type { NotificationPreferences } from '@/lib/account-types';
import { errorMessage } from '@/lib/api';
import { useApi } from '@/lib/use-api';

const rows: Array<{ key: keyof NotificationPreferences; label: string; hint: string }> = [
  { key: 'emailTransactionalEnabled', label: 'Bookings and payments', hint: 'When something is booked, moved, cancelled or paid.' },
  { key: 'emailReminderEnabled', label: 'Reminders', hint: 'Before a booking, and before credits expire.' },
  { key: 'emailActionNeededEnabled', label: 'Things waiting for you', hint: 'A payment to make or a request to answer.' },
];

/** Saved the moment a box is ticked. */
export function NotificationSettings() {
  const { data, error, loading, reload, setData } = useApi<NotificationPreferences>('/me/notifications/preferences');
  const [busy, setBusy] = useState(false);
  if (loading) return <Loading />;
  if (!data) return <LoadError message={error ?? ''} retry={() => void reload()} />;
  async function change(key: keyof NotificationPreferences, on: boolean) {
    const before = data!;
    setBusy(true); setData({ ...before, [key]: on });
    try { setData(await saveNotificationPreferences({ ...before, [key]: on })); toast.success('Saved'); }
    catch (cause) { setData(before); toast.error(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  return <div className="space-y-4">{rows.map(row => <CheckRow key={row.key} label={row.label} hint={row.hint} checked={data[row.key]} disabled={busy} onChange={event => void change(row.key, event.target.checked)} />)}
    <p className="text-sm text-muted">Everything also shows under Notifications. Security emails are always sent.</p></div>;
}
