// Floors for tests and for the dev-only floor lab: the engine's layout generator
// (crates/office-engine/src/floor.rs) in TypeScript, so both run without the office service.
// `fixtures.test.ts` compares it with the Rust source, number by number.

import type { DeskSlot, FloorLayout, FloorPoint, Furniture, FurnitureKind, Hotspot, Zone } from '../protocol';

export const WING_CAPACITY = 8;
const BASE_W = 18;
const ROOM_H = 13;
export const ROWS = [5.0, 8.6];
export const BASE_COLUMNS = [3.0, 6.0, 9.0, 12.0];
export const WING_START_X = 15.2;
export const WING_WIDTH = 12.0;
export const BOARD_STATION: FloorPoint = { x: 1.35, y: 3.85 };
export const CEO_DESK: FloorPoint = { x: 15.5, y: 2.6 };
/** The windows on the north wall, from x to x. */
export const WINDOWS: readonly (readonly [number, number])[] = [
  [3.2, 5.8],
  [6.6, 9.2],
  [10.0, 12.6],
  [14.4, 17.0],
];

function slot(id: string, x: number, y: number, wing: number): DeskSlot {
  return { id, x, y, wing, facing: 'SOUTH', seat: { x: x + 1.0, y: y + 1.55 }, access: { x: x + 1.0, y: y + 1.55 }, agent_id: null };
}

function slotsFor(staff: number): { slots: DeskSlot[]; wings: number } {
  const slots = ROWS.flatMap((y, r) => BASE_COLUMNS.map((x, c) => slot(`${r === 0 ? 'A' : 'B'}${c + 1}`, x, y, 0)));
  const wings = Math.ceil(Math.max(0, staff - 8) / WING_CAPACITY);
  let e = 1;
  for (let w = 1; w <= wings; w++) {
    for (let i = 0; i < WING_CAPACITY; i++) {
      const x = WING_START_X + Math.floor(i / 2) * 3.0 + (w - 1) * WING_WIDTH;
      slots.push(slot(`E${e++}`, x, ROWS[i % 2], w));
    }
  }
  // The next wing's first two desks are drawn as open ghost desks.
  for (const y of ROWS) slots.push(slot(`E${e++}`, WING_START_X + wings * WING_WIDTH, y, wings + 1));
  return { slots, wings };
}

const item = (id: string, kind: FurnitureKind, x: number, y: number, w: number, h: number, blocks: boolean): Furniture => ({ id, kind, x, y, w, h, blocks });

