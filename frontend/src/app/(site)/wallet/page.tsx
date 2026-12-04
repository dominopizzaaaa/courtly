import type { Metadata } from 'next';
import { RequireSignIn } from '@/components/shell/require-sign-in';
import { WalletPage } from '@/components/money/wallet-page';

export const metadata: Metadata = { title: 'Credits and memberships', robots: { index: false, follow: false } };

export default function Page() {
  return <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6"><RequireSignIn><WalletPage /></RequireSignIn></main>;
}
