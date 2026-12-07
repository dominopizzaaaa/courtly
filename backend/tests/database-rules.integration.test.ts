import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db.js';
import { closeCreditLot, creditBalance, creditsHeldByPlace, grantCredits, returnCredits, spendCredits } from '../src/money/credits.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { inspectSchema, REQUIRED_RULES } from '../src/schema-health.js';
import { signIn } from './helpers/session.js';

let sample: SampleClub;
const hour = (n: number) => new Date(Date.UTC(2030, 0, 7, n));
beforeAll(async () => { sample = await prisma.$transaction(tx => createSampleClub(tx)); });
afterAll(() => prisma.$disconnect());

function book(start: number, end: number, tableIndex: number, extra: { coach?: boolean } = {}) {
  return prisma.booking.create({ data: {
    businessId: sample.club.id, outletId: sample.outlet.id, startAt: hour(start), endAt: hour(end),
    ...(extra.coach
      ? { kind: 'COACHING' as const, coachingTypeId: sample.coachingType.id, coachMemberId: sample.coachMember.id, coachUserId: sample.coach.id }
      : { kind: 'TABLE' as const }),
    tables: { create: [{ tableId: sample.tables[tableIndex]!.id, startAt: hour(0), endAt: hour(1) }] },
  } });
}

it('reports a complete schema', async () => { expect(await inspectSchema(prisma)).toEqual({ ready: true, missing: [] }); });
it('watches the rules that keep emails, calendar copies, club players, pictures and price names single', () => {
  expect(Object.values(REQUIRED_RULES).flat()).toEqual(expect.arrayContaining([
    'OutboundDelivery_channel_dedupeKey_recipientKey_key', 'CalendarSyncJob_bookingId_key', 'CalendarEventProjection_connectionId_bookingId_key', 'ClubImage_shape_check',
    'ClubImage_one_logo', 'ClubImage_one_cover', 'ClubImage_one_per_coach', 'TableTier_businessId_name_key', 'Business_rules_check', 'ClubPlayer_businessId_userId_key',
  ]));
});
it('watches the rules whose refusal the code turns into an answer: one open privacy request of a kind, one Google Calendar a person, one person a Google account', () => {
  expect(REQUIRED_RULES.indexes).toEqual(expect.arrayContaining(['PrivacyRequest_one_open_type_per_subject', 'CalendarConnection_userId_key', 'CalendarConnection_provider_providerAccountId_key']));
});
it('names every rule that is missing, so the API refuses to start', async () => {
  const undone = new Error('undone');
  const without = async (name: string, drop: (table: string) => string) => {
    let missing: string[] = [];
    await prisma.$transaction(async tx => {
      const [found] = await tx.$queryRaw<Array<{ table: string }>>`
        SELECT conrelid::regclass::text AS table FROM pg_constraint WHERE conname = ${name}
        UNION ALL SELECT tgrelid::regclass::text FROM pg_trigger WHERE tgname = ${name} UNION ALL SELECT indrelid::regclass::text FROM pg_index WHERE indexrelid::regclass::text = ${`"${name}"`}`;
      await tx.$executeRawUnsafe(drop(found!.table));
      ({ missing } = await inspectSchema(tx));
      throw undone;
    }).catch(error => { if (error !== undone) throw error; });
    expect(missing).toEqual([name]);
  };
  for (const name of REQUIRED_RULES.constraints) await without(name, table => `ALTER TABLE ${table} DROP CONSTRAINT "${name}"`);
  for (const name of REQUIRED_RULES.triggers) await without(name, table => `DROP TRIGGER "${name}" ON ${table}`);
  for (const name of REQUIRED_RULES.indexes) await without(name, () => `DROP INDEX "${name}"`);
});

it('keeps legacy staff receipts and requires complete fingerprints for new receipts', async () => {
  const data = { businessId: sample.club.id, idempotencyKey: 'legacy-receipt' };
  await prisma.staffWrite.create({ data });
  for (const extra of [{ requestHash: 'a'.repeat(64) }, { resultId: 'one' }, { requestHash: 'invalid', resultId: 'one' }, { requestHash: 'a'.repeat(64), resultId: '' }]) {
    await expect(prisma.staffWrite.create({ data: { ...data, idempotencyKey: JSON.stringify(extra), ...extra } })).rejects.toThrow(/StaffWrite_receipt_shape_check/);
  }
  const receipt = { ...data, idempotencyKey: 'complete-receipt', requestHash: 'b'.repeat(64), resultId: 'original-result' };
  await prisma.staffWrite.create({ data: receipt });
  await expect(prisma.staffWrite.create({ data: receipt })).rejects.toMatchObject({ code: 'P2002' });
});

