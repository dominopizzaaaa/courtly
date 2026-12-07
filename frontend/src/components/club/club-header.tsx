'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { MessageCircle } from 'lucide-react';
import { cn, initials } from '@/lib/utils';

/** The club's own banner and menu, on every one of its pages. */
export function ClubHeader({ club, links, whatsapp }: {
  club: { slug: string; name: string; tagline: string; logoUrl: string | null };
  links: Array<{ path: string; short: string; label: string }>; whatsapp: string | null;
}) {
  const pathname = usePathname();
  const base = `/c/${club.slug}`;
  return <section aria-label={club.name} className="relative overflow-hidden bg-brand text-brand-ink">
    <TableLines />
    <div className="relative mx-auto max-w-6xl px-4 pt-5 sm:px-6 sm:pt-7">
      <div className="flex items-center gap-4">
        <Link href={base} aria-label={`${club.name}, home`} className="flex min-w-0 flex-1 items-center gap-3.5">
          {club.logoUrl ? <img src={club.logoUrl} alt="" className="h-13 w-13 shrink-0 rounded-xl bg-white object-cover" /> : <span aria-hidden className="grid h-13 w-13 shrink-0 place-items-center rounded-xl bg-brand-ink text-lg font-bold text-brand">{initials(club.name)}</span>}
          <span className="min-w-0"><span className="block text-balance text-lg font-semibold leading-tight tracking-tight sm:text-xl">{club.name}</span>{club.tagline && <span className="mt-0.5 hidden truncate text-sm sm:block">{club.tagline}</span>}</span>
        </Link>
        {whatsapp && <a href={whatsapp} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-current px-2.5 text-sm font-semibold sm:px-4"><MessageCircle size={18} aria-hidden /><span className="max-sm:sr-only">WhatsApp</span></a>}
      </div>
      <nav aria-label={club.name} className="mt-4 sm:mt-6"><ul className="-mx-2 flex flex-wrap justify-between sm:justify-start sm:gap-2">{links.map(link => {
        const href = base + link.path;
        const active = link.path ? pathname.startsWith(href) : pathname === base;
        return <li key={link.path}><Link href={href} aria-current={active ? 'page' : undefined}
          className={cn('flex min-h-12 min-w-11 items-center justify-center border-b-4 px-2 text-[.9375rem] font-semibold outline-offset-[-4px] focus-visible:outline-current sm:px-3', active ? 'border-current' : 'border-transparent hover:border-current/40')}>
          <span className="sm:hidden">{link.short}</span><span className="hidden sm:inline">{link.label}</span></Link></li>;
      })}</ul></nav>
    </div>
  </section>;
}

/** The white lines and net of a table, seen from above, behind the club's name. */
const TableLines = () => <svg aria-hidden viewBox="0 0 548 305" className="pointer-events-none absolute -right-16 -top-20 h-[26rem] rotate-12 opacity-15 sm:right-0" fill="none" stroke="currentColor">
  <rect x="3" y="3" width="542" height="299" rx="6" strokeWidth="6" /><path d="M3 152.5H545" strokeWidth="2.5" /><path d="M274-14V319" strokeWidth="5" strokeDasharray="4 3" />
</svg>;
