import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tableNames } from '../src/clubs/map.js';
import { lockOutlets } from '../src/locks.js';
import type { ManageOutlet, SaveMapInput } from '../src/contract.js';
import { prisma } from '../src/db.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { signIn } from './helpers/session.js';

let sample: SampleClub; let other: SampleClub;
let owner: Awaited<ReturnType<typeof signIn>>;
beforeAll(async () => {
  [sample, other] = [await prisma.$transaction(tx => createSampleClub(tx)), await prisma.$transaction(tx => createSampleClub(tx))];
  owner = await signIn(sample.owner);
});
afterAll(() => prisma.$disconnect());

const base = () => `/api/clubs/${sample.club.slug}/manage`;
const outlet = async (): Promise<ManageOutlet> => (await owner.get(`${base()}/outlets`)).body[0];
const save = (map: SaveMapInput, outletId = sample.outlet.id) => owner.put(`${base()}/outlets/${outletId}/map`).send(map);
const toInput = ({ mapVersion, floors }: ManageOutlet): SaveMapInput => ({ version: mapVersion, floors: structuredClone(floors) });
const current = async (): Promise<SaveMapInput> => toInput(await outlet());

it('names tables the way people do', () => {
  expect([[4], [5, 2], [8, 1, 2, 3, 12]].map(tableNames)).toEqual(['Table 4', 'Tables 2 and 5', 'Tables 1 to 3, 8 and 12']);
});

it('swaps two table numbers, moves, retiers and adds in one request', async () => {
  const map = await current();
  const [first, second, third] = map.floors[0]!.tables;
  [first!.number, second!.number] = [2, 1];
  Object.assign(third!, { x: 333, y: 444, rotation: 45, tierId: sample.tiers.premium.id });
  map.floors.push({ name: 'Upstairs', width: 1000, height: 900, decorations: [{ id: 'w', type: 'WALL', x1: 0, y1: 0, x2: 500, y2: 0 }], tables: [{ number: 50, tierId: sample.tiers.private.id, x: 500, y: 400, rotation: 0 }] });
  const response = await save(map);
  expect(response.status).toBe(200);
  const saved: ManageOutlet = response.body;
  expect(saved.floors[0]!.tables.find(table => table.id === first!.id)!.number).toBe(2);
  expect(saved.floors[0]!.tables.find(table => table.id === second!.id)!.number).toBe(1);
  expect(saved.floors[0]!.tables.find(table => table.id === third!.id)).toMatchObject({ x: 333, y: 444, rotation: 45, tierId: sample.tiers.premium.id });
  expect(saved.floors[1]).toMatchObject({ name: 'Upstairs', decorations: [{ type: 'WALL', x2: 500 }], tables: [{ number: 50 }] });
  const { items } = (await owner.get(`${base()}/audit`)).body;
  expect(items[0].summary).toBe('Map of Bukit Merah: added Table 50, renumbered Table 1 to 2, Table 2 to 1, changed Table 3 to Premium, moved 1 table and changed the rooms');
  // Saving the same map again changes nothing and leaves no history.
  expect((await save(toInput(saved))).status).toBe(200);
  expect((await owner.get(`${base()}/audit`)).body.items).toHaveLength(items.length);
});

it('saves dividers, chairs, fridges and admin areas and rejects an area outside the room', async () => {
  const map = await current();
  const room = map.floors[0]!;
  const features = [
    { id: 'divider', type: 'DIVIDER', x1: 100, y1: 100, x2: 240, y2: 100 },
    { id: 'chair', type: 'CHAIR', x: 300, y: 100, rotation: 90 },
    { id: 'fridge', type: 'FRIDGE', x: 400, y: 120, rotation: 90 },
    { id: 'admin-area', type: 'ADMIN_AREA', x: 500, y: 240, width: 240, depth: 160 },
  ] as const;
  room.decorations.push(...features);
  const saved = await save(map);
  expect(saved.status).toBe(200);
  const stored = await outlet();
  expect(stored.floors[0]!.decorations).toEqual(room.decorations);
  const invalid = toInput(stored);
  const area = invalid.floors[0]!.decorations.find(item => item.type === 'ADMIN_AREA')!;
  area.x = 0;
  expect((await save(invalid)).status).toBe(400);
  expect(await outlet()).toEqual(stored);
});

