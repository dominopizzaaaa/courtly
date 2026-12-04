import type { ReactNode } from 'react';
import { CourtlyLogo } from './courtly-logo';
import { buttonVariants } from './ui/button';

/** The shared look of "this page is missing" and "this page broke". */
export function StatusPage({ title, children, actions }: { title: string; children: ReactNode; actions: ReactNode }) {
  return <main className="min-h-dvh bg-canvas px-4 py-6 sm:px-10 sm:py-9">
    {/* A plain link reloads the app, which is also what a broken page needs. */}
    <a href="/" aria-label="Courtly home" className="inline-flex min-h-11 items-center"><CourtlyLogo /></a>
    <section className="mx-auto mt-[14vh] max-w-lg text-center">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
      <div className="mt-4 leading-relaxed text-muted">{children}</div>
      <div className="mt-7 flex flex-wrap justify-center gap-3">{actions}</div>
    </section>
  </main>;
}

export const statusPrimaryAction = buttonVariants({ size: 'lg' });
export const statusSecondaryAction = buttonVariants({ size: 'lg', variant: 'outline' });
