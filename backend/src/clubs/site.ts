import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { optionalAuth } from '../auth.js';
import type { ClubCard, ClubSite, CoachingHourOffer } from '../contract.js';
import { prisma } from '../db.js';
import { asyncRoute, HttpError, type AuthRequest } from '../http.js';
import { currentBundleOffer } from '../money/coaching-bundles.js';
import { emptyPage, pageFrom, pageOf, pageQuery } from '../paging.js';
import { onlinePaymentAvailable } from '../payments/connect.js';
import {
  byOrder, classTypeJson, coachingTypeInclude, coachingTypeJson, imageFields, imageJson, outletInclude, outletJson, packageJson, passPlanInclude, passPlanJson,
  tierInclude, tierJson,
} from './json.js';

/** What anyone may read about a club: the directory and its own page. */
export const siteRouter = Router();

siteRouter.get('/clubs', asyncRoute(async (req, res) => {
  const { search, cursor, take } = pageQuery.extend({ search: z.string().trim().max(80).default('') }).parse(req.query);
  const contains = { contains: search, mode: 'insensitive' } as const;
  const where: Prisma.BusinessWhereInput = { status: 'LIVE', ...(search ? { OR: [
    { name: contains }, { tagline: contains }, { outlets: { some: { active: true, OR: [{ name: contains }, { address: contains }] } } },
  ] } : {}) };
  // A hidden club's id would otherwise show where its name sorts.
  const from = await pageFrom(cursor, id => prisma.business.findFirst({ where: { AND: [where, { id }] }, select: { id: true } }));
  if (!from) { res.json(emptyPage); return; }
  const clubs = await prisma.business.findMany({
    where, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: take + 1, ...from,
    include: {
      images: { where: { kind: { in: ['LOGO', 'COVER'] } }, select: imageFields },
      outlets: { where: { active: true }, orderBy: byOrder, select: { name: true, address: true } },
      tiers: { where: { active: true }, orderBy: { hourlyPrice: 'asc' }, take: 1, select: { hourlyPrice: true } },
    },
  });
  res.json(pageOf(clubs, take, (club): ClubCard => {
    const image = (kind: 'LOGO' | 'COVER') => { const found = club.images.find(candidate => candidate.kind === kind); return found ? imageJson(found).url : null; };
    return {
      slug: club.slug, name: club.name, tagline: club.tagline, brandColor: club.brandColor, logoUrl: image('LOGO'), coverUrl: image('COVER'),
      outlets: club.outlets, fromHourlyPrice: club.tiers[0]?.hourlyPrice ?? null,
    };
  }));
}));

const active = { where: { active: true }, orderBy: byOrder };
const siteInclude = {
  images: { select: imageFields, orderBy: byOrder },
  outlets: { ...active, include: outletInclude },
  tiers: { ...active, include: tierInclude },
  classTypes: active,
  coachingTypes: { ...active, include: coachingTypeInclude },
  packages: active,
  passPlans: { ...active, include: passPlanInclude },
  members: { where: { active: true, isCoach: true }, orderBy: byOrder, include: {
    coachTier: { select: { id: true, price: true, name: true, hourlyPrice: true, hourBundleMinutes: true, hourBundleCredits: true, bundleTypeId: true, bundleSessions: true, bundleCredits: true } },
    user: { select: { name: true } },
  } },
  paymentAccount: true,
} satisfies Prisma.BusinessInclude;

/** Everything the club pages need except live times, in one load. */
siteRouter.get('/clubs/:slug', optionalAuth, asyncRoute<Partial<AuthRequest> & AuthRequest>(async (req, res) => {
  const club = await prisma.business.findUnique({ where: { slug: String(req.params.slug) }, include: siteInclude });
  // The team can look at its page before it is public. To everyone else a club
  // that is not live does not exist.
  if (!club || (club.status !== 'LIVE' && !(req.auth && await prisma.clubMember.findFirst({
    where: { businessId: club.id, userId: req.auth.user.id, active: true }, select: { id: true },
  })))) throw new HttpError(404, 'Club not found');
  const images = club.images.map(imageJson);
  const coachingHourOffers = new Map<string, CoachingHourOffer>();
  if (club.status === 'LIVE') for (const member of club.members) {
    const tier = member.coachTier;
    if (!tier || tier.hourlyPrice === null) continue;
    const listed = coachingHourOffers.get(tier.id);
    if (listed) {
      listed.memberIds.push(member.id);
      continue;
    }
    const offer = currentBundleOffer(tier, null);
    if (offer?.minutes !== undefined) coachingHourOffers.set(tier.id, {
      tierId: tier.id, tierName: tier.name, hourlyPrice: tier.hourlyPrice,
      minutes: offer.minutes, credits: offer.credits, memberIds: [member.id],
    });
  }
  res.json({
    slug: club.slug, name: club.name, status: club.status, tagline: club.tagline, description: club.description, brandColor: club.brandColor,
    logoUrl: images.find(image => image.kind === 'LOGO')?.url ?? null, coverUrl: images.find(image => image.kind === 'COVER')?.url ?? null,
    gallery: images.filter(image => image.kind === 'GALLERY').map(({ url, alt }) => ({ url, alt })),
    publicEmail: club.publicEmail, publicPhone: club.publicPhone, whatsapp: club.whatsapp, websiteUrl: club.websiteUrl,
    timezone: club.timezone, currency: club.currency,
    rules: {
      minBookingMinutes: club.minBookingMinutes, maxBookingMinutes: club.maxBookingMinutes, noticeMinutes: club.noticeMinutes, advanceDays: club.advanceDays,
      tableCancelHours: club.tableCancelHours, classCancelHours: club.classCancelHours, coachingCancelHours: club.coachingCancelHours,
    },
    outlets: club.outlets.map(outletJson), tiers: club.tiers.map(tierJson),
    classTypes: club.classTypes.map(classTypeJson), coachingTypes: club.coachingTypes.map(type => coachingTypeJson(type, club.members)),
    coaches: club.members.map(member => ({
      memberId: member.id, ...(member.coachTier && { tierName: member.coachTier.name, ...(member.coachTier.hourlyPrice !== null && { hourlyPrice: member.coachTier.hourlyPrice }) }), name: member.user.name, title: member.coachTitle, bio: member.coachBio, photoUrl: images.find(image => image.memberId === member.id)?.url ?? null,
    })),
    coachingHourOffers: [...coachingHourOffers.values()].sort((a, b) => b.hourlyPrice - a.hourlyPrice || a.tierName.localeCompare(b.tierName)),
    packages: club.packages.map(packageJson), passPlans: club.passPlans.map(passPlanJson),
    onlinePayment: onlinePaymentAvailable(club),
  } satisfies ClubSite);
}));
