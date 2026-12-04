import Link from 'next/link';
import type { ReactNode } from 'react';
import { AlertTriangle, ArrowLeft, Info, Mail, ShieldCheck } from 'lucide-react';
import type { LegalPublicationStatus } from '@/lib/legal-publication';
import { COURTLY_CONTACT_EMAIL, POLICY_EFFECTIVE_DATE, POLICY_EFFECTIVE_DATE_LABEL } from '@/lib/policies';

export type PolicySectionLink = { id: string; label: string };

const publicationStatusLabel: Record<LegalPublicationStatus, string> = {
  approved: 'Approved current policy',
  'not-approved': 'Review draft; production acceptance is closed',
  unknown: 'We couldn’t check the status just now. Please reload the page later.',
};

export function PolicyPage({ title, description, version, status, sections, children }: {
  title: string;
  description: string;
  version: string;
  status: LegalPublicationStatus;
  sections: readonly PolicySectionLink[];
  children: ReactNode;
}) {
  return <article className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
    <Link href="/legal" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-muted underline-offset-4 hover:underline">
      <ArrowLeft size={15} aria-hidden="true" /> All policies
    </Link>
    <header className="mt-4">
      <h1 className="text-3xl font-semibold leading-tight tracking-tight sm:text-5xl">{title}</h1>
      <p className="mt-4 max-w-3xl text-lg leading-relaxed text-muted">{description}</p>
      <dl id="version-information" className="mt-7 flex flex-wrap gap-x-8 gap-y-3 border-t border-line pt-5 text-sm">
        <div><dt className="font-semibold">Version</dt><dd className="mt-0.5 text-muted">{version}</dd></div>
        <div><dt className="font-semibold">{status === 'approved' ? 'Effective' : status === 'unknown' ? 'Effective date on this version' : 'Proposed effective date'}</dt><dd className="mt-0.5 text-muted"><time dateTime={POLICY_EFFECTIVE_DATE}>{POLICY_EFFECTIVE_DATE_LABEL}</time></dd></div>
        <div><dt className="font-semibold">Publication status</dt><dd className="mt-0.5 text-muted">{publicationStatusLabel[status]}</dd></div>
      </dl>
    </header>
    <div className="mt-8 grid items-start gap-8 lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-12">
      <aside className="rounded-2xl bg-sunken p-5 lg:sticky lg:top-5">
        <nav aria-label={`Sections in ${title}`}>
          <h2 className="text-sm font-semibold">On this page</h2>
          <ol className="mt-3 space-y-1">
            {sections.map((section, index) => <li key={section.id}>
              <a href={`#${section.id}`} className="flex min-h-10 items-start gap-2 rounded-lg px-2 py-2 text-sm leading-5 text-muted hover:bg-surface hover:text-ink">
                <span aria-hidden="true" className="w-4 shrink-0">{index + 1}.</span>{section.label}
              </a>
            </li>)}
          </ol>
        </nav>
      </aside>
      <div className="min-w-0 space-y-10 text-base leading-7">{children}</div>
    </div>
  </article>;
}

export function PolicySection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section id={id} aria-labelledby={`${id}-heading`} className="scroll-mt-6">
    <h2 id={`${id}-heading`} className="text-2xl font-semibold tracking-tight">{title}</h2>
    <div className="mt-4 space-y-4 [&_a]:font-semibold [&_a]:underline [&_a]:underline-offset-2 [&_h3]:text-lg [&_h3]:font-semibold [&_li]:pl-1 [&_ol]:ml-6 [&_ol]:list-decimal [&_ol]:space-y-2 [&_p]:leading-7 [&_ul]:ml-6 [&_ul]:list-disc [&_ul]:space-y-2">{children}</div>
  </section>;
}

export function PolicyCallout({ title, tone = 'info', children }: { title: string; tone?: 'info' | 'safety'; children: ReactNode }) {
  const safety = tone === 'safety';
  const Icon = safety ? AlertTriangle : Info;
  return <aside className={`rounded-2xl p-5 ${safety ? 'bg-warning-soft' : 'bg-sunken'}`}>
    <div className="flex items-start gap-3"><Icon size={19} className={`mt-1 shrink-0 ${safety ? 'text-warning' : 'text-muted'}`} aria-hidden="true" /><div><h3 className="text-base! font-semibold">{title}</h3><div className="mt-2 space-y-3 text-sm leading-6">{children}</div></div></div>
  </aside>;
}

export function RolesTable() {
  return <div role="region" aria-label="Courtly and club responsibilities" tabIndex={0} className="overflow-x-auto rounded-2xl border border-line bg-surface">
    <table className="w-full min-w-[600px] border-collapse text-left text-sm">
      <caption className="sr-only">What Courtly does and what the club is responsible for</caption>
      <thead className="bg-sunken"><tr><th scope="col" className="px-4 py-3 font-semibold">Courtly</th><th scope="col" className="px-4 py-3 font-semibold">The club</th></tr></thead>
      <tbody className="align-top"><tr><td className="border-t border-line px-4 py-4">Provides the software: accounts, club pages, booking, credits and records, and the link to the club’s payment provider. It does not run activities.</td><td className="border-t border-line px-4 py-4">Sells and delivers tables, classes, 1-1 coaching, packages and memberships. It sets prices, hours, coaches and cancellation limits, and is responsible for safety, refunds and taxes.</td></tr></tbody>
    </table>
  </div>;
}

export function ContactBlock({ privacy = false }: { privacy?: boolean }) {
  return <div className="rounded-2xl border border-line bg-surface p-5">
    <div className="flex items-start gap-3">
      {privacy ? <ShieldCheck size={20} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" /> : <Mail size={20} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />}
      <div><h3 className="text-base! font-semibold">{privacy ? 'Data Protection contact' : 'Contact Courtly'}</h3><p className="mt-2 text-sm">Email <a href={`mailto:${COURTLY_CONTACT_EMAIL}`}>{COURTLY_CONTACT_EMAIL}</a>. Please do not include passwords, full payment-card details, or unnecessary sensitive information.</p></div>
    </div>
  </div>;
}
