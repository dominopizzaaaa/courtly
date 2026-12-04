import { DateTime } from 'luxon';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { prisma } from './db.js';
import { HttpError, initials, type AccountType } from './http.js';
import { bookingInclude, bookingJson } from './serializers.js';
import { createAccountAlert, createBookingAccountAlerts } from './account-notifications.js';
import { emailDeliveryNote, notifyWorkspace, type WorkspaceEmail } from './notifications.js';
import { notifyCancellation, reapplyPlacePayments } from './refund-review.js';
import { flagPrivateSessionsAfterClub } from './integrity.js';
import { enqueueCalendarSync } from './calendar-sync.js';
import { ensureChatThread, noteSessionCancelled, noteSessionMoved, noteStudentJoined } from './chat-events.js';
import { config } from './config.js';
import { loadClassUnits, NO_CLASS_UNIT_MESSAGE, releaseBookingUnit, replaceBookingUnit, reserveBookingUnit, type ClassUnit } from './venue-allocations.js';
import { ADULT_AGE, ageOnSingaporeDate } from './children-policy.js';
import { withCreditContext } from './credit-ledger.js';

const bookingSelection = {
  serviceId: z.string().min(1), instructorId: z.string().min(1), locationId: z.string().min(1),
  startAt: z.string().datetime({ offset: true }),
  repeatWeeks: z.number().int().min(1).max(12).default(1), packageId: z.string().min(1).optional(), notes: z.string().max(2000).default(''), address: z.string().max(500).default(''),
};
const studentContact = z.object({
  phone: z.string().trim().max(40).optional(),
  parentName: z.string().trim().max(120).optional(),
}).strict();
export const bookingInput = z.object({
  ...bookingSelection,
  studentId: z.string().min(1).optional(),
  student: studentContact.extend({
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().email().transform(s => s.toLowerCase()),
  }).strict().optional(),
}).strict().refine(x => !!x.studentId || !!x.student, { message: 'Student details are required' });
export const publicBookingInput = z.object({
  ...bookingSelection,
  student: studentContact.optional(),
  // Funnel attribution only; it never changes how the booking is made.
  source: z.enum(['DIRECT', 'REBOOK', 'SEARCH']).optional(),
}).strict();
export type BookingInput = z.infer<typeof bookingInput>;
export type PublicBookingInput = z.infer<typeof publicBookingInput>;
export type GuardianBookingInput = Omit<BookingInput, 'studentId' | 'student' | 'packageId'> & {
  studentId?: never;
  student?: never;
  packageId?: never;
};
export type Tx = Prisma.TransactionClient;

export function assertWritableClubBooking(booking: {
  paymentRoute: string;
  business: { kind: string; legacyReadOnly: boolean };
}) {
  if (booking.paymentRoute !== 'CLUB' || booking.business.kind !== 'CLUB' || booking.business.legacyReadOnly) {
    throw new HttpError(409, 'This historical booking is read-only and cannot be changed');
  }
}

type BookingPackage = Prisma.LessonPackageGetPayload<{ include: { services: true } }>;

/**
 * Lock and load one entitlement before consuming it. Marketplace packages use
 * their snapshotted service joins; packages created through the legacy club
 * workflow retain the old nullable serviceId semantics. Rental scope is not a
 * lesson restriction: it is consumed only by the separate venue-reservation
 * flow, so a combined offer can spend its shared credits on either product.
 */
export async function selectEligibleLessonPackage(
  tx: Tx, input: { packageId: string; businessId: string; studentId: string; serviceId: string; sessionDates: Date[] },
): Promise<BookingPackage> {
  await tx.$queryRaw`SELECT id FROM "LessonPackage" WHERE id = ${input.packageId} AND "businessId" = ${input.businessId} FOR UPDATE`;
  const pkg = await tx.lessonPackage.findFirst({
    where: { id: input.packageId, businessId: input.businessId, studentId: input.studentId },
    include: { services: true },
  });
  if (!pkg) throw new HttpError(400, 'Package does not belong to this student or business');
  const refundInProgress = await tx.paymentRefund.findFirst({
    where: {
      payment: { packageId: pkg.id },
      status: { in: ['PENDING', 'SUCCEEDED'] },
    },
    select: { id: true },
  });
  if (refundInProgress) throw new HttpError(409, 'This package is being refunded and cannot be used');
  const coversService = pkg.offerId
    ? pkg.services.some(scope => scope.serviceId === input.serviceId)
    : !pkg.serviceId || pkg.serviceId === input.serviceId;
  if (!coversService) throw new HttpError(400, 'Package does not cover this service');
  if (pkg.offerId && !pkg.paid) throw new HttpError(400, 'Package must be paid before it can be used');
  if (input.sessionDates.some(date => date > pkg.expiresAt) || pkg.expiresAt < new Date()) {
    throw new HttpError(400, 'Package expires before one or more sessions');
  }
  return pkg;
}
/**
 * Who is creating this booking, which decides two things that cannot be
 * derived later: whether the coach still has to accept it, and whose name
 * goes on the audit trail.
 *  - `studentUserId`       the student booked it themselves
 *  - `managedChildUserId`  an authorized guardian booked for this child
 *  - `actor`               a provider created it inside a workspace
 */
export type CreateBookingsOptions =
  // `waitlistEntryId` names the offered waitlist place the student is
  // claiming, so the place held for them is not counted against them.
  | { studentUserId: string; waitlistEntryId?: string }
  | {
      guardianUserId: string;
      guardianAccountType: 'STUDENT' | 'COACH';
      managedChildUserId: string;
    }
  | {
      requireLinkedStudent: true;
      actor?: { userId: string; accountType: AccountType; instructorId: string | null };
    };

/** "CLUB" money runs through the club's books; "DIRECT" goes to the coach. */
export const paymentRouteFor = (business: { kind: string }) => business.kind === 'SOLO' ? 'DIRECT' : 'CLUB';

/**
 * A club may assign a student to a coach without asking the student, but the
 * coach must accept before the lesson counts as confirmed. A coach booking
 * their own session, or a student booking a coach directly in a solo
 * practice, needs no second acceptance from the same person.
 */
export function coachAcceptanceFor(
  options: CreateBookingsOptions,
  instructorId: string,
): 'NOT_REQUIRED' | 'PENDING' {
  if ('studentUserId' in options || 'managedChildUserId' in options) return 'NOT_REQUIRED';
  const actor = options.actor;
  if (!actor) return 'NOT_REQUIRED';
  if (actor.accountType === 'COACH' && actor.instructorId === instructorId) return 'NOT_REQUIRED';
  return 'PENDING';
}

