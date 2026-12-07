import type { Metadata } from 'next';
import { PolicyDocument } from '@/components/legal/policy-document';

export const metadata: Metadata = { title: 'Top-up & Membership Terms', description: 'How credits, credit top-ups and memberships at a club work.' };
export default function PackageTermsPage() { return <PolicyDocument policyKey="packageTerms" />; }
