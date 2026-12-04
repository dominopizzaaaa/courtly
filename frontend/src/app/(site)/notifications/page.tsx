import type { Metadata } from 'next';
import { Notifications } from '@/components/account/notifications';
import { RequireSignIn } from '@/components/shell/require-sign-in';
import { PageHeader } from '@/components/ui/surface';

export const metadata: Metadata = { title: 'Notifications', robots: { index: false, follow: false } };

export default function Page() {
  return <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6"><PageHeader title="Notifications" /><RequireSignIn><Notifications /></RequireSignIn></main>;
}