describe('a map someone else saved in the meantime', () => {
  const changes: Array<[string, (map: SaveMapInput) => void]> = [
    ['added a table', map => { map.floors[0]!.tables.push({ number: 60, tierId: sample.tiers.normal.id, x: 1000, y: 100, rotation: 0 }); }],
    ['moved a table', map => { map.floors[0]!.tables[0]!.x += 10; }],
    ['gave a table another price', map => { map.floors[0]!.tables[0]!.tierId = sample.tiers.private.id; }],
    ['drew a door', map => { map.floors[0]!.decorations.push({ id: 'late-door', type: 'DOOR', x: 10, y: 10, width: 100, rotation: 0 }); }],
    ['turned a table', map => { map.floors[0]!.tables[0]!.rotation = 15; }],
    ['removed a table', map => { map.floors[0]!.tables = map.floors[0]!.tables.filter(table => table.number !== 60); }],
  ];
  it.each(changes)('is not written over when they %s', async (_what, change) => {
    const [mine, theirs] = [await current(), await current()];
    change(theirs);
    expect((await save(theirs)).status).toBe(200);
    const after = await outlet();
    mine.floors[0]!.tables[1]!.y += 10;
    const refused = await save(mine);
    expect([refused.status, refused.body.error]).toEqual([409, 'Someone else changed this map. Reload the page to see it, then make your changes again.']);
    expect((await owner.put(`${base()}/outlets/${sample.outlet.id}/map`).send({ floors: mine.floors })).status).toBe(409);
    expect(await outlet()).toEqual(after);
  });
  it('lets two saves at the same moment through one at a time', async () => {
    const [mine, theirs] = [await current(), await current()];
    mine.floors[0]!.tables[0]!.y += 10; theirs.floors[0]!.tables[1]!.y += 10;
    expect((await Promise.all([save(mine), save(theirs)])).map(response => response.status).sort()).toEqual([200, 409]);
  });
  it('lets one window save twice, and repeat a save whose answer was lost', async () => {
    const first = await current();
    first.floors[0]!.tables.push({ number: 61, tierId: sample.tiers.normal.id, x: 1000, y: 100, rotation: 0 });
    const saved: ManageOutlet = (await save(first)).body;
    const history = (await owner.get(`${base()}/audit`)).body.items.length;
    const again = await save(first);
    expect(again.status).toBe(200);
    expect(again.body).toEqual(saved);
    expect((await owner.get(`${base()}/audit`)).body.items).toHaveLength(history);
    const second = toInput(saved);
    second.floors[0]!.tables = second.floors[0]!.tables.filter(table => table.number !== 61);
    expect((await save(second)).status).toBe(200);
  });
});

it('keeps a table that has bookings to come, and removes it afterwards', async () => {
  const map = await current();
  const table = map.floors[0]!.tables.find(candidate => candidate.number === 8)!;
  const booking = await prisma.booking.create({ data: {
    businessId: sample.club.id, outletId: sample.outlet.id, kind: 'TABLE', startAt: new Date(Date.now() + 86_400_000), endAt: new Date(Date.now() + 90_000_000),
    tables: { create: [{ tableId: table.id!, startAt: new Date(), endAt: new Date(Date.now() + 1) }] },
  } });
  map.floors[0]!.tables = map.floors[0]!.tables.filter(candidate => candidate !== table);
  const refused = await save(map);
  expect(refused.status).toBe(409);
  expect(refused.body.error).toBe('Table 8 has 1 booking to come, so it can’t be removed yet. Move or cancel it in the calendar first.');
  expect((await outlet()).floors[0]!.tables).toContainEqual(expect.objectContaining({ id: table.id }));

  await prisma.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
  // The number is free again at once, for a new table in the same request.
  map.floors[0]!.tables.push({ number: 8, tierId: sample.tiers.normal.id, x: 900, y: 700, rotation: 0 });
  expect((await save(map)).status).toBe(200);
  expect(await prisma.playTable.findUniqueOrThrow({ where: { id: table.id } })).toMatchObject({ active: false, number: 8 });
});