// A roster row by itself is not enough to host a new session. Legacy data can
// retain unclaimed instructors for history and later account connection, but
// only an active membership backed by a registered provider account is
// bookable. Keep this predicate shared by catalog and scheduling entry points
// so a hidden legacy coach cannot still be selected with a crafted request.
export const bookableInstructorWhere = (businessId?: string): Prisma.InstructorWhereInput => ({
  ...(businessId ? { businessId } : {}),
  active: true,
  membership: {
    is: {
      ...(businessId ? { businessId } : {}),
      active: true,
      user: {
        is: {
          passwordHash: { not: null },
          // Only a coach account teaches. A club account is the club itself
          // and never appears on its own roster.
          accountType: 'COACH',
        },
      },
    },
  },
});

export async function lockInstructors(tx: Tx, ids: string[]) {
  const instructorIds = [...new Set(ids)].sort();
  const instructors = await tx.instructor.findMany({
    where: { id: { in: instructorIds } },
    select: { membership: { select: { userId: true } } },
  });
  // A coach is portable across workspaces. Serialize their whole Courtly
  // schedule by global account before retaining the per-roster lock used by
  // existing lifecycle writers and historical, unlinked instructors.
  const coachUserIds = [...new Set(instructors.flatMap(instructor =>
    instructor.membership?.userId ? [instructor.membership.userId] : [],
  ))].sort();
  for (const userId of coachUserIds) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${userId}, 0))`;
  for (const id of instructorIds) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`;
}

