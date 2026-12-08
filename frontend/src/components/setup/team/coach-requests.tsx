'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, LoadError } from '@/components/ui/surface';
import { apiPost } from '@/lib/api';
import type { CoachRequest, MyClubRole } from '@/lib/contract';
import { useApi } from '@/lib/use-api';
import { shortDate } from '@/lib/utils';
import { Section } from '../catalogue-ui';
import { ConfirmDialog } from '../form-dialog';
import { useSave } from '../use-save';

/** People who asked to coach here from the club's page. Shown only while some wait. */
export function CoachRequests({ role, onJoined }: { role: MyClubRole; onJoined: () => void }) {
  const base = `/clubs/${role.slug}/manage/coach-requests`;
  const requests = useApi<CoachRequest[]>(base);
  const [answering, setAnswering] = useState<{ request: CoachRequest; accept: boolean } | null>(null);
  const save = useSave();
  if (requests.error && !requests.data) return <Section title="Coach requests"><LoadError message={requests.error} retry={requests.reload} /></Section>;
  if (!requests.data?.length) return null;
  const answer = answering && (answering.accept
    ? { title: `Add ${answering.request.name} as a coach?`, label: 'Add as coach', done: `${answering.request.name} is now a coach here`,
      body: 'They join your team as a coach, with no other access, and we let them know. Then put them in a coach tier so players can book them, and set their pay in Coach pay.' }
    : { title: `Decline ${answering.request.name}?`, label: 'Decline', done: 'Request declined',
      body: 'We let them know. They can still play here, and can ask again in 30 days.' });
  return <Section title="Coach requests" description="Players who asked to coach here from your club’s page.">
    <Card className="divide-y divide-line p-0">{requests.data.map(request => <div key={request.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
      <div className="min-w-0 flex-1 basis-60">
        <p className="wrap-anywhere font-medium">{request.name}</p>
        <p className="break-all text-sm text-muted">{request.email} · asked {shortDate(request.createdAt)}</p>
        {request.message && <p className="mt-2 whitespace-pre-line text-sm">{request.message}</p>}
      </div>
      <div className="flex shrink-0 gap-2">
        <Button size="sm" onClick={() => setAnswering({ request, accept: true })}>Accept<span className="sr-only"> {request.name}</span></Button>
        <Button size="sm" variant="outline" onClick={() => setAnswering({ request, accept: false })}>Decline<span className="sr-only"> {request.name}</span></Button>
      </div>
    </div>)}</Card>
    <ConfirmDialog open={answering !== null} onClose={() => setAnswering(null)} title={answer?.title ?? ''} confirmLabel={answer?.label ?? ''} destructive={!answering?.accept} save={save}
      onConfirm={() => void save.run(() => apiPost(`${base}/${answering!.request.id}/${answering!.accept ? 'accept' : 'decline'}`), answer!.done).then(done => {
        if (!done) return;
        if (answering!.accept) onJoined();
        setAnswering(null); void requests.reload();
      })}>{answer?.body}</ConfirmDialog>
  </Section>;
}
