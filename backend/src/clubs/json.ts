import { createHash } from 'node:crypto';
import { coachedTerms, hourlyAmount } from '../pricing.js';
import type { Closure as ClosureRow, Prisma } from '@prisma/client';
import type {
  ClassType, Closure, ClubImage, CoachingType, FloorMap, ManageOutlet, MapDecoration, OutletSite, PackageOffer, PassPlan, Tier, TimeWindow,
} from '../contract.js';
import { clubImageUrl } from '../images.js';

/** Rows to contract shapes. The public page and the club tools share these, so
 * a tier or an outlet cannot look different on each side. */

export const byOrder = [{ sortOrder: 'asc' as const }, { id: 'asc' as const }];
/** Never load `bytes` with a club: that is megabytes. */
export const imageFields = { id: true, kind: true, memberId: true, alt: true } satisfies Prisma.ClubImageSelect;

export const outletInclude = {
  openingHours: { orderBy: [{ weekday: 'asc' }, { startMinute: 'asc' }] },
  floors: { orderBy: byOrder, include: { tables: { where: { active: true }, orderBy: { number: 'asc' } } } },
} satisfies Prisma.OutletInclude;
type OutletRow = Prisma.OutletGetPayload<{ include: typeof outletInclude }>;
export const floorJson = (floor: OutletRow['floors'][number]): FloorMap => ({
  id: floor.id, name: floor.name, width: floor.width, height: floor.height,
  // Only map.ts writes this column, after checking every entry.
  decorations: floor.decorations as unknown as MapDecoration[],
  tables: floor.tables.map(({ id, number, tierId, x, y, rotation }) => ({ id, number, tierId, x, y, rotation })),
});
/** The same for as long as nothing on the map changes. Both the page that edits
 * the map and the save read it from what is stored, so there is no column for it. */
export const mapVersion = (floors: FloorMap[]) => createHash('sha256').update(JSON.stringify(floors)).digest('base64url');
export const outletJson = (outlet: OutletRow): OutletSite => ({
  id: outlet.id, name: outlet.name, address: outlet.address, directions: outlet.directions, mapsUrl: outlet.mapsUrl,
  openingHours: outlet.openingHours.map(({ weekday, startMinute, endMinute }) => ({ weekday, startMinute, endMinute })),
  floors: outlet.floors.map(floorJson),
});

export const closureJson = ({ id, startAt, endAt, reason }: ClosureRow): Closure => ({ id, startAt: startAt.toISOString(), endAt: endAt.toISOString(), reason });
/** Closures that are over say nothing useful, so they are left out. */
export const manageOutletInclude = () => ({
  ...outletInclude, closures: { where: { endAt: { gt: new Date() } }, orderBy: { startAt: 'asc' } },
} satisfies Prisma.OutletInclude);
type ManageOutletRow = Prisma.OutletGetPayload<{ include: ReturnType<typeof manageOutletInclude> }>;
/** `bookings` says how many are still on each closure, by its id. */
export function manageOutletJson(outlet: ManageOutletRow, bookings: Map<string, number>): ManageOutlet {
  const site = outletJson(outlet);
  return { ...site, active: outlet.active, closures: outlet.closures.map(row => ({ ...closureJson(row), bookings: bookings.get(row.id) ?? 0 })), mapVersion: mapVersion(site.floors) };
}

export const tierInclude = { peakPrices: { orderBy: [{ startMinute: 'asc' }, { id: 'asc' }] } } satisfies Prisma.TableTierInclude;
export const tierJson = (tier: Prisma.TableTierGetPayload<{ include: typeof tierInclude }>): Tier => ({
  id: tier.id, name: tier.name, description: tier.description, color: tier.color, hourlyPrice: tier.hourlyPrice,
  peakPrices: tier.peakPrices.map(({ weekdays, startMinute, endMinute, hourlyPrice }) => ({ weekdays, startMinute, endMinute, hourlyPrice })),
});

export const classTypeJson = (type: Prisma.ClassTypeGetPayload<object>): ClassType => ({
  id: type.id, name: type.name, description: type.description, level: type.level, ageGroup: type.ageGroup,
  minutes: type.minutes, capacity: type.capacity, price: type.price, requiresApproval: type.requiresApproval,
});

/** Another price for one coach. Someone who no longer coaches has none. */
export const coachingTypeInclude = {
  coachRates: { where: { price: { not: null }, member: { active: true, isCoach: true } }, select: { memberId: true, price: true }, orderBy: { memberId: 'asc' } },
} satisfies Prisma.CoachingTypeInclude;
export const coachingTypeJson = (type: Prisma.CoachingTypeGetPayload<{ include: typeof coachingTypeInclude }>, members?: Array<{ id: string; coachTier: { price: number; hourlyPrice: number | null } | null }>): CoachingType => ({
  id: type.id, name: type.name, description: type.description, minutes: type.minutes, price: type.price, tierId: type.tierId,
  coachPrices: members ? effectiveCoachPrices(type, members) : type.coachRates.map(rate => ({ memberId: rate.memberId, price: rate.price! })),
});

function effectiveCoachPrices(type: Parameters<typeof coachingTypeJson>[0], members: NonNullable<Parameters<typeof coachingTypeJson>[1]>) {
  const terms = { ...type, coachRates: type.coachRates.map(rate => ({ ...rate, coachPay: null })) };
  return members.flatMap(member => {
    const hourly = member.coachTier?.hourlyPrice ?? null;
    const price = hourly === null ? coachedTerms(terms, member.id, member.coachTier?.price).price : hourlyAmount(hourly, type.minutes);
    return price === type.price ? [] : [{ memberId: member.id, price }];
  });
}

export const packageJson = (pack: Prisma.PackageGetPayload<object>): PackageOffer => ({
  id: pack.id, name: pack.name, description: pack.description, category: pack.category, price: pack.price, credits: pack.credits, validityDays: pack.validityDays,
  usableFor: pack.usableFor,
});

export const passPlanInclude = { tiers: { select: { tierId: true }, orderBy: { tierId: 'asc' } } } satisfies Prisma.PassPlanInclude;
export const passPlanJson = (plan: Prisma.PassPlanGetPayload<{ include: typeof passPlanInclude }>): PassPlan => ({
  id: plan.id, name: plan.name, description: plan.description, price: plan.price, durationDays: plan.durationDays, maxBookingsPerDay: plan.maxBookingsPerDay,
  windows: plan.windows as unknown as TimeWindow[], tierIds: plan.tiers.map(tier => tier.tierId),
});

export const imageJson = (image: Prisma.ClubImageGetPayload<{ select: typeof imageFields }>): ClubImage =>
  ({ id: image.id, kind: image.kind, memberId: image.memberId, url: clubImageUrl(image.id)!, alt: image.alt });
