import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { requirePermission, type TeamRequest } from '../access.js';
import { historyFor, recordAudit } from '../audit.js';
import type { AuditItem, ClubSettings } from '../contract.js';
import { prisma } from '../db.js';
import { asyncRoute, HttpError } from '../http.js';
import { personRateLimit } from '../rate-limit.js';
import { notify } from '../notify.js';
import { emptyPage, pageFrom, pageOf, pageQuery } from '../paging.js';
import { merchantMissingFields } from '../payments/compliance.js';
import { acceptsOnlinePayments } from '../payments/connect.js';
import { livePlace } from '../bookings/availability.js';
import { color, halfHours, listed, name, optionalEmail, plural, text, webAddress } from './input.js';
import { byOrder, imageFields, imageJson } from './json.js';
import { changesTo } from './changes.js';
import { slugInput, slugTaken } from './slug.js';

const settingsInclude = {
  images: { select: imageFields, orderBy: byOrder },
  outlets: { where: { active: true }, select: { id: true, name: true, address: true, _count: { select: { openingHours: true, tables: { where: { active: true } } } } } },
  paymentAccount: true,
  _count: { select: { packages: { where: { active: true } }, passPlans: { where: { active: true } }, classTypes: { where: { active: true } }, coachingTypes: { where: { active: true } }, coachTiers: { where: { hourlyPrice: { not: null }, members: { some: { active: true, isCoach: true } } } } } },
} satisfies Prisma.BusinessInclude;
type SettingsRow = Prisma.BusinessGetPayload<{ include: typeof settingsInclude }>;

type SettingsOutlet = SettingsRow['outlets'][number];
/** What approval asks of every open outlet. The checklist and the rule for a live
 * club below both read it from here. */
const outletHas = {
  OUTLET: (outlet: SettingsOutlet) => Boolean(outlet.address),
  HOURS: (outlet: SettingsOutlet) => outlet._count.openingHours > 0,
  TABLES: (outlet: SettingsOutlet) => outlet._count.tables > 0,
};
const without = { OUTLET: 'no address', HOURS: 'no opening hours', TABLES: 'no tables' } as const;

/** Each thing approval required that the club lacks, by a name that stays the
 * same from one moment to the next, with the words for it. */
function gaps(club: SettingsRow): Map<string, string> {
  const at = (outlet: SettingsOutlet) => (club.outlets.length > 1 ? ` at ${outlet.name}` : '');
  return new Map<string, string>([
    ...(club.outlets.length ? [] : [['NO_OUTLET', 'no open outlet'] as const]),
    ...club.outlets.flatMap(outlet => (Object.keys(outletHas) as Array<keyof typeof outletHas>).filter(key => !outletHas[key](outlet)).map(key => [`${key}:${outlet.id}`, `${without[key]}${at(outlet)}`] as const)),
    ...(club.description ? [] : [['DESCRIPTION', 'no description'] as const]),
    ...(club.publicEmail || club.publicPhone || club.whatsapp ? [] : [['CONTACT', 'no way to contact it'] as const]),
    ...(merchantMissingFields(club).length ? [['BUSINESS_DETAILS', 'incomplete business details'] as const] : []),
  ]);
}

/**
 * A live club may undo what approval required only when nobody has a booking
 * ahead or money with it (owner decision, 2026-12-07). Call it under the club's
 * row lock before the edit, and call what it returns after writing, in the same
 * transaction: it refuses when the edit took something away and someone still
 * depends on the club. Adding to a club (a new outlet that is not ready yet)
 * and edits to a club that is not live are never refused.
 *
 * Counted: a booking still to come with someone in it (a request or a hold that
 * has not run out counts, a block does not); credits with a balance that have
 * not expired; a membership running or about to start; a purchase not yet paid
 * or a refund not yet settled.
 */
