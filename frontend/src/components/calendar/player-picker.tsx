'use client';

import { useEffect, useId, useState } from 'react';
import { Check, X } from 'lucide-react';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import type { PlayerMatch } from '@/lib/contract';
import { query } from '@/lib/api';
import { may } from '@/lib/session';
import { useApi } from '@/lib/use-api';

/** Find one of the club's players by name (the desk may also type an email or
 * phone number) and keep the choice on screen. */
export function PlayerPicker({ slug, value, onChange }: { slug: string; value: PlayerMatch | null; onChange: (player: PlayerMatch | null) => void }) {
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const listId = useId();
  const mayAdd = may(useClubRole(), 'PLAYERS');
  useEffect(() => { const timer = setTimeout(() => setSearch(text.trim()), 250); return () => clearTimeout(timer); }, [text]);
  const { data, error, loading } = useApi<PlayerMatch[]>(search.length >= 2 ? `/clubs/${slug}/manage/player-search${query({ q: search })}` : null);
  if (value) return <div>
    <p className="text-sm font-semibold">Player</p>
    <div className="mt-1.5 flex min-h-11 items-center gap-2 rounded-xl border border-brand bg-brand-soft py-1 pl-3 pr-1"><Check size={18} aria-hidden /><span className="min-w-0 flex-1 leading-tight"><span className="block truncate font-medium">{value.name}</span>{/* Tells two people with one name apart. */}{value.hint && <span className="block text-sm text-muted">phone {value.hint}</span>}</span>
      <Button variant="ghost" size="sm" onClick={() => { setText(''); onChange(null); }}><X size={16} aria-hidden />Change</Button></div>
  </div>;
  return <div>
    <Field label="Player" hint="Type at least two letters of their name."><input type="search" autoComplete="off" value={text} aria-controls={listId} onChange={event => setText(event.target.value)} placeholder="Search your players" /></Field>
    <div id={listId} aria-live="polite" className="mt-2">
      {error ? <p className="text-sm text-danger">{error}</p>
        : loading ? <p className="text-sm text-muted">Searching…</p>
          : data && search.length >= 2 && (data.length ? <ul className="max-h-60 divide-y divide-line overflow-y-auto rounded-xl border border-line">
            {data.map(player => <li key={player.userId}><button type="button" onClick={() => onChange(player)} className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left hover:bg-sunken">
              <span className="min-w-0 flex-1 truncate font-medium">{player.name}</span>{player.hint && <span className="text-sm text-muted">phone {player.hint}</span>}</button></li>)}
          </ul> : <p className="text-sm text-muted">No player found. {mayAdd ? 'If they have a Courtly account, add them under Players first.' : 'Someone new can sign up and book once on your club page.'} Or the booking desk can book them as a walk-in.</p>)}
    </div>
  </div>;
}
