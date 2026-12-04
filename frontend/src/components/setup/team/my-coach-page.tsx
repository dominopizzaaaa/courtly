'use client';

import { useState } from 'react';
import { useClubRole } from '@/components/shell/manage-shell';
import { useUnsaved } from '@/components/shell/unsaved-guard';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { Card, Loading, LoadError, Notice, PageHeader } from '@/components/ui/surface';
import { apiPatch } from '@/lib/api';
import type { MyCoachPage } from '@/lib/contract';
import { useApi } from '@/lib/use-api';
import { ImagePicker } from '../image-picker';
import { useSave } from '../use-save';

/** A coach's own photo and words on the club's page. */
export function MyCoachPageForm() {
  const { slug } = useClubRole();
  const path = `/clubs/${slug}/manage/my-coach-page`;
  const { data, error, reload, setData } = useApi<MyCoachPage>(path);
  return <><PageHeader title="My coach page" description="Players see this when they choose a coach at this club." />
    {error && !data ? <LoadError message={error} retry={() => void reload()} /> : !data ? <Loading />
      : <Card className="max-w-2xl space-y-6">
        <ImagePicker slug={slug} kind="COACH" memberId={data.memberId} label="Your photo" hint="Any photo from your phone works. We make it smaller for you." className="h-24 w-24 rounded-full"
          imageId={data.photoId} url={data.photoUrl} onChange={image => setData({ ...data, photoId: image?.id ?? null, photoUrl: image?.url ?? null })} />
        <Words key={data.memberId} page={data} save={input => apiPatch<MyCoachPage>(path, input).then(setData)} />
      </Card>}</>;
}

function Words({ page, save }: { page: MyCoachPage; save: (input: { coachTitle: string; coachBio: string }) => Promise<void> }) {
  const [coachTitle, setTitle] = useState(page.coachTitle);
  const [coachBio, setBio] = useState(page.coachBio);
  const saving = useSave();
  const changed = coachTitle !== page.coachTitle || coachBio !== page.coachBio;
  useUnsaved(changed);
  return <form className="space-y-5" onSubmit={event => { event.preventDefault(); void saving.run(() => save({ coachTitle, coachBio }), 'Saved'); }}>
    <Field label="Title" optional hint="Such as Head coach"><input value={coachTitle} onChange={event => setTitle(event.target.value)} maxLength={80} /></Field>
    <Field label="About you" optional hint="Experience, who you teach, languages"><textarea rows={6} value={coachBio} onChange={event => setBio(event.target.value)} maxLength={1500} /></Field>
    {saving.error && <Notice tone="danger">{saving.error}</Notice>}
    <Button type="submit" busy={saving.busy} disabled={!changed}>Save</Button>
  </form>;
}
