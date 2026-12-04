import type { ReactNode } from 'react';
import { SiteFooter } from '@/components/shell/site-footer';
import { SiteHeader } from '@/components/shell/site-header';

export default function SiteLayout({ children }: { children: ReactNode }) {
  return <><SiteHeader /><div className="pb-20 md:pb-0">{children}<SiteFooter /></div></>;
}
