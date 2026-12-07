import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { POLICY_DOCUMENTS, POLICY_EFFECTIVE_DATE, POLICY_EFFECTIVE_DATE_LABEL, POLICY_VERSION } from '@/lib/policies';
import { loadLegalPublicationStatus } from '@/lib/legal-publication';

export const metadata: Metadata = {
  title: 'Policies',
  description: 'Read the policies that apply when you use Courtly or book with a club through Courtly.',
};

const descriptions = {
  privacy: 'What Courtly knows about you, who sees it and the choices you have. Includes a short version for under-18s.',
  terms: 'The agreement for using Courtly, and what clubs are responsible for.',
  acceptableUse: 'How to behave, keeping children safe, and how to report a concern.',
  cancellationRefunds: 'What you get back when you, the club or the coach cancels or moves a booking.',
  packageTerms: 'How credits, credit top-ups and memberships work, and when they end.',
} satisfies Record<(typeof POLICY_DOCUMENTS)[number]['key'], string>;

export default async function LegalIndexPage() {
  const status = await loadLegalPublicationStatus();
  const date = <time dateTime={POLICY_EFFECTIVE_DATE}>{POLICY_EFFECTIVE_DATE_LABEL}</time>;
  return <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
    <header className="max-w-3xl">
      <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">Our policies</h1>
      <p className="mt-4 text-lg leading-relaxed text-muted">Courtly provides the booking platform. Clubs sell and deliver their own tables, classes, coaching, credit top-ups and memberships. These documents say how that works and who is responsible for what.</p>
      <p className="mt-3 text-sm text-muted">{status === 'approved' ? <>Current approved set: version {POLICY_VERSION}, effective {date}.</> : status === 'unknown' ? <>Version {POLICY_VERSION}, dated {date}. We couldn’t check whether this set is currently approved. Please reload the page later.</> : <>Policy set under review: version {POLICY_VERSION}, proposed effective date {date}. Production acceptance is closed until the backend confirms this exact version and content hash.</>}</p>
    </header>
    <ul className="mt-10 divide-y divide-line rounded-2xl border border-line bg-surface">{POLICY_DOCUMENTS.map(document => <li key={document.key}><Link href={document.path} className="group flex items-center gap-5 px-5 py-5 hover:bg-sunken sm:px-6">
      <span className="min-w-0 flex-1"><span className="block text-lg font-semibold">{document.title}</span><span className="mt-0.5 block text-muted">{descriptions[document.key]}</span></span><ArrowRight size={18} aria-hidden className="shrink-0 text-muted" /></Link></li>)}</ul>
  </div>;
}
