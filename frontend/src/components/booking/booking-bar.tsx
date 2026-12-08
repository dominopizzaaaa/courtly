'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

const short = 'shrink-0 [@media(max-height:30rem)]:min-h-10 [@media(max-height:30rem)]:px-4 [@media(max-height:30rem)]:text-sm';
/** What is chosen so far and the one way forward. It stays in reach at the
 * bottom of the screen, above the phone menu of a signed-in person. On a short
 * screen (zoomed in, or a phone on its side) the menu scrolls away and this is
 * one thin line, so the page itself can still be read. The way forward is a
 * link to the next page, or `onAction` for a next step further down this one. */
export function BookingBar({ title, detail, href, onAction, action = 'Continue', empty, className }: {
  title: ReactNode; detail?: ReactNode; href: string | null; action?: string; empty: string;
  onAction?: () => void; className?: string;
}) {
  const { me } = useSession();
  const ready = Boolean(href || onAction);
  return <div className={cn('sticky z-30 -mx-4 mt-6 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur sm:mx-0 sm:mb-6 sm:rounded-2xl sm:border sm:px-5 sm:shadow-lg sm:shadow-ink/5 [@media(max-height:30rem)]:py-1 [@media(max-height:30rem)]:sm:mb-2', me ? 'bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-4' : 'bottom-0 sm:bottom-4', '[@media(max-height:30rem)]:bottom-0', className)}>
    <div className="flex items-center justify-between gap-4">
      <div aria-live="polite" className="min-w-0 text-sm">{ready ? <><p className="font-semibold [@media(max-height:30rem)]:truncate">{title}</p>{detail && <div className="text-muted [@media(max-height:30rem)]:hidden">{detail}</div>}</> : <p className="text-muted [@media(max-height:30rem)]:truncate">{empty}</p>}</div>
      {href ? <Button asChild size="lg" className={short}><Link href={href}>{action}<ArrowRight size={18} aria-hidden /></Link></Button>
        : onAction ? <Button size="lg" className={short} onClick={onAction}>{action}<ArrowRight size={18} aria-hidden /></Button>
          : <Button size="lg" className={short} disabled>{action}</Button>}
    </div>
  </div>;
}
