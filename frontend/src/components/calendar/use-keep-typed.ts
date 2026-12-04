'use client';

import { useRef } from 'react';

/** Pressing beside a dialog closes it, until something was typed or chosen in
 * it: then only the close button, Escape or finishing does. */
export function useKeepTyped() {
  const typed = useRef(false);
  return {
    /** For DialogContent. */
    guard: {
      onChange: () => { typed.current = true; },
      onInteractOutside: (event: { preventDefault: () => void }) => { if (typed.current) event.preventDefault(); },
    },
    /** It was saved or left, so there is nothing to lose. */
    saved: () => { typed.current = false; },
  };
}
