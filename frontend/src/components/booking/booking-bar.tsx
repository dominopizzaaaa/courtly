'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

/** What is chosen so far and the one way forward. It stays in reach at the
 * bottom of the screen, above the phone menu of a signed-in person. */
export function BookingBar({ title, detail, href, action = 'Continue', empty }: {
  title: ReactNode; detail?: ReactNode; href: string | null; action?: string; empty: string;
}) {
  const { me } = useSession();
  return <div className={cn('sticky z-30 -mx-4 mt-6 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur sm:mx-0 sm:mb-6 sm:rounded-2xl sm:border sm:px-5 sm:shadow-lg sm:shadow-ink/5', me ? 'bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-4' : 'bottom-0 sm:bottom-4')}>
    <div className="flex items-center justify-between gap-4">
      <div aria-live="polite" className="min-w-0 text-sm">{href ? <><p className="font-semibold">{title}</p>{detail && <div className="text-muted">{detail}</div>}</> : <p className="text-muted">{empty}</p>}</div>
      {href ? <Button asChild size="lg" className="shrink-0"><Link href={href}>{action}<ArrowRight size={18} aria-hidden /></Link></Button>
        : <Button size="lg" className="shrink-0" disabled>{action}</Button>}
    </div>
  </div>;
}
