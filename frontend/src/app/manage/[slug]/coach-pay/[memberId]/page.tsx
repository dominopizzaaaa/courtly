import type { Metadata } from 'next';
import { CoachPayDetailPage } from '@/components/manage-money/coach-pay-detail';

export const metadata: Metadata = { title: 'Coach pay' };

export default async function Page({ params }: { params: Promise<{ memberId: string }> }) {
  return <CoachPayDetailPage memberId={(await params).memberId} />;
}
