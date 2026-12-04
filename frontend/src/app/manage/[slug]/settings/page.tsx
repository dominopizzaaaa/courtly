import type { Metadata } from 'next';
import { SettingsPage } from '@/components/setup/settings/settings-page';

export const metadata: Metadata = { title: 'Club page and rules' };
export default function Page() { return <SettingsPage />; }