it('does not count a hold that ran out, for removing its table or closing its outlet', async () => {
  // Nothing has swept it yet: on the live site that can take an hour.
  const club = await prisma.$transaction(tx => createSampleClub(tx));
  const boss = await signIn(club.owner); const manage = `/api/clubs/${club.club.slug}/manage`;
  const startAt = new Date(Date.now() + 86_400_000); const endAt = new Date(startAt.getTime() + 3_600_000);
  const unpaid = (tableId: string, holdExpiresAt: Date) => prisma.booking.create({ data: {
    businessId: club.club.id, outletId: club.outlet.id, kind: 'TABLE', startAt, endAt, tables: { create: [{ tableId, startAt, endAt }] },
    places: { create: { userId: club.player.id, status: 'AWAITING_PAYMENT', method: 'CARD', price: 1200, holdExpiresAt } },
  }, include: { places: true } });
  const [ranOut, running] = [await unpaid(club.tables[0]!.id, new Date(Date.now() - 1000)), await unpaid(club.tables[1]!.id, new Date(Date.now() + 600_000))];
  const map = toInput((await boss.get(`${manage}/outlets`)).body[0]);
  const without = (tableId: string) => ({ ...map, floors: map.floors.map(room => ({ ...room, tables: room.tables.filter(table => table.id !== tableId) })) });
  // Someone still paying keeps their table.
  expect((await boss.put(`${manage}/outlets/${club.outlet.id}/map`).send(without(club.tables[1]!.id))).status).toBe(409);
  const saved = await boss.put(`${manage}/outlets/${club.outlet.id}/map`).send(without(club.tables[0]!.id));
  expect([saved.status, saved.body.error]).toEqual([200, undefined]);
  // Let go of properly, as the sweep would have: ended, and the player told.
  expect(await prisma.booking.findUniqueOrThrow({ where: { id: ranOut.id }, include: { places: true } })).toMatchObject({ status: 'CANCELLED', places: [{ status: 'CANCELLED' }] });
  expect(await prisma.booking.findUniqueOrThrow({ where: { id: running.id } })).toMatchObject({ status: 'ACTIVE' });

  await prisma.place.update({ where: { id: running.places[0]!.id }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
  // A live club's last outlet also stays while players have credits there; these have run out.
  await prisma.creditLot.updateMany({ where: { businessId: club.club.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const closed = await boss.delete(`${manage}/outlets/${club.outlet.id}`).send({});
  expect([closed.status, closed.body.active]).toEqual([200, false]);
  // The other way to close one.
  const again = await prisma.$transaction(tx => createSampleClub(tx));
  await prisma.booking.create({ data: {
    businessId: again.club.id, outletId: again.outlet.id, kind: 'TABLE', startAt, endAt, tables: { create: [{ tableId: again.tables[0]!.id, startAt, endAt }] },
    places: { create: { userId: again.player.id, status: 'AWAITING_PAYMENT', method: 'CARD', price: 1200, holdExpiresAt: new Date(Date.now() - 1000) } },
  } });
  await prisma.creditLot.updateMany({ where: { businessId: again.club.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  expect((await (await signIn(again.owner)).patch(`/api/clubs/${again.club.slug}/manage/outlets/${again.outlet.id}`).send({ active: false })).body.active).toBe(false);
});

it('removes a room while old bookings still name its tables', async () => {
  const map = await current();
  map.floors = map.floors.filter(floor => floor.name !== 'Upstairs');
  expect((await save(map)).body.floors).toHaveLength(1);
  expect(await prisma.playTable.count({ where: { outletId: sample.outlet.id, number: 50, active: false } })).toBe(1);
});

it('refuses anything that belongs to another club', async () => {
  const map = await current();
  const withTable = structuredClone(map);
  withTable.floors[0]!.tables[0]!.id = other.tables[0]!.id;
  expect((await save(withTable)).status).toBe(409);
  const withFloor = structuredClone(map);
  withFloor.floors[0]!.id = other.floor.id;
  expect((await save(withFloor)).status).toBe(409);
  const withTier = structuredClone(map);
  withTier.floors[0]!.tables[0]!.tierId = other.tiers.normal.id;
  expect((await save(withTier)).status).toBe(400);
  expect((await save({ ...map, floors: [] })).status).toBe(400);
  expect((await save(map, other.outlet.id)).status).toBe(404);
  expect((await owner.get(`/api/clubs/${other.club.slug}/manage/outlets`)).status).toBe(404);
  expect(await prisma.playTable.count({ where: { outletId: other.outlet.id, active: true } })).toBe(8);
});

it('checks numbers, the edges of the room and every drawing', async () => {
  const map = await current();
  const refuse = async (change: (copy: SaveMapInput) => void) => {
    const copy = structuredClone(map); change(copy);
    const response = await save(copy);
    expect(response.status).toBe(400);
    return response.body.error as string;
  };
  expect(await refuse(copy => { copy.floors[0]!.tables[1]!.number = copy.floors[0]!.tables[0]!.number; })).toMatch(/Two tables have the number/);
  expect(await refuse(copy => { copy.floors[0]!.tables[0]!.x = 2001; })).toMatch(/outside Main hall/);
  expect(await refuse(copy => { copy.floors[0]!.decorations.push({ id: 'x', type: 'DOOR', x: 10, y: 1401, width: 100, rotation: 0 }); })).toMatch(/outside Main hall/);
  expect(await refuse(copy => { copy.floors[0]!.decorations.push({ id: 'x', type: 'LABEL', x: 10, y: 10, text: ' ' }); })).toMatch(/needs some words/);
  await refuse(copy => { (copy.floors[0]!.decorations as unknown[]).push({ id: 'x', type: 'SCRIPT', x: 1, y: 1 }); });
  await refuse(copy => { copy.floors[0]!.tables[0]!.rotation = 360; });
});

it('never leaves a table on a price that was archived while the map was saved', async () => {
  const club = await prisma.$transaction(tx => createSampleClub(tx));
  const agent = await signIn(club.owner); const at = `/api/clubs/${club.club.slug}/manage`;
  const tier = await prisma.tableTier.create({ data: { businessId: club.club.id, name: 'Soon gone', color: '#2f7d5b', hourlyPrice: 900, sortOrder: 9 } });
  const [shown] = (await agent.get(`${at}/outlets`)).body as ManageOutlet[];
  const map = toInput(shown!);
  // The first table gets the new price: a valid map in every other way.
  map.floors[0]!.tables[0]!.tierId = tier.id;
  // Archiving holds the club while it checks that no table uses the price.
  let saving!: Promise<{ status: number }>;
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Business" WHERE id = ${club.club.id} FOR NO KEY UPDATE`;
    expect(await tx.playTable.count({ where: { tierId: tier.id, active: true } })).toBe(0);
    saving = agent.put(`${at}/outlets/${club.outlet.id}/map`).send(map).then(response => response);
    await new Promise(resolve => setTimeout(resolve, 500));
    await tx.tableTier.update({ where: { id: tier.id }, data: { active: false } });
  });
  const saved = await saving as { status: number; body: { error: string } };
  expect([saved.status, saved.body.error]).toEqual([400, 'Choose a price for every table']);
  expect(await prisma.playTable.count({ where: { tierId: tier.id, active: true } })).toBe(0);
  // Without the race the same map saves.
  await prisma.tableTier.update({ where: { id: tier.id }, data: { active: true } });
  await agent.put(`${at}/outlets/${club.outlet.id}/map`).send(map).expect(200);
});

it('does not deadlock with a booking that holds the outlet while the map waits for it', async () => {
  const club = await prisma.$transaction(tx => createSampleClub(tx));
  const agent = await signIn(club.owner); const at = `/api/clubs/${club.club.slug}/manage`;
  const [shown] = (await agent.get(`${at}/outlets`)).body as ManageOutlet[];
  const map = toInput(shown!);
  map.floors[0]!.tables[0]!.x += 10;
  let saving!: Promise<{ status: number }>;
  // A booking holds the outlet, as engine.ts and staff.ts do, while the map save
  // takes the club row and waits for the outlet. The booking then writes rows that
  // point at the club, which take KEY SHARE on it for their foreign key.
  await prisma.$transaction(async tx => {
    await lockOutlets(tx, club.outlet.id);
    saving = agent.put(`${at}/outlets/${club.outlet.id}/map`).send(map).then(response => response);
    await new Promise(resolve => setTimeout(resolve, 500));
    await tx.notification.create({ data: { userId: club.player.id, businessId: club.club.id, type: 'BOOKING_CONFIRMED', title: 'Booked', body: '', href: '/' } });
  }, { timeout: 15_000 });
  expect((await saving).status).toBe(200);
});
