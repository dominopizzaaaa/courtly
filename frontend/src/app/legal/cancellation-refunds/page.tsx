import type { Metadata } from 'next';
import { PolicyDocument } from '@/components/legal/policy-document';

export const metadata: Metadata = { title: 'Cancellation & Refund Policy', description: 'What you get back when a booking is cancelled or moved.' };
export default function CancellationRefundsPage() { return <PolicyDocument policyKey="cancellationRefunds" />; }
