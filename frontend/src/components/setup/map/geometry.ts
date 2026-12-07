import { furniture } from '@/components/map/furniture';
import type { FloorMap, MapDecoration, MapTable } from '@/lib/contract';

/** Sizes and snapping for the map editor. Everything is whole centimetres. */
export const TABLE = { length: 274, width: 152.5 };
/** Positions settle on a light grid, so tables line up without effort. */
export const GRID = 10;
export const ADMIN_AREA_MIN = 50;
export const ROOM_LIMITS = { min: 300, max: 20_000 };

export type Box = { left: number; right: number; top: number; bottom: number };
export type Guide = { axis: 'x' | 'y'; at: number };
export const isTable = (item: MapTable | MapDecoration): item is MapTable => 'number' in item;

export const normalTurn = (degrees: number) => ((Math.round(degrees) % 360) + 360) % 360;
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));
const toGrid = (value: number) => Math.round(value / GRID) * GRID;

/** Half the space a turned rectangle takes, across and down. */
function halfSize(length: number, width: number, rotation: number) {
  const angle = (rotation * Math.PI) / 180;
  const [cos, sin] = [Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))];
  return { x: (length * cos + width * sin) / 2, y: (length * sin + width * cos) / 2 };
}
function footprint(item: MapTable | Exclude<MapDecoration, { x1: number }>) {
  if (isTable(item)) return halfSize(TABLE.length, TABLE.width, item.rotation);
  if (item.type === 'CHAIR' || item.type === 'FRIDGE') {
    const { width, depth } = furniture[item.type];
    return halfSize(width, depth, item.rotation);
  }
  if (item.type === 'ADMIN_AREA') return { x: item.width / 2, y: item.depth / 2 };
  return { x: 0, y: 0 };
}
export function boxOf(item: MapTable | MapDecoration): Box {
  if ('x1' in item) return { left: Math.min(item.x1, item.x2), right: Math.max(item.x1, item.x2), top: Math.min(item.y1, item.y2), bottom: Math.max(item.y1, item.y2) };
  const half = footprint(item);
  return { left: item.x - half.x, right: item.x + half.x, top: item.y - half.y, bottom: item.y + half.y };
}
export function boxAround(items: Array<MapTable | MapDecoration>): Box {
  const boxes = items.map(boxOf);
  return { left: Math.min(...boxes.map(box => box.left)), right: Math.max(...boxes.map(box => box.right)), top: Math.min(...boxes.map(box => box.top)), bottom: Math.max(...boxes.map(box => box.bottom)) };
}

export function shifted<Item extends MapTable | MapDecoration>(item: Item, dx: number, dy: number): Item {
  if (!isTable(item) && 'x1' in item) return { ...item, x1: item.x1 + dx, y1: item.y1 + dy, x2: item.x2 + dx, y2: item.y2 + dy };
  const placed = item as Extract<Item, { x: number; y: number }>;
  return { ...placed, x: placed.x + dx, y: placed.y + dy };
}
/** Put one item back inside the room, whole. */
export function inside<Item extends MapTable | MapDecoration>(item: Item, room: Pick<FloorMap, 'width' | 'height'>): Item {
  if ('x1' in item) {
    return { ...item, x1: clamp(Math.round(item.x1), 0, room.width), x2: clamp(Math.round(item.x2), 0, room.width), y1: clamp(Math.round(item.y1), 0, room.height), y2: clamp(Math.round(item.y2), 0, room.height) };
  }
  const point = item as Extract<Item, { x: number; y: number }>;
  // A centred area needs a whole-centimetre position even when the room is odd-sized.
  const placed = 'type' in point && point.type === 'ADMIN_AREA' ? {
    ...point,
    width: clamp(Math.round(point.width), ADMIN_AREA_MIN, room.width - room.width % 2),
    depth: clamp(Math.round(point.depth), ADMIN_AREA_MIN, room.height - room.height % 2),
  } : point;
  const half = footprint(placed);
  return { ...placed, x: Math.round(clamp(placed.x, Math.ceil(half.x), Math.floor(room.width - half.x))), y: Math.round(clamp(placed.y, Math.ceil(half.y), Math.floor(room.height - half.y))) };
}
/** Move the lower-right corner and keep the opposite corner fixed. Two centimetres
 * at the edge keep the centre at a whole centimetre, even for an odd-sized area. */
