import type { Metadata } from 'next';
import { InvitePage } from '@/components/setup/invite-page';

// The address holds a secret, so it must not travel to other sites or searches.
export const metadata: Metadata = { title: 'Join a club’s team', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default async function Page({ params }: { params: Promise<{ token: string }> }) { return <InvitePage token={(await params).token} />; }
