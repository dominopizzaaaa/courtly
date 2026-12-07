import type { FloorMap, MapDecoration, MapTable, SaveMapInput } from '@/lib/contract';
import { adminResize, boundedShift, boxAround, boxOf, inside, isTable, layOutGrid, normalTurn, ROOM_LIMITS, shifted, snapShift, type Guide } from './geometry';

/**
 * The map editor's state and every change to it. Pure: the canvas, the list and
 * the keyboard all send the same actions, so they cannot drift apart.
 */
export type Room = FloorMap;
export type MapItem = MapTable | MapDecoration;
export type EditorState = {
  rooms: Room[]; roomId: string;
  /** Tables and map features of the open room. */
  selected: string[];
  past: Room[][]; future: Room[][];
  /** Repeats of one small change, such as arrow presses, are one undo step. */
  lastTag: string | null;
  /** What the server has. The same reference means nothing to save. */
  saved: Room[];
  /** The rooms as they were when a drag began. */
  drag: Room[] | null;
  guides: Guide[];
  nextId: number;
};

export type EditorAction =
  | { type: 'loaded'; floors: FloorMap[] }
  | { type: 'openRoom'; roomId: string }
  | { type: 'addRoom' } | { type: 'removeRoom' }
  | { type: 'renameRoom'; name: string }
  | { type: 'resizeRoom'; width: number; height: number }
  | { type: 'select'; ids: string[]; add?: boolean } | { type: 'toggle'; id: string } | { type: 'selectAll' }
  | { type: 'layOut'; count: number; tierId: string }
  | { type: 'addTable'; tierId: string } | { type: 'addWall'; divider?: boolean } | { type: 'addFurniture'; furniture: 'CHAIR' | 'FRIDGE' } | { type: 'addAdminArea' } | { type: 'addDoor' } | { type: 'addLabel'; text: string }
  | { type: 'dragStart' } | { type: 'dragEnd' } | { type: 'dragCancel' }
  | { type: 'dragMove'; dx: number; dy: number; leadId: string; reach: number; snap: boolean }
  | { type: 'dragTurn'; id: string; rotation: number }
  | { type: 'dragAdminResize'; id: string; dx: number; dy: number }
  | { type: 'dragWallEnd'; id: string; end: 1 | 2; x: number; y: number }
  | { type: 'nudge'; dx: number; dy: number }
  | { type: 'turn'; by: number }
  | { type: 'duplicate' } | { type: 'remove' }
  | { type: 'setNumber'; id: string; number: number }
  | { type: 'setTier'; ids: string[]; tierId: string }
  | { type: 'place'; id: string; x?: number; y?: number; rotation?: number }
  | { type: 'setLabel'; id: string; text: string }
  | { type: 'setAdminSize'; id: string; width: number; depth: number }
  | { type: 'setDoorWidth'; id: string; width: number }
  | { type: 'moveToRoom'; id: string; roomId: string }
  | { type: 'numberInOrder'; from: number }
  | { type: 'undo' } | { type: 'redo' };

const HISTORY = 100;
export const MAX_TABLES = 200;
const NEW = 'new-';

export const initialState = (floors: FloorMap[]): EditorState => ({
  rooms: floors, saved: floors, roomId: floors[0]?.id ?? '', selected: [], past: [], future: [], lastTag: null, drag: null, guides: [], nextId: 1,
});
export const openRoom = (state: EditorState) => state.rooms.find(room => room.id === state.roomId) ?? state.rooms[0]!;
export const itemsOf = (room: Room): MapItem[] => [...room.tables, ...room.decorations];
export const selectedItems = (state: EditorState) => itemsOf(openRoom(state)).filter(item => state.selected.includes(item.id));
export const isDirty = (state: EditorState) => state.rooms !== state.saved;
const allTables = (rooms: Room[]) => rooms.flatMap(room => room.tables);

/** The lowest numbers nobody uses yet, anywhere in this outlet. */
export function freeNumbers(rooms: Room[], count: number) {
  const used = new Set(allTables(rooms).map(table => table.number));
  const free: number[] = [];
  for (let number = 1; free.length < count; number += 1) if (!used.has(number)) free.push(number);
  return free;
}

