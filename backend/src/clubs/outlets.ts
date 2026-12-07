import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { requirePermission, type TeamRequest } from '../access.js';
import { recordAudit } from '../audit.js';
import { during, holdsItsTime } from '../bookings/availability.js';
import { releaseExpiredHolds } from '../bookings/ending.js';
import type { ManageOutlet } from '../contract.js';
import { prisma } from '../db.js';
import { asyncRoute, HttpError } from '../http.js';
import { lockOutlets } from '../locks.js';
import { changesTo, wasInput } from './changes.js';
import { name, openingHours, plural, text, webAddress } from './input.js';
import { byOrder, manageOutletInclude, manageOutletJson, outletInclude, outletJson } from './json.js';
import { saveMap, saveMapInput } from './map.js';
import { keepsWhatApprovalRequired } from './settings.js';

const outletInput = z.object({
  name: name('this outlet'), address: text(300), directions: text(1000), mapsUrl: webAddress, active: z.boolean().optional(), openingHours,
}).strict();
const closureInput = z.object({ startAt: z.string().datetime({ offset: true }), endAt: z.string().datetime({ offset: true }), reason: text(200) }).strict()
  .refine(closure => new Date(closure.endAt) > new Date(closure.startAt), 'The closure has to end after it starts')
  .refine(closure => new Date(closure.endAt) > new Date(), 'That closure is already over');

type OutletRow = Prisma.OutletGetPayload<{ include: ReturnType<typeof manageOutletInclude> }>;
/** A closure keeps the bookings already on it, so the team is told how many are
 * left to move or cancel. A block holds tables for nobody. */
async function outletsJson(outlets: OutletRow[]): Promise<ManageOutlet[]> {
  const now = new Date();
  // What is left of each closure, all read in one query rather than one each.
  const windows = outlets.flatMap(outlet => outlet.closures).map(({ id, outletId, startAt, endAt }) => ({ id, outletId, startAt: startAt > now ? startAt : now, endAt }));
  const held = windows.length ? await prisma.booking.findMany({
    where: { AND: [{ kind: { not: 'BLOCK' } }, holdsItsTime(now), { OR: windows.map(({ outletId, startAt, endAt }) => ({ outletId, ...during({ startAt, endAt }) })) }] },
    select: { outletId: true, startAt: true, endAt: true },
  }) : [];
  const bookings = new Map(windows.map(window => [window.id, held.filter(booking => booking.outletId === window.outletId && booking.startAt < window.endAt && booking.endAt > window.startAt).length]));
  return outlets.map(outlet => manageOutletJson(outlet, bookings));
}
const savedOutlet = async (businessId: string, id: string) =>
  (await outletsJson([await prisma.outlet.findFirstOrThrow({ where: { id, businessId }, include: manageOutletInclude() })]))[0]!;

/** The club's row, before the outlet. NO KEY UPDATE, never FOR UPDATE: see the map save. */
const lockClub = (tx: Prisma.TransactionClient, businessId: string) => tx.$queryRaw`SELECT id FROM "Business" WHERE id = ${businessId} FOR NO KEY UPDATE`;
/** Lock first, then read: bookings are made under the same lock. */
async function lockedOutlet(tx: Prisma.TransactionClient, businessId: string, id: string) {
  await lockOutlets(tx, id);
  const outlet = await tx.outlet.findFirst({ where: { id, businessId }, include: outletInclude });
  if (!outlet) throw new HttpError(404, 'Outlet not found');
  return outlet;
}
/** A hold that ran out stops counting at once, but stays a booking until it is
 * let go of, which the sweep may not do for an hour. Do it before anything that
 * refuses "bookings to come". It takes the outlet lock itself, so call it
 * before the transaction. Only for this club's own outlet. */