export function adminResize(area: Extract<MapDecoration, { type: 'ADMIN_AREA' }>, room: Pick<FloorMap, 'width' | 'height'>, dx: number, dy: number) {
  const box = boxOf(area);
  const shift = (delta: number, size: number, space: number) =>
    2 * clamp(Math.round(delta / 2), Math.ceil((ADMIN_AREA_MIN - size) / 2), Math.floor(space / 2));
  const across = shift(dx, area.width, room.width - box.right);
  const down = shift(dy, area.depth, room.height - box.bottom);
  return { x: area.x + across / 2, y: area.y + down / 2, width: area.width + across, depth: area.depth + down };
}
/** As much of a move as keeps everything in the room, so a group keeps its shape. */
export function boundedShift(items: Array<MapTable | MapDecoration>, room: Pick<FloorMap, 'width' | 'height'>, dx: number, dy: number) {
  const box = boxAround(items);
  return { dx: clamp(dx, Math.min(0, -Math.floor(box.left)), Math.max(0, Math.floor(room.width - box.right))), dy: clamp(dy, Math.min(0, -Math.floor(box.top)), Math.max(0, Math.floor(room.height - box.bottom))) };
}

/**
 * Where a drag lands. Lining up with another table wins over the grid, and the
 * lines it lined up with come back so the editor can draw them.
 */
export function snapShift(room: FloorMap, moving: Array<MapTable | MapDecoration>, dx: number, dy: number, reach: number): { dx: number; dy: number; guides: Guide[] } {
  const ids = new Set(moving.map(item => item.id));
  const lead = moving[0]!;
  const from = boxOf(lead);
  const others = isTable(lead) ? room.tables.filter(table => !ids.has(table.id)).map(boxOf) : [];
  const lines = (box: Box, axis: 'x' | 'y') => (axis === 'x' ? [(box.left + box.right) / 2, box.left, box.right] : [(box.top + box.bottom) / 2, box.top, box.bottom]);
  const along = (axis: 'x' | 'y', shift: number) => {
    let best: { shift: number; at: number; gap: number } | null = null;
    // Middle meets middle and edge meets edge; mixing them only looks untidy.
    lines(from, axis).forEach((start, index) => {
      for (const other of others) {
        const at = lines(other, axis)[index]!;
        const gap = Math.abs(start + shift - at);
        if (gap <= reach && (!best || gap < best.gap - 0.01)) best = { shift: at - start, at, gap };
      }
    });
    const found = best as { shift: number; at: number; gap: number } | null;
    if (found) return { shift: Math.round(found.shift), guide: { axis, at: found.at } };
    const centre = lines(from, axis)[0]!;
    return { shift: Math.round(toGrid(centre + shift) - centre), guide: null };
  };
  const [x, y] = [along('x', dx), along('y', dy)];
  return { dx: x.shift, dy: y.shift, guides: [x.guide, y.guide].filter((guide): guide is Guide => guide !== null) };
}

/** Room for a player behind and beside each table. */
const CELL = { width: 400, height: 600 };
const MARGIN = 100;

/** Full rows first, then the shape closest to a normal hall. */
export function gridColumns(count: number) {
  const ideal = Math.sqrt(count * 2.2);
  const from = Math.min(count, Math.ceil(Math.sqrt(count * 1.2))); const to = Math.min(count, Math.ceil(Math.sqrt(count * 3)));
  const options = Array.from({ length: to - from + 1 }, (_, index) => from + index);
  const gaps = (columns: number) => Math.ceil(count / columns) * columns - count;
  return options.sort((a, b) => gaps(a) - gaps(b) || Math.abs(a - ideal) - Math.abs(b - ideal))[0]!;
}
/** Tidy rows of `count` tables starting below `top`, and the room they need. */
export function layOutGrid(count: number, top = 0) {
  const columns = gridColumns(count);
  return {
    width: columns * CELL.width + MARGIN * 2, height: top + Math.ceil(count / columns) * CELL.height + MARGIN * 2,
    places: Array.from({ length: count }, (_, index) => ({ x: MARGIN + CELL.width / 2 + (index % columns) * CELL.width, y: top + MARGIN + CELL.height / 2 + Math.floor(index / columns) * CELL.height, rotation: 90 })),
  };
}
