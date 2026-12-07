import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { FloorMap, MapDecoration, SaveMapInput } from '../contract.js';
import { HttpError } from '../http.js';
import { id, listed, name, plural, text } from './input.js';
import { floorJson, mapVersion, outletInclude } from './json.js';

/** Saving the whole map of one outlet. The caller holds the club's row, then
 * lockOutlets(): the row so no price is archived while tables are given it, the
 * outlet so no booking can land on a table while it is being removed. */

export const MAX_TABLES = 200;
const coordinate = z.number().int().min(0).max(20_000);
const rotation = z.number().int().min(0).max(359);
const decoration = z.discriminatedUnion('type', [
  z.object({ id, type: z.enum(['WALL', 'DIVIDER']), x1: coordinate, y1: coordinate, x2: coordinate, y2: coordinate }).strict(),
  z.object({ id, type: z.literal('DOOR'), x: coordinate, y: coordinate, width: z.number().int().min(50).max(1000), rotation }).strict(),
  z.object({ id, type: z.literal('CHAIR'), x: coordinate, y: coordinate, rotation }).strict(),
  z.object({ id, type: z.literal('FRIDGE'), x: coordinate, y: coordinate, rotation }).strict(),
  z.object({ id, type: z.literal('ADMIN_AREA'), x: coordinate, y: coordinate, width: coordinate.min(50), depth: coordinate.min(50) }).strict(),
  z.object({ id, type: z.literal('LABEL'), x: coordinate, y: coordinate, text: text(40).refine(Boolean, 'A label needs some words') }).strict(),
]);
const size = z.number().int().min(300, 'A room is at least 3 metres each way').max(20_000, 'A room is at most 200 metres each way');
const floor = z.object({
  id: id.optional(), name: name('each room', 60), width: size, height: size, decorations: z.array(decoration).max(200, 'A room can have up to 200 map features'),
  tables: z.array(z.object({
    id: id.optional(), number: z.number().int().min(1, 'Table numbers start at 1').max(999, 'Table numbers go up to 999'), tierId: id, x: coordinate, y: coordinate, rotation,
  }).strict()).max(MAX_TABLES),
}).strict();

const duplicates = <T>(values: T[]) => [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];
function points(item: MapDecoration): Array<[number, number]> {
  if ('x1' in item) return [[item.x1, item.y1], [item.x2, item.y2]];
  if (item.type === 'ADMIN_AREA') return [[item.x - item.width / 2, item.y - item.depth / 2], [item.x + item.width / 2, item.y + item.depth / 2]];
  return [[item.x, item.y]];
}

/** A page opened before maps had a version sends none, and is told to reload. */
export const saveMapInput = z.object({ version: z.string().max(64).default(''), floors: z.array(floor).min(1, 'Keep at least one room').max(20, 'An outlet can have up to 20 rooms') }).strict()
  .superRefine(({ floors }, context) => {
    const problem = (message: string) => context.addIssue({ code: 'custom', message });
    const tables = floors.flatMap(room => room.tables);
    if (tables.length > MAX_TABLES) problem(`An outlet can have up to ${MAX_TABLES} tables`);
    const repeated = duplicates(tables.map(table => table.number));
    if (repeated.length) problem(`Two tables have the number ${listed(repeated)}. Give each table its own number.`);
    if (duplicates(tables.flatMap(table => table.id ?? [])).length || duplicates(floors.flatMap(room => room.id ?? [])).length) problem('The map lists the same table or room twice. Reload the page and try again.');
    for (const room of floors) {
      const outside = (x: number, y: number) => x < 0 || y < 0 || x > room.width || y > room.height;
      const table = room.tables.find(candidate => outside(candidate.x, candidate.y));
      if (table) problem(`Table ${table.number} is outside ${room.name}. Move it back in or make the room bigger.`);
      if (room.decorations.some(item => points(item).some(([x, y]) => outside(x, y)))) problem(`A map feature is outside ${room.name}. Move it back in or make the room bigger.`);
      if (duplicates(room.decorations.map(item => item.id)).length) problem('The map lists the same map feature twice. Reload the page and try again.');
    }
  });

