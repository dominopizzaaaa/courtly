'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * A page that is opened starts at its top. Next.js leaves the scroll position
 * alone when the new page's first line happens to be on screen, which it is
 * while that page is still a short "Loading…", and the browser then keeps the
 * footer in place as the content arrives. Back and Forward keep their position,
 * and so does a link to a part of a page.
 */
export function StartAtTop() {
  const pathname = usePathname();
  const shown = useRef(pathname);
  const returningTo = useRef<string | null>(null);
  useEffect(() => {
    const onReturn = () => { returningTo.current = window.location.pathname === shown.current ? null : window.location.pathname; };
    window.addEventListener('popstate', onReturn);
    return () => window.removeEventListener('popstate', onReturn);
  }, []);
  useLayoutEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    const returned = returningTo.current === pathname;
    returningTo.current = null;
    if (!returned && !window.location.hash) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [pathname]);
  return null;
}
