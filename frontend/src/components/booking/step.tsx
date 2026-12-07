import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** One question on a booking page. */
export const Step = ({ title, hint, children, className, id }: { title: string; hint?: ReactNode; children: ReactNode; className?: string; id?: string }) =>
  <section id={id} tabIndex={id ? -1 : undefined} aria-labelledby={id ? `${id}-heading` : undefined} className={cn('scroll-mt-16 border-t border-line py-6 first:border-t-0 first:pt-0', className)}>
    <h2 id={id ? `${id}-heading` : undefined} className="text-lg font-semibold tracking-tight">{title}</h2>{hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}
    <div className="mt-3">{children}</div>
  </section>;