/** New rooms and tables go up without an id, which is how the API knows. */
export function toSaveInput(state: EditorState): Pick<SaveMapInput, 'floors'> {
  const kept = (id: string) => (id.startsWith(NEW) ? {} : { id });
  return { floors: state.rooms.map(room => ({
    ...kept(room.id), name: room.name.trim(), width: room.width, height: room.height, decorations: room.decorations,
    tables: room.tables.map(({ id, number, tierId, x, y, rotation }) => ({ ...kept(id), number, tierId, x, y, rotation })),
  })) };
}
/** Why it cannot be saved yet, in words. */
export function problemWith(state: EditorState): string | null {
  if (state.rooms.some(room => !room.name.trim())) return 'Give every room a name.';
  if (state.rooms.some(room => room.decorations.some(item => item.type === 'LABEL' && !item.text.trim()))) return 'One of your labels has no words. Type something or remove it.';
  return null;
}

function commit(state: EditorState, rooms: Room[], change: Partial<EditorState> = {}, tag: string | null = null): EditorState {
  if (rooms === state.rooms) return { ...state, ...change };
  const repeats = tag !== null && tag === state.lastTag && state.past.length > 0;
  return { ...state, rooms, past: repeats ? state.past : [...state.past, state.rooms].slice(-HISTORY), future: [], lastTag: tag, ...change };
}
/** Change the open room. */
const inRoom = (state: EditorState, change: (room: Room) => Room, rooms = state.rooms) => {
  const id = openRoom(state).id;
  return rooms.map(room => (room.id === id ? change(room) : room));
};
/** Change some items of the open room, keeping each inside it. */
const withItems = (state: EditorState, ids: string[], change: <Item extends MapItem>(item: Item) => Item, rooms = state.rooms) => {
  const apply = <Item extends MapItem>(room: Room) => (item: Item) => (ids.includes(item.id) ? inside(change(item), room) : item);
  return inRoom(state, room => ({ ...room, tables: room.tables.map(apply<MapTable>(room)), decorations: room.decorations.map(apply<MapDecoration>(room)) }), rooms);
};
function turned<Item extends MapItem>(item: Item, by: number): Item {
  if ('x1' in item) {
    const [x, y, angle] = [(item.x1 + item.x2) / 2, (item.y1 + item.y2) / 2, (by * Math.PI) / 180];
    const spin = (px: number, py: number) => [x + (px - x) * Math.cos(angle) - (py - y) * Math.sin(angle), y + (px - x) * Math.sin(angle) + (py - y) * Math.cos(angle)] as const;
    const [[x1, y1], [x2, y2]] = [spin(item.x1, item.y1), spin(item.x2, item.y2)];
    return { ...item, x1, y1, x2, y2 };
  }
  return 'rotation' in item ? { ...item, rotation: normalTurn(item.rotation + by) } : item;
}
/** Near the middle, stepping aside when something is already exactly there. */
function freeSpot(room: Room) {
  const spot = { x: Math.round(room.width / 2), y: Math.round(room.height / 2) };
  const middle = (item: MapItem) => ('x1' in item ? { x: (item.x1 + item.x2) / 2, y: (item.y1 + item.y2) / 2 } : item);
  const taken = () => itemsOf(room).map(middle).some(item => Math.abs(item.x - spot.x) < 40 && Math.abs(item.y - spot.y) < 40);
  for (let step = 0; step < 30 && taken(); step += 1) { spot.x += 60; spot.y += 60; if (spot.x > room.width - 100 || spot.y > room.height - 100) { spot.x = 200 + step * 30; spot.y = 200; } }
  return spot;
}
const roomSize = (value: number) => Math.min(Math.max(Math.round(value), ROOM_LIMITS.min), ROOM_LIMITS.max);

