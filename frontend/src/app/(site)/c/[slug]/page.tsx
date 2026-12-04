import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowRight, Clock, Globe, Mail, MapPin, MessageCircle, Phone } from 'lucide-react';
import { CoachPhoto } from '@/components/booking/coaching-chooser';
import { FloorPreview } from '@/components/club/floor-preview';
import { ClassRates, TableRates } from '@/components/club/rates';
import { Button } from '@/components/ui/button';
import { clubOffers, clubStructuredData, directionsUrl, openingLines, safeWebsite, scriptJson, whatsappUrl } from '@/lib/club-page';
import { loadClubSite } from '@/lib/club-site';
import { siteOrigin } from '@/lib/site';

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> { return { alternates: { canonical: `/c/${(await params).slug}` } }; }

export default async function ClubHome({ params }: Props) {
  const club = await loadClubSite((await params).slug);
  const base = `/c/${club.slug}`;
  const offers = clubOffers(club);
  const firstFloor = club.outlets.flatMap(outlet => outlet.floors).find(floor => floor.tables.length);
  const whatsapp = whatsappUrl(club.whatsapp);
  const website = safeWebsite(club.websiteUrl);
  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: scriptJson(clubStructuredData(club, siteOrigin())) }} />
    <section className="grid items-center gap-8 md:grid-cols-2 md:gap-12">
      <div>
        <h1 className="text-3xl font-semibold leading-tight tracking-tight sm:text-5xl">{club.tagline || club.name}</h1>
        {club.description && <p className="mt-4 max-w-prose whitespace-pre-line text-lg leading-relaxed text-muted">{club.description}</p>}
        <div className="mt-7 flex flex-wrap gap-2.5">
          {offers.tables && <Button asChild size="lg"><Link href={`${base}/tables`}>Book a table</Link></Button>}
          {offers.classes && <Button asChild size="lg" variant={offers.tables ? 'outline' : 'default'}><Link href={`${base}/classes`}>See classes</Link></Button>}
          {offers.coaching && <Button asChild size="lg" variant="outline"><Link href={`${base}/coaching`}>1-1 coaching</Link></Button>}
        </div>
      </div>
      {club.coverUrl ? <img src={club.coverUrl} alt="" fetchPriority="high" className="aspect-[4/3] w-full rounded-3xl object-cover" /> : firstFloor && <FloorPreview floor={firstFloor} tiers={club.tiers} className="rounded-3xl" />}
    </section>

    {offers.tables && <Part title="Tables" link={{ href: `${base}/pricing`, label: club.passPlans.length ? 'All prices and memberships' : 'All prices' }}><TableRates club={club} /></Part>}
    {offers.classes && <Part title="Classes" link={{ href: `${base}/classes`, label: 'See dates' }}><ClassRates club={club} /></Part>}

    {club.coaches.length > 0 && <Part title={club.coaches.length === 1 ? 'Your coach' : 'Coaches'} link={offers.coaching ? { href: `${base}/coaching`, label: 'Book a 1-1' } : undefined}>
      <ul className="grid gap-x-10 gap-y-7 sm:grid-cols-2">{club.coaches.map(coach => <li key={coach.memberId} className="flex gap-4">
        <CoachPhoto coach={coach} className="h-18 w-18 text-xl" /><div className="min-w-0"><h3 className="text-lg font-semibold">{coach.name}</h3>{coach.title && <p className="text-muted">{coach.title}</p>}{coach.bio && <p className="mt-1.5 whitespace-pre-line leading-relaxed">{coach.bio}</p>}</div>
      </li>)}</ul>
    </Part>}

    {club.gallery.length > 0 && <Part title="Photos"><ul className="grid grid-cols-2 gap-3 md:grid-cols-3">{club.gallery.map((photo, index) => <li key={photo.url} className={index === 0 ? 'col-span-2 row-span-2 md:col-span-2' : undefined}>
      <img src={photo.url} alt={photo.alt} loading="lazy" className="h-full max-h-[32rem] w-full rounded-2xl object-cover" /></li>)}</ul></Part>}

    {club.outlets.length > 0 && <Part title={club.outlets.length > 1 ? 'Where to play' : 'Find us'}><ul className={club.outlets.length > 1 ? 'grid gap-4 md:grid-cols-2' : undefined}>{club.outlets.map(outlet =>
      <li key={outlet.id} className="grid gap-5 rounded-2xl border border-line bg-surface p-5 sm:p-6">
        <div><h3 className="text-lg font-semibold">{outlet.name}</h3>{outlet.address && <p className="mt-1 flex gap-2.5"><MapPin size={18} aria-hidden className="mt-1 shrink-0 text-muted" />{outlet.address}</p>}{outlet.directions && <p className="mt-2 whitespace-pre-line text-muted">{outlet.directions}</p>}</div>
        {outlet.openingHours.length > 0 && <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1">{openingLines(outlet.openingHours).map((line, index) => <div key={line.days} className="contents"><dt className="flex gap-2.5 font-medium"><Clock size={18} aria-hidden className={index ? 'invisible' : 'mt-1 text-muted'} />{line.days}</dt><dd>{line.text}</dd></div>)}</dl>}
        <Button asChild variant="outline" className="justify-self-start"><a href={directionsUrl(outlet)} target="_blank" rel="noopener noreferrer">Get directions</a></Button>
      </li>)}</ul></Part>}

    {(whatsapp || club.publicPhone || club.publicEmail || website) && <Part id="ask-the-club" title="Ask the club">
      <div className="flex flex-wrap gap-2.5">
        {whatsapp && <Button asChild size="lg"><a href={whatsapp} target="_blank" rel="noopener noreferrer"><MessageCircle size={18} aria-hidden />WhatsApp</a></Button>}
        {club.publicPhone && <Button asChild size="lg" variant="outline"><a href={`tel:${club.publicPhone.replace(/[^+\d]/gu, '')}`}><Phone size={18} aria-hidden />{club.publicPhone}</a></Button>}
        {club.publicEmail && <Button asChild size="lg" variant="outline"><a href={`mailto:${club.publicEmail}`}><Mail size={18} aria-hidden /><span className="break-all">{club.publicEmail}</span></a></Button>}
        {website && <Button asChild size="lg" variant="outline"><a href={website} target="_blank" rel="noopener noreferrer"><Globe size={18} aria-hidden />Website</a></Button>}
      </div></Part>}
  </>;
}

const Part = ({ id, title, link, children }: { id?: string; title: string; link?: { href: string; label: string }; children: ReactNode }) => <section id={id} className="mt-14 scroll-mt-20 sm:mt-20">
  <div className="mb-5 flex flex-wrap items-baseline justify-between gap-x-6"><h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
    {link && <Link href={link.href} className="inline-flex min-h-11 items-center gap-1.5 font-semibold underline-offset-4 hover:underline">{link.label}<ArrowRight size={17} aria-hidden /></Link>}</div>{children}
</section>;
