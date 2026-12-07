import Link from 'next/link';
import { COURTLY_CONTACT_EMAIL, POLICY_PATHS } from '@/lib/policies';

const links = [
  { href: '/clubs', label: 'Find a club' }, { href: '/create-club', label: 'Create a club' }, { href: POLICY_PATHS.terms, label: 'Terms' },
  { href: POLICY_PATHS.privacy, label: 'Privacy' }, { href: '/legal', label: 'All policies' }, { href: '/security', label: 'Report a security issue' },
];
export const SiteFooter = () => <footer className="mt-16 border-t border-line">
  <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 text-sm text-muted sm:px-6 md:flex-row md:items-center md:justify-between">
    <nav aria-label="More"><ul className="flex flex-wrap gap-x-5">{links.map(link => <li key={link.href}><Link href={link.href} className="inline-flex min-h-11 items-center underline-offset-4 hover:text-ink hover:underline">{link.label}</Link></li>)}</ul></nav>
    <p>Courtly, by RallyOne Pte. Ltd. <a href={`mailto:${COURTLY_CONTACT_EMAIL}`} className="inline-flex min-h-11 items-center underline underline-offset-4">Email us</a></p>
  </div>
</footer>;
