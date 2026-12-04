'use client';

import { useEffect, useState } from 'react';
import { apiPost, errorMessage } from '@/lib/api';
import type { StaffBookingInput, StaffBookingPreview } from '@/lib/contract';

/** Price, clashes and "enough credits" for the form as it stands, from the same
 * code that will book it. Null input waits. */
export function usePreview(slug: string, input: StaffBookingInput | null) {
  const key = input ? JSON.stringify(input) : '';
  const [state, setState] = useState<{ key: string; preview: StaffBookingPreview | null; error: string | null }>({ key: '', preview: null, error: null });
  useEffect(() => {
    if (!key) return;
    let current = true;
    const timer = setTimeout(() => {
      apiPost<StaffBookingPreview>(`/clubs/${slug}/manage/bookings/preview`, JSON.parse(key))
        .then(preview => { if (current) setState({ key, preview, error: null }); }, cause => { if (current) setState({ key, preview: null, error: errorMessage(cause) }); });
    }, 300);
    return () => { current = false; clearTimeout(timer); };
  }, [key, slug]);
  const ready = key !== '' && state.key === key;
  return { preview: ready ? state.preview : null, error: ready ? state.error : null, checking: key !== '' && !ready };
}
