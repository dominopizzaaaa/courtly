import type { Metadata } from 'next';
import { PackagesPage } from '@/components/setup/packages/packages-page';

export const metadata: Metadata = { title: 'Packages and memberships' };
export default function Page() { return <PackagesPage />; }
