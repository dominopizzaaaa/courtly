'use client';

import { useState } from 'react';
import { useUnsaved } from '@/components/shell/unsaved-guard';

/** Pressing beside a dialog closes it, until something was typed or chosen in
 * it: then only the close button, Escape or finishing does. Back, a link to
 * another page and closing the tab ask first too, as for any unsaved form: on a
 * phone Back is one press away, and it leaves the page with the dialog. */
export function useKeepTyped() {
  const [typed, setTyped] = useState(false);
  useUnsaved(typed);
  return {
    /** For DialogContent. */
    guard: {
      onChange: () => setTyped(true),
      onInteractOutside: (event: { preventDefault: () => void }) => { if (typed) event.preventDefault(); },
    },
    /** It was saved or left, so there is nothing to lose. */
    saved: () => setTyped(false),
  };
}
