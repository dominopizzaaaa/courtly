'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useDeferredValue, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { FormDialog } from '@/components/money/form-dialog';
import { ShowMore } from '@/components/money/wallet-page';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { Badge, Card, EmptyState, LoadError, Loading, PageHeader } from '@/components/ui/surface';
import { apiPost, query } from '@/lib/api';
import type { ClubPlayer, PlayerDetail } from '@/lib/contract';
import { longDate } from '@/lib/money-text';
import { usePages } from '@/lib/use-pages';
import { credits } from '@/lib/utils';
import { useAddressValue } from './use-address-value';

export function PlayersPage() {
  const { slug } = useClubRole();
  const router = useRouter();
  // Kept in the address, so Back from a player finds the same list.
  const [typed, setTyped] = useAddressValue('search', '');
  const search = useDeferredValue(typed.trim());
  const players = usePages<ClubPlayer>(`/clubs/${slug}/manage/players${query({ search })}`);
  const [adding, setAdding] = useState(false);
  const [email, setEmail] = useState('');
  return <>
    <PageHeader title="Players" description="Everyone who has booked or bought something here, and anyone you add." actions={<Button onClick={() => { setEmail(''); setAdding(true); }}><UserPlus size={18} aria-hidden />Add a player</Button>} />
    <Field label="Search by name, email or phone" className="mb-5 max-w-md"><input type="search" enterKeyHint="search" value={typed} onChange={event => setTyped(event.target.value)} autoComplete="off" /></Field>
    {players.error && !players.items ? <LoadError message={players.error} retry={players.reload} /> : !players.items ? <Loading />
      : !players.items.length ? <EmptyState title={search ? `No player matches “${search}”` : 'No players yet'}>{search ? 'Check the spelling, or add them by email if they have never booked here.' : 'Players appear here after their first booking. You can also add someone by email.'}</EmptyState>
        : <Card className="py-1"><ul className="divide-y divide-line">{players.items.map(player => <li key={player.userId}>
          <Link href={`/manage/${slug}/players/${player.userId}`} className="grid gap-x-4 gap-y-1 py-3.5 hover:bg-sunken sm:grid-cols-[1.4fr_1fr_auto] sm:items-center">
            <span className="min-w-0"><span className="block font-semibold">{player.name}</span><span className="block truncate text-sm text-muted">{player.email}</span></span>
            <span className="text-sm text-muted">{player.lastBookingAt ? `Last here ${longDate(player.lastBookingAt)}` : 'Hasn’t played yet'}</span>
            <span className="flex flex-wrap items-center gap-2 sm:justify-end">{player.activePass && <Badge tone="brand">{player.activePass}</Badge>}<span className="font-semibold">{credits(player.balance)}</span></span>
          </Link></li>)}</ul></Card>}
    {players.items && <ShowMore list={players} />}
    <FormDialog open={adding} onClose={() => setAdding(false)} title="Add a player" submitLabel="Add player" disabled={!email.trim()}
      description="They need a Courtly account with a confirmed email. Type exactly the address they use."
      onSubmit={async () => { const added = await apiPost<PlayerDetail>(`/clubs/${slug}/manage/players`, { email: email.trim() }); router.push(`/manage/${slug}/players/${added.userId}`); }}>
      <Field label="Email"><input type="email" required autoComplete="off" value={email} onChange={event => setEmail(event.target.value)} /></Field>
    </FormDialog>
  </>;
}
