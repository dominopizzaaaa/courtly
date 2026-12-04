'use client';

import { useSyncExternalStore } from 'react';
import { Toaster as Sonner } from 'sonner';

const phone = '(max-width: 639px)';
const watch = (changed: () => void) => {
  const media = window.matchMedia(phone);
  media.addEventListener('change', changed);
  return () => media.removeEventListener('change', changed);
};

/** Short messages after something was done. On a phone the button people press
 * next is at the bottom, so there they come in from the top. */
export function Toaster() {
  const isPhone = useSyncExternalStore(watch, () => window.matchMedia(phone).matches, () => false);
  return <Sonner position={isPhone ? 'top-center' : 'bottom-right'} richColors closeButton />;
}
