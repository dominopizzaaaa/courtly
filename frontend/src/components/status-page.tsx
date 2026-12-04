import type { ReactNode } from 'react';
import { CourtlyLogo } from './courtly-logo';

/** The shared look of "this page is missing" and "this page broke". */
export function StatusPage({ eyebrow, title, children, actions }: { eyebrow: string; title: string; children: ReactNode; actions: ReactNode }) {
  return <main className="grid min-h-screen content-start bg-[#f6f7f4] px-5 py-6 text-[#1c3029] sm:px-10 sm:py-9">
    {/* A plain link reloads the app, which is also what a broken page needs. */}
    <a href="/" aria-label="Courtly home" className="inline-flex min-h-11 items-center justify-self-start"><CourtlyLogo /></a>
    <section className="mx-auto mt-[14vh] w-full max-w-lg rounded-3xl border border-[#e2e7dd] bg-white p-7 text-center shadow-sm sm:p-10">
      <p className="text-xs font-semibold uppercase tracking-[2px] text-[#59675c]">{eyebrow}</p>
      <h1 className="!mt-3 !text-3xl !font-medium !tracking-[-0.9px]">{title}</h1>
      <div className="mt-4 text-sm leading-relaxed text-[#59675c]">{children}</div>
      <div className="mt-7 flex flex-wrap justify-center gap-3">{actions}</div>
    </section>
  </main>;
}

export const statusPrimaryAction = 'inline-flex min-h-12 items-center justify-center rounded-xl bg-[#174c3c] px-5 !text-sm font-semibold text-white hover:bg-[#103e2f]';
export const statusSecondaryAction = 'inline-flex min-h-12 items-center justify-center rounded-xl border border-[#d5dfd0] bg-white px-5 !text-sm font-semibold text-[#2f5240] hover:bg-[#f3f6ef]';
