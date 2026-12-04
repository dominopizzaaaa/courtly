import type { Metadata } from 'next';
import { PolicyDocument } from '@/components/legal/policy-document';

export const metadata: Metadata = { title: 'Package & Membership Terms', description: 'How credits, packages and memberships at a club work.' };
export default function PackageTermsPage() { return <PolicyDocument policyKey="packageTerms" />; }
