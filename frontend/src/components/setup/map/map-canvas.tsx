'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type KeyboardEvent, type PointerEvent } from 'react';
import { decorationName } from '@/components/map/decoration-name';
import { furniture } from '@/components/map/furniture';
import { FloorMap } from '@/components/map/floor-map';
import type { ManageTier, MapDecoration, MapTable } from '@/lib/contract';
import { itemsOf, openRoom, type EditorAction, type EditorState } from './editor-state';
import { boxOf, isTable, TABLE } from './geometry';

type Point = { x: number; y: number };
type Begin =
  | { kind: 'move'; leadId: string }
  /** `offset` is how far the handle sits from the item's own "up". */
  | { kind: 'turn'; id: string; centre: Point; offset: number }
  | { kind: 'adminResize'; id: string }
  | { kind: 'wallEnd'; id: string; end: 1 | 2 } | { kind: 'box'; add: boolean } | { kind: 'tap' };
type Gesture = Begin & { pointerId: number; startX: number; startY: number; start: Point; moved: boolean };

/** Pixels a finger may wobble before a press becomes a drag. */
const WOBBLE = 4;
/** How close, in pixels, something must be to line up by itself. */
const SNAP = 9;

export function MapCanvas({ state, dispatch, tiers, zoom, onZoom, several }: {
  state: EditorState; dispatch: Dispatch<EditorAction>; tiers: ManageTier[]; zoom: number; onZoom: (zoom: number) => void;
  /** Each press adds to the selection, for people without a Shift key. */
  several: boolean;
}) {
  const room = openRoom(state);
  const svg = useRef<SVGSVGElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  // A press also ends in a click, which must not toggle what it just selected.
  const pressed = useRef(false);
  /** Two fingers on the map: how far apart they began, and the zoom then. */
  const pinch = useRef<{ apart: number; zoom: number } | null>(null);
  const [view, setView] = useState({ width: 0, height: 0 });
  const [box, setBox] = useState<{ from: Point; to: Point } | null>(null);

  useLayoutEffect(() => {
    const element = frame.current!;
    const measure = () => setView({ width: element.clientWidth, height: element.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(element); measure();
    return () => observer.disconnect();
  }, []);
  const fit = Math.max(Math.min(view.width - 24, ((view.height - 24) * room.width) / room.height), 200);
  const width = fit * zoom;
  /** Screen pixels per centimetre, so handles stay finger-sized at any zoom. */
  const scale = width / room.width;

  // Zooming keeps the middle of what is on screen in the middle.
  const drawn = useRef(width);
  useLayoutEffect(() => {
    const element = frame.current!; const by = width / drawn.current;
    drawn.current = width;
    element.scrollLeft = (element.scrollLeft + element.clientWidth / 2) * by - element.clientWidth / 2;
    element.scrollTop = (element.scrollTop + element.clientHeight / 2) * by - element.clientHeight / 2;
  }, [width]);

  useEffect(() => {
    const element = frame.current!;
    // React's own wheel and touch listeners cannot stop the page from moving.
    const wheel = (event: WheelEvent) => { if (event.ctrlKey || event.metaKey) { event.preventDefault(); onZoom(zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1)); } };
    const touch = (event: TouchEvent) => {
      const [one, two] = event.touches;
      if (event.cancelable && (two || (gesture.current && gesture.current.kind !== 'tap'))) event.preventDefault();
      if (!one || !two) return;
      const apart = Math.max(Math.hypot(one.clientX - two.clientX, one.clientY - two.clientY), 1);
      pinch.current ??= { apart, zoom };
      onZoom(pinch.current.zoom * apart / pinch.current.apart);
    };
    const lifted = (event: TouchEvent) => { if (event.touches.length < 2) pinch.current = null; };
    element.addEventListener('wheel', wheel, { passive: false }); element.addEventListener('touchmove', touch, { passive: false });
    element.addEventListener('touchend', lifted); element.addEventListener('touchcancel', lifted);
    return () => {
      element.removeEventListener('wheel', wheel); element.removeEventListener('touchmove', touch);
      element.removeEventListener('touchend', lifted); element.removeEventListener('touchcancel', lifted);
    };
  }, [onZoom, zoom]);

  const at = useCallback((event: { clientX: number; clientY: number }): Point => {
    const bounds = svg.current!.getBoundingClientRect();
    return { x: ((event.clientX - bounds.left) / bounds.width) * room.width, y: ((event.clientY - bounds.top) / bounds.height) * room.height };
  }, [room.width, room.height]);

  /** Two fingers mean "zoom", never "turn this table". The second one puts back
   * what the first had begun to move. */
  function oneFingerOnly(event: PointerEvent) {
    const current = gesture.current;
    const dragging = current && current.kind !== 'tap' && current.pointerId !== event.pointerId;
    if (event.isPrimary && !dragging) return;
    event.stopPropagation();
    gesture.current = null;
    setBox(null);
    dispatch({ type: 'dragCancel' });
  }
  function begin(event: PointerEvent, next: Begin) {
    event.stopPropagation();
    pressed.current = true;
    gesture.current = { ...next, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, start: at(event), moved: false };
    if (next.kind !== 'tap') frame.current!.setPointerCapture(event.pointerId);
    frame.current!.focus({ preventScroll: true });
    if (next.kind !== 'box' && next.kind !== 'tap') dispatch({ type: 'dragStart' });
  }
  function pressItem(id: string, event: PointerEvent) {
    if (event.button !== 0) return;
    if (several || event.shiftKey || event.metaKey || event.ctrlKey) { event.stopPropagation(); pressed.current = true; dispatch({ type: 'toggle', id }); frame.current!.focus({ preventScroll: true }); return; }
    if (!state.selected.includes(id)) dispatch({ type: 'select', ids: [id] });
    begin(event, { kind: 'move', leadId: id });
  }
  function move(event: PointerEvent) {
    const current = gesture.current;
    if (current?.pointerId !== event.pointerId) return;
    if (!current.moved && Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < WOBBLE) return;
    current.moved = true;
    const point = at(event);
    if (current.kind === 'move') dispatch({ type: 'dragMove', dx: point.x - current.start.x, dy: point.y - current.start.y, leadId: current.leadId, reach: SNAP / scale, snap: !event.altKey });
    else if (current.kind === 'turn') {
      const angle = (Math.atan2(point.y - current.centre.y, point.x - current.centre.x) * 180) / Math.PI + 90 - current.offset;
      dispatch({ type: 'dragTurn', id: current.id, rotation: event.altKey ? angle : Math.round(angle / 15) * 15 });
    } else if (current.kind === 'wallEnd') {
      const wall = room.decorations.find(item => item.id === current.id);
      const end = { x: Math.round(point.x / 10) * 10, y: Math.round(point.y / 10) * 10 };
      // Walls are nearly always straight, so a slight slope is pulled flat.
      if (wall && 'x1' in wall && !event.altKey) {
        const fixed = current.end === 1 ? { x: wall.x2, y: wall.y2 } : { x: wall.x1, y: wall.y1 };
        if (Math.abs(end.x - fixed.x) < SNAP * 1.5 / scale) end.x = fixed.x;
        if (Math.abs(end.y - fixed.y) < SNAP * 1.5 / scale) end.y = fixed.y;
      }
      dispatch({ type: 'dragWallEnd', id: current.id, end: current.end, ...end });
    } else if (current.kind === 'adminResize') {
      dispatch({ type: 'dragAdminResize', id: current.id, dx: point.x - current.start.x, dy: point.y - current.start.y });
    } else if (current.kind === 'box') setBox({ from: current.start, to: point });
  }
  function finish(event: PointerEvent, cancelled = false) {
    setTimeout(() => { pressed.current = false; }, 0);
    const current = gesture.current;
    if (current?.pointerId !== event.pointerId) return;
    gesture.current = null;
    if (current.kind === 'box') {
      setBox(null);
      const end = at(event);
      const area = { left: Math.min(current.start.x, end.x), right: Math.max(current.start.x, end.x), top: Math.min(current.start.y, end.y), bottom: Math.max(current.start.y, end.y) };
      const caught = !current.moved || cancelled ? [] : itemsOf(room).filter(item => { const own = boxOf(item); return own.right >= area.left && own.left <= area.right && own.bottom >= area.top && own.top <= area.bottom; });
      if (!current.add || caught.length) dispatch({ type: 'select', ids: caught.map(item => item.id), add: current.add });
    } else if (current.kind === 'tap') { if (!cancelled && !current.moved && !several) dispatch({ type: 'select', ids: [] }); }
    else dispatch({ type: cancelled && current.kind === 'adminResize' ? 'dragCancel' : 'dragEnd' });
  }

  function keys(event: KeyboardEvent) {
    const step = event.shiftKey ? 100 : 10;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    // Tab reaches each table; a key then acts on it without selecting it first.
    const focused = (event.target as Element).closest?.('[data-table],[data-drawing]');
    const focusedId = focused?.getAttribute('data-table') ?? focused?.getAttribute('data-drawing');
    const onItem = () => { if (focusedId && !state.selected.includes(focusedId)) dispatch({ type: 'select', ids: [focusedId] }); };
    const command = event.metaKey || event.ctrlKey;
    let handled = true;
    if (arrows[event.key] && !command) { onItem(); dispatch({ type: 'nudge', dx: arrows[event.key]![0], dy: arrows[event.key]![1] }); }
    else if (event.key === 'Delete' || event.key === 'Backspace') { onItem(); dispatch({ type: 'remove' }); frame.current!.focus({ preventScroll: true }); }
    else if (event.key.toLowerCase() === 'r' && !command) { onItem(); dispatch({ type: 'turn', by: event.shiftKey ? 15 : 90 }); }
    else if (event.key.toLowerCase() === 'd' && command) { onItem(); dispatch({ type: 'duplicate' }); }
    else if (event.key.toLowerCase() === 'a' && command) dispatch({ type: 'selectAll' });
    else if (event.key === 'Escape' && state.selected.length) dispatch({ type: 'select', ids: [] });
    else handled = false;
    if (handled) { event.preventDefault(); event.stopPropagation(); }
  }

  const look = (table: MapTable) => {
    const tier = tiers.find(candidate => candidate.id === table.tierId);
    return { color: tier?.color ?? '#566459', label: `Table ${table.number}, ${tier?.name ?? 'no price'}`, state: state.selected.includes(table.id) ? 'selected' as const : 'free' as const };
  };
  const only = state.selected.length === 1 ? itemsOf(room).find(item => item.id === state.selected[0]) : undefined;

  return <div ref={frame} tabIndex={0} role="group" aria-label={`Map of ${room.name}. Press Tab to reach a table, arrow keys to move it, R to turn it and Delete to remove it. The list of tables does the same.`}
    onKeyDown={keys} onPointerDownCapture={oneFingerOnly} onPointerMove={move} onPointerUp={finish} onPointerCancel={event => finish(event, true)}
    onPointerDown={event => { if (event.button === 0 && (event.target as Element).closest('svg')) begin(event, event.pointerType === 'touch' ? { kind: 'tap' } : { kind: 'box', add: event.shiftKey }); }}
    className="relative grid h-full min-h-0 w-full overflow-auto bg-sunken outline-offset-[-3px] [&_[data-drawing]]:touch-none [&_[data-handle]]:touch-none [&_[data-table]]:cursor-move [&_[data-table]]:touch-none">
    <div style={{ width, margin: 'auto', padding: 0 }} className="shrink-0">
      <FloorMap svgRef={svg} floor={room} look={look} className="rounded-lg shadow-sm" onTable={table => { if (!pressed.current) dispatch({ type: 'toggle', id: table.id }); }}
        onTablePointerDown={(table, event) => pressItem(table.id, event)}
        underlay={<><defs><pattern id="metres" width="100" height="100" patternUnits="userSpaceOnUse"><path d="M100 0H0V100" fill="none" stroke="var(--line)" strokeWidth="3" /></pattern></defs><rect width={room.width} height={room.height} fill="url(#metres)" /></>}>
        {room.decorations.map(item => <DrawingTarget key={item.id} item={item} scale={scale} selected={state.selected.includes(item.id)} onPress={event => pressItem(item.id, event)} onToggle={() => { if (!pressed.current) dispatch({ type: 'toggle', id: item.id }); }} />)}
        {state.guides.map(guide => <line key={`${guide.axis}${guide.at}`} {...(guide.axis === 'x' ? { x1: guide.at, x2: guide.at, y1: 0, y2: room.height } : { y1: guide.at, y2: guide.at, x1: 0, x2: room.width })} stroke="#c2410c" strokeWidth={1.5 / scale} strokeDasharray={`${6 / scale} ${4 / scale}`} pointerEvents="none" />)}
        {only && <Handles item={only} scale={scale} room={room} onBegin={begin} />}
        {box && <rect x={Math.min(box.from.x, box.to.x)} y={Math.min(box.from.y, box.to.y)} width={Math.abs(box.to.x - box.from.x)} height={Math.abs(box.to.y - box.from.y)} fill="var(--brand)" fillOpacity=".12" stroke="var(--brand)" strokeWidth={1.5 / scale} pointerEvents="none" />}
      </FloorMap>
    </div>
  </div>;
}

/** Resize or turn a single selected item. */
function Handles({ item, scale, room, onBegin }: { item: MapTable | MapDecoration; scale: number; room: { width: number; height: number }; onBegin: (event: PointerEvent, next: Begin) => void }) {
  const dot = (key: string, { x, y }: Point, title: string, next: Begin) => <g key={key} data-handle={key} className={next.kind === 'adminResize' ? 'cursor-nwse-resize' : 'cursor-grab'} onPointerDown={event => { if (event.button === 0) onBegin(event, next); }}>
    <title>{title}</title><circle cx={x} cy={y} r={22 / scale} fill="transparent" /><circle cx={x} cy={y} r={8 / scale} fill="#fff" stroke="var(--ink)" strokeWidth={2.5 / scale} />
  </g>;
  if ('x1' in item) return <>{([1, 2] as const).map(end => dot(`end${end}`, end === 1 ? { x: item.x1, y: item.y1 } : { x: item.x2, y: item.y2 }, 'Drag to stretch', { kind: 'wallEnd', id: item.id, end }))}</>;
  if ('type' in item && item.type === 'ADMIN_AREA') return dot('admin-resize', { x: item.x + item.width / 2, y: item.y + item.depth / 2 }, 'Drag to resize the admin area', { kind: 'adminResize', id: item.id });
  if (!('rotation' in item)) return null;
  const reach = (isTable(item) ? TABLE.width / 2 : 40) + 30 / scale;
  const spot = (offset: number) => { const angle = ((item.rotation + offset - 90) * Math.PI) / 180; return { x: item.x + Math.cos(angle) * reach, y: item.y + Math.sin(angle) * reach }; };
  const visible = ({ x, y }: Point) => x >= 0 && y >= 0 && x <= room.width && y <= room.height;
  // On the far side when the near one would be outside the room.
  const offset = visible(spot(0)) ? 0 : 180;
  const handle = spot(offset);
  return <><line x1={item.x} y1={item.y} x2={handle.x} y2={handle.y} stroke="var(--ink)" strokeWidth={1.5 / scale} pointerEvents="none" opacity=".5" />
    {dot('turn', handle, 'Drag to turn', { kind: 'turn', id: item.id, centre: { x: item.x, y: item.y }, offset })}</>;
}

/** Walls, doors and labels are thin, so each gets a wide invisible target. */
function DrawingTarget({ item, scale, selected, onPress, onToggle }: { item: MapDecoration; scale: number; selected: boolean; onPress: (event: PointerEvent) => void; onToggle: () => void }) {
  const wide = Math.max(30, 26 / scale);
  const line = { stroke: 'var(--brand)', strokeWidth: 2 / scale, strokeDasharray: `${5 / scale} ${4 / scale}`, fill: 'none', opacity: selected ? 1 : 0, pointerEvents: 'none' as const };
  const label = decorationName(item);
  let target;
  if ('x1' in item) target = <><line x1={item.x1} y1={item.y1} x2={item.x2} y2={item.y2} stroke="transparent" strokeWidth={wide} strokeLinecap="round" /><line x1={item.x1} y1={item.y1} x2={item.x2} y2={item.y2} {...line} stroke="#fff" /></>;
  else {
    const size = item.type === 'DOOR' ? { x: -item.width / 2 - 10, y: -item.width - 10, width: item.width + 20, height: item.width + 30 } : (() => {
      const footprint = item.type === 'LABEL' ? { width: Math.max(item.text.length * 25, 60) + 20, depth: wide * 2 }
        : item.type === 'ADMIN_AREA' ? item : furniture[item.type];
      const width = Math.max(footprint.width, wide);
      const height = Math.max(footprint.depth, wide);
      return { x: -width / 2, y: -height / 2, width, height };
    })();
    target = <g transform={`translate(${item.x} ${item.y}) rotate(${'rotation' in item ? item.rotation : 0})`}><rect {...size} fill="transparent" /><rect {...size} rx="10" {...line} className="group-focus-visible:opacity-100" /></g>;
  }
  return <g data-drawing={item.id} role="button" aria-label={label} aria-pressed={selected} tabIndex={0} className="group cursor-move outline-none" onPointerDown={onPress} onClick={onToggle}
    onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onToggle(); } }}>{target}</g>;
}
