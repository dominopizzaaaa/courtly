'use client';

import { useClubRole } from '@/components/shell/manage-shell';
import { useUnsaved } from '@/components/shell/unsaved-guard';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { Card, Loading, LoadError, PageHeader } from '@/components/ui/surface';
import { apiPatch } from '@/lib/api';
import type { MyCoachPage, MyCoachPageInput } from '@/lib/contract';
import { useApi } from '@/lib/use-api';
import { SaveProblem } from '../form-dialog';
import { ImagePicker } from '../image-picker';
import { asTyped, useItemForm } from '../use-item-form';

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
        <Words key={data.memberId} page={data} reload={reload} save={async input => { const saved = await apiPatch<MyCoachPage>(path, input); setData(saved); return saved; }} />
      </Card>}</>;
}

type CoachWords = Pick<MyCoachPage, 'coachTitle' | 'coachBio'>;

function Words({ page, reload, save }: { page: MyCoachPage; reload: () => unknown; save: (input: MyCoachPageInput) => Promise<MyCoachPage> }) {
  // Whoever runs the team can change these too.
  const { value, edit, dirty, save: saving, news, store } = useItemForm<CoachWords, CoachWords>({
    item: page, read: ({ coachTitle, coachBio }) => ({ coachTitle, coachBio }), write: form => form, reload,
    say: { coachTitle: ['Title', asTyped], coachBio: ['About you', asTyped] },
  });
  useUnsaved(dirty);
  return <form className="space-y-5" onSubmit={event => { event.preventDefault(); void store(save, 'Saved'); }}>
    <Field label="Title" optional hint="Such as Head coach"><input value={value.coachTitle} onChange={event => edit({ coachTitle: event.target.value })} maxLength={80} /></Field>
    <Field label="About you" optional hint="Experience, who you teach, languages"><textarea rows={6} value={value.coachBio} onChange={event => edit({ coachBio: event.target.value })} maxLength={1500} /></Field>
    {saving.error && <SaveProblem error={saving.error} news={news} />}
    <Button type="submit" busy={saving.busy} disabled={!dirty}>Save</Button>
  </form>;
}