export async function keepsWhatApprovalRequired(tx: Prisma.TransactionClient, businessId: string) {
  const read = () => tx.business.findUniqueOrThrow({ where: { id: businessId }, include: settingsInclude });
  const before = await read();
  if (before.status !== 'LIVE') return async () => undefined;
  const had = gaps(before);
  return async () => {
    const lost = [...gaps(await read())].filter(([key]) => !had.has(key)).map(([, words]) => words);
    if (!lost.length) return;
    const now = new Date();
    const bookings = await tx.booking.count({ where: { businessId, status: 'ACTIVE', kind: { not: 'BLOCK' }, endAt: { gt: now }, places: { some: livePlace(now) } } });
    const [credits, passes, orders, refunds, bundles] = bookings ? [0, 0, 0, 0, 0] : await Promise.all([
      tx.creditLot.count({ where: { businessId, remaining: { gt: 0 }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } }),
      tx.pass.count({ where: { businessId, cancelledAt: null, endsAt: { gt: now } } }),
      tx.order.count({ where: { businessId, status: 'PENDING' } }),
      tx.paymentRefund.count({ where: { businessId, status: 'PENDING' } }),
      tx.coachingBundlePurchase.count({ where: { businessId, OR: [{ remaining: { gt: 0 } }, { remainingMinutes: { gt: 0 } }] } }),
    ]);
    const held = bookings ? `still has ${plural(bookings, 'booking')} to come` : credits ? 'players still hold credits' : passes ? 'a membership is still running or about to start' : bundles ? 'players still have sessions in their coaching bundles' : orders || refunds ? 'a purchase or refund is still on its way' : null;
    if (!held) return;
    throw new HttpError(409, `${before.name} is live and ${held}. This change would leave it with ${listed(lost)}, so nobody could book. ${bookings ? 'Move or cancel what is booked in the calendar first' : 'Wait until that is used up, ended or refunded'}, then try again.`);
  };
}

/** What is still missing. A club needs somewhere to play, times, tables, a page
 * people can read and a legal seller; the rest can come after it is live. */
function checklist(club: SettingsRow): ClubSettings['checklist'] {
  const { outlets, _count: selling } = club;
  // Someone who has done it for one outlet needs to know which one is left.
  const atEvery = (label: string, test: (outlet: SettingsRow['outlets'][number]) => boolean) => {
    const missing = outlets.filter(outlet => !test(outlet));
    return { label: missing.length && outlets.length > 1 ? `${label}: ${missing.map(outlet => outlet.name).join(', ')}` : label, required: true, done: outlets.length > 0 && !missing.length };
  };
  const contact = Boolean(club.publicEmail || club.publicPhone || club.whatsapp);
  return [
    { key: 'OUTLET', ...atEvery('Add your address', outletHas.OUTLET) },
    { key: 'HOURS', ...atEvery('Set opening hours', outletHas.HOURS) },
    { key: 'TABLES', ...atEvery('Set table prices and place your tables on the map', outletHas.TABLES) },
    { key: 'PROFILE', label: club.description && !contact ? 'Add a WhatsApp number, phone or email players can reach you on' : 'Describe your club and say how to contact it', required: true, done: Boolean(club.description) && contact },
    { key: 'BUSINESS_DETAILS', label: 'Fill in your business details', required: true, done: !merchantMissingFields(club).length },
    { key: 'PACKAGES', label: 'Set up credit top-ups', required: false, done: selling.packages > 0 },
    { key: 'SELLING', label: 'Add memberships, classes or coaching', required: false, done: selling.passPlans + selling.classTypes + selling.coachingTypes + selling.coachTiers > 0 },
    // The club's own part only. Whether players may pay now also needs it live.
    { key: 'PAYMENTS', label: 'Take card and PayNow payments online', required: false, done: acceptsOnlinePayments(club.paymentAccount, club.currency) },
  ];
}

async function settingsJson(businessId: string, db: Prisma.TransactionClient = prisma): Promise<ClubSettings> {
  const club = await db.business.findUniqueOrThrow({ where: { id: businessId }, include: settingsInclude });
  return {
    slug: club.slug, name: club.name, status: club.status, statusNote: club.statusNote,
    tagline: club.tagline, description: club.description, brandColor: club.brandColor,
    publicEmail: club.publicEmail, publicPhone: club.publicPhone, whatsapp: club.whatsapp, websiteUrl: club.websiteUrl,
    rules: {
      minBookingMinutes: club.minBookingMinutes, maxBookingMinutes: club.maxBookingMinutes, noticeMinutes: club.noticeMinutes, advanceDays: club.advanceDays,
      tableCancelHours: club.tableCancelHours, classCancelHours: club.classCancelHours, coachingCancelHours: club.coachingCancelHours,
    },
    payCoachForLateCancel: club.payCoachForLateCancel,
    business: {
      legalName: club.legalName, registrationNumber: club.registrationNumber, supportEmail: club.supportEmail, supportAddress: club.supportAddress,
      gstRegistrationStatus: club.gstRegistrationStatus as ClubSettings['business']['gstRegistrationStatus'],
      gstRegistrationNumber: club.gstRegistrationNumber, pricesIncludeGst: club.pricesIncludeGst,
    },
    images: club.images.map(imageJson), checklist: checklist(club),
  };
}

