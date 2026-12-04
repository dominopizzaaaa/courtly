import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { ManageShell } from '@/components/shell/manage-shell';

export const metadata: Metadata = { title: 'Club', robots: { index: false, follow: false } };

export default async function ManageLayout({ children, params }: { children: ReactNode; params: Promise<{ slug: string }> }) {
  return <ManageShell slug={(await params).slug}>{children}</ManageShell>;
}
