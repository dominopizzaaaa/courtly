'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { EmailVerificationNotice } from '@/components/email-verification-notice';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { Card, Notice, PageHeader } from '@/components/ui/surface';
import { apiPost } from '@/lib/api';
import type { OutletInput } from '@/lib/contract';
import { setClubWaitsForEmail } from '@/lib/email-verification';
import { useSession } from '@/lib/session';
import { useSave } from './use-save';

/** Two answers, then straight to the checklist. Everything else can wait. */
export function CreateClub() {
  const router = useRouter();
  const { me, refresh } = useSession();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  // Kept so that trying again after a lost connection does not make two clubs.
  const [slug, setSlug] = useState<string | null>(null);
  const save = useSave();
  const { setError } = save;
  const confirmed = me?.user.emailVerified;
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (confirmed === undefined) return;
    setClubWaitsForEmail(!confirmed);
    if (!confirmed) setWaited(true); else setError(null);
  }, [confirmed, setError]);
  const store = () => save.run(async () => {
    const club = slug ?? (await apiPost<{ slug: string }>('/clubs', { name })).slug;
    setSlug(club);
    await apiPost(`/clubs/${club}/manage/outlets`, { name: 'Main outlet', address, directions: '', mapsUrl: '', openingHours: [] } satisfies OutletInput);
    setClubWaitsForEmail(false);
    await refresh();
    router.push(`/manage/${club}/settings`);
  });
  return <main className="mx-auto max-w-xl px-4 py-8 sm:px-6 sm:py-12"><PageHeader title="Create your club" description="Start with a name and an address. Next you add your tables, prices and photos, and Courtly checks the club before players can see it." />
    {me && !confirmed && <div className="mb-5"><EmailVerificationNotice email={me.user.email} forClub /></div>}
    <div role="status">{waited && confirmed && <Notice tone="success" title="Your email is confirmed" className="mb-5">You can create your club now.</Notice>}</div>
    <Card><form className="space-y-5" onSubmit={event => { event.preventDefault(); void store(); }}>
      <Field label="Club name"><input value={name} onChange={event => setName(event.target.value)} maxLength={80} required disabled={slug !== null} autoComplete="organization" /></Field>
      <Field label="Where do people play?" hint="You can add more addresses later"><input value={address} onChange={event => setAddress(event.target.value)} maxLength={300} required autoComplete="street-address" placeholder="1 Sample Road, Singapore 150001" /></Field>
      {save.error && <Notice tone="danger">{slug ? `Your club was created, but its address was not saved. ${save.error}` : save.error}</Notice>}
      <Button type="submit" size="lg" className="w-full" busy={save.busy}>{slug ? 'Try again' : 'Create club'}</Button>
    </form></Card>
    <p className="mt-4 text-sm text-muted">Already work at a club? Ask its owner to invite you instead.</p></main>;
}