/** Digits with the country code, as wa.me wants. A bare Singapore number gets its 65. */
export const whatsappNumber = z.string().trim().max(40).transform((value, context) => {
  // Only an empty field takes the number away. Words without digits are a mistake.
  if (!value) return '';
  const digits = value.replace(/^00/u, '').replace(/\D/gu, '');
  const full = /^[3689]\d{7}$/u.test(digits) && !value.startsWith('+') ? `65${digits}` : digits;
  if (full.length >= 8 && full.length <= 15) return full;
  context.addIssue({ code: 'custom', message: 'Enter a WhatsApp number with its country code, such as +65 8123 4567' });
  return z.NEVER;
});
const hours = (what: string) => z.number().int().min(0).max(720, `${what} can be at most 30 days (720 hours)`);
const updateInput = z.object({
  slug: slugInput, name: name('your club'), tagline: text(120), description: text(4000), brandColor: color,
  publicEmail: optionalEmail, publicPhone: text(40), whatsapp: whatsappNumber, websiteUrl: webAddress,
  payCoachForLateCancel: z.boolean(),
  rules: z.object({
    minBookingMinutes: halfHours('The shortest booking', 1440), maxBookingMinutes: halfHours('The longest booking', 1440),
    noticeMinutes: z.number().int().min(0).max(43_200, 'Notice can be at most 30 days'), advanceDays: z.number().int().min(1).max(365, 'Players can book at most a year ahead'),
    tableCancelHours: hours('The table limit'), classCancelHours: hours('The class limit'), coachingCancelHours: hours('The 1-1 limit'),
  }).strict().partial(),
  business: z.object({
    legalName: text(160), registrationNumber: text(40).nullable().transform(value => value || null), supportEmail: optionalEmail, supportAddress: text(300),
    gstRegistrationStatus: z.enum(['NOT_DECLARED', 'REGISTERED', 'NOT_REGISTERED']),
    gstRegistrationNumber: text(40).nullable().transform(value => value || null), pricesIncludeGst: z.boolean().nullable(),
  }).strict().partial(),
}).strict().partial();

const labels: Record<string, string> = {
  slug: 'web address', name: 'name', tagline: 'short line', description: 'description', brandColor: 'colour', publicEmail: 'email', publicPhone: 'phone',
  whatsapp: 'WhatsApp number', websiteUrl: 'website', payCoachForLateCancel: 'coach pay for late cancellations',
  minBookingMinutes: 'shortest booking', maxBookingMinutes: 'longest booking', noticeMinutes: 'booking notice', advanceDays: 'how far ahead players can book',
  tableCancelHours: 'table cancellation limit', classCancelHours: 'class cancellation limit', coachingCancelHours: '1-1 cancellation limit',
  legalName: 'legal name', registrationNumber: 'registration number', supportEmail: 'support email', supportAddress: 'business address',
  gstRegistrationStatus: 'GST status', gstRegistrationNumber: 'GST number', pricesIncludeGst: 'GST in prices',
};

export const settingsRouter = Router({ mergeParams: true });
settingsRouter.get('/settings', requirePermission('SETTINGS'), asyncRoute<TeamRequest>(async (req, res) => { res.json(await settingsJson(req.club.id)); }));

/** The settings as the form holds them, nested the same way, in one flat list of
 * fields: each name appears once, in the page, the rules or the business part. */
const flat = (value: { rules?: object; business?: object } | undefined) => {
  if (!value) return undefined;
  const { rules, business, ...page } = value;
  return { ...page, ...rules, ...business } as Record<string, unknown>;
};
/** What the form had open, which may hold values the rules no longer allow. */
const wasInput = z.object({ rules: z.record(z.string(), z.unknown()).optional(), business: z.record(z.string(), z.unknown()).optional() }).catchall(z.unknown()).optional();
// Fields that only make sense as a set: a GST number with being registered, a
// shortest booking with the longest one.
const together = [['gstRegistrationStatus', 'gstRegistrationNumber', 'pricesIncludeGst'], ['minBookingMinutes', 'maxBookingMinutes']];