async function letGoOfExpiredHolds(businessId: string, outletId: string) {
  if (await prisma.outlet.count({ where: { id: outletId, businessId } })) await releaseExpiredHolds({ outletId });
}
/** Closing an outlet for good must not strand people who already booked. */
async function assertNoFutureBookings(tx: Prisma.TransactionClient, outlet: { id: string; name: string }) {
  const count = await tx.booking.count({ where: { outletId: outlet.id, status: 'ACTIVE', endAt: { gt: new Date() } } });
  if (count) throw new HttpError(409, `${outlet.name} still has ${plural(count, 'booking')} to come. Move or cancel ${count === 1 ? 'it' : 'them'} in the calendar first.`);
}

export const outletsRouter = Router({ mergeParams: true });
outletsRouter.get('/outlets', asyncRoute<TeamRequest>(async (req, res) => {
  const outlets = await prisma.outlet.findMany({ where: { businessId: req.club.id }, orderBy: [{ active: 'desc' }, ...byOrder], include: manageOutletInclude() });
  res.json(await outletsJson(outlets));
}));

outletsRouter.post('/outlets', requirePermission('CATALOGUE'), asyncRoute<TeamRequest>(async (req, res) => {
  const { openingHours: hours, ...input } = outletInput.parse(req.body);
  const businessId = req.club.id;
  const outlet = await prisma.$transaction(async tx => {
    const last = await tx.outlet.aggregate({ where: { businessId }, _max: { sortOrder: true }, _count: true });
    if (last._count >= 50) throw new HttpError(409, 'This club has reached 50 outlets. Contact Courtly to add more.');
    const created = await tx.outlet.create({ data: {
      ...input, businessId, sortOrder: (last._max.sortOrder ?? -1) + 1, openingHours: { create: hours }, floors: { create: { name: 'Main hall' } },
    } });
    await recordAudit(tx, req.auth.user, { businessId, action: 'outlet.created', resourceType: 'outlet', resourceId: created.id, summary: `Added the outlet ${created.name}` });
    return created;
  });
  res.status(201).json(await savedOutlet(businessId, outlet.id));
}));

outletsRouter.patch('/outlets/:id', requirePermission('CATALOGUE'), asyncRoute<TeamRequest>(async (req, res) => {
  const { was, ...input } = outletInput.partial().extend({ was: wasInput }).parse(req.body);
  const businessId = req.club.id; const id = String(req.params.id);
  if (input.active === false) await letGoOfExpiredHolds(businessId, id);
  await prisma.$transaction(async tx => {
    await lockClub(tx, businessId);
    const outlet = await lockedOutlet(tx, businessId, id);
    const { name, address, directions, mapsUrl, openingHours: hoursNow } = outletJson(outlet);
    const what = input.openingHours && Object.keys(input).length === 1 ? 'These opening hours' : 'This outlet';
    const { openingHours: hours, ...details } = changesTo(what, { name, address, directions, mapsUrl, active: outlet.active, openingHours: hoursNow }, input, was, [['address', 'directions', 'mapsUrl']]);
    // Saving a form as it was is not news for the history.
    if (!hours && !Object.keys(details).length) return;
    if (details.active === false) await assertNoFutureBookings(tx, outlet);
    const stillBookable = await keepsWhatApprovalRequired(tx, businessId);
    await tx.outlet.update({ where: { id }, data: { ...details, ...(hours ? { openingHours: { deleteMany: {}, create: hours } } : {}) } });
    await stillBookable();
    const title = details.name ?? outlet.name;
    await recordAudit(tx, req.auth.user, {
      businessId, action: 'outlet.updated', resourceType: 'outlet', resourceId: id,
      summary: details.active === false ? `Closed the outlet ${title}` : details.active ? `Reopened the outlet ${title}`
        : hours && !Object.keys(details).length ? `Changed the opening hours of ${title}` : `Changed the details of ${title}`,
    });
  });
  res.json(await savedOutlet(businessId, id));
}));