describe('double booking', () => {
  it('is impossible for a table, but back-to-back is fine', async () => {
    const first = await book(1, 3, 0);
    await expect(book(2, 4, 0)).rejects.toThrow(/BookingTable_no_overlap/);
    const next = await book(3, 4, 0);
    // Moving a booking moves its table hold, and cancelling releases it.
    await expect(prisma.booking.update({ where: { id: next.id }, data: { startAt: hour(2) } })).rejects.toThrow(/BookingTable_no_overlap/);
    await prisma.booking.update({ where: { id: first.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
    await prisma.booking.update({ where: { id: next.id }, data: { startAt: hour(2) } });
  });
  it('is impossible for a coach on two different tables', async () => {
    await book(5, 6, 1, { coach: true });
    await expect(book(5, 6, 2, { coach: true })).rejects.toThrow(/Booking_coach_no_overlap/);
  });
  it('refuses a table from another outlet', async () => {
    const other = await prisma.$transaction(tx => createSampleClub(tx));
    const booking = await book(7, 8, 3);
    await expect(prisma.bookingTable.create({ data: { bookingId: booking.id, tableId: other.tables[0]!.id, startAt: hour(7), endAt: hour(8) } })).rejects.toThrow(/own outlet/);
  });
});

describe('credits', () => {
  const holder = () => ({ businessId: sample.club.id, userId: sample.player.id });
  const place = async () => {
    const booking = await prisma.booking.create({ data: { businessId: sample.club.id, outletId: sample.outlet.id, kind: 'TABLE', startAt: hour(9), endAt: hour(10) } });
    return prisma.place.create({ data: { businessId: sample.club.id, bookingId: booking.id, userId: sample.player.id, status: 'CONFIRMED', method: 'CREDITS', price: 5000 } });
  };
  it('spends the soonest to expire first and returns to the same lots', async () => {
    const soon = new Date(Date.now() + 5 * 86_400_000);
    const lot = await prisma.$transaction(tx => grantCredits(tx, holder(), { amount: 3000, source: 'ADMIN', label: 'Promo', usableFor: [], expiresAt: soon }));
    const { id } = await place();
    await prisma.$transaction(tx => spendCredits(tx, holder(), 'TABLE', 5000, id));
    expect((await prisma.creditLot.findUniqueOrThrow({ where: { id: lot.id } })).remaining).toBe(0);
    expect(await creditBalance(prisma, holder(), null)).toBe(18000);
    // A cheaper move keeps the never-expiring credits; the rest follows, once.
    expect(await prisma.$transaction(tx => returnCredits(tx, holder(), id, { amount: 1000 }))).toBe(1000);
    expect(await creditsHeldByPlace(prisma, id)).toBe(4000);
    expect(await prisma.$transaction(tx => returnCredits(tx, holder(), id))).toBe(4000);
    expect(await prisma.$transaction(tx => returnCredits(tx, holder(), id))).toBe(0);
    expect(await creditBalance(prisma, holder(), null)).toBe(23000);
  });
  it('gives returned credits 30 days when their lot has expired', async () => {
    const lot = await prisma.$transaction(tx => grantCredits(tx, holder(), { amount: 1000, source: 'ADMIN', label: 'Old', usableFor: [], expiresAt: new Date(Date.now() + 60_000) }));
    const { id } = await place();
    await prisma.$transaction(tx => spendCredits(tx, holder(), 'TABLE', 1000, id));
    const later = new Date(Date.now() + 10 * 86_400_000);
    await prisma.$transaction(tx => returnCredits(tx, holder(), id, { now: later }));
    const after = await prisma.creditLot.findUniqueOrThrow({ where: { id: lot.id } });
    expect(after.expiresAt!.getTime()).toBe(later.getTime() + 30 * 86_400_000);
    expect(await prisma.$transaction(tx => closeCreditLot(tx, lot.id, 'EXPIRE'))).toBe(1000);
  });
  it('keeps limited credits for what the club allowed', async () => {
    const other = await prisma.$transaction(tx => createSampleClub(tx));
    const who = { businessId: other.club.id, userId: other.player.id };
    await prisma.$transaction(tx => grantCredits(tx, who, { amount: 14400, source: 'ADMIN', label: 'Tables only', usableFor: ['TABLE'], expiresAt: null }));
    expect(await creditBalance(prisma, who, null)).toBe(34400);
    expect(await creditBalance(prisma, who, 'TABLE')).toBe(34400);
    expect(await creditBalance(prisma, who, 'COACHING')).toBe(20000);
    const booking = await prisma.booking.create({ data: { businessId: other.club.id, outletId: other.outlet.id, kind: 'TABLE', startAt: hour(9), endAt: hour(10) } });
    const { id } = await prisma.place.create({ data: { ...who, bookingId: booking.id, status: 'CONFIRMED', method: 'CREDITS', price: 1200 } });
    await expect(prisma.$transaction(tx => spendCredits(tx, who, 'COACHING', 20100, id))).rejects.toThrow(/not enough credits/);
    // A table uses the limited credits first, so the flexible ones last longer.
    await prisma.$transaction(tx => spendCredits(tx, who, 'TABLE', 1200, id));
    expect(await creditBalance(prisma, who, 'COACHING')).toBe(20000);
    expect(await creditBalance(prisma, who, 'TABLE')).toBe(33200);
  });
  it('refuses overspending and any balance without history', async () => {
    const { id } = await place();
    await expect(prisma.$transaction(tx => spendCredits(tx, holder(), 'TABLE', 9_999_999, id))).rejects.toThrow(/not enough credits/);
    const lot = await prisma.creditLot.findFirstOrThrow({ where: holder() });
    await expect(prisma.creditLot.update({ where: { id: lot.id }, data: { remaining: { increment: 1 } } })).rejects.toThrow(/does not match/);
    await expect(prisma.creditEntry.updateMany({ where: { lotId: lot.id }, data: { delta: 1 } })).rejects.toThrow(/cannot be changed/);
  });
});

it('gives each person exactly their role', async () => {
  const coach = await signIn(sample.coach);
  const me = (await coach.get('/api/auth/me')).body;
  expect(me.clubs).toEqual([expect.objectContaining({ slug: sample.club.slug, isCoach: true, isOwner: false, permissions: [] })]);
  const owner = await signIn(sample.owner);
  expect((await owner.get('/api/auth/me')).body.clubs[0].permissions).toHaveLength(6);
});