/** The empty floor for `staff` desks (the Scrum Master has the board station, not a desk). */
export function floorLayout(staff: number): FloorLayout {
  const { slots, wings } = slotsFor(staff);
  const far = Math.max(...slots.map((s) => s.x + 2.0));
  const tiles_w = Math.max(Math.ceil(far + 0.5), BASE_W);
  const tiles_h = ROOM_H;

  const zones: Zone[] = [
    { id: 'base', kind: 'BASE', label: 'Office', x: 0.0, y: 0.0, w: BASE_W, h: ROOM_H },
    { id: 'ceo', kind: 'CEO_OFFICE', label: 'Your desk', x: 13.0, y: 0.0, w: 5.0, h: 3.6 },
    { id: 'board', kind: 'BOARD', label: 'Sprint board', x: 0.0, y: 2.0, w: 1.8, h: 3.6 },
    { id: 'library', kind: 'LIBRARY', label: 'Library', x: 0.0, y: 8.0, w: 2.0, h: 4.4 },
    { id: 'sandbox', kind: 'SANDBOX', label: 'Sandbox', x: 0.0, y: 0.0, w: 2.2, h: 1.4 },
  ];
  for (let w = 1; w <= wings; w++) {
    zones.push({ id: `wing-${w}`, kind: 'WING', label: `Wing ${w}`, x: WING_START_X - 0.6 + (w - 1) * WING_WIDTH, y: 3.8, w: WING_WIDTH, h: 8.4 });
  }

  const furniture: Furniture[] = [
    item('board', 'SPRINT_BOARD', 0.0, 2.0, 0.2, 3.6, false),
    item('rack-1', 'RACK', 0.3, 0.3, 0.8, 0.8, true),
    item('rack-2', 'RACK', 1.2, 0.3, 0.8, 0.8, true),
    item('ceo-desk', 'CEO_DESK', 14.8, 1.0, 2.0, 1.0, true),
    item('glass-front', 'GLASS_WALL', 14.4, 3.5, 3.6, 0.1, true),
    item('glass-side', 'GLASS_WALL', 13.0, 0.0, 0.1, 3.6, true),
    item('shelf-1', 'SHELF', 0.05, 8.1, 0.8, 1.8, true),
    item('shelf-2', 'SHELF', 0.05, 10.25, 0.8, 1.8, true),
    item('table', 'ROUND_TABLE', 2.3, 10.9, 1.4, 1.4, true),
    item('sofa', 'SOFA', 4.6, 11.6, 2.2, 0.9, true),
    item('lamp', 'LAMP', 7.2, 11.8, 0.5, 0.5, true),
    item('plant-1', 'PLANT', 0.3, 6.6, 0.6, 0.6, true),
    item('plant-2', 'PLANT', 17.2, 4.3, 0.6, 0.6, true),
    item('plant-3', 'PLANT', 17.2, 12.2, 0.6, 0.6, true),
    ...WINDOWS.map(([x0, x1], i) => item(`window-${i + 1}`, 'WINDOW', x0, 0.0, x1 - x0, 0.1, false)),
    ...slots.flatMap((s) => [item(`desk-${s.id}`, 'DESK', s.x, s.y, 2.0, 1.0, true), item(`chair-${s.id}`, 'CHAIR', s.x + 0.6, s.y + 1.2, 0.8, 0.7, false)]),
  ];

  const walkable = new Array<number>(tiles_w * tiles_h).fill(1);
  for (const f of furniture.filter((f) => f.blocks)) {
    for (let ty = Math.floor(f.y); ty < Math.min(tiles_h, Math.ceil(f.y + f.h)); ty++) {
      for (let tx = Math.floor(f.x); tx < Math.min(tiles_w, Math.ceil(f.x + f.w)); tx++) {
        // A tile is blocked only when the footprint covers a real part of it.
        const ox = Math.min(f.x + f.w, tx + 1) - Math.max(f.x, tx);
        const oy = Math.min(f.y + f.h, ty + 1) - Math.max(f.y, ty);
        if (ox > 0.15 && oy > 0.15) walkable[ty * tiles_w + tx] = 0;
      }
    }
  }
  // The glass office door stays open.
  walkable[3 * tiles_w + 13] = 1;
  walkable[3 * tiles_w + 14] = 1;

  const hotspots: Hotspot[] = [
    { id: 'your-desk', kind: 'YOUR_DESK', label: 'Your desk', x: 15.5, y: 1.8, route: '/desk' },
    { id: 'sprint-board', kind: 'SPRINT_BOARD', label: 'Sprint board', x: 0.6, y: 3.8, route: '/board' },
    { id: 'library', kind: 'LIBRARY', label: 'Library', x: 0.6, y: 9.6, route: '/library' },
    { id: 'sandbox', kind: 'SANDBOX', label: 'Sandbox', x: 0.9, y: 0.7, route: '/settings#sandbox' },
    ...slots.map((s): Hotspot => ({ id: `hire-${s.id}`, kind: 'HIRE', label: '+ Hire', x: s.seat.x, y: s.seat.y, route: `/office?dialog=hire&step=1&slot=${s.id}` })),
  ];

  return {
    tiles_w,
    tiles_h,
    wing_capacity: WING_CAPACITY,
    wings,
    zones,
    furniture,
    walkable,
    desk_slots: slots,
    hotspots,
    board_station: BOARD_STATION,
    ceo_desk: CEO_DESK,
  };
}

/**
 * The base floor with its furniture where `design/Office-Iso.dc.html` draws it, to lay a picture of
 * the canvas over the drawing. Two of the plants are left out: the drawing has them in other sizes.
 */
export function drawnLayout(): FloorLayout {
  const layout = floorLayout(8);
  const moved: Readonly<Record<string, Partial<Furniture>>> = {
    'ceo-desk': { x: 15.1, y: 0.9 },
    'glass-front': { x: 14.9, w: 3.1 },
    table: { x: 1.2, y: 10.05 },
    sofa: { x: 1.5, y: 11.5, w: 0.8, h: 0.64 },
    lamp: { x: 0.45, y: 12.25 },
    'plant-1': { x: 2.45, y: 0.25 },
  };
  const furniture = layout.furniture.filter((f) => f.id !== 'plant-2' && f.id !== 'plant-3').map((f) => ({ ...f, ...moved[f.id] }));
  // Left of its door the drawing has one more, narrow pane.
  return { ...layout, furniture: [...furniture, item('glass-door', 'GLASS_WALL', 13.0, 3.5, 0.9, 0.1, true)] };
}

/** The floor with an agent at each of these desks (slot id → agent id), and hire hotspots only on free ones. */
export function floorLayoutFor(seated: Readonly<Record<string, string>>): FloorLayout {
  // Room for everyone, including people seated in wing slots beyond the count.
  const taken = Object.keys(seated);
  const highestE = Math.max(0, ...taken.filter((id) => /^E\d+$/.test(id)).map((id) => Number(id.slice(1))));
  const l = floorLayout(Math.max(taken.length, highestE > 2 ? 8 + highestE : 0));
  return {
    ...l,
    desk_slots: l.desk_slots.map((s) => ({ ...s, agent_id: seated[s.id] ?? null })),
    hotspots: l.hotspots.filter((h) => h.kind !== 'HIRE' || !taken.includes(h.id.slice(5))),
  };
}
