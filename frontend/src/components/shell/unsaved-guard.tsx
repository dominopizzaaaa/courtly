'use client';

import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ConfirmDialog } from '../setup/form-dialog';

const UnsavedContext = createContext<(source: string, unsaved: boolean) => void>(() => {});
/** Tell the site that this part of the page holds something not saved yet. */
export function useUnsaved(unsaved: boolean) {
  const report = useContext(UnsavedContext);
  const source = useId();
  useEffect(() => { report(source, unsaved); return () => report(source, false); }, [report, source, unsaved]);
}

const here = () => window.location.pathname + window.location.search;

/**
 * Asks before someone leaves a page with unsaved changes: by any link to another
 * page of the site, by Back or Forward, or by closing the tab, where the browser
 * asks in its own words. The map editor has its own, because there Back closes it.
 *
 * It belongs in the root layout: the router hears Back too, and whoever listened
 * first is told first. A layout effect here runs before the router's effect.
 */
export function UnsavedGuard({ children }: { children: ReactNode }) {
  const router = useRouter();
  const sources = useRef(new Set<string>());
  // The page with the changes, to put back after Back or Forward has left it.
  const page = useRef({ address: '', href: '', state: null as unknown });
  const [leave, setLeave] = useState<(() => void) | null>(null);
  const report = useCallback((source: string, unsaved: boolean) => {
    if (!unsaved) { sources.current.delete(source); return; }
    sources.current.add(source);
    page.current = { address: here(), href: window.location.href, state: window.history.state };
  }, []);
  useLayoutEffect(() => {
    const unload = (event: BeforeUnloadEvent) => { if (sources.current.size) event.preventDefault(); };
    const click = (event: MouseEvent) => {
      if (!sources.current.size || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return;
      const to = new URL(link.href);
      if (to.origin !== window.location.origin || to.pathname + to.search === here()) return;
      // Next.js leaves a link alone once this is prevented.
      event.preventDefault();
      setLeave(() => () => router.push(to.pathname + to.search + to.hash));
    };
    const traverse = (event: PopStateEvent) => {
      if (!sources.current.size || here() === page.current.address) return;
      // The address has changed already, but the router has not heard of it yet.
      // Putting the page back on top makes "one step back" the place they wanted.
      event.stopImmediatePropagation();
      const { scrollX, scrollY } = window;
      window.history.pushState(page.current.state, '', page.current.href);
      // The browser still scrolls to where it left the other page.
      requestAnimationFrame(() => window.scrollTo(scrollX, scrollY));
      setLeave(() => () => window.history.back());
    };
    window.addEventListener('beforeunload', unload); window.addEventListener('click', click, true); window.addEventListener('popstate', traverse);
    return () => { window.removeEventListener('beforeunload', unload); window.removeEventListener('click', click, true); window.removeEventListener('popstate', traverse); };
  }, [router]);
  return <UnsavedContext.Provider value={report}>{children}
    <ConfirmDialog open={leave !== null} onClose={() => setLeave(null)} title="Leave without saving?" confirmLabel="Leave without saving" save={{ busy: false, error: null }}
      onConfirm={() => { sources.current.clear(); setLeave(null); leave?.(); }}>What you changed on this page will be lost. Go back and save it to keep it.</ConfirmDialog>
  </UnsavedContext.Provider>;
}
