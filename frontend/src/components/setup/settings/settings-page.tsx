'use client';

import { useEffect, useState } from 'react';
import { useClubRole } from '@/components/shell/manage-shell';
import { LoadError, Loading, PageHeader } from '@/components/ui/surface';
import { apiPatch, errorCode, type ApiError } from '@/lib/api';
import type { ApiError as ApiErrorBody, ClubSettings, UpdateClubSettingsInput } from '@/lib/contract';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { BusinessForm } from './business';
import { ClubPageForm, PicturesCard, WebAddress } from './club-page';
import { GoLive } from './go-live';
import { History } from './history';
import { CancellationForm, RulesForm } from './rules';

/** The settings a form can change, as the page shows them. */
export function shownSettings({ status: _status, statusNote: _note, images: _images, checklist: _checklist, ...shown }: ClubSettings): NonNullable<UpdateClubSettingsInput['was']> {
  return shown;
}

export function SettingsPage() {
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
  // `was` is every setting as this page shows it. When someone else saved a part
  // this person changes, nothing is stored: the page shows what is saved now,
  // keeps what they typed, and says so beside Save.
  const update = async (input: UpdateClubSettingsInput) => {
    try { return change(await apiPatch<ClubSettings>(`/clubs/${slug}/manage/settings`, { ...input, was: shownSettings(settings) })); }
    catch (cause) {
      const latest = errorCode(cause) === 'CHANGED_SINCE' ? ((cause as ApiError).details as ApiErrorBody).latest as ClubSettings | undefined : undefined;
      if (latest) loaded.setData(latest);
      throw cause;
    }
  };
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
