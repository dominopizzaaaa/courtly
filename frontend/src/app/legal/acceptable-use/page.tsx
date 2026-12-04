import type { Metadata } from 'next';
import { PolicyDocument } from '@/components/legal/policy-document';

export const metadata: Metadata = { title: 'Acceptable Use & Safeguarding Policy', description: 'How to behave on Courtly, keeping children safe, and how to report a concern.' };
export default function AcceptableUsePage() { return <PolicyDocument policyKey="acceptableUse" />; }
