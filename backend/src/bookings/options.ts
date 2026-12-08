import type { Business } from '@prisma/client';
import type { BookingOptions, MapDecoration } from '../contract.js';
import { coachingTypeInclude, coachingTypeJson } from '../clubs/json.js';
import { prisma } from '../db.js';

/** What the calendar and its booking form choose from. The public club page has
 * most of this too, but only once the club is live. */
export async function bookingOptions(club: Business): Promise<BookingOptions> {
  const active = { businessId: club.id, active: true };
  const order = [{ sortOrder: 'asc' as const }, { name: 'asc' as const }];
  const [outlets, tiers, classTypes, coachingTypes, coaches] = await Promise.all([
    prisma.outlet.findMany({ where: active, orderBy: order, include: {
      openingHours: { orderBy: [{ weekday: 'asc' }, { startMinute: 'asc' }] }, floors: { orderBy: order, include: { tables: { where: { active: true }, orderBy: { number: 'asc' } } } },
    } }),
    prisma.tableTier.findMany({ where: active, orderBy: order, include: { peakPrices: true } }),
    prisma.classType.findMany({ where: active, orderBy: order }),
    prisma.coachingType.findMany({ where: active, orderBy: order, include: coachingTypeInclude }),
    prisma.clubMember.findMany({ where: { ...active, isCoach: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], include: { coachTier: { select: { price: true, hourlyPrice: true } }, user: { select: { name: true } } } }),
  ]);
  return {
    timezone: club.timezone, currency: club.currency,
    rules: {
      minBookingMinutes: club.minBookingMinutes, maxBookingMinutes: club.maxBookingMinutes, noticeMinutes: club.noticeMinutes, advanceDays: club.advanceDays,
      tableCancelHours: club.tableCancelHours, classCancelHours: club.classCancelHours, coachingCancelHours: club.coachingCancelHours,
    },
    outlets: outlets.map(outlet => ({
      id: outlet.id, name: outlet.name, address: outlet.address, directions: outlet.directions, mapsUrl: outlet.mapsUrl,
      openingHours: outlet.openingHours.map(({ weekday, startMinute, endMinute }) => ({ weekday, startMinute, endMinute })),
      floors: outlet.floors.map(floor => ({
        id: floor.id, name: floor.name, width: floor.width, height: floor.height, decorations: floor.decorations as unknown as MapDecoration[],
        tables: floor.tables.map(({ id, number, tierId, x, y, rotation }) => ({ id, number, tierId, x, y, rotation })),
      })),
    })),
    tiers: tiers.map(tier => ({
      id: tier.id, name: tier.name, description: tier.description, color: tier.color, hourlyPrice: tier.hourlyPrice,
      peakPrices: tier.peakPrices.map(({ weekdays, startMinute, endMinute, hourlyPrice }) => ({ weekdays, startMinute, endMinute, hourlyPrice })),
    })),
    classTypes: classTypes.map(({ id, name, description, level, ageGroup, minutes, capacity, price, requiresApproval }) => ({ id, name, description, level, ageGroup, minutes, capacity, price, requiresApproval })),
    coachingTypes: coachingTypes.map(type => coachingTypeJson(type, coaches)),
    coaches: coaches.map(coach => ({ memberId: coach.id, name: coach.user.name, ...(coach.coachTier && coach.coachTier.hourlyPrice !== null && { hourlyPrice: coach.coachTier.hourlyPrice }) })),
  };
}
