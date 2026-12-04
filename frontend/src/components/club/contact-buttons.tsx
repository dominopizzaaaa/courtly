import { Globe, Mail, MessageCircle, Phone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { safeWebsite, whatsappUrl } from '@/lib/club-page';
import type { ClubSite } from '@/lib/contract';

type Contact = Pick<ClubSite, 'whatsapp' | 'publicPhone' | 'publicEmail' | 'websiteUrl'>;
export const canContact = (club: Contact) => Boolean(whatsappUrl(club.whatsapp) || club.publicPhone || club.publicEmail || safeWebsite(club.websiteUrl));

/** Every way to reach a club. The first one stands out on the club's own page. */
export function ContactButtons({ club, size = 'default', first = 'outline' }: { club: Contact; size?: 'default' | 'lg'; first?: 'default' | 'outline' }) {
  const whatsapp = whatsappUrl(club.whatsapp);
  const website = safeWebsite(club.websiteUrl);
  return <div className="flex flex-wrap gap-2.5">
    {whatsapp && <Button asChild size={size} variant={first}><a href={whatsapp} target="_blank" rel="noopener noreferrer"><MessageCircle size={18} aria-hidden />WhatsApp</a></Button>}
    {club.publicPhone && <Button asChild size={size} variant="outline"><a href={`tel:${club.publicPhone.replace(/[^+\d]/gu, '')}`}><Phone size={18} aria-hidden />{club.publicPhone}</a></Button>}
    {club.publicEmail && <Button asChild size={size} variant="outline"><a href={`mailto:${club.publicEmail}`}><Mail size={18} aria-hidden /><span className="break-all">{club.publicEmail}</span></a></Button>}
    {website && <Button asChild size={size} variant="outline"><a href={website} target="_blank" rel="noopener noreferrer"><Globe size={18} aria-hidden />Website</a></Button>}
  </div>;
}
