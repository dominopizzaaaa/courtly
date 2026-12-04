import type { Metadata } from 'next';
import { AdminConsole } from '@/components/admin/admin-console';

export const metadata: Metadata = { title: 'Courtly operator', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default function Page() { return <AdminConsole />; }