async function lockStudents(tx: Tx, userIds: Array<string | null | undefined>) {
  for (const userId of [...new Set(userIds.filter((id): id is string => !!id))].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`student:${userId}`}, 0))`;
  }
}
export function travelMinutes(from: { id: string; travelMinutes: number }, to: { id: string; travelMinutes: number }) {
  return from.id === to.id ? 0 : Math.max(from.travelMinutes, to.travelMinutes);
}
export function hasTimeConflict(candidate: { startAt: Date; endAt: Date; bufferMinutes: number; location: { id: string; travelMinutes: number } }, existing: { startAt: Date; endAt: Date; bufferMinutes: number; location: { id: string; travelMinutes: number } }) {
  const travel = travelMinutes(existing.location, candidate.location) * 60_000;
  if (existing.endAt <= candidate.startAt) return existing.endAt.getTime() + travel + candidate.bufferMinutes * 60_000 > candidate.startAt.getTime();
  if (candidate.endAt <= existing.startAt) return candidate.endAt.getTime() + travel + existing.bufferMinutes * 60_000 > existing.startAt.getTime();
  return true;
}
export function fitsWorkingHours(startAt: Date, endAt: Date, timezone: string, blocks: { dayOfWeek: number; startTime: string; endTime: string }[], buffer = 0) {
  const start = DateTime.fromJSDate(startAt, { zone: timezone }).minus({ minutes: buffer });
  const end = DateTime.fromJSDate(endAt, { zone: timezone });
  if (start.toISODate() !== end.toISODate()) return false;
  return blocks.some(b => {
    if (b.dayOfWeek !== start.weekday % 7) return false;
    const [startHour, startMinute] = b.startTime.split(':').map(Number);
    const [endHour, endMinute] = b.endTime.split(':').map(Number);
    return start.toMillis() >= start.startOf('day').plus({ hours: startHour, minutes: startMinute }).toMillis()
      && end.toMillis() <= end.startOf('day').plus({ hours: endHour, minutes: endMinute }).toMillis();
  });
}
type SchedulingTuple = { businessId: string; serviceId: string; instructorId: string; locationId: string };

/**
 * The live rules for several Class/coach/venue combinations, read with one set
 * of queries however many are asked for. An entry is the HttpError that
 * explains why its combination cannot be booked, so one stale combination does
 * not fail the others.
 */
export async function schedulingContexts(tx: Tx, tuples: SchedulingTuple[]) {
  const ids = (key: keyof SchedulingTuple) => [...new Set(tuples.map(tuple => tuple[key]))];
  const [businesses, services, instructors, locations, blocks, exceptions] = await Promise.all([
    tx.business.findMany({ where: { id: { in: ids('businessId') } } }),
    tx.service.findMany({ where: { id: { in: ids('serviceId') }, active: true }, include: { locations: { include: { instructors: true } } } }),
    tx.instructor.findMany({
      where: { id: { in: ids('instructorId') }, ...bookableInstructorWhere() },
      include: { membership: { select: { userId: true, businessId: true } } },
    }),
    tx.location.findMany({ where: { id: { in: ids('locationId') }, active: true } }),
    tx.availability.findMany({ where: { instructorId: { in: ids('instructorId') }, locationId: { in: ids('locationId') } } }),
    tx.availabilityException.findMany({ where: { instructorId: { in: ids('instructorId') } } }),
  ]);
  return tuples.map(({ businessId, serviceId, instructorId, locationId }) => {
    const business = businesses.find(row => row.id === businessId);
    const service = services.find(row => row.id === serviceId && row.businessId === businessId);
    const instructor = instructors.find(row => row.id === instructorId && row.businessId === businessId
      && row.membership?.businessId === businessId);
    const location = locations.find(row => row.id === locationId && row.businessId === businessId);
    if (!business || !service || !instructor || !location) return new HttpError(404, 'Service, coach or location not found');
    const assignment = service.locations.find(l => l.locationId === locationId && l.instructors.some(i => i.instructorId === instructorId));
    if (!assignment) return new HttpError(400, 'This service is not offered by that coach at this location');
    return {
      business, service, instructor, location, assignment,
      blocks: blocks.filter(row => row.businessId === businessId && row.instructorId === instructorId && row.locationId === locationId),
      exceptions: exceptions.filter(row => row.businessId === businessId && row.instructorId === instructorId),
    };
  });
}
export async function schedulingContext(tx: Tx, businessId: string, serviceId: string, instructorId: string, locationId: string) {
  const [context] = await schedulingContexts(tx, [{ businessId, serviceId, instructorId, locationId }]);
  if (context instanceof HttpError) throw context;
  return context;
}
export type SchedulingContext = Awaited<ReturnType<typeof schedulingContext>>;
type SlotEvaluationOptions = {
  excludeBookingId?: string;
  snapshot?: { duration: number; bufferMinutes: number };
  studentUserIds?: Array<string | null | undefined>;
  /** An offered waitlist entry being accepted; its own held place is free to it. */
  waitlistEntryId?: string;
};
/** The one slot reason that means "full group": the only state a waitlist may be joined in. */
export const GROUP_FULL_REASON = 'This group is full';
type EvaluatedSlot = {
  startAt: Date; endAt: Date; available: boolean; placesRemaining: number;
  reason?: string; groupId?: string; venueUnit?: { id: string; name: string } | null;
  /** The price a joined group was created at, which later catalogue edits do not change. */
  groupPrice?: number;
};

/**
 * Places promised to waitlisted students: OFFERED entries whose deadline has
 * not passed. An expired offer no longer holds anything, even before the
 * worker records it as EXPIRED. The accepting entry is excluded so the
 * student claiming a held place is not blocked by their own hold.
 */
const heldWaitlistOfferWhere = (now: Date, exceptEntryId?: string): Prisma.WaitlistEntryWhereInput => ({
  status: 'OFFERED', offerExpiresAt: { gt: now },
  ...(exceptEntryId ? { id: { not: exceptEntryId } } : {}),
});
export async function countHeldWaitlistOffers(tx: Pick<Tx, 'waitlistEntry'>, bookingId: string, exceptEntryId?: string, now = new Date()) {
  return tx.waitlistEntry.count({ where: { bookingId, ...heldWaitlistOfferWhere(now, exceptEntryId) } });
}

type Interval = { startAt: Date; endAt: Date };
const overlaps = (row: Interval, window: Interval) => row.startAt < window.endAt && row.endAt > window.startAt;
const overlapWhere = (window: Interval) => ({ startAt: { lt: window.endAt }, endAt: { gt: window.startAt } });

// Travel and preparation buffers reach beyond the slot itself, so a coach's
// neighbouring sessions are read a day either side.
const TRAVEL_CONTEXT_MS = 86400_000;
const withTravelContext = (window: Interval): Interval => ({
  startAt: new Date(window.startAt.getTime() - TRAVEL_CONTEXT_MS), endAt: new Date(window.endAt.getTime() + TRAVEL_CONTEXT_MS),
});

/** What the slot decision needs to know about one booking on a coach's schedule. */
const coachBookingQuery = (now: Date, exceptWaitlistEntryId?: string) => ({
  select: {
    id: true, businessId: true, instructorId: true, serviceId: true, locationId: true,
    type: true, status: true, startAt: true, endAt: true, bufferMinutes: true, capacity: true, price: true,
    location: { select: { id: true, travelMinutes: true } },
    _count: { select: {
      participants: { where: { cancelledAt: null } },
      waitlistEntries: { where: heldWaitlistOfferWhere(now, exceptWaitlistEntryId) },
    } },
  },
  // Which of several conflicts is reported must not depend on row order.
  orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
} satisfies Prisma.BookingFindManyArgs);
type CoachBooking = Prisma.BookingGetPayload<ReturnType<typeof coachBookingQuery>>;
type StudentBooking = Interval & { id: string; userIds: string[] };
type BusyInterval = Interval & { userId: string };

/**
 * Where a slot decision gets its facts. Every method may return more rows than
 * the window asks for; decideSlot applies the rules itself. There are two
 * sources: one reads a single slot inside the caller's locks, the other reads
 * a whole range once for read-only availability.
 */
type SlotFacts = {
  now: Date;
  coachBookings(ctx: SchedulingContext, window: Interval): Promise<CoachBooking[]>;
  studentBookings(userIds: string[], window: Interval): Promise<StudentBooking[]>;
  calendarBusy(userIds: string[], window: Interval): Promise<BusyInterval[]>;
  classUnits(location: SchedulingContext['location'], window: Interval): Promise<ClassUnit[]>;
};

/**
 * The only definition of whether a slot can be booked. Availability pages and
 * booking creation both come through here, so a time that is offered is judged
 * by the rules that will accept it. It never queries: facts are asked for only
 * once the cheaper rules have passed.
 */
async function decideSlot(
  ctx: SchedulingContext, startAt: Date, facts: SlotFacts,
  { excludeBookingId, snapshot, studentUserIds }: Pick<SlotEvaluationOptions, 'excludeBookingId' | 'snapshot'> & { studentUserIds: string[] },
): Promise<EvaluatedSlot> {
  const duration = snapshot?.duration ?? ctx.assignment.duration;
  const buffer = snapshot?.bufferMinutes ?? ctx.service.bufferMinutes;
  const endAt = new Date(startAt.getTime() + duration * 60_000);
  const slot = { startAt, endAt };
  const result = (reason: string, placesRemaining = 0, groupId?: string): EvaluatedSlot => ({
    startAt, endAt, available: !reason, placesRemaining, reason: reason || undefined, groupId,
  });
  if (startAt.getTime() < facts.now.getTime() + ctx.service.noticeHours * 3600_000) return result(`At least ${ctx.service.noticeHours} hours notice is required`);
  const local = DateTime.fromJSDate(startAt, { zone: ctx.business.timezone });
  if (ctx.exceptions.some(e => e.date === local.toISODate())) return result('Coach is unavailable on this date');
  if (!fitsWorkingHours(startAt, endAt, ctx.business.timezone, ctx.blocks, buffer)) return result('Outside working hours at this location');
  const travelWindow = withTravelContext(slot);
  const nearby = (await facts.coachBookings(ctx, travelWindow))
    .filter(b => b.id !== excludeBookingId && overlaps(b, travelWindow));
  // Joining an existing group is the only same-time booking that is not a
  // coach conflict. It must remain local to the selected business and roster.
  const group = nearby.find(b => b.businessId === ctx.business.id
    && b.instructorId === ctx.instructor.id
    && ctx.service.type === 'GROUP' && b.type === 'GROUP'
    && b.serviceId === ctx.service.id && b.locationId === ctx.location.id
    && b.startAt.getTime() === startAt.getTime());
  if (group && (group.endAt.getTime() !== endAt.getTime() || group.status === 'COMPLETED')) return result('Existing group has a different duration or is completed');
  const conflict = nearby.find(b => b.id !== group?.id && hasTimeConflict({ startAt, endAt, location: ctx.location, bufferMinutes: buffer }, b));
  if (conflict) return result(conflict.locationId === ctx.location.id ? 'Coach already has a session or preparation buffer' : 'Coach is booked elsewhere or needs travel time');
  if (studentUserIds.length && (await facts.studentBookings(studentUserIds, slot)).some(b =>
    b.id !== excludeBookingId && b.id !== group?.id && overlaps(b, slot)
    && b.userIds.some(userId => studentUserIds.includes(userId)))) {
    return result('Student already has a session at this time');
  }
  // Courtly-authored events are omitted when the worker builds this cache, so
  // the candidate cannot collide with its own projection on a reschedule.
  const coachUserId = ctx.instructor.membership?.userId;
  const calendarUserIds = [...new Set([...(coachUserId ? [coachUserId] : []), ...studentUserIds])];
  const busy = config.googleCalendar.enabled && calendarUserIds.length
    ? (await facts.calendarBusy(calendarUserIds, slot)).filter(interval => overlaps(interval, slot)) : [];
  if (busy.some(interval => interval.userId === coachUserId)) return result('Coach has a conflict in their connected calendar');
  if (busy.some(interval => studentUserIds.includes(interval.userId))) return result('Student has a conflict in their connected calendar');
  // A live waitlist offer holds its place until it expires, so a public
  // booking can never take a place promised to the next waiting student.
  const remaining = group ? group.capacity - group._count.participants - group._count.waitlistEntries : ctx.service.capacity;
  if (remaining <= 0) return result(GROUP_FULL_REASON);
  if (group) return { ...result('', remaining, group.id), groupPrice: group.price };
  if (!ctx.location.classUnitSchedulingEnabled) return { ...result('', remaining), venueUnit: null };
  const units = await facts.classUnits(ctx.location, slot);
  if (!units.length) throw new HttpError(409, NO_CLASS_UNIT_MESSAGE);
  const unit = units.find(candidate => !candidate.allocations.some(allocation => overlaps(allocation, slot)
    && (!excludeBookingId || allocation.bookingId !== excludeBookingId)));
  if (!unit) return result('Every court or resource at this venue is already in use');
  return { ...result('', remaining), venueUnit: { id: unit.id, name: unit.name } };
}

async function loadStudentBookings(tx: Tx, userIds: string[], window: Interval): Promise<StudentBooking[]> {
  const rows = await tx.booking.findMany({
    where: {
      status: { in: ['PENDING', 'CONFIRMED'] }, ...overlapWhere(window),
      participants: { some: { cancelledAt: null, student: { userId: { in: userIds } } } },
    },
    select: {
      id: true, startAt: true, endAt: true,
      participants: {
        where: { cancelledAt: null, student: { userId: { in: userIds } } }, select: { student: { select: { userId: true } } },
      },
    },
  });
  return rows.map(({ participants, ...booking }) => ({
    ...booking, userIds: participants.flatMap(participant => participant.student.userId ?? []),
  }));
}

async function loadCalendarBusy(tx: Tx, userIds: string[], window: Interval, now: Date): Promise<BusyInterval[]> {
  const connections = await tx.calendarConnection.findMany({
    where: { userId: { in: userIds }, status: 'ACTIVE', busyCheckEnabled: true },
    select: {
      userId: true,
      busyIntervals: { where: { expiresAt: { gt: now }, ...overlapWhere(window) }, select: { startAt: true, endAt: true } },
    },
  });
  return connections.flatMap(({ userId, busyIntervals }) => busyIntervals.map(interval => ({ ...interval, userId })));
}

/**
 * Judge one slot against live rows inside the caller's transaction, taking the
 * student and venue-unit locks that make the answer safe to book on. Every
 * write path uses this; read-only availability uses availabilityEvaluator().
 */
export async function evaluateSlot(
  tx: Tx,
  ctx: SchedulingContext,
  startAt: Date,
  optionsOrBookingId: SlotEvaluationOptions | string = {},
  legacySnapshot?: { duration: number; bufferMinutes: number },
) {
  // Accept the old positional form while callers migrate to the options bag.
  const options: SlotEvaluationOptions = typeof optionsOrBookingId === 'string'
    ? { excludeBookingId: optionsOrBookingId, snapshot: legacySnapshot }
    : optionsOrBookingId;
  const studentUserIds = [...new Set(options.studentUserIds?.filter((id): id is string => !!id) ?? [])];
  await lockStudents(tx, studentUserIds);
  const now = new Date();
  return decideSlot(ctx, startAt, {
    now,
    coachBookings: ({ business, instructor }, window) => tx.booking.findMany({
      where: {
        ...(instructor.membership
          ? { instructor: { membership: { is: { userId: instructor.membership.userId } } } }
          : { businessId: business.id, instructorId: instructor.id }),
        status: { not: 'CANCELLED' }, ...overlapWhere(window),
      },
      ...coachBookingQuery(now, options.waitlistEntryId),
    }),
    studentBookings: (userIds, window) => loadStudentBookings(tx, userIds, window),
    calendarBusy: (userIds, window) => loadCalendarBusy(tx, userIds, window, now),
    classUnits: (location, window) => loadClassUnits(tx, [location.id], window, { lock: true }),
  }, { ...options, studentUserIds });
}

/**
 * Read-only availability for many slots. Rows for the whole range are read at
 * most once each, however many slots, coaches or venues are judged, and
 * without locks. The answer is advisory: booking evaluates the slot again
 * through evaluateSlot(). `starts` must cover every time it is asked about.
 */
export function availabilityEvaluator(
  tx: Tx, contexts: SchedulingContext[], starts: Date[],
  options: { studentUserIds?: string[] } = {},
) {
  const now = new Date();
  const studentUserIds = [...new Set(options.studentUserIds ?? [])];
  const times = starts.map(start => start.getTime());
  const [first, last] = [Math.min(...times), Math.max(...times)];
  const longest = Math.max(...contexts.map(ctx => ctx.assignment.duration));
  const range = { startAt: new Date(first), endAt: new Date(last + longest * 60_000) };
  const coachUserIds = [...new Set(contexts.flatMap(ctx => ctx.instructor.membership?.userId ?? []))];

  const once = <T>(load: () => Promise<T>) => {
    let pending: Promise<T> | undefined;
    return () => pending ??= load();
  };
  // A coach is portable, so their schedule spans every roster row they hold.
  // Those rows also say whose schedule each booking belongs to.
  const coachSchedules = once(async () => {
    const rosters = await tx.membership.findMany({
      where: { userId: { in: coachUserIds }, instructorId: { not: null } }, select: { userId: true, instructorId: true },
    });
    const coachByInstructor = new Map([
      ...contexts.map(({ instructor }) => [instructor.id, instructor.membership?.userId ?? instructor.id] as const),
      ...rosters.map(roster => [roster.instructorId!, roster.userId] as const),
    ]);
    const rows = await tx.booking.findMany({
      where: {
        instructorId: { in: [...coachByInstructor.keys()] },
        status: { not: 'CANCELLED' }, ...overlapWhere(withTravelContext(range)),
      },
      ...coachBookingQuery(now),
    });
    const schedules = new Map<string, CoachBooking[]>();
    for (const row of rows) {
      const key = coachByInstructor.get(row.instructorId)!;
      const schedule = schedules.get(key);
      if (schedule) schedule.push(row); else schedules.set(key, [row]);
    }
    return schedules;
  });
  const studentBookings = once(() => loadStudentBookings(tx, studentUserIds, range));
  const calendarBusy = once(() => loadCalendarBusy(tx, [...new Set([...coachUserIds, ...studentUserIds])], range, now));
  const classUnits = once(() => loadClassUnits(tx, [...new Set(contexts
    .filter(ctx => ctx.location.classUnitSchedulingEnabled).map(ctx => ctx.location.id))], range));
  const facts: SlotFacts = {
    now,
    coachBookings: async ({ instructor }) =>
      (await coachSchedules()).get(instructor.membership?.userId ?? instructor.id) ?? [],
    studentBookings, calendarBusy,
    classUnits: async location => (await classUnits()).filter(unit => unit.locationId === location.id),
  };
  return async (ctx: SchedulingContext, startAt: Date) => {
    // Outside the loaded range missing rows would read as free time.
    const loaded = startAt.getTime() >= first && startAt.getTime() <= last && contexts.includes(ctx);
    if (!loaded) throw new Error('Slot is outside the loaded availability');
    return decideSlot(ctx, startAt, facts, { studentUserIds });
  };
}

const normalizeEmail = (email: string) => email.trim().toLowerCase();

async function syncAccountContact(tx: Tx, userId: string, contact: BookingInput['student']) {
  // Booking details edit the student's personal profile, so serialize them
  // with profile edits and keep every club-local projection in lockstep.
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
  const changed = contact && (contact.phone !== undefined || contact.parentName !== undefined);
  const account = changed
    ? await tx.user.update({
        where: { id: userId },
        data: {
          ...(contact.phone !== undefined ? { phone: contact.phone } : {}),
          ...(contact.parentName !== undefined ? { parentName: contact.parentName } : {}),
        },
        select: { name: true, email: true, phone: true, parentName: true },
      })
    : await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { name: true, email: true, phone: true, parentName: true },
      });
  await tx.student.updateMany({
    where: { userId },
    data: { phone: account.phone, parentName: account.parentName },
  });
  return account;
}

export async function resolveAccountStudent(tx: Tx, businessId: string, userId: string, profile: NonNullable<BookingInput['student']>) {
  // Serializing first-time resolution makes creating the account-backed club
  // profile race-safe. Legacy email-only rows are intentionally never claimed:
  // registration alone does not prove ownership of an old contact address.
  const lockKey = `account-student:${businessId}:${userId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;

  const account = await syncAccountContact(tx, userId, profile);
  const linked = await tx.student.findFirst({ where: { businessId, userId } });
  if (linked) return linked;

  if (!account.email) throw new HttpError(403, 'An account email is required to book a class');
  const email = normalizeEmail(account.email);
  const legacyContact = await tx.student.findFirst({
    where: { businessId, email },
    select: { id: true, userId: true },
  });
  if (legacyContact) {
    throw new HttpError(409, legacyContact.userId
      ? 'This email is already connected to another student account for this business'
      : 'This business already has unclaimed history for this email. Ask the club to verify and connect your account before booking');
  }

  return tx.student.create({ data: {
    businessId, userId, name: account.name, email, initials: initials(account.name),
    phone: account.phone, parentName: account.parentName,
  } });
}

