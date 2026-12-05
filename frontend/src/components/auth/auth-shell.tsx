import Link from 'next/link';
import type { ReactNode } from 'react';
import { CourtlyLogo } from '@/components/courtly-logo';
import { SkipLink } from '@/components/shell/skip-link';

/** The quiet page behind signing in, signing up and every account link from an email. */
export function AuthShell({ title, description, children, home = '/' }: { title: string; description?: ReactNode; children?: ReactNode; home?: string }) {
  return <div className="min-h-dvh bg-canvas px-4 py-6 sm:py-10">
    <SkipLink to="auth-content" />
    <div className="mx-auto max-w-md">
      <header><Link href={home} aria-label="Courtly home" className="inline-flex min-h-11 items-center"><CourtlyLogo /></Link></header>
      <main id="auth-content" tabIndex={-1} className="mt-6 rounded-3xl border border-line bg-surface p-6 sm:mt-10 sm:p-9">
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>{description && <p className="mt-2 leading-relaxed text-muted">{description}</p>}
        {children && <div className="mt-7">{children}</div>}
      </main>
    </div>
  </div>;
}
export const textLink = 'font-semibold underline underline-offset-4';