/** "Table 4", "Tables 2 and 5", "Tables 1 to 8 and 12". */
export function tableNames(numbers: number[]) {
  const runs: number[][] = [];
  for (const number of [...numbers].sort((a, b) => a - b)) {
    const run = runs.at(-1);
    if (run && run.at(-1) === number - 1) run.push(number); else runs.push([number]);
  }
  return `${numbers.length === 1 ? 'Table' : 'Tables'} ${listed(runs.flatMap((run): Array<string | number> => (run.length > 2 ? [`${run[0]} to ${run.at(-1)}`] : run)))}`;
}
const reload = () => new HttpError(409, 'Someone else changed this map. Reload the page to see it, then make your changes again.');

/** Returns a sentence for the club's history, or null when nothing changed. */
export async function saveMap(tx: Prisma.TransactionClient, { businessId, outletId, outletName }: { businessId: string; outletId: string; outletName: string }, input: SaveMapInput) {
  const [oldFloors, tiers] = await Promise.all([
    tx.floor.findMany({ where: { outletId }, ...outletInclude.floors }),
    tx.tableTier.findMany({ where: { businessId, active: true }, select: { id: true, name: true } }),
  ]);
  // The request holds the whole map, so saving one drawn from an older map would
  // silently take back whatever someone else did since.
  const stored = oldFloors.map(floorJson);
  if (input.version !== mapVersion(stored)) {
    if (alreadyStored(stored, input.floors)) return null;
    throw reload();
  }
  const oldTables = oldFloors.flatMap(floor => floor.tables);
  const floorById = new Map(oldFloors.map(row => [row.id, row]));
  const tableById = new Map(oldTables.map(row => [row.id, row]));
  const tierById = new Map(tiers.map(row => [row.id, row]));
  const wanted = input.floors.flatMap(room => room.tables);
  // An id that is not an active one of this outlet belongs to another club.
  if (input.floors.some(room => room.id && !floorById.has(room.id)) || wanted.some(table => table.id && !tableById.has(table.id))) throw reload();
  if (wanted.some(table => !tierById.has(table.tierId))) throw new HttpError(400, 'Choose a price for every table');

  const keptIds = new Set(wanted.flatMap(table => table.id ?? []));
  const removed = oldTables.filter(table => !keptIds.has(table.id));
  if (removed.length) {
    const held = await tx.bookingTable.groupBy({ by: ['tableId'], where: { tableId: { in: removed.map(table => table.id) }, active: true, endAt: { gt: new Date() } }, _count: true });
    if (held.length) {
      const numbers = held.map(row => tableById.get(row.tableId)!.number);
      const count = held.reduce((sum, row) => sum + row._count, 0);
      throw new HttpError(409, `${tableNames(numbers)} ${numbers.length === 1 ? 'has' : 'have'} ${plural(count, 'booking')} to come, so ${numbers.length === 1 ? 'it' : 'they'} can’t be removed yet. Move or cancel ${count === 1 ? 'it' : 'them'} in the calendar first.`);
    }
  }

  // A number belongs to one active table, so tables that change number (or go)
  // step aside first. That is what makes swapping 3 and 4 possible.
  const renumbered = wanted.filter(table => table.id && tableById.get(table.id)!.number !== table.number);
  const aside = [...removed.map(table => table.id), ...renumbered.map(table => table.id!)];
  if (aside.length) await tx.playTable.updateMany({ where: { id: { in: aside } }, data: { active: false } });

  let roomsChanged = 0; let moved = 0;
  const retiered = new Map<string, number[]>();
  const added: number[] = [];
  const keptFloors: string[] = [];
  for (const [sortOrder, room] of input.floors.entries()) {
    const layout = { name: room.name, width: room.width, height: room.height, sortOrder, decorations: room.decorations as Prisma.InputJsonValue };
    const before = room.id ? floorById.get(room.id)! : null;
    const same = before && before.name === room.name && before.width === room.width && before.height === room.height && before.sortOrder === sortOrder && sameJson(before.decorations, room.decorations);
    if (!same) roomsChanged += 1;
    const floorId = before ? before.id : (await tx.floor.create({ data: { ...layout, outletId }, select: { id: true } })).id;
    if (before && !same) await tx.floor.update({ where: { id: floorId }, data: layout });
    keptFloors.push(floorId);
    for (const table of room.tables) {
      const place = { floorId, number: table.number, tierId: table.tierId, x: table.x, y: table.y, rotation: table.rotation };
      const old = table.id ? tableById.get(table.id)! : null;
      if (!old) { added.push(table.number); continue; }
      const renumber = old.number !== table.number;
      const move = old.floorId !== floorId || old.x !== table.x || old.y !== table.y || old.rotation !== table.rotation;
      if (move) moved += 1;
      if (old.tierId !== table.tierId) retiered.set(table.tierId, [...(retiered.get(table.tierId) ?? []), table.number]);
      if (renumber || move || old.tierId !== table.tierId) await tx.playTable.update({ where: { id: old.id }, data: { ...place, active: true } });
    }
    const fresh = room.tables.filter(table => !table.id).map(({ number, tierId, x, y, rotation: turn }) => ({ businessId, outletId, floorId, number, tierId, x, y, rotation: turn }));
    if (fresh.length) await tx.playTable.createMany({ data: fresh });
  }
  const gone = oldFloors.filter(row => !keptFloors.includes(row.id)).map(row => row.id);
  if (gone.length) {
    // Tables removed long ago still point at their room. Past bookings need them.
    await tx.playTable.updateMany({ where: { floorId: { in: gone } }, data: { floorId: keptFloors[0]! } });
    await tx.floor.deleteMany({ where: { id: { in: gone } } });
  }

  const changes = [
    added.length && `added ${tableNames(added)}`,
    removed.length && `removed ${tableNames(removed.map(table => table.number))}`,
    renumbered.length && `renumbered ${renumbered.slice(0, 6).map(table => `Table ${tableById.get(table.id!)!.number} to ${table.number}`).join(', ')}${renumbered.length > 6 ? ' and others' : ''}`,
    ...[...retiered].map(([tierId, numbers]) => `changed ${tableNames(numbers)} to ${tierById.get(tierId)!.name}`),
    moved && `moved ${plural(moved, 'table')}`,
    (roomsChanged || gone.length) && 'changed the rooms',
  ].filter(Boolean) as string[];
  return changes.length ? `Map of ${outletName}: ${listed(changes)}` : null;
}

/** A save whose answer got lost is sent again with the old version, and its new
 * rooms and tables still without ids. It is done, not someone else's change. */
const alreadyStored = (stored: FloorMap[], wanted: SaveMapInput['floors']) => stored.length === wanted.length && wanted.every((room, index) => {
  const own = stored[index]!;
  return (!room.id || room.id === own.id) && room.name === own.name && room.width === own.width && room.height === own.height && sameJson(own.decorations, room.decorations)
    && room.tables.length === own.tables.length && room.tables.every(table => own.tables.some(other => (!table.id || table.id === other.id)
      && table.number === other.number && table.tierId === other.tierId && table.x === other.x && table.y === other.y && table.rotation === other.rotation));
});

/** PostgreSQL returns JSON keys in its own order. */
function sameJson(stored: unknown, next: MapDecoration[]) {
  const plain = (value: unknown) => JSON.stringify(Array.isArray(value) ? value.map(item => Object.entries(item as object).sort(([a], [b]) => a.localeCompare(b))) : value);
  return plain(stored) === plain(next);
}
