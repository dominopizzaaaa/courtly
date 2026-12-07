import { describe, expect, it } from 'vitest';
import { initialState, isDirty, itemsOf, openRoom, problemWith, reduce, toSaveInput, type EditorAction, type EditorState } from '../src/components/setup/map/editor-state';
import { boxOf, gridColumns, inside, normalTurn } from '../src/components/setup/map/geometry';
import type { FloorMap } from '../src/lib/contract';

const room = (change: Partial<FloorMap> = {}): FloorMap => ({ id: 'hall', name: 'Main hall', width: 2000, height: 1400, decorations: [], tables: [], ...change });
const table = (id: string, number: number, x: number, y: number, rotation = 0) => ({ id, number, tierId: 'normal', x, y, rotation });
const three = () => initialState([room({ tables: [table('a', 1, 400, 400), table('b', 2, 1000, 400), table('c', 3, 1000, 900)] }), room({ id: 'up', name: 'Upstairs', tables: [table('d', 4, 500, 500)] })]);
const run = (state: EditorState, ...actions: EditorAction[]) => actions.reduce(reduce, state);
const find = (state: EditorState, id: string) => state.rooms.flatMap(itemsOf).find(item => item.id === id)! as ReturnType<typeof table>;

describe('laying out tables', () => {
  it('fills an empty room with numbered tables that do not touch', () => {
    const state = run(initialState([room()]), { type: 'layOut', count: 8, tierId: 'normal' });
    const { tables, width, height } = openRoom(state);
    expect(tables.map(item => item.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    for (const one of tables) {
      const box = boxOf(one);
      expect(box.left >= 0 && box.top >= 0 && box.right <= width && box.bottom <= height).toBe(true);
      for (const other of tables) if (one !== other) { const next = boxOf(other); expect(box.right <= next.left || next.right <= box.left || box.bottom <= next.top || next.bottom <= box.top).toBe(true); }
    }
    expect(toSaveInput(state).floors[0]!.tables[0]).not.toHaveProperty('id');
    expect(toSaveInput(state).floors[0]).toHaveProperty('id', 'hall');
  });
  it('prefers full rows', () => { expect([1, 2, 4, 6, 8, 10, 12].map(gridColumns)).toEqual([1, 2, 4, 3, 4, 5, 6]); });
  it('adds below what is there, with the numbers that are free in every room', () => {
    const state = run(three(), { type: 'select', ids: ['b'] }, { type: 'remove' }, { type: 'layOut', count: 3, tierId: 'normal' });
    expect(openRoom(state).tables.slice(-3).map(item => item.number)).toEqual([2, 5, 6]);
    expect(Math.min(...openRoom(state).tables.slice(-3).map(item => boxOf(item).top))).toBeGreaterThan(boxOf(find(state, 'c')).bottom);
  });
  it('stops at 200 tables', () => {
    const state = run(three(), { type: 'layOut', count: 5000, tierId: 'normal' }, { type: 'addTable', tierId: 'normal' });
    expect(state.rooms.flatMap(item => item.tables)).toHaveLength(200);
  });
});

describe('moving', () => {
  it('lines up with another table, else with the grid, and is one undo step', () => {
    const start = run(three(), { type: 'select', ids: ['a'] }, { type: 'dragStart' });
    const near = run(start, { type: 'dragMove', dx: 13, dy: 497, leadId: 'a', reach: 15, snap: true });
    expect(find(near, 'a')).toMatchObject({ x: 410, y: 900 });
    expect(near.guides).toEqual([{ axis: 'y', at: 900 }]);
    const moved = run(near, { type: 'dragMove', dx: 604, dy: 203, leadId: 'a', reach: 15, snap: true }, { type: 'dragEnd' });
    expect(find(moved, 'a')).toMatchObject({ x: 1000, y: 600 });
    expect([moved.past.length, moved.guides.length, isDirty(moved)]).toEqual([1, 0, true]);
    const undone = run(moved, { type: 'undo' });
    expect([find(undone, 'a').x, isDirty(undone), isDirty(run(undone, { type: 'redo' }))]).toEqual([400, false, true]);
  });
  it('treats a press without a move as a selection only', () => {
    const state = run(three(), { type: 'select', ids: ['a'] }, { type: 'dragStart' }, { type: 'dragMove', dx: 1, dy: 1, leadId: 'a', reach: 15, snap: true }, { type: 'dragEnd' });
    expect([state.past.length, isDirty(state)]).toEqual([0, false]);
  });
  it('puts everything back when a second finger interrupts', () => {
    const start = run(three(), { type: 'select', ids: ['a'] });
    for (const drag of [{ type: 'dragMove', dx: 300, dy: 200, leadId: 'a', reach: 15, snap: true }, { type: 'dragTurn', id: 'a', rotation: 270 }] satisfies EditorAction[]) {
      const state = run(start, { type: 'dragStart' }, drag, { type: 'dragCancel' });
      expect([find(state, 'a'), state.past.length, isDirty(state), state.drag, state.guides]).toEqual([find(start, 'a'), 0, false, null, []]);
    }
    expect(run(start, { type: 'dragCancel' })).toBe(start);
  });
  it('moves a group together and stops it at the wall without squashing it', () => {
    const state = run(three(), { type: 'select', ids: ['a', 'b'] }, { type: 'dragStart' }, { type: 'dragMove', dx: -9000, dy: 0, leadId: 'b', reach: 15, snap: false }, { type: 'dragEnd' });
    expect([find(state, 'a').x, find(state, 'b').x]).toEqual([137, 737]);
    expect(find(state, 'c').x).toBe(1000);
  });
  it('joins arrow presses into one undo step', () => {
    const state = run(three(), { type: 'select', ids: ['a'] }, ...Array.from({ length: 5 }, () => ({ type: 'nudge', dx: 10, dy: 0 }) as const));
    expect([find(state, 'a').x, state.past.length]).toEqual([450, 1]);
    const again = run(state, { type: 'select', ids: ['b'] }, { type: 'nudge', dx: 10, dy: 0 });
    expect(again.past.length).toBe(2);
  });
  it('keeps a table inside when it turns or the room shrinks', () => {
    const edge = run(initialState([room({ tables: [table('a', 1, 1000, 80)] })]), { type: 'select', ids: ['a'] }, { type: 'turn', by: 90 });
    expect(find(edge, 'a')).toMatchObject({ rotation: 90, y: 137 });
    const small = run(edge, { type: 'resizeRoom', width: 500, height: 10 });
    expect(openRoom(small)).toMatchObject({ width: 500, height: 300 });
    expect(boxOf(find(small, 'a')).right).toBeLessThanOrEqual(500);
    expect(normalTurn(-15)).toBe(345);
  });
});

describe('numbers and prices', () => {
  it('swaps numbers when the number is taken, in any room', () => {
    const state = run(three(), { type: 'setNumber', id: 'a', number: 4 });
    expect([find(state, 'a').number, find(state, 'd').number]).toEqual([4, 1]);
    expect(run(state, { type: 'setNumber', id: 'a', number: 0 })).toBe(state);
  });
  it('numbers a room row by row and skips numbers used elsewhere', () => {
    const state = run(three(), { type: 'numberInOrder', from: 3 });
    expect(['a', 'b', 'c', 'd'].map(id => find(state, id).number)).toEqual([3, 5, 6, 4]);
  });
  it('sets the price of several tables at once', () => {
    const state = run(three(), { type: 'setTier', ids: ['a', 'c'], tierId: 'premium' });
    expect(['a', 'b', 'c'].map(id => find(state, id).tierId)).toEqual(['premium', 'normal', 'premium']);
  });
});

describe('editing', () => {
  it('resizes an admin area from its lower-right corner, with one undo step', () => {
    const area = { id: 'office', type: 'ADMIN_AREA', x: 300, y: 250, width: 241, depth: 161 } as const;
    const start = initialState([room({ width: 500, height: 500, decorations: [area] })]);
    const drag = run(start, { type: 'dragStart' }, { type: 'dragAdminResize', id: area.id, dx: 900, dy: -900 });
    expect(find(drag, area.id)).toMatchObject({ x: 339, y: 195, width: 319, depth: 51 });
    expect(boxOf(openRoom(drag).decorations[0]!)).toEqual({ left: 179.5, right: 498.5, top: 169.5, bottom: 220.5 });
    expect(run(drag, { type: 'dragCancel' }).rooms).toBe(start.rooms);
    const moved = run(drag, { type: 'dragAdminResize', id: area.id, dx: 40, dy: 20 }, { type: 'dragEnd' });
    expect(find(moved, area.id)).toMatchObject({ width: 281, depth: 181 });
    expect(run(moved, { type: 'undo' }).rooms).toBe(start.rooms);
  });

  it('places and rotates a fridge within the room', () => {
    const added = run(initialState([room()]), { type: 'addFurniture', furniture: 'FRIDGE' });
    const id = added.selected[0]!;
    const moved = run(added, { type: 'place', id, x: 0, y: 0, rotation: 90 });
    expect(openRoom(moved).decorations[0]).toMatchObject({ type: 'FRIDGE', x: 37, y: 35, rotation: 90 });
  });

  it('duplicates with new numbers and selects the copies', () => {
    const state = run(three(), { type: 'select', ids: ['a', 'b'] }, { type: 'duplicate' });
    const copies = openRoom(state).tables.filter(item => state.selected.includes(item.id));
    expect(copies.map(item => [item.number, item.y])).toEqual([[5, 400 + 260], [6, 400 + 260]]);
  });
  it('draws walls, doors and labels, and turns and stretches them', () => {
    let state = run(three(), { type: 'addWall' });
    const wall = state.selected[0]!;
    state = run(state, { type: 'turn', by: 90 });
    expect(find(state, wall)).toMatchObject({ x1: 1000, y1: 500, x2: 1000, y2: 900 });
    state = run(state, { type: 'dragStart' }, { type: 'dragWallEnd', id: wall, end: 2, x: 1500, y: 9999 }, { type: 'dragEnd' }, { type: 'addDoor' }, { type: 'addLabel', text: 'Front desk' });
    expect(find(state, wall)).toMatchObject({ x2: 1500, y2: 1400 });
    expect(openRoom(state).decorations.map(item => item.type)).toEqual(['WALL', 'DOOR', 'LABEL']);
    expect(new Set(openRoom(state).decorations.map(item => item.id)).size).toBe(3);
    expect(problemWith(state)).toBeNull();
    expect(problemWith(run(state, { type: 'setLabel', id: state.selected[0]!, text: ' ' }))).toMatch(/no words/);
  });
  it('adds, names and removes rooms, and moves a table between them', () => {
    let state = run(three(), { type: 'moveToRoom', id: 'a', roomId: 'up' });
    expect([state.roomId, openRoom(state).tables.map(item => item.id)]).toEqual(['up', ['d', 'a']]);
    state = run(state, { type: 'addRoom' }, { type: 'renameRoom', name: 'P' }, { type: 'renameRoom', name: '' });
    expect(problemWith(state)).toBe('Give every room a name.');
    expect(toSaveInput(state).floors.map(floor => floor.id)).toEqual(['hall', 'up', undefined]);
    state = run(state, { type: 'removeRoom' });
    expect(state.rooms.map(item => item.id)).toEqual(['hall', 'up']);
    expect(run(initialState([room()]), { type: 'removeRoom' }).rooms).toHaveLength(1);
  });
  it('is clean after saving and keeps the same table selected', () => {
    const edited = run(three(), { type: 'addTable', tierId: 'normal' });
    const floors = edited.rooms.map(item => ({ ...item, tables: item.tables.map(one => ({ ...one, id: one.id.replace('new-', 'real-') })) }));
    const saved = run(edited, { type: 'loaded', floors });
    expect([isDirty(saved), saved.past.length, saved.selected]).toEqual([false, 0, ['real-1']]);
    expect(inside(table('x', 1, -50, 5000), room())).toMatchObject({ x: 137, y: 1323 });
  });
});
