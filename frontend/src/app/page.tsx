import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { LandingPage } from '@/components/landing-page';
import { LazyWorkspaceApp } from '@/components/workspace/lazy-app';
import { homeDestination } from '@/lib/site';

type HomeProps = { searchParams: Promise<{ tab?: string | string[]; view?: string | string[] }> };

async function destination({ searchParams }: HomeProps) {
  const [query, jar] = await Promise.all([searchParams, cookies()]);
  return homeDestination(name => jar.has(name), query);
}

export async function generateMetadata(props: HomeProps): Promise<Metadata> {
  return await destination(props) === 'app'
    ? { title: { absolute: 'Workspace | Courtly' }, robots: { index: false, follow: false } }
    : { alternates: { canonical: '/' } };
}

export default async function Home(props: HomeProps) {
  return await destination(props) === 'app' ? <LazyWorkspaceApp /> : <LandingPage />;
}