/** Past bookings still name the outlet, so it is closed rather than deleted. */
outletsRouter.delete('/outlets/:id', requirePermission('CATALOGUE'), asyncRoute<TeamRequest>(async (req, res) => {
  const businessId = req.club.id; const id = String(req.params.id);
  await letGoOfExpiredHolds(businessId, id);
  await prisma.$transaction(async tx => {
    await lockClub(tx, businessId);
    const outlet = await lockedOutlet(tx, businessId, id);
    if (!outlet.active) return;
    await assertNoFutureBookings(tx, outlet);
    const stillBookable = await keepsWhatApprovalRequired(tx, businessId);
    await tx.outlet.update({ where: { id }, data: { active: false } });
    await stillBookable();
    await recordAudit(tx, req.auth.user, { businessId, action: 'outlet.closed', resourceType: 'outlet', resourceId: id, summary: `Closed the outlet ${outlet.name}` });
  });
  res.json(await savedOutlet(businessId, id));
}));

/** Bookings already made during a closure stay; staff decide what to do with them. */
outletsRouter.post('/outlets/:id/closures', requirePermission('CATALOGUE'), asyncRoute<TeamRequest>(async (req, res) => {
  const input = closureInput.parse(req.body);
  const businessId = req.club.id; const id = String(req.params.id);
  await prisma.$transaction(async tx => {
    const outlet = await lockedOutlet(tx, businessId, id);
    const closure = await tx.closure.create({ data: { outletId: id, startAt: new Date(input.startAt), endAt: new Date(input.endAt), reason: input.reason } });
    await recordAudit(tx, req.auth.user, {
      businessId, action: 'closure.created', resourceType: 'closure', resourceId: closure.id, summary: `Added a closure at ${outlet.name}${input.reason ? `: ${input.reason}` : ''}`,
    });
  });
  res.status(201).json(await savedOutlet(businessId, id));
}));
outletsRouter.delete('/closures/:id', requirePermission('CATALOGUE'), asyncRoute<TeamRequest>(async (req, res) => {
  const businessId = req.club.id;
  const closure = await prisma.closure.findFirst({ where: { id: String(req.params.id), outlet: { businessId } }, include: { outlet: { select: { name: true } } } });
  if (!closure) throw new HttpError(404, 'That closure was already removed');
  await prisma.$transaction(async tx => {
    await lockOutlets(tx, closure.outletId);
    // Two people removing it at once removed it once, and the history says so once.
    if (!(await tx.closure.deleteMany({ where: { id: closure.id } })).count) return;
    await recordAudit(tx, req.auth.user, {
      businessId, action: 'closure.removed', resourceType: 'closure', resourceId: closure.id, summary: `Removed a closure at ${closure.outlet.name}${closure.reason ? `: ${closure.reason}` : ''}`,
    });
  });
  res.json(await savedOutlet(businessId, closure.outletId));
}));

outletsRouter.put('/outlets/:id/map', requirePermission('CATALOGUE'), asyncRoute<TeamRequest>(async (req, res) => {
  const input = saveMapInput.parse(req.body);
  const businessId = req.club.id; const id = String(req.params.id);
  // Removing a table is refused while it has bookings to come.
  await letGoOfExpiredHolds(businessId, id);
  await prisma.$transaction(async tx => {
    // Prices are archived holding the club, after checking no table uses them.
    // Holding it too, before the outlet, makes the two take turns: a map never
    // puts a table on a price archived while it was being saved. NO KEY UPDATE:
    // a booking inserted meanwhile only needs KEY SHARE on the club for its foreign
    // key, and must not wait on this while it holds the outlet lock we wait for.
    await lockClub(tx, businessId);
    const outlet = await lockedOutlet(tx, businessId, id);
    const stillBookable = await keepsWhatApprovalRequired(tx, businessId);
    const summary = await saveMap(tx, { businessId, outletId: id, outletName: outlet.name }, input);
    await stillBookable();
    if (summary) await recordAudit(tx, req.auth.user, { businessId, action: 'map.saved', resourceType: 'outlet', resourceId: id, summary });
  });
  res.json(await savedOutlet(businessId, id));
}));
