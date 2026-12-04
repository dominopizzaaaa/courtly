import type { Metadata } from 'next';
import { ClassesPage } from '@/components/setup/classes/classes-page';

export const metadata: Metadata = { title: 'Classes and 1-1' };
export default function Page() { return <ClassesPage />; }
