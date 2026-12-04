import type { Metadata } from 'next';
import { ActionRequiredPage } from '@/components/family/action-required-page';

export const metadata: Metadata = { title: 'Action needed', robots: { index: false, follow: false } };

export default function AccountActionRequiredPage() {
  return <ActionRequiredPage />;
}