settingsRouter.patch('/settings', requirePermission('SETTINGS'), asyncRoute<TeamRequest>(async (req, res) => {
  const { was, ...input } = updateInput.extend({ was: wasInput }).parse(req.body);
  const { rules, business, ...page } = input;
  const businessId = req.club.id;
  try {
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Business" WHERE id = ${businessId} FOR NO KEY UPDATE`;
      const before = await tx.business.findUniqueOrThrow({ where: { id: businessId } });
      const asked: Partial<typeof before> = { ...page, ...rules, ...business };
      // Only a GST-registered business has these two.
      const gstStatus = asked.gstRegistrationStatus ?? before.gstRegistrationStatus;
      if (gstStatus !== 'REGISTERED') Object.assign(asked, { gstRegistrationNumber: null, pricesIncludeGst: gstStatus === 'NOT_REGISTERED' ? false : null });
      if ((asked.maxBookingMinutes ?? before.maxBookingMinutes) < (asked.minBookingMinutes ?? before.minBookingMinutes)) {
        throw new HttpError(400, 'The longest booking cannot be shorter than the shortest one');
      }
      const data = changesTo('These settings', before, asked, flat(was), together);
      const changed = Object.keys(data) as Array<keyof typeof before>;
      if (!changed.length) return;
      const stillBookable = await keepsWhatApprovalRequired(tx, businessId);
      await tx.business.update({ where: { id: businessId }, data });
      await stillBookable();
      await recordAudit(tx, req.auth.user, {
        businessId, action: 'club.settings', resourceType: 'club', resourceId: businessId,
        summary: changed.length === 1 && changed[0] === 'slug' ? `Changed the club’s web address to /c/${data.slug}` : `Changed the club’s ${listed(changed.map(key => labels[key] ?? key))}`,
      });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw slugTaken();
    // The form shows settings in their own shape, so that is what comes back.
    if (error instanceof HttpError && error.details.code === 'CHANGED_SINCE') throw new HttpError(409, error.message, { code: 'CHANGED_SINCE', latest: await settingsJson(businessId) });
    throw error;
  }
  // Answered by id: after a new web address the one in this request is gone.
  res.json(await settingsJson(businessId));
}));

/** What a club still needs before it can go live, in words, or null when nothing.
 * Publishing and operator restoration both ask this. */
export async function stillNeeded(businessId: string, db: Prisma.TransactionClient = prisma) {
  const missing = (await settingsJson(businessId, db)).checklist.filter(item => item.required && !item.done);
  return missing.length ? listed(missing.map(({ label }) => label[0]!.toLowerCase() + label.slice(1))) : null;
}

const publishLimit = personRateLimit({ name: 'club-publish', windowMs: 60 * 60_000, limit: 30, message: { error: 'You have tried publishing many times. Please try again in an hour.' } });
settingsRouter.post('/submit', requirePermission('SETTINGS'), publishLimit, asyncRoute<TeamRequest>(async (req, res) => {
  z.object({}).strict().parse(req.body ?? {});
  const businessId = req.club.id;
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Business" WHERE id = ${businessId} FOR NO KEY UPDATE`;
    const club = await tx.business.findUniqueOrThrow({ where: { id: businessId } });
    if (club.status !== 'DRAFT' && club.status !== 'PENDING') throw new HttpError(409, 'This club cannot be published. Reload the page to see where it stands.');
    const missing = await stillNeeded(businessId, tx);
    if (missing) throw new HttpError(409, `Finish these first: ${missing}.`);
    await tx.business.update({ where: { id: businessId }, data: { status: 'LIVE', submittedAt: club.submittedAt ?? new Date(), approvedAt: new Date(), statusNote: '' } });
    await recordAudit(tx, req.auth.user, { businessId, action: 'club.published', resourceType: 'club', resourceId: businessId, summary: 'Published the club' });
    const owners = await tx.clubMember.findMany({ where: { businessId, isOwner: true, userId: { not: req.auth.user.id } } });
    await notify(tx, owners.map(member => member.userId), {
      type: 'CLUB_STATUS', businessId, title: 'Your club is live', body: `${club.name} is published. Players can now find it.`, href: `/manage/${club.slug}`,
      email: { key: `club-published:${businessId}`, essential: true, actionLabel: 'Open your club' },
    });
  });
  res.json(await settingsJson(businessId));
}));

settingsRouter.get('/audit', requirePermission('SETTINGS'), asyncRoute<TeamRequest>(async (req, res) => {
  const { cursor, take } = pageQuery.parse(req.query);
  const where: Prisma.BusinessAuditEventWhereInput = { businessId: req.club.id, ...historyFor(req.member) };
  // Another club's history row, or one this person may not read, starts no page.
  const from = await pageFrom(cursor, id => prisma.businessAuditEvent.findFirst({ where: { AND: [where, { id }] }, select: { id: true } }));
  if (!from) { res.json(emptyPage); return; }
  const rows = await prisma.businessAuditEvent.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: take + 1, ...from });
  res.json(pageOf(rows, take, (row): AuditItem => ({ id: row.id, actorName: row.actorName, summary: row.summary, createdAt: row.createdAt.toISOString() })));
}));
