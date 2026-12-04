import type { Metadata } from 'next';
import { TablesPage } from '@/components/setup/tables/tables-page';

export const metadata: Metadata = { title: 'Outlets and tables' };
export default function Page() { return <TablesPage />; }
