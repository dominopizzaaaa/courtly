'use client';

import { useCallback, useEffect, useState } from 'react';
import { LogOut } from 'lucide-react';
import { CourtlyLogo } from '@/components/courtly-logo';
import { PrivacyOperatorQueue } from '@/components/privacy/privacy-operator-queue';
import { useSave } from '@/components/setup/use-save';
import { SkipLink } from '@/components/shell/skip-link';
import { Button } from '@/components/ui/button';
import { Field, Segmented } from '@/components/ui/form';
import { Card, EmptyState, LoadError, Loading, Notice } from '@/components/ui/surface';
import { api, apiPost, errorMessage } from '@/lib/api';
import type { AdminOverview } from '@/lib/contract';
import { useApi } from '@/lib/use-api';
import { ClubReview } from './club-review';

/** GET /api/admin/session. Operators are separate from Courtly accounts. */
type AdminSession = { configured: boolean; authMode: 'named' | 'legacy' | 'disabled'; authenticated: boolean; operator: { name: string; email: string } | null; sensitiveAccess: boolean };

export function AdminConsole() {
  const [session, setSession] = useState<AdminSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setSession(await api<AdminSession>('/admin/session')); setError(null); } catch (cause) { setError(errorMessage(cause)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (!session) return <main className="p-6">{error ? <LoadError message={error} retry={() => void load()} /> : <Loading />}</main>;
  if (!session.configured) return <main className="mx-auto max-w-xl px-4 py-16"><EmptyState title="The operator console is not set up">Add the operators to the API’s settings (ADMIN_OPERATORS_JSON and ADMIN_SESSION_SECRET), then deploy it again.</EmptyState></main>;
  return session.authenticated ? <Console session={session} reload={load} /> : <SignIn named={session.authMode === 'named'} onDone={load} />;
}

function SignIn({ named, onDone }: { named: boolean; onDone: () => Promise<void> }) {
  const [value, setValue] = useState({ email: '', password: '', totpCode: '' });
  const save = useSave();
  const field = (key: keyof typeof value) => ({ value: value[key], required: true, onChange: (event: { target: { value: string } }) => setValue({ ...value, [key]: event.target.value }) });
  return <main className="mx-auto max-w-md px-4 py-12 sm:py-20"><CourtlyLogo />
    <Card className="mt-6 p-6"><h1 className="text-2xl font-semibold tracking-tight">Operator sign-in</h1><p className="mt-1 text-sm text-muted">For the people who run Courtly. Clubs and players sign in on the main site.</p>
      <form className="mt-6 space-y-4" onSubmit={event => { event.preventDefault(); void save.run(async () => {
        try { await apiPost('/admin/login', named ? { email: value.email, password: value.password, totpCode: value.totpCode } : { password: value.password }); }
        catch (cause) { setValue({ ...value, totpCode: '' }); throw cause; }
        await onDone();
      }); }}>
        {named && <Field label="Email"><input type="email" autoComplete="username" {...field('email')} /></Field>}
        <Field label="Password"><input type="password" autoComplete="current-password" {...field('password')} /></Field>
        {named && <Field label="Code from your authenticator app" hint="6 digits"><input inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} {...field('totpCode')} /></Field>}
        {save.error && <Notice tone="danger">{save.error}</Notice>}
        <Button type="submit" size="lg" className="w-full" busy={save.busy}>Sign in</Button>
      </form></Card></main>;
}

function Console({ session, reload }: { session: AdminSession; reload: () => Promise<void> }) {
  const [part, setPart] = useState<'clubs' | 'privacy'>('clubs');
  const overview = useApi<AdminOverview>('/admin/overview');
  const save = useSave();
  const figures = overview.data && [
    ['Waiting for you', overview.data.clubs.PENDING], ['Live clubs', overview.data.clubs.LIVE], ['Being set up', overview.data.clubs.DRAFT], ['Hidden', overview.data.clubs.SUSPENDED],
    ['People', overview.data.people], ['Bookings, last 7 days', overview.data.bookingsThisWeek], ['Paid orders, last 30 days', overview.data.paidOrdersThisMonth],
  ] as const;
  return <><SkipLink to="operator-content" /><header className="border-b border-line bg-surface"><div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 sm:px-6"><CourtlyLogo /><p className="ml-auto truncate text-sm text-muted">{session.operator?.name ?? 'Shared local access'}</p>
    <Button size="sm" variant="outline" className="shrink-0" busy={save.busy} onClick={() => void save.run(async () => { await apiPost('/admin/logout'); await reload(); })}><LogOut size={16} aria-hidden />Sign out</Button></div></header>
    <main id="operator-content" tabIndex={-1} className="mx-auto max-w-6xl space-y-8 px-4 py-8 outline-none sm:px-6"><h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Courtly operator</h1>
      {!session.sensitiveAccess && <Notice tone="warning" title="You can look, but not decide">This shared sign-in doesn’t say who you are. Sign in as a named operator to approve clubs or open privacy requests.</Notice>}
      {overview.error && !overview.data ? <LoadError message={overview.error} retry={overview.reload} /> : !figures ? <Loading /> : <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">{figures.map(([label, value]) => <Card key={label} className="p-4"><dt className="text-xs text-muted">{label}</dt><dd className="mt-1 text-2xl font-semibold tabular-nums">{value.toLocaleString('en-SG')}</dd></Card>)}</dl>}
      {session.sensitiveAccess && <Segmented label="Part of the console" value={part} onChange={setPart} options={[{ value: 'clubs', label: 'Clubs' }, { value: 'privacy', label: 'Privacy requests' }]} />}
      {part === 'clubs' ? <ClubReview mayDecide={session.sensitiveAccess} onChanged={() => void overview.reload()} onSignedOut={() => void reload()} /> : <PrivacyOperatorQueue />}
    </main></>;
}
