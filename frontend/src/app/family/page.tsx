import type { Metadata } from 'next';
import { FamilyDashboard } from '@/components/family/family-dashboard';

export const metadata: Metadata = { title: 'Family', robots: { index: false, follow: false } };

export default function FamilyPage() {
  return <FamilyDashboard />;
}