export function reduce(state: EditorState, action: EditorAction): EditorState {
  const room = openRoom(state);
  switch (action.type) {
    case 'loaded': {
      // New things got real ids, so find the same room and tables by their
      // place in the list and their number.
      const at = state.rooms.findIndex(candidate => candidate.id === room.id);
      const next = action.floors[at] ?? action.floors[0]!;
      const numbers = room.tables.filter(table => state.selected.includes(table.id)).map(table => table.number);
      const drawn = state.selected.filter(id => next.decorations.some(item => item.id === id));
      return { ...initialState(action.floors), nextId: state.nextId, roomId: next.id, selected: [...next.tables.filter(table => numbers.includes(table.number)).map(table => table.id), ...drawn] };
    }
    case 'openRoom': return { ...state, roomId: action.roomId, selected: [], lastTag: null };
    case 'addRoom': {
      const id = `${NEW}${state.nextId}`;
      const created: Room = { id, name: `Room ${state.rooms.length + 1}`, width: 2000, height: 1400, decorations: [], tables: [] };
      return commit(state, [...state.rooms, created], { roomId: id, selected: [], nextId: state.nextId + 1 });
    }
    case 'removeRoom': {
      if (state.rooms.length < 2) return state;
      const rooms = state.rooms.filter(candidate => candidate.id !== room.id);
      return commit(state, rooms, { roomId: rooms[0]!.id, selected: [] });
    }
    case 'renameRoom': return commit(state, inRoom(state, current => ({ ...current, name: action.name })), {}, `name:${room.id}`);
    case 'resizeRoom': {
      const size = { width: roomSize(action.width), height: roomSize(action.height) };
      if (size.width === room.width && size.height === room.height) return state;
      return commit(state, inRoom(state, current => ({ ...current, ...size, tables: current.tables.map(item => inside(item, size)), decorations: current.decorations.map(item => inside(item, size)) })));
    }

    case 'select': return { ...state, selected: action.add ? [...new Set([...state.selected, ...action.ids])] : action.ids, lastTag: null };
    case 'toggle': return { ...state, selected: state.selected.includes(action.id) ? state.selected.filter(id => id !== action.id) : [...state.selected, action.id], lastTag: null };
    case 'selectAll': return { ...state, selected: itemsOf(room).map(item => item.id), lastTag: null };

    case 'layOut': {
      const count = Math.min(Math.max(Math.floor(action.count), 0), MAX_TABLES - allTables(state.rooms).length);
      if (!count) return state;
      const empty = !room.tables.length && !room.decorations.length;
      const grid = layOutGrid(count, room.tables.length ? Math.ceil(boxAround(room.tables).bottom) : 0);
      const numbers = freeNumbers(state.rooms, count);
      const tables = grid.places.map((place, index): MapTable => ({ id: `${NEW}${state.nextId + index}`, number: numbers[index]!, tierId: action.tierId, ...place }));
      // An untouched room takes the size of its tables; any other only grows.
      const size = { width: roomSize(empty ? grid.width : Math.max(room.width, grid.width)), height: roomSize(empty ? Math.max(grid.height, 800) : Math.max(room.height, grid.height)) };
      return commit(state, inRoom(state, current => ({ ...current, ...size, tables: [...current.tables, ...tables.map(table => inside(table, size))] })), { nextId: state.nextId + count, selected: [] });
    }
    case 'addTable': {
      if (allTables(state.rooms).length >= MAX_TABLES) return state;
      const id = `${NEW}${state.nextId}`;
      const table: MapTable = { id, number: freeNumbers(state.rooms, 1)[0]!, tierId: action.tierId, ...freeSpot(room), rotation: room.tables.at(-1)?.rotation ?? 90 };
      return commit(state, inRoom(state, current => ({ ...current, tables: [...current.tables, inside(table, current)] })), { selected: [id], nextId: state.nextId + 1 });
    }
    case 'addWall': case 'addDoor': case 'addLabel': case 'addFurniture': case 'addAdminArea': {
      // Drawings keep this id on the server too, so it must not be reused.
      let nextId = state.nextId;
      const taken = new Set(state.rooms.flatMap(candidate => candidate.decorations.map(item => item.id)));
      while (taken.has(`draw-${nextId}`)) nextId += 1;
      const id = `draw-${nextId}`; const spot = freeSpot(room);
      let drawing: MapDecoration;
      switch (action.type) {
        case 'addWall': {
          const half = action.divider ? 70 : 200;
          drawing = { id, type: action.divider ? 'DIVIDER' : 'WALL', x1: spot.x - half, y1: spot.y, x2: spot.x + half, y2: spot.y };
          break;
        }
        case 'addDoor': drawing = { id, type: 'DOOR', x: Math.round(room.width / 2), y: room.height, width: 100, rotation: 0 }; break;
        case 'addLabel': drawing = { id, type: 'LABEL', ...spot, text: action.text }; break;
        case 'addFurniture': drawing = { id, type: action.furniture, ...spot, rotation: 0 }; break;
        case 'addAdminArea': drawing = { id, type: 'ADMIN_AREA', ...spot, width: 240, depth: 160 }; break;
      }
      return commit(state, inRoom(state, current => ({ ...current, decorations: [...current.decorations, inside(drawing, current)] })), { selected: [id], nextId: nextId + 1 });
    }

    case 'dragStart': return { ...state, drag: state.rooms, guides: [] };
    case 'dragMove': {
      if (!state.drag) return state;
      const before = state.drag.find(candidate => candidate.id === room.id)!;
      const moving = itemsOf(before).filter(item => state.selected.includes(item.id)).sort((a, b) => Number(b.id === action.leadId) - Number(a.id === action.leadId));
      if (!moving.length) return state;
      const snapped = action.snap ? snapShift(before, moving, action.dx, action.dy, action.reach) : { dx: Math.round(action.dx), dy: Math.round(action.dy), guides: [] };
      const { dx, dy } = boundedShift(moving, before, snapped.dx, snapped.dy);
      return { ...state, rooms: withItems(state, state.selected, item => shifted(item, dx, dy), state.drag), guides: snapped.guides.filter(guide => (guide.axis === 'x' ? dx === snapped.dx : dy === snapped.dy)) };
    }
    case 'dragTurn': return state.drag ? { ...state, rooms: withItems(state, [action.id], item => ('rotation' in item ? { ...item, rotation: normalTurn(action.rotation) } : item), state.drag) } : state;
    case 'dragWallEnd': return state.drag ? { ...state, rooms: withItems(state, [action.id], item => ('x1' in item
      ? { ...item, ...(action.end === 1 ? { x1: action.x, y1: action.y } : { x2: action.x, y2: action.y }) } : item), state.drag) } : state;
    case 'dragAdminResize': return state.drag ? { ...state, rooms: withItems(state, [action.id], item =>
      ('type' in item && item.type === 'ADMIN_AREA' ? { ...item, ...adminResize(item, room, action.dx, action.dy) } : item), state.drag) } : state;
    case 'dragEnd': {
      if (!state.drag) return state;
      const before = state.drag; const same = JSON.stringify(before) === JSON.stringify(state.rooms);
      // A press without a move must not count as a change.
      return same ? { ...state, rooms: before, drag: null, guides: [] } : { ...commit({ ...state, rooms: before }, state.rooms), drag: null, guides: [] };
    }
    case 'dragCancel': return state.drag ? { ...state, rooms: state.drag, drag: null, guides: [] } : state;

    case 'nudge': {
      const items = selectedItems(state);
      if (!items.length) return state;
      const { dx, dy } = boundedShift(items, room, action.dx, action.dy);
      return dx || dy ? commit(state, withItems(state, state.selected, item => shifted(item, dx, dy)), {}, 'nudge') : state;
    }
    case 'turn': return state.selected.length ? commit(state, withItems(state, state.selected, item => turned(item, action.by))) : state;
    case 'remove': {
      if (!state.selected.length) return state;
      const keep = (item: { id: string }) => !state.selected.includes(item.id);
      return commit(state, inRoom(state, current => ({ ...current, tables: current.tables.filter(keep), decorations: current.decorations.filter(keep) })), { selected: [] });
    }
    case 'duplicate': {
      const items = selectedItems(state);
      const copies = items.filter(isTable).slice(0, MAX_TABLES - allTables(state.rooms).length);
      const drawings = items.filter((item): item is MapDecoration => !isTable(item));
      if (!copies.length && !drawings.length) return state;
      // Beside the originals when there is space there, otherwise just below.
      const box = boxAround(items); const wide = Math.ceil((box.right - box.left + 100) / 10) * 10; const tall = Math.ceil((box.bottom - box.top + 100) / 10) * 10;
      const shift = box.right + wide <= room.width ? { dx: wide, dy: 0 } : box.bottom + tall <= room.height ? { dx: 0, dy: tall } : boundedShift(items, room, 60, 60);
      const numbers = freeNumbers(state.rooms, copies.length);
      let nextId = state.nextId;
      const tables = copies.map((item, index) => inside({ ...shifted(item, shift.dx, shift.dy), id: `${NEW}${nextId++}`, number: numbers[index]! }, room));
      const taken = new Set(state.rooms.flatMap(candidate => candidate.decorations.map(item => item.id)));
      const decorations = drawings.map(item => {
        while (taken.has(`draw-${nextId}`)) nextId += 1;
        return inside({ ...shifted(item, shift.dx, shift.dy), id: `draw-${nextId++}` }, room);
      });
      return commit(state, inRoom(state, current => ({ ...current, tables: [...current.tables, ...tables], decorations: [...current.decorations, ...decorations] })),
        { selected: [...tables, ...decorations].map(item => item.id), nextId });
    }

    case 'setNumber': {
      const number = Math.floor(action.number);
      const table = allTables(state.rooms).find(candidate => candidate.id === action.id);
      if (!table || number < 1 || number > 999 || number === table.number) return state;
      // Taking another table's number swaps them, which is what people mean.
      const next = (candidate: MapTable) => (candidate.id === table.id ? { ...candidate, number } : candidate.number === number ? { ...candidate, number: table.number } : candidate);
      return commit(state, state.rooms.map(current => ({ ...current, tables: current.tables.map(next) })));
    }
    case 'setTier': {
      if (!action.ids.length) return state;
      return commit(state, state.rooms.map(current => ({ ...current, tables: current.tables.map(table => (action.ids.includes(table.id) ? { ...table, tierId: action.tierId } : table)) })));
    }
    case 'place': return commit(state, withItems(state, [action.id], item => ({
      ...item, ...('x' in item ? { x: action.x ?? item.x, y: action.y ?? item.y } : {}), ...('rotation' in item ? { rotation: normalTurn(action.rotation ?? item.rotation) } : {}),
    })));
    case 'setLabel': return commit(state, withItems(state, [action.id], item => (!isTable(item) && item.type === 'LABEL' ? { ...item, text: action.text.slice(0, 40) } : item)), {}, `label:${action.id}`);
    case 'setAdminSize': return commit(state, withItems(state, [action.id], item => (!isTable(item) && item.type === 'ADMIN_AREA' ? { ...item, width: action.width, depth: action.depth } : item)));
    case 'setDoorWidth': return commit(state, withItems(state, [action.id], item => (!isTable(item) && item.type === 'DOOR' ? { ...item, width: Math.min(Math.max(Math.round(action.width), 50), 1000) } : item)));
    case 'moveToRoom': {
      const table = allTables(state.rooms).find(candidate => candidate.id === action.id);
      const target = state.rooms.find(candidate => candidate.id === action.roomId);
      if (!table || !target || target.tables.includes(table)) return state;
      const moved = inside({ ...table, ...freeSpot(target) }, target);
      return commit(state, state.rooms.map(current => (current.id === target.id ? { ...current, tables: [...current.tables, moved] } : { ...current, tables: current.tables.filter(candidate => candidate.id !== table.id) })), { roomId: target.id, selected: [table.id] });
    }
    case 'numberInOrder': {
      // Rows from the top, each left to right. Tables within half a table's
      // height of each other count as one row.
      const rows: MapTable[][] = [];
      for (const table of [...room.tables].sort((a, b) => a.y - b.y)) {
        const row = rows.at(-1);
        if (row && table.y - row[0]!.y <= (boxOf(row[0]!).bottom - boxOf(row[0]!).top) / 2) row.push(table); else rows.push([table]);
      }
      const order = rows.flatMap(row => row.sort((a, b) => a.x - b.x));
      const elsewhere = new Set(allTables(state.rooms.filter(candidate => candidate.id !== room.id)).map(table => table.number));
      const numbers = new Map<string, number>(); let number = Math.max(1, Math.floor(action.from));
      for (const table of order) { while (elsewhere.has(number)) number += 1; numbers.set(table.id, number); number += 1; }
      if (!order.length || number > 1000) return state;
      return commit(state, inRoom(state, current => ({ ...current, tables: current.tables.map(table => ({ ...table, number: numbers.get(table.id)! })) })));
    }

    case 'undo': {
      const rooms = state.past.at(-1);
      return rooms ? back(state, rooms, { past: state.past.slice(0, -1), future: [state.rooms, ...state.future] }) : state;
    }
    case 'redo': {
      const rooms = state.future[0];
      return rooms ? back(state, rooms, { past: [...state.past, state.rooms], future: state.future.slice(1) }) : state;
    }
  }
}
/** Undo can bring back a room or take away what was selected. */
function back(state: EditorState, rooms: Room[], change: Partial<EditorState>): EditorState {
  const room = rooms.find(candidate => candidate.id === state.roomId) ?? rooms[0]!;
  const there = new Set(itemsOf(room).map(item => item.id));
  return { ...state, rooms, roomId: room.id, selected: state.selected.filter(id => there.has(id)), lastTag: null, drag: null, guides: [], ...change };
}