async function resolveManagedChildStudent(tx: Tx, businessId: string, userId: string) {
  // This lock is shared with ordinary account-backed student creation. A
  // managed child never claims an email-only legacy row: their immutable
  // global user ID is the sole identity bridge into a club.
  const lockKey = `account-student:${businessId}:${userId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
  const child = await tx.user.findFirst({
    where: {
      id: userId, accountType: 'STUDENT', accountControl: 'GUARDIAN_MANAGED',
      accountStatus: 'ACTIVE',
    },
    select: { id: true, name: true, email: true, phone: true, parentName: true, dateOfBirth: true },
  });
  const age = child ? ageOnSingaporeDate(child.dateOfBirth) : null;
  if (!child || child.email !== null || child.phone !== '' || child.parentName !== ''
    || age === null || age >= ADULT_AGE) {
    throw new HttpError(404, 'Child profile not found', { code: 'CHILD_NOT_FOUND' });
  }

  const linked = await tx.student.findFirst({ where: { businessId, userId } });
  if (linked) {
    return tx.student.update({
      where: { id: linked.id },
      data: {
        name: child.name, initials: initials(child.name), email: null, phone: '', parentName: '',
      },
    });
  }

  return tx.student.create({ data: {
    businessId, userId, name: child.name, email: null, initials: initials(child.name),
    phone: '', parentName: '',
  } });
}

type SchedulingBookingInput = BookingInput | GuardianBookingInput;

async function resolveBookingStudent(tx: Tx, businessId: string, input: SchedulingBookingInput, options: CreateBookingsOptions) {
  if ('managedChildUserId' in options) {
    // The Family route never accepts these fields. Keep the same rule here so
    // future internal callers cannot accidentally turn guardian authority into
    // identity selection or child commerce.
    if (input.studentId || input.student || input.packageId) {
      throw new HttpError(400, 'Guardian bookings cannot select a student identity or apply a package');
    }
    return resolveManagedChildStudent(tx, businessId, options.managedChildUserId);
  }
  if ('studentUserId' in options) {
    if (input.studentId) throw new HttpError(400, 'Account bookings cannot select a student identity');
    if (!input.student) throw new HttpError(400, 'Student account details are required');
    return resolveAccountStudent(tx, businessId, options.studentUserId, input.student);
  }

  // Provider bookings must select an existing account-backed student. They
  // cannot silently create an email-only student from request contact data.
  if (!input.studentId || input.student) throw new HttpError(400, 'Select an existing account-linked student');
  const student = await tx.student.findFirst({ where: { id: input.studentId, businessId } });
  if (!student) throw new HttpError(404, 'Student not found');
  if (!student.userId) throw new HttpError(400, 'Student must be linked to a registered account');
  return student;
}

export async function createBookingsInTransaction(tx: Tx, businessId: string, input: SchedulingBookingInput, options: CreateBookingsOptions = { requireLinkedStudent: true }) {
  if ('managedChildUserId' in options
    && options.guardianAccountType !== 'STUDENT'
    && options.guardianAccountType !== 'COACH') {
    throw new HttpError(403, 'Only a personal guardian account can book for a child', {
      code: 'FAMILY_MANAGEMENT_REQUIRED',
    });
  }
  await lockInstructors(tx, [input.instructorId]);
  const ctx = await schedulingContext(tx, businessId, input.serviceId, input.instructorId, input.locationId);
  const studentSideBooking = 'studentUserId' in options || 'managedChildUserId' in options;
  if ('requireLinkedStudent' in options && options.actor?.accountType === 'COACH' && ctx.business.kind === 'CLUB') {
    if (!options.actor.instructorId || input.instructorId !== options.actor.instructorId) {
      throw new HttpError(403, 'Coaches can only create lessons on their own schedule');
    }
    if (ctx.service.type !== 'PRIVATE') throw new HttpError(403, 'Coaches can only create private lessons');
  }
  const student = await resolveBookingStudent(tx, businessId, input, options);
  const first = DateTime.fromISO(input.startAt, { zone: ctx.business.timezone });
  const occurrences = [];
  const conflicts = [];
  for (let week = 0; week < input.repeatWeeks; week++) {
    const date = first.plus({ weeks: week }).toJSDate();
    const slot = await evaluateSlot(tx, ctx, date, {
      studentUserIds: [student.userId],
      waitlistEntryId: 'studentUserId' in options ? options.waitlistEntryId : undefined,
    });
    if (!slot.available) conflicts.push({ date: date.toISOString(), reason: slot.reason });
    if (slot.groupId && await tx.participant.findFirst({ where: { bookingId: slot.groupId, studentId: student.id, cancelledAt: null } })) conflicts.push({ date: date.toISOString(), reason: 'Student is already enrolled in this group' });
    occurrences.push(slot);
  }
  if (conflicts.length) throw new HttpError(409, 'One or more requested sessions are unavailable. No bookings were created.', { conflicts });
  let pkg: BookingPackage | null = null;
  if (input.packageId) {
    pkg = await selectEligibleLessonPackage(tx, {
      packageId: input.packageId, businessId, studentId: student.id, serviceId: input.serviceId,
      sessionDates: occurrences.map(slot => slot.startAt),
    });
    // selectEligibleLessonPackage holds the package row lock, so this balance
    // cannot move before each place below consumes its own credit.
    if (pkg.totalCredits - pkg.usedCredits < occurrences.length) {
      throw new HttpError(409, 'Not enough package credits for all sessions');
    }
  }
  const recurringId = occurrences.length > 1 ? randomUUID() : null;
  const paymentRoute = paymentRouteFor(ctx.business);
  const coachAcceptance = coachAcceptanceFor(options, input.instructorId);
  const actor = 'requireLinkedStudent' in options ? options.actor ?? null : null;
  const createdByRole = 'managedChildUserId' in options
    ? options.guardianAccountType
    : studentSideBooking ? 'STUDENT' : actor?.accountType === 'COACH' ? 'COACH' : 'CLUB';
  const createdByUserId = 'managedChildUserId' in options
    ? options.guardianUserId
    : 'studentUserId' in options ? options.studentUserId : actor?.userId ?? null;
  // A lesson the coach has not accepted yet is not a confirmed lesson, even at
  // a venue that needs no approval.
  const venuePendingStatus = (ctx.location.requiresApproval || ctx.location.type === 'RENTED') ? 'PENDING' : 'CONFIRMED';
  const initialStatus = coachAcceptance === 'PENDING' ? 'PENDING' : venuePendingStatus;
  const booked = [];
  for (const slot of occurrences) {
    let bookingId = slot.groupId;
    if (!bookingId) {
      const booking = await tx.booking.create({ data: { businessId, serviceId: input.serviceId, instructorId: input.instructorId, locationId: input.locationId, startAt: slot.startAt, endAt: slot.endAt, duration: ctx.assignment.duration, bufferMinutes: ctx.service.bufferMinutes, price: ctx.assignment.price, type: ctx.service.type, capacity: ctx.service.type === 'PRIVATE' ? 1 : ctx.service.capacity, status: initialStatus, paymentRoute, coachAcceptance, createdByRole, createdByUserId, recurringId, venueRequirement: slot.venueUnit ? 'UNIT' : 'NONE', venueApproval: (ctx.location.requiresApproval || ctx.location.type === 'RENTED') ? 'PENDING' : 'NOT_REQUIRED', notes: studentSideBooking ? '' : input.notes, address: input.address } });
      if (slot.venueUnit) await reserveBookingUnit(tx, {
        businessId, locationId: input.locationId, unitId: slot.venueUnit.id, unitName: slot.venueUnit.name,
        bookingId: booking.id, startAt: slot.startAt, endAt: slot.endAt,
      });
      bookingId = booking.id;
    }
    const existing = await tx.participant.findUnique({ where: { bookingId_studentId: { bookingId, studentId: student.id } } });
    const sessionSnapshot = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { price: true } });
    // Someone rejoining a group may already have paid for this exact place. The
    // ledger, not a fresh `false`, says whether anything is still owed.
    const alreadyPaid = existing && !pkg
      ? await reapplyPlacePayments(tx, bookingId, student.id, sessionSnapshot.price) : false;
    const participantData = { managementTokenHash: null, managementTokenExpiresAt: null, managementTokenRevokedAt: null, notes: studentSideBooking ? input.notes : '', price: sessionSnapshot.price, packageId: pkg?.id ?? null, paid: pkg?.paid ?? alreadyPaid, creditConsumed: !!pkg, cancelledAt: null, attendance: 'UNMARKED' };
    const place = existing
      ? await tx.participant.update({ where: { id: existing.id }, data: participantData })
      : await tx.participant.create({ data: { bookingId, studentId: student.id, ...participantData } });
    if (pkg) {
      await consumeLessonCredit(tx, pkg.id, {
        bookingId, participantId: place.id, startAt: slot.startAt, timezone: ctx.business.timezone,
        serviceName: ctx.service.name,
        actorUserId: 'studentUserId' in options ? options.studentUserId : actor?.userId ?? null,
      });
    }
    // Taking a place by any other route ends a queue place the student still
    // held for this Class, so an offer is never left holding a second place.
    // The accepting entry itself is settled by the waitlist route.
    if (slot.groupId) {
      await tx.waitlistEntry.updateMany({
        where: {
          bookingId, studentId: student.id, status: { in: ['WAITING', 'OFFERED'] },
          ...('studentUserId' in options && options.waitlistEntryId ? { id: { not: options.waitlistEntryId } } : {}),
        },
        data: { status: 'CLOSED', closedReason: 'You already have a place in this Class.' },
      });
    }
    await enqueueCalendarSync(tx, bookingId);
    // Every session gets its chat as it is booked; joining a group that
    // already exists is announced in that group's chat instead.
    if (slot.groupId) await noteStudentJoined(tx, bookingId, { userId: student.userId, name: student.name });
    else await ensureChatThread(tx, bookingId);
    const booking = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, include: bookingInclude });
    const json = bookingJson(booking, { includeNotes: !studentSideBooking });
    booked.push(studentSideBooking
      ? { ...json, participants: json.participants.filter(participant => participant.studentId === student.id) }
      : json);
  }
  // An enrollment can join an existing group whose coach decision was made
  // by an earlier creator. Summarize the persisted first session, not this
  // actor's creation defaults, while retaining one workspace alert per request.
  const summaryBooking = booked[0];
  const awaitingCoach = summaryBooking?.coachAcceptance === 'PENDING';
  const confirmationPending = summaryBooking?.status === 'PENDING' && !awaitingCoach;
  // A place claimed from the waitlist is still one ordinary booking alert;
  // the copy says where it came from instead of sending a second notice.
  const fromWaitlist = 'studentUserId' in options && !!options.waitlistEntryId;
  // A managed child's name stays inside Courtly; email only says it is a child.
  const who = 'managedChildUserId' in options || !student.email ? 'a junior player' : student.name;
  const count = booked.length;
  const emails: WorkspaceEmail[] = awaitingCoach
    ? [{
        to: 'COACH', eventType: 'COACH_ASSIGNED', actionNeeded: true, state: 'AWAITING_COACH',
        title: `Please accept or decline · ${who}`,
        message: `${ctx.business.name} assigned you ${ctx.service.name} with ${who}. It is confirmed only once you accept it.${count > 1 ? ` This is the first of ${count} weekly sessions, and each one needs your answer.` : ''}`,
      }]
    : (['COACH', 'CLUB'] as const).map(to => ({
        to, eventType: 'BOOKING_CREATED', state: 'LIVE',
        title: `${count > 1 ? 'Recurring booking' : 'New booking'} · ${who}`,
        message: `${who === student.name ? who : 'A junior player'} is booked for ${ctx.service.name}.${count > 1 ? ` This is the first of ${count} weekly sessions.` : ''}${confirmationPending ? ' The venue still needs to be confirmed.' : ''}`,
      }));
  await notifyWorkspace(tx, {
    businessId,
    instructorId: input.instructorId,
    bookingId: summaryBooking?.id ?? null,
    actorUserId: createdByUserId,
    emails,
    type: awaitingCoach ? 'PENDING_ACTION' : 'BOOKING',
    actionNeeded: awaitingCoach,
    title: awaitingCoach
      ? `Lesson awaiting your acceptance · ${student.name}`
      : fromWaitlist
        ? `Waitlist place taken · ${student.name}`
        : `${booked.length > 1 ? 'Recurring booking' : 'New booking'} · ${student.name}`,
    message: awaitingCoach
      ? `${ctx.service.name} with ${student.name} was assigned to ${ctx.instructor.name}. It is confirmed once the coach accepts it.`
      : `${ctx.service.name} with ${ctx.instructor.name}. ${fromWaitlist ? `${student.name} confirmed a place offered from the waitlist. ` : ''}${confirmationPending ? 'Venue approval is required; no external court has been reserved. ' : ''}${emailDeliveryNote()}`,
  });
  for (const [index, booking] of booked.entries()) {
    await createBookingAccountAlerts(
      tx, booking.id,
      booking.coachAcceptance === 'PENDING' ? 'CLUB_ASSIGNED'
        : booking.status === 'PENDING' ? 'REQUESTED' : 'CREATED',
      [student.userId],
      { series: { index, count } },
    );
    // Only a lesson that skips the club's books can bypass a club, so the
    // safeguard is evaluated exactly where that money path is decided.
    if (paymentRoute === 'DIRECT') await flagPrivateSessionsAfterClub(tx, booking.id);
  }
  return { bookings: booked };
}
export const createBookings = (businessId: string, input: BookingInput, options: CreateBookingsOptions = { requireLinkedStudent: true }) => prisma.$transaction(tx => createBookingsInTransaction(tx, businessId, input, options), { timeout: 30_000 });

/**
 * Consume one package credit for one booked place, labelled with that place so
 * the credit history can name the exact session. The caller must already hold
 * the package row lock and have checked the balance for every place it books.
 */
export async function consumeLessonCredit(tx: Tx, packageId: string, place: {
  bookingId: string; participantId: string; startAt: Date; timezone: string; serviceName: string; actorUserId: string | null;
}) {
  const when = DateTime.fromJSDate(place.startAt, { zone: place.timezone }).setLocale('en-SG').toFormat('ccc d LLL');
  const consumed = await withCreditContext(tx, {
    kind: 'BOOKED', bookingId: place.bookingId, participantId: place.participantId,
    actorUserId: place.actorUserId, note: `${place.serviceName} · ${when}`,
  }, () => tx.lessonPackage.updateMany({
    where: { id: packageId, usedCredits: { lt: tx.lessonPackage.fields.totalCredits } },
    data: { usedCredits: { increment: 1 } },
  }));
  if (!consumed.count) throw new HttpError(409, 'Not enough package credits for all sessions');
}

export async function refundParticipant(tx: Tx, participant: { id: string; packageId: string | null; creditConsumed: boolean; bookingId?: string }) {
  if (!participant.creditConsumed || !participant.packageId) return;
  const changed = await tx.participant.updateMany({ where: { id: participant.id, creditConsumed: true }, data: { creditConsumed: false } });
  if (!changed.count) return;
  const packageId = participant.packageId;
  const booking = await tx.participant.findUnique({
    where: { id: participant.id },
    select: { booking: { select: { id: true, startAt: true, service: { select: { name: true } }, business: { select: { timezone: true } } } } },
  });
  const when = booking ? DateTime.fromJSDate(booking.booking.startAt, { zone: booking.booking.business.timezone }).setLocale('en-SG').toFormat('ccc d LLL') : '';
  await withCreditContext(tx, {
    kind: 'RESTORED', bookingId: booking?.booking.id ?? participant.bookingId ?? null, participantId: participant.id,
    note: booking ? `${booking.booking.service.name} · ${when} cancelled` : 'Booking cancelled',
  }, () => tx.lessonPackage.updateMany({ where: { id: packageId, usedCredits: { gt: 0 } }, data: { usedCredits: { decrement: 1 } } }));
}
/**
 * Close live waitlist entries for a booking and tell each student why. It
 * lives beside cancelBooking so scheduling never imports the waitlist module,
 * which itself books through this one; `closeWaitlistForBooking` in
 * waitlist.ts is the public name. Row locks make a concurrent accept,
 * decline or withdrawal wait for, and then observe, this terminal decision.
 */
export async function closeLiveWaitlistEntries(
  tx: Tx, bookingId: string, reason: string,
  options: { statuses?: Array<'WAITING' | 'OFFERED'> } = {},
) {
  const statuses = options.statuses ?? ['WAITING', 'OFFERED'];
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "WaitlistEntry"
    WHERE "bookingId" = ${bookingId} AND "status" IN (${Prisma.join(statuses)})
    ORDER BY "sequence" ASC
    FOR UPDATE`;
  if (!locked.length) return 0;
  const entries = await tx.waitlistEntry.findMany({
    where: { id: { in: locked.map(row => row.id) }, status: { in: statuses } },
    select: { id: true, student: { select: { userId: true } } },
    orderBy: { sequence: 'asc' },
  });
  if (!entries.length) return 0;
  const closedReason = reason.trim().slice(0, 200);
  await tx.waitlistEntry.updateMany({
    where: { id: { in: entries.map(entry => entry.id) } },
    data: { status: 'CLOSED', closedReason },
  });
  const booking = await tx.booking.findUniqueOrThrow({
    where: { id: bookingId },
    select: { businessId: true, startAt: true, service: { select: { name: true } }, business: { select: { timezone: true } } },
  });
  for (const entry of entries) {
    if (!entry.student.userId) continue;
    await createAccountAlert(tx, {
      kind: 'WAITLIST_CLOSED', userId: entry.student.userId, businessId: booking.businessId, bookingId,
      serviceName: booking.service.name, startAt: booking.startAt, timezone: booking.business.timezone,
      reason: closedReason,
    });
  }
  return entries.length;
}

