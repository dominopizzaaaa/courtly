import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { CourtlyLogo } from '@/components/courtly-logo';
import { COURTLY_CONTACT_EMAIL, POLICY_DOCUMENTS } from '@/lib/policies';

export const metadata: Metadata = {
  description: 'Courtly’s terms, privacy, safety, cancellation, package and membership policies.',
};

export default function LegalLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh bg-canvas">
    <a href="#legal-content" className="sr-only fixed left-3 top-3 z-50 rounded-lg bg-surface px-4 py-3 font-semibold shadow-lg focus:not-sr-only">Skip to policy content</a>
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex min-h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link href="/" aria-label="Courtly home" className="inline-flex min-h-11 items-center"><CourtlyLogo /></Link>
        <Link href="/legal" className="inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-semibold hover:bg-sunken">All policies</Link>
      </div>
    </header>
    <main id="legal-content">{children}</main>
    <footer className="border-t border-line">
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <nav aria-label="Legal documents" className="flex flex-wrap gap-x-5 gap-y-2">{POLICY_DOCUMENTS.map(document => <Link key={document.key} href={document.path} className="inline-flex min-h-11 items-center text-sm font-medium underline-offset-4 hover:underline">{document.shortTitle}</Link>)}</nav>
        <p className="mt-5 text-sm text-muted">Questions about these policies? Email <a className="font-semibold underline underline-offset-2" href={`mailto:${COURTLY_CONTACT_EMAIL}`}>{COURTLY_CONTACT_EMAIL}</a>.</p>
      </div>
    </footer>
  </div>;
}
