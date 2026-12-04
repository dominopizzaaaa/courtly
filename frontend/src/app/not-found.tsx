import type { Metadata } from 'next';
import { StatusPage, statusPrimaryAction, statusSecondaryAction } from '@/components/status-page';

export const metadata: Metadata = { title: 'Page not found', robots: { index: false, follow: false } };

export default function NotFound() {
  return <StatusPage
    eyebrow="Out of bounds"
    title="We couldn’t find that page."
    actions={<><a href="/" className={statusPrimaryAction}>Go to Courtly</a><a href="/login" className={statusSecondaryAction}>Sign in</a></>}
  >
    <p>The link may be old or mistyped. If a club sent it to you, ask them for a new one.</p>
  </StatusPage>;
}