export async function cancelBooking(
  tx: Tx, businessId: string, bookingId: string,
  // `email: false` is for a caller that tells the same people itself.
  options: { actorUserId?: string | null; email?: boolean } = {},
): Promise<{ refundNote: string } | undefined> {
  const booking = await tx.booking.findFirst({ where: { id: bookingId, businessId } });
  if (!booking) throw new HttpError(404, 'Booking not found');
  await lockInstructors(tx, [booking.instructorId]);
  const current = await tx.booking.findUniqueOrThrow({
    where: { id: bookingId }, include: { business: true, participants: true },
  });
  if (current.instructorId !== booking.instructorId) throw new HttpError(409, 'Session changed concurrently. Please retry.');
  assertWritableClubBooking(current);
  if (current.status === 'COMPLETED') throw new HttpError(400, 'A completed session cannot be cancelled');
  if (current.status === 'CANCELLED') return;
  for (const participant of current.participants) await refundParticipant(tx, participant);
  await tx.booking.update({ where: { id: bookingId }, data: { status: 'CANCELLED' } });
  await releaseBookingUnit(tx, bookingId);
  await closeLiveWaitlistEntries(tx, bookingId, 'The Class was cancelled.');
  const cancellation = await notifyCancellation(tx, {
    businessId, instructorId: current.instructorId, bookingId, title: 'Session cancelled',
    message: 'The session was cancelled for everyone booked on it. Any package credits used were restored.',
    studentIds: current.participants.filter(participant => !participant.cancelledAt).map(participant => participant.studentId),
    actorUserId: options.actorUserId, email: options.email,
  });
  await createBookingAccountAlerts(tx, bookingId, 'PROVIDER_CANCELLED', undefined, { email: options.email });
  await enqueueCalendarSync(tx, bookingId);
  await noteSessionCancelled(tx, bookingId);
  return cancellation;
}

