import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Prisma } from '@prisma/client';
import { CURRENT_LEGAL_POLICY_SET_HASH, CURRENT_PRIVACY_NOTICE_VERSION, CURRENT_TERMS_VERSION } from './legal-policy.js';
import { grantCredits } from './money/credits.js';

type Tx = Prisma.TransactionClient;
export const SAMPLE_PASSWORD = 'courtly-sample';
const passwordHash = bcrypt.hashSync(SAMPLE_PASSWORD, 4);

export function createPerson(tx: Tx, name: string, email = `${name.toLowerCase().replace(/[^a-z]+/g, '.')}.${randomBytes(4).toString('hex')}@sample.test`) {
  const at = new Date();
  return tx.user.create({ data: {
    name, email, emailVerifiedAt: at, phone: '+65 8000 0000', passwordHash, ageConfirmedAt: at,
    termsAcceptedVersion: CURRENT_TERMS_VERSION, termsAcceptedAt: at, privacyNoticeAcceptedVersion: CURRENT_PRIVACY_NOTICE_VERSION,
    privacyNoticeAcceptedAt: at, signupPolicySetHash: CURRENT_LEGAL_POLICY_SET_HASH,
  } });
}

/** A complete live club for local development, tests and browser journeys.
 * Prices follow the agreed example: S$12, S$14 and S$16 an hour. */
export async function createSampleClub(tx: Tx, options: { slug?: string; emailDomain?: string } = {}) {
  const slug = options.slug ?? `sample-club-${randomBytes(4).toString('hex')}`;
  const email = (who: string) => (options.emailDomain ? `${who}@${options.emailDomain}` : undefined);
  const owner = await createPerson(tx, 'Olivia Owner', email('owner'));
  const coach = await createPerson(tx, 'Chen Coach', email('coach'));
  const player = await createPerson(tx, 'Pat Player', email('player'));
  const club = await tx.business.create({ data: {
    slug, name: 'Bukit Merah Table Tennis', status: 'LIVE', approvedAt: new Date(), tagline: 'Tables, classes and coaching near Redhill',
    description: 'Eight tournament tables, small group classes and friendly coaches.', publicEmail: 'hello@sample.test', whatsapp: '6580000000',
    legalName: 'Bukit Merah Table Tennis Pte. Ltd.', registrationNumber: '202600001A', supportEmail: 'hello@sample.test',
    supportAddress: '1 Sample Road, Singapore 150001', gstRegistrationStatus: 'NOT_REGISTERED', pricesIncludeGst: false,
  } });
  const businessId = club.id;
  const ownerMember = await tx.clubMember.create({ data: { businessId, userId: owner.id, isOwner: true } });
  const coachMember = await tx.clubMember.create({ data: { businessId, userId: coach.id, isCoach: true, coachTitle: 'Head coach', coachBio: 'Former national player.' } });
  await tx.clubPlayer.create({ data: { businessId, userId: player.id } });

  const outlet = await tx.outlet.create({ data: {
    businessId, name: 'Bukit Merah', address: '1 Sample Road, Singapore 150001', directions: '10 minutes from Redhill MRT.',
    openingHours: { create: [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, startMinute: 8 * 60, endMinute: 22 * 60 })) },
  } });
  const floor = await tx.floor.create({ data: { outletId: outlet.id, name: 'Main hall', width: 2000, height: 1400, decorations: [
    { id: 'door', type: 'DOOR', x: 1000, y: 1400, width: 160, rotation: 0 }, { id: 'desk', type: 'LABEL', x: 1500, y: 1330, text: 'Front desk' },
  ] } });
  const tier = (name: string, hourlyPrice: number, color: string, sortOrder: number) => tx.tableTier.create({ data: { businessId, name, hourlyPrice, color, sortOrder } });
  const normal = await tier('Normal', 1200, '#2f7d5b', 0);
  const premium = await tier('Premium', 1400, '#2b5fa8', 1);
  const privateTier = await tier('Private', 1600, '#8a4fa3', 2);
  const tables = [];
  for (let index = 0; index < 8; index += 1) {
    tables.push(await tx.playTable.create({ data: {
      businessId, outletId: outlet.id, floorId: floor.id, number: index + 1,
      tierId: (index < 4 ? normal : index < 7 ? premium : privateTier).id,
      x: 300 + (index % 4) * 460, y: index < 4 ? 400 : 950, rotation: 90,
    } }));
  }
  const classType = await tx.classType.create({ data: {
    businessId, name: 'Beginner class', description: 'Grip, strokes and footwork.', level: 'Beginner', ageGroup: 'Under 16', minutes: 120, capacity: 4, price: 7000, coachPay: 8000,
  } });
  const coachingType = await tx.coachingType.create({ data: { businessId, name: '1-1 coaching', description: 'One hour with a coach, table included.', minutes: 60, price: 8000, coachPay: 5000 } });
  const pack = await tx.package.create({ data: { businessId, name: '10 + 2 hours, Normal table', category: 'Table rental', price: 12000, credits: 14400, validityDays: 180 } });
  const plan = await tx.passPlan.create({ data: {
    businessId, name: 'Off-peak membership', description: 'Unlimited Normal tables on weekday mornings.', price: 15000, durationDays: 30, maxBookingsPerDay: 2,
    windows: [{ weekdays: [1, 2, 3, 4, 5], startMinute: 8 * 60, endMinute: 12 * 60 }], tiers: { create: [{ tierId: normal.id }] },
  } });
  await grantCredits(tx, { businessId, userId: player.id }, { amount: 20000, source: 'ADMIN', label: 'Welcome credits', usableFor: [], expiresAt: null });
  return { club, owner, ownerMember, coach, coachMember, player, outlet, floor, tiers: { normal, premium, private: privateTier }, tables, classType, coachingType, package: pack, passPlan: plan };
}
export type SampleClub = Awaited<ReturnType<typeof createSampleClub>>;
