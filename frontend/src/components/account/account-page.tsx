'use client';

import Link from 'next/link';
import { useState, type FormEvent, type ReactNode } from 'react';
import { ChevronRight, LogOut } from 'lucide-react';
import { toast } from 'sonner';
import { NotificationSettings } from './notification-settings';
import { CalendarConnectionCard } from '@/components/calendar-connection-card';
import { EmailVerificationNotice } from '@/components/email-verification-notice';
import { PrivacyRequestsPanel } from '@/components/privacy/privacy-requests-panel';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { Card, Notice } from '@/components/ui/surface';
import { updateMe } from '@/lib/account-api';
import { errorMessage } from '@/lib/api';
import type { Me } from '@/lib/contract';
import { usesClubTools, useSession } from '@/lib/session';

const Section = ({ title, children }: { title: string; children: ReactNode }) => <Card className="sm:p-6"><h2 className="mb-4 text-lg font-semibold tracking-tight">{title}</h2>{children}</Card>;
const RowLink = ({ href, title, detail }: { href: string; title: string; detail: string }) =>
  <Link href={href} className="flex min-h-14 items-center gap-4 rounded-2xl border border-line bg-surface px-5 py-4 transition-colors hover:border-brand sm:px-6"><span className="min-w-0 flex-1"><span className="block font-semibold">{title}</span><span className="block text-sm text-muted">{detail}</span></span><ChevronRight size={20} aria-hidden className="shrink-0 text-muted" /></Link>;

export function AccountPage() {
  const { me, signOut } = useSession();
  const [leaving, setLeaving] = useState(false);
  if (!me) return null;
  async function leave() {
    setLeaving(true);
    try { await signOut(); } catch (cause) { toast.error(errorMessage(cause)); setLeaving(false); }
  }
  return <div className="space-y-4">
    {!me.user.emailVerified && <EmailVerificationNotice email={me.user.email} />}
    {me.clubs.some(club => club.isCoach) && <RowLink href="/coaching" title="Coaching" detail="Requests to answer, your sessions, pay and coach card" />}
    <Section title="Your details"><Details key={me.user.id} me={me} /></Section>
    <RowLink href="/account/security" title="Security" detail="Email address, password, two-step sign-in and devices" />
    <Section title="Emails"><NotificationSettings /></Section>
    <CalendarConnectionCard />
    <PrivacyRequestsPanel emailVerified={me.user.emailVerified} />
    {me.clubs.filter(usesClubTools).map(club => <RowLink key={club.slug} href={`/manage/${club.slug}`} title={club.name} detail={club.isOwner ? 'You own this club' : 'You work here'} />)}
    {!me.clubs.some(club => club.isCoach) && <Card className="sm:p-6"><h2 className="font-semibold">Coach at a club?</h2>
      <p className="mt-1 text-sm text-muted">Your coaching uses this same account. Open the club’s page and press Ask to coach here, or ask the club to invite <span className="break-all font-medium text-ink">{me.user.email}</span>. Once you’re a coach there, Coaching appears here and in the menu, with your requests, sessions, pay and coach card.</p></Card>}
    <RowLink href="/for-clubs/signup" title={me.clubs.some(club => club.isOwner) ? 'Create another club' : 'Run a club? Create it'} detail="Take bookings for your tables, classes and coaches" />
    <Button variant="outline" size="lg" className="w-full" busy={leaving} onClick={() => void leave()}><LogOut size={18} aria-hidden />Sign out</Button>
  </div>;
}

function Details({ me }: { me: Me }) {
  const { setMe } = useSession();
  const [name, setName] = useState(me.user.name);
  const [phone, setPhone] = useState(me.user.phone);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = name.trim() !== me.user.name || phone.trim() !== me.user.phone;
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(null);
    try { setMe(await updateMe({ name: name.trim(), phone: phone.trim() })); toast.success('Saved'); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  return <form onSubmit={event => void save(event)} className="space-y-4">
    <div className="grid gap-4 sm:grid-cols-2"><Field label="Name"><input autoComplete="name" required minLength={2} maxLength={120} value={name} onChange={event => setName(event.target.value)} /></Field>
      <Field label="Phone"><input type="tel" autoComplete="tel" required minLength={6} maxLength={40} value={phone} onChange={event => setPhone(event.target.value)} /></Field></div>
    <p className="text-sm text-muted">You sign in with <span className="break-all font-semibold text-ink">{me.user.email}</span>. Change it under Security.</p>
    {error && <Notice tone="danger">{error}</Notice>}
    <Button type="submit" busy={busy} disabled={!changed}>Save</Button>
  </form>;
}