export async function rescheduleBooking(tx: Tx, businessId: string, bookingId: string, changes: { startAt: string }, actorUserId: string | null = null) {
  const original = await tx.booking.findFirst({ where: { id: bookingId, businessId } });
  if (!original) throw new HttpError(404, 'Booking not found');
  await lockInstructors(tx, [original.instructorId]);
  const booking = await tx.booking.findUniqueOrThrow({
    where: { id: bookingId },
    include: {
      business: true, service: true, instructor: true, location: true,
      participants: { include: { student: true, package: true }, where: { cancelledAt: null } },
    },
  });
  if (booking.instructorId !== original.instructorId) throw new HttpError(409, 'Session changed concurrently. Please retry.');
  assertWritableClubBooking(booking);
  if (['CANCELLED', 'COMPLETED'].includes(booking.status)) throw new HttpError(400, 'Only active sessions can be rescheduled');
  if (booking.coachAcceptance === 'PENDING') {
    throw new HttpError(400, 'This lesson is still waiting for the coach to accept it. Reschedule it once it is confirmed.');
  }
  const startAt = new Date(changes.startAt);
  // Equivalent ISO offsets represent the same instant. Return the existing
  // booking before availability evaluation or writes so retries are harmless.
  if (startAt.getTime() === booking.startAt.getTime()) return bookingJson(booking);
  const ctx = await schedulingContext(tx, businessId, booking.serviceId, booking.instructorId, booking.locationId);
  const slot = await evaluateSlot(tx, ctx, startAt, {
    excludeBookingId: booking.id,
    snapshot: { duration: booking.duration, bufferMinutes: booking.bufferMinutes },
    studentUserIds: booking.participants.map(participant => participant.student.userId),
  });
  if (!slot.available || slot.groupId) throw new HttpError(409, 'Requested time is unavailable', { conflicts: [{ date: changes.startAt, reason: slot.reason || 'A group already occupies that time' }] });
  if (booking.participants.some(p => p.package && p.package.expiresAt < startAt)) throw new HttpError(400, 'Package would expire before the rescheduled session');
  const updated = await tx.booking.update({ where: { id: booking.id }, data: { startAt, endAt: slot.endAt, instructorId: ctx.instructor.id, locationId: ctx.location.id, status: (ctx.location.requiresApproval || ctx.location.type === 'RENTED') ? 'PENDING' : 'CONFIRMED', venueRequirement: slot.venueUnit ? 'UNIT' : 'NONE', venueApproval: (ctx.location.requiresApproval || ctx.location.type === 'RENTED') ? 'PENDING' : 'NOT_REQUIRED' }, include: bookingInclude });
  if (slot.venueUnit) await replaceBookingUnit(tx, {
    businessId, locationId: ctx.location.id, unitId: slot.venueUnit.id, unitName: slot.venueUnit.name,
    bookingId: booking.id, startAt, endAt: slot.endAt,
  });
  else await releaseBookingUnit(tx, booking.id);
  await notifyWorkspace(tx, { businessId, instructorId: updated.instructorId, bookingId: updated.id, type: 'RESCHEDULE', title: 'Session rescheduled', message: `The session moved to its new time. ${emailDeliveryNote()}`, actorUserId,
    emails: (['COACH', 'CLUB'] as const).map(to => ({
      to, eventType: 'BOOKING_RESCHEDULED', state: 'LIVE', message: 'The session moved to its new time.',
    })) });
  await createBookingAccountAlerts(tx, booking.id, 'RESCHEDULED');
  await enqueueCalendarSync(tx, booking.id);
  await noteSessionMoved(tx, booking.id);
  return bookingJson(updated);
}
