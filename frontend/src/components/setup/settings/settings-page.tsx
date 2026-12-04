'use client';

import { useEffect, useState } from 'react';
import { useClubRole } from '@/components/shell/manage-shell';
import { LoadError, Loading, PageHeader } from '@/components/ui/surface';
import { apiPatch } from '@/lib/api';
import type { ClubSettings, UpdateClubSettingsInput } from '@/lib/contract';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { NeedsAccess } from '../access';
import { BusinessForm } from './business';
import { ClubPageForm, PicturesCard, WebAddress } from './club-page';
import { GoLive } from './go-live';
import { History } from './history';
import { CancellationForm, RulesForm } from './rules';

export function SettingsPage() { return <NeedsAccess to="SETTINGS"><Settings /></NeedsAccess>; }

function Settings() {
  const { slug } = useClubRole();
  const { refresh } = useSession();
  const loaded = useApi<ClubSettings>(`/clubs/${slug}/manage/settings`);
  const [origin, setOrigin] = useState('');
  useEffect(() => setOrigin(window.location.host), []);
  const settings = loaded.data;
  const ready = settings !== null;
  // The page arrives after the address, so a link to one part needs a nudge.
  useEffect(() => { if (ready && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView(); }, [ready]);
  if (!settings) return loaded.error ? <LoadError message={loaded.error} retry={loaded.reload} /> : <Loading />;
  // The menu shows the club's name, logo and whether it is live.
  const change = (next: ClubSettings) => { loaded.setData(next); void refresh(); return next; };
  const update = async (input: UpdateClubSettingsInput) => change(await apiPatch<ClubSettings>(`/clubs/${slug}/manage/settings`, input));
  return <><PageHeader title="Club page and rules" description="How your club looks, how players can book, and who is selling." />
    <div className="space-y-6">
      <GoLive settings={settings} onChange={change} />
      <ClubPageForm settings={settings} update={update} />
      <PicturesCard settings={settings} onImages={images => change({ ...settings, images })} />
      <WebAddress settings={settings} origin={origin} />
      <RulesForm settings={settings} update={update} />
      <CancellationForm settings={settings} update={update} />
      <BusinessForm settings={settings} update={update} />
      <History slug={slug} />
    </div></>;
}
