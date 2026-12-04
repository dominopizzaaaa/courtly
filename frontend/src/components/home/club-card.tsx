import Link from 'next/link';
import { brandStyle } from '@/lib/brand';
import type { ClubCard as Club } from '@/lib/contract';
import { initials, money } from '@/lib/utils';

export function ClubCard({ club }: { club: Club }) {
  return <Link href={`/c/${club.slug}`} style={brandStyle(club.brandColor)} className="group flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-surface transition-colors hover:border-brand">
    <span className="relative block aspect-[2/1] overflow-hidden bg-brand text-brand-ink">{club.coverUrl ? <img src={club.coverUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
      : <svg aria-hidden viewBox="0 0 400 200" className="h-full w-full opacity-25" fill="none" stroke="currentColor"><g transform="rotate(-14 200 100)"><rect x="60" y="22" width="280" height="156" rx="4" strokeWidth="4" /><path d="M60 100H340" strokeWidth="2" /><path d="M200 12V188" strokeWidth="4" strokeDasharray="4 3" /></g></svg>}</span>
    <span className="flex flex-1 items-start gap-3.5 p-4">
      {club.logoUrl ? <img src={club.logoUrl} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded-xl border border-line object-cover" /> : <span aria-hidden className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-brand font-bold text-brand-ink">{initials(club.name)}</span>}
      <span className="min-w-0 flex-1"><span className="block text-lg font-semibold leading-tight tracking-tight">{club.name}</span>{club.tagline && <span className="mt-0.5 block text-sm">{club.tagline}</span>}
        <span className="mt-1.5 block text-sm text-muted">{[club.outlets.map(outlet => outlet.name).join(', '), club.fromHourlyPrice !== null && `tables from ${money(club.fromHourlyPrice)} an hour`].filter(Boolean).join(' · ')}</span></span>
    </span>
  </Link>;
}
export const ClubGrid = ({ clubs }: { clubs: Club[] }) => <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{clubs.map(club => <li key={club.slug}><ClubCard club={club} /></li>)}</ul>;
