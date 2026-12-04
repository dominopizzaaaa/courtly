import { Prisma, type PrivacyRequest } from '@prisma/client';
import { config } from './config.js';
import { prisma } from './db.js';
import type { Job } from './jobs.js';
import { notify } from './notify.js';
import { queueOutboundEmail } from './outbound-events.js';

/** Who hears about a privacy request, and when. None of these messages repeats
 * what was asked or decided: that stays behind a sign-in. */

type Tx = Prisma.TransactionClient;
const DAY_MS = 86_400_000;
const DUE_SOON_DAYS = 7;
const day = (at: Date) => new Intl.DateTimeFormat('en-SG', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Singapore' }).format(at);

/** Operators sign in separately and have no alerts, so email is how they hear. */
async function tellOperators(tx: Tx, news: { key: string; title: string; message: string }) {
  if (config.email.enabled) for (const operator of config.adminOperators) await queueOutboundEmail(tx, {
    eventType: 'PRIVACY_REQUEST', dedupeKey: news.key, recipientEmail: operator.email, recipientName: operator.name, title: news.title, message: news.message,
    actionUrl: `${config.publicAppOrigin}/admin`, actionLabel: 'Open privacy requests',
  });
}
export const tellRequestSubmitted = (tx: Tx, request: PrivacyRequest) => tellOperators(tx, {
  key: `privacy-submitted:${request.id}`, title: 'A new privacy request is waiting', message: `Someone asked Courtly about their personal data. Please answer by ${day(request.responseDueAt)}.`,
});

/** Courtly needs something from the person, will be late, or has answered. */
export async function tellRequestChanged(tx: Tx, before: PrivacyRequest, after: PrivacyRequest) {
  const news = after.completedAt ? { title: 'Your privacy request was answered', body: 'Open your account to read the answer.' }
    : after.delayNoticeAt?.getTime() !== before.delayNoticeAt?.getTime() ? { title: 'Your privacy request will take longer', body: `We expect to answer by ${day(after.estimatedResponseAt!)}. Open your account to read why.` }
      : after.status === 'WAITING_FOR_SUBJECT' && before.status !== after.status ? { title: 'We need something from you for your privacy request', body: 'Open your account to see where it stands. We will also write to you about what we need.' } : null;
  if (news) await notify(tx, [after.subjectUserId], {
    type: 'PRIVACY_REQUEST', ...news, href: '/account', email: { key: `privacy-changed:${after.id}:${after.updatedAt.getTime()}`, essential: true, actionLabel: 'Open your account' },
  });
}

/** Once per request, while there is still time to answer it. */
export async function remindOperatorsOfRequests(now = new Date()) {
  if (!config.email.enabled || !config.adminOperators.length) return;
  const due = await prisma.privacyRequest.findMany({
    where: { status: { in: ['RECEIVED', 'IDENTITY_VERIFICATION', 'IN_REVIEW', 'WAITING_FOR_SUBJECT'] }, responseDueAt: { lte: new Date(now.getTime() + DUE_SOON_DAYS * DAY_MS) } }, orderBy: { responseDueAt: 'asc' }, take: 100,
  });
  for (const request of due) {
    const key = `privacy-due:${request.id}`;
    if (await prisma.outboundDelivery.count({ where: { channel: 'EMAIL', dedupeKey: key } })) continue;
    try {
      await prisma.$transaction(tx => tellOperators(tx, { key, title: 'A privacy request is due soon', message: `It must be answered by ${day(request.responseDueAt)}, and it is still open.` }));
    } catch (error) {
      // Another pass reminded them at the same moment.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
    }
  }
}
export const privacyJobs: Job[] = [{ name: 'privacy-reminders', run: () => remindOperatorsOfRequests() }];
