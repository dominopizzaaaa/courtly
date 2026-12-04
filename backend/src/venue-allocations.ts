import { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

type AllocationTarget = {
  businessId: string;
  locationId: string;
  unitId: string;
  unitName: string;
  startAt: Date;
  endAt: Date;
};

export async function lockVenueUnits(tx: Tx, unitIds: string[]) {
  for (const unitId of [...new Set(unitIds)].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`venue-unit:${unitId}`}, 0))`;
  }
}

export const NO_CLASS_UNIT_MESSAGE = 'This venue has no active court or resource available for classes';
export type ClassUnit = {
  id: string; name: string; locationId: string;
  allocations: Array<{ bookingId: string | null; startAt: Date; endAt: Date }>;
};

/**
 * Active units with the live allocations that overlap the window, in the order
 * Classes are assigned to them. With `lock`, allocations are read only after
 * every unit is locked, so the chosen unit stays free until the caller commits.
 */
export async function loadClassUnits(
  tx: Tx, locationIds: string[], window: { startAt: Date; endAt: Date }, { lock = false } = {},
): Promise<ClassUnit[]> {
  const units = await tx.venueUnit.findMany({
    where: { locationId: { in: locationIds }, active: true },
    select: { id: true, name: true, locationId: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  if (!units.length) return [];
  if (lock) await lockVenueUnits(tx, units.map(unit => unit.id));
  const allocations = await tx.venueUnitAllocation.findMany({
    where: {
      unitId: { in: units.map(unit => unit.id) }, status: 'ACTIVE',
      startAt: { lt: window.endAt }, endAt: { gt: window.startAt },
    },
    select: { unitId: true, bookingId: true, startAt: true, endAt: true },
  });
  return units.map(unit => ({ ...unit, allocations: allocations.filter(allocation => allocation.unitId === unit.id) }));
}

export async function reserveBookingUnit(tx: Tx, target: AllocationTarget & { bookingId: string }) {
  await tx.venueUnitAllocation.create({ data: {
    businessId: target.businessId, locationId: target.locationId, unitId: target.unitId,
    bookingId: target.bookingId, startAt: target.startAt, endAt: target.endAt,
    source: 'BOOKING', unitName: target.unitName,
  } });
}

export async function replaceBookingUnit(
  tx: Tx,
  target: AllocationTarget & { bookingId: string },
) {
  const now = new Date();
  await tx.venueUnitAllocation.updateMany({
    where: { bookingId: target.bookingId, status: 'ACTIVE' },
    data: { status: 'RELEASED', releasedAt: now },
  });
  await reserveBookingUnit(tx, target);
}

export async function releaseBookingUnit(tx: Tx, bookingId: string) {
  await tx.venueUnitAllocation.updateMany({
    where: { bookingId, status: 'ACTIVE' },
    data: { status: 'RELEASED', releasedAt: new Date() },
  });
}

export async function reserveRentalUnit(
  tx: Tx,
  target: AllocationTarget & { reservationId: string },
) {
  await tx.venueUnitAllocation.create({ data: {
    businessId: target.businessId, locationId: target.locationId, unitId: target.unitId,
    reservationId: target.reservationId, startAt: target.startAt, endAt: target.endAt,
    source: 'RENTAL', unitName: target.unitName,
  } });
}

export async function releaseRentalUnit(tx: Tx, reservationId: string) {
  await tx.venueUnitAllocation.updateMany({
    where: { reservationId, status: 'ACTIVE' },
    data: { status: 'RELEASED', releasedAt: new Date() },
  });
}

export function isVenueAllocationConflict(error: unknown) {
  const detail = error instanceof Prisma.PrismaClientKnownRequestError
    ? `${error.message} ${JSON.stringify(error.meta ?? {})}`
    : error instanceof Error ? error.message : '';
  return /VenueUnitAllocation_active_unit_overlap|23P01|exclusion constraint/u.test(detail);
}
