import type { ReactNode } from 'react';
import { SiteFooter } from '@/components/shell/site-footer';
import { SiteHeader } from '@/components/shell/site-header';

export default function SiteLayout({ children }: { children: ReactNode }) {
  return <><SiteHeader /><div id="content" tabIndex={-1} className="pb-[calc(5rem+env(safe-area-inset-bottom))] outline-none md:pb-0 [@media(max-height:30rem)]:pb-0">{children}<SiteFooter /></div></>;
}
