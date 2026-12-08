import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowRight, Clock, MapPin } from 'lucide-react';
import { CoachPhoto } from '@/components/booking/coaching-chooser';
import { AskToCoach } from '@/components/club/ask-to-coach';
import { canContact, ContactButtons } from '@/components/club/contact-buttons';
import { FloorPreview } from '@/components/club/floor-preview';
import { ClassRates, TableRates } from '@/components/club/rates';
import { Button } from '@/components/ui/button';
import { clubOffers, clubStructuredData, directionsUrl, openingLines, scriptJson } from '@/lib/club-page';
import { loadClubSite } from '@/lib/club-site';
import { siteOrigin } from '@/lib/site';

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> { return { alternates: { canonical: `/c/${(await params).slug}` } }; }

export default async function ClubHome({ params }: Props) {
  const club = await loadClubSite((await params).slug);
  const base = `/c/${club.slug}`;
  const offers = clubOffers(club);
  const firstFloor = club.outlets.flatMap(outlet => outlet.floors).find(floor => floor.tables.length);
  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: scriptJson(clubStructuredData(club, siteOrigin())) }} />
    {/* Compact on purpose (players asked for less scrolling): a short hero, then what it
        costs beside where it is and how to reach the club on wide screens. */}
    <section className="grid items-center gap-6 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] md:gap-10">
      <div>
        <h1 className="text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">{club.tagline || club.name}</h1>
        {club.description && <p className="mt-3 max-w-prose whitespace-pre-line leading-relaxed text-muted sm:text-lg">{club.description}</p>}
        <div className="mt-5 flex flex-wrap gap-2.5">
          {offers.tables && <Button asChild size="lg"><Link href={`${base}/tables`}>Book a table</Link></Button>}
          {offers.classes && <Button asChild size="lg" variant={offers.tables ? 'outline' : 'default'}><Link href={`${base}/classes`}>See classes</Link></Button>}
          {offers.coaching && <Button asChild size="lg" variant="outline"><Link href={`${base}/coaching`}>1-1 coaching</Link></Button>}
          {club.status === 'LIVE' && !!club.coachingHourOffers?.length && <Button asChild size="lg" variant="outline"><Link href={`${base}/coaching#prepaid-hours`}>Prepaid 1-1 hours</Link></Button>}
        </div>
      </div>
      {club.coverUrl ? <img src={club.coverUrl} alt="" fetchPriority="high" className="aspect-[16/9] max-h-80 w-full rounded-3xl object-cover" /> : firstFloor && <FloorPreview floor={firstFloor} tiers={club.tiers} className="max-h-80 rounded-3xl" />}
    </section>

    <div className="mt-10 grid gap-10 sm:mt-12 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-12">
      <div className="grid content-start gap-10">
        {offers.tables && <Part title="Tables" link={{ href: `${base}/pricing`, label: club.passPlans.length ? 'All prices and memberships' : 'All prices' }}><TableRates club={club} /></Part>}
        {offers.classes && <Part title="Classes" link={{ href: `${base}/classes`, label: 'See dates' }}><ClassRates club={club} /></Part>}

        {club.coaches.length > 0 && <Part title={club.coaches.length === 1 ? 'Your coach' : 'Coaches'} link={offers.coaching ? { href: `${base}/coaching`, label: 'Book a 1-1' } : undefined}>
          <ul className="grid gap-x-8 gap-y-5 sm:grid-cols-2">{club.coaches.map(coach => <li key={coach.memberId} className="flex gap-4">
            <CoachPhoto coach={coach} className="h-14 w-14 text-lg" /><div className="min-w-0"><h3 className="font-semibold wrap-anywhere">{coach.name}</h3>{coach.title && <p className="text-sm text-muted">{coach.title}</p>}{coach.bio && <p className="mt-1 line-clamp-4 whitespace-pre-line text-sm leading-relaxed">{coach.bio}</p>}</div>
          </li>)}</ul>
        </Part>}

        {club.gallery.length > 0 && <Part title="Photos"><ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">{club.gallery.slice(0, 8).map((photo, index) => <li key={photo.url} className={index === 0 ? 'col-span-2 row-span-2' : undefined}>
          <img src={photo.url} alt={photo.alt} loading="lazy" className="aspect-square h-full w-full rounded-2xl object-cover" /></li>)}</ul></Part>}
      </div>

      <aside aria-label="Visiting the club" className="grid content-start gap-10 lg:sticky lg:top-6 lg:self-start">
        {club.outlets.length > 0 && <Part title={club.outlets.length > 1 ? 'Where to play' : 'Find us'}><ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">{club.outlets.map(outlet =>
          <li key={outlet.id} className="grid gap-3 rounded-2xl border border-line bg-surface p-5">
            <div><h3 className="font-semibold">{outlet.name}</h3>{outlet.address && <p className="mt-1 flex gap-2 text-sm"><MapPin size={16} aria-hidden className="mt-0.5 shrink-0 text-muted" />{outlet.address}</p>}{outlet.directions && <p className="mt-1.5 whitespace-pre-line text-sm text-muted">{outlet.directions}</p>}</div>
            {outlet.openingHours.length > 0 && <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-sm">{openingLines(outlet.openingHours).map((line, index) => <div key={line.days} className="contents"><dt className="flex gap-2 font-medium"><Clock size={16} aria-hidden className={index ? 'invisible' : 'mt-0.5 text-muted'} />{line.days}</dt><dd>{line.text}</dd></div>)}</dl>}
            <Button asChild variant="outline" size="sm" className="justify-self-start"><a href={directionsUrl(outlet)} target="_blank" rel="noopener noreferrer">Get directions</a></Button>
          </li>)}</ul></Part>}

        {canContact(club) && <Part id="ask-the-club" title="Ask the club"><ContactButtons club={club} first="default" /></Part>}
        <AskToCoach slug={club.slug} clubName={club.name} />
      </aside>
    </div>
  </>;
}

const Part = ({ id, title, link, children }: { id?: string; title: string; link?: { href: string; label: string }; children: ReactNode }) => <section id={id} className="scroll-mt-20">
  <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-6"><h2 className="text-xl font-semibold tracking-tight sm:text-2xl">{title}</h2>
    {link && <Link href={link.href} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold underline-offset-4 hover:underline sm:text-base">{link.label}<ArrowRight size={17} aria-hidden /></Link>}</div>{children}
</section>;
