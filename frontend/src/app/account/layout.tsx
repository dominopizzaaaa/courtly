import type { Metadata } from 'next';
import type { ReactNode } from 'react';

// The account page is a client component, so its title lives here. The nested
// account pages set their own.
export const metadata: Metadata = {
  title: { default: 'Your account', template: '%s | Courtly' },
  robots: { index: false, follow: false },
};

export default function AccountLayout({ children }: { children: ReactNode }) {
  return children;
}
