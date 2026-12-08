'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useRef, useState } from 'react';
import { Field } from '@/components/ui/form';
import { apiPost, errorCode, errorMessage } from '@/lib/api';
import { forgetClubDraft } from '@/lib/club-auth';
import type { OutletInput } from '@/lib/contract';
import { setClubWaitsForEmail } from '@/lib/email-verification';
import { useSession } from '@/lib/session';

export type NewClub = { name: string; address: string };

/**
 * Two answers, then straight to the checklist: the club, then its first outlet.
 * The slug is kept so that trying again after a lost connection does not make
 * two clubs; `onSlug` lets the caller keep it beyond this page too.
 */
export function useCreateClub(startSlug: string | null = null, onSlug?: (slug: string, club: NewClub) => void) {
  const router = useRouter();
  const { refresh } = useSession();
  const [slug, setSlug] = useState(startSlug);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; code: string | undefined } | null>(null);
  const running = useRef(false);
  /** Answers null once the club is made, or the API's code for what stopped it. */
  const create = useCallback(async ({ name, address }: NewClub): Promise<string | undefined | null> => {
    if (running.current) return null;
    running.current = true; setBusy(true); setFailure(null);
    try {
      let club = slug;
      if (!club) { club = (await apiPost<{ slug: string }>('/clubs', { name: name.trim() })).slug; setSlug(club); onSlug?.(club, { name, address }); }
      await apiPost(`/clubs/${club}/manage/outlets`, { name: 'Main outlet', address: address.trim(), directions: '', mapsUrl: '', openingHours: [] } satisfies OutletInput);
      setClubWaitsForEmail(false); forgetClubDraft();
      await refresh();
      router.push(`/manage/${club}/settings`);
      return null;
    } catch (cause) {
      setFailure({ message: errorMessage(cause), code: errorCode(cause) });
      running.current = false; setBusy(false);
      return errorCode(cause);
    }
  }, [slug, onSlug, refresh, router]);
  const clearFailure = useCallback(() => setFailure(null), []);
  /** What went wrong, also when the club exists but its address does not yet. */
  const error = failure && (slug ? `Your club was created, but its address was not saved. ${failure.message}` : failure.message);
  return { slug, busy, error, create, clearFailure };
}

/** The club's name and where people play. The name is fixed once the club exists. */
export function ClubFields({ value, onChange, created }: { value: NewClub; onChange: (value: NewClub) => void; created: boolean }) {
  return <>
    <Field label="Club name" hint={created ? 'Your club already has this name. You can change it in setup.' : undefined}>
      <input name="clubName" value={value.name} onChange={event => onChange({ ...value, name: event.target.value })} maxLength={80} required disabled={created} autoComplete="organization" />
    </Field>
    <Field label="Where do people play?" hint="The address players come to. You can add more places later.">
      <input name="clubAddress" value={value.address} onChange={event => onChange({ ...value, address: event.target.value })} maxLength={300} required autoComplete="street-address" placeholder="1 Sample Road, Singapore 150001" />
    </Field>
  </>;
}
