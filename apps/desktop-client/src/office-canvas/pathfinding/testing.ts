// Test-only: floors to walk on, and an auditor for TC-UI-02 that shares no code with the planner. It
// looks at trips the way a viewer does, as positions over time. Nothing in the app imports this file.

import type { WalkInfo } from '../../data/state';
import type { FloorLayout, FloorPoint, Furniture } from '../../protocol';
import { floorLayout } from '../fixtures';
import type { Trip } from './astar';

export interface TestFloor {
  layout: FloorLayout;
  /** Everybody's own place, by agent id. */
  places: Map<string, FloorPoint>;
}

const desk = (x: number, y: number): Furniture => ({ id: `desk-${x}-${y}`, kind: 'DESK', x, y, w: 2, h: 1, blocks: true });
export const glass = (x: number, y: number, w: number, h: number): Furniture => ({ id: `glass-${x}-${y}`, kind: 'GLASS_WALL', x, y, w, h, blocks: true });

/** A floor from a drawing: `#` is blocked, a letter is somebody's place on an open tile, anything else is open. */
export function drawn(rows: readonly string[], furniture: Furniture[] = []): TestFloor {
  const places = new Map<string, FloorPoint>();
  rows.forEach((row, y) => [...row].forEach((c, x) => /[a-z]/i.test(c) && places.set(c, { x: x + 0.5, y: y + 0.5 })));
  const walkable = rows.flatMap((row) => [...row].map((c) => (c === '#' ? 0 : 1)));
  return { layout: { ...floorLayout(0), tiles_w: rows[0].length, tiles_h: rows.length, walkable, furniture, desk_slots: [], ceo_desk: { x: -5, y: -5 } }, places };
}

/** The engine's own floor with every desk taken, and the Scrum Master at the board. */
export function office(staff: number): TestFloor {
  const layout = floorLayout(staff);
  const places = new Map(layout.desk_slots.slice(0, staff).map((s) => [s.id, s.seat]));
  return { layout, places: places.set('sam', layout.board_station) };
}

/** TC-UI-02: 32 × 24 tiles, five rows of nine desks with one-tile aisles between their chairs and the next row. */
export function tcUi02Floor(people = 12): TestFloor {
  const [w, h] = [32, 24];
  const walkable = new Array<number>(w * h).fill(1);
  const desks: Furniture[] = [];
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 9; col++) {
      const [x, y] = [2 + col * 3, 2 + row * 4];
      desks.push(desk(x, y));
      walkable[y * w + x] = walkable[y * w + x + 1] = 0;
    }
  }
  const seats = desks.map((d) => ({ x: d.x + 1, y: d.y + 1.55 }));
  const places = new Map(Array.from({ length: people }, (_, i) => [`p${i}`, seats[(i * 7) % seats.length]]));
  return { layout: { ...floorLayout(0), tiles_w: w, tiles_h: h, walkable, furniture: desks, desk_slots: [], ceo_desk: { x: 30.5, y: 1.5 } }, places };
}

/** A random floor: scattered blocks, sometimes a glass wall, and people wherever there is room for them. */
export function randomFloor(rnd: () => number): TestFloor {
  const w = 8 + Math.floor(rnd() * 26);
  const h = 7 + Math.floor(rnd() * 18);
  const walkable = Array.from({ length: w * h }, () => (rnd() < 0.22 ? 0 : 1));
  const furniture = rnd() < 0.5 ? [glass(Math.floor(rnd() * (w - 3)) + 1, Math.floor(rnd() * (h - 2)) + (rnd() < 0.5 ? 0 : 0.5), 0.1, 2 + rnd() * 3)] : [];
  const places = new Map<string, FloorPoint>();
  const taken = new Set<number>();
  for (let tries = 0; places.size < 14 && tries < 400; tries++) {
    const at = { x: 0.6 + rnd() * (w - 1.2), y: 0.6 + rnd() * (h - 1.2) };
    const under: number[] = [];
    for (let x = Math.floor(at.x - 0.5); x < at.x + 0.5; x++) for (let y = Math.floor(at.y - 0.5); y < at.y + 0.5; y++) under.push(y * w + x);
    if (under.some((t) => taken.has(t) || !walkable[t])) continue;
    under.forEach((t) => taken.add(t));
    places.set(`p${places.size}`, at);
  }
  return { layout: { ...floorLayout(0), tiles_w: w, tiles_h: h, walkable, furniture, desk_slots: [], ceo_desk: { x: -5, y: -5 } }, places };
}

export const walkTo = (agentId: string, toAgentId: string | null, startedAt = 0, over: Partial<WalkInfo> = {}): WalkInfo => ({
  agentId,
  toAgentId,
  from: { x: 0, y: 0 },
  to: { x: 0, y: 0 },
  label: 'Code for review · TSK-1',
  handoffType: 'CODE_SUBMIT',
  escalation: false,
  startedAt,
  until: startedAt,
  ...over,
});

export interface Walked {
  id: string;
  trip: Trip;
}

export interface Findings {
  /** What went wrong, in words. */
  problems: string[];
  /** Two people on one tile at a tick, and two who swapped tiles between ticks (TC-UI-02). */
  vertexCollisions: number;
  edgeSwaps: number;
  /** The closest two walkers ever were, in tiles: both on the grid, and also counting getting up and sitting down. */
  closestOnGrid: number;
  closest: number;
}

type Moving = { from: number; to: number; a: FloorPoint; b: FloorPoint; onGrid: boolean };

/** A trip as straight, evenly paced pieces: the stays and the steps between them. */
function pieces({ stops }: Trip): Moving[] {
  const list: Moving[] = [];
  stops.forEach((s, i) => {
    const inside = i > 0 && i < stops.length - 1;
    if (inside && s.leave > s.arrive) list.push({ from: s.arrive, to: s.leave, a: s, b: s, onGrid: true });
    const next = stops[i + 1];
    if (next) list.push({ from: s.leave, to: next.arrive, a: s, b: next, onGrid: inside && i + 1 < stops.length - 1 });
  });
  return list;
}

const between = (m: Moving, t: number): FloorPoint => {
  const k = (t - m.from) / (m.to - m.from);
  return { x: m.a.x + (m.b.x - m.a.x) * k, y: m.a.y + (m.b.y - m.a.y) * k };
};

/** The least distance of two evenly moving points in the time both are on their way: exact, not sampled. */
function leastDistance(m: Moving, n: Moving): number {
  const from = Math.max(m.from, n.from);
  const to = Math.min(m.to, n.to);
  if (to <= from) return Infinity;
  const [m0, m1, n0, n1] = [between(m, from), between(m, to), between(n, from), between(n, to)];
  const [ax, ay] = [m0.x - n0.x, m0.y - n0.y];
  const [dx, dy] = [m1.x - n1.x - ax, m1.y - n1.y - ay];
  const length = dx * dx + dy * dy;
  const k = length ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length)) : 0;
  return Math.hypot(ax + dx * k, ay + dy * k);
}

/** Whether the line between two points touches a rectangle (separating axes). */
function crosses(a: FloorPoint, b: FloorPoint, r: Furniture): boolean {
  const [cx, cy, hx, hy] = [r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2];
  const [mx, my] = [(a.x + b.x) / 2 - cx, (a.y + b.y) / 2 - cy];
  const [dx, dy] = [(b.x - a.x) / 2, (b.y - a.y) / 2];
  return Math.abs(mx) <= hx + Math.abs(dx) && Math.abs(my) <= hy + Math.abs(dy) && Math.abs(mx * dy - my * dx) <= hx * Math.abs(dy) + hy * Math.abs(dx) + 1e-12;
}

/** Whether the open segment between `a` and `b` enters the strict interior of tile `(tx, ty)`. */
function entersTile(a: FloorPoint, b: FloorPoint, tx: number, ty: number): boolean {
  let from = 0;
  let to = 1;
  for (const [start, way, lo, hi] of [
    [a.x, b.x - a.x, tx, tx + 1],
    [a.y, b.y - a.y, ty, ty + 1],
  ]) {
    if (way === 0) {
      if (start <= lo + 1e-9 || start >= hi - 1e-9) return false;
      continue;
    }
    const [t0, t1] = [(lo - start) / way, (hi - start) / way];
    from = Math.max(from, Math.min(t0, t1));
    to = Math.min(to, Math.max(t0, t1));
  }
  return from < to - 1e-9;
}

/** Checks trips that share a floor. `stepMs` is the walking speed they were planned for. */
export function audit({ layout, places }: TestFloor, trips: readonly Walked[], stepMs = 280): Findings {
  const found: Findings = { problems: [], vertexCollisions: 0, edgeSwaps: 0, closestOnGrid: Infinity, closest: Infinity };
  const panes = layout.furniture.filter((f) => f.kind === 'GLASS_WALL');
  const seats: [string, FloorPoint][] = [...places, ['the CEO', layout.ceo_desk]];
  const all = trips.map((t) => ({ ...t, home: places.get(t.id) ?? { x: 0, y: 0 }, pieces: pieces(t.trip), start: t.trip.stops[0].leave, end: t.trip.stops[t.trip.stops.length - 1].arrive }));
  const tile = (p: FloorPoint) => `${Math.floor(p.x)},${Math.floor(p.y)}`;

  for (const w of all) {
    for (const m of w.pieces) {
      if (!(m.to > m.from)) found.problems.push(`${w.id} makes a step that takes no time at ${m.from}`);
      const pace = (Math.hypot(m.b.x - m.a.x, m.b.y - m.a.y) * stepMs) / (m.to - m.from);
      if (pace > 1 + 1e-9) found.problems.push(`${w.id} walks ${pace.toFixed(2)} times too fast at ${m.from}`);
      if (panes.some((r) => crosses(m.a, m.b, r))) found.problems.push(`${w.id} walks through glass at ${m.from}`);
      const steps = Math.abs(m.b.x - m.a.x) + Math.abs(m.b.y - m.a.y);
      if (m.onGrid && steps !== 0 && steps !== 1) found.problems.push(`${w.id} does not step to the next tile at ${m.from}`);
      const x0 = Math.max(0, Math.floor(Math.min(m.a.x, m.b.x)));
      const x1 = Math.min(layout.tiles_w - 1, Math.floor(Math.max(m.a.x, m.b.x)));
      const y0 = Math.max(0, Math.floor(Math.min(m.a.y, m.b.y)));
      const y1 = Math.min(layout.tiles_h - 1, Math.floor(Math.max(m.a.y, m.b.y)));
      for (let tx = x0; tx <= x1; tx++) {
        for (let ty = y0; ty <= y1; ty++) {
          if (layout.walkable[ty * layout.tiles_w + tx]) continue;
          const ownTile = tx === Math.floor(w.home.x) && ty === Math.floor(w.home.y);
          if (!ownTile && entersTile(m.a, m.b, tx, ty)) found.problems.push(`${w.id} crosses blocked tile (${tx},${ty}) at ${m.from}`);
        }
      }
    }
    for (const s of w.trip.stops.slice(1, -1)) {
      if (!layout.walkable[Math.floor(s.y) * layout.tiles_w + Math.floor(s.x)]) found.problems.push(`${w.id} stands on a blocked tile at ${s.arrive}`);
      for (const [other, at] of seats) if (other !== w.id && Math.abs(at.x - s.x) < 0.85 && Math.abs(at.y - s.y) < 0.85) found.problems.push(`${w.id} walks over the place of ${other} at ${s.arrive}`);
    }
  }
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const [a, b] = [all[i], all[j]];
      if (a.start >= b.end || b.start >= a.end) continue;
      if (a.id === b.id) found.problems.push(`${a.id} is on two walks at ${Math.max(a.start, b.start)}`);
      for (const m of a.pieces) {
        for (const n of b.pieces) {
          const d = leastDistance(m, n);
          found.closest = Math.min(found.closest, d);
          if (m.onGrid && n.onGrid) found.closestOnGrid = Math.min(found.closestOnGrid, d);
        }
      }
    }
  }

  // The words of the test case: whole ticks, one position for each person, at home or away.
  const from = Math.min(...all.map((w) => w.start));
  const to = Math.max(...all.map((w) => w.end));
  const people = [...places].map(([id, home]) => ({ home, walks: all.filter((w) => w.id === id) }));
  const at = (t: number) =>
    people.map(({ home, walks }) => {
      const m = walks.flatMap((w) => (t > w.start && t < w.end ? w.pieces : [])).find((p) => t >= p.from && t < p.to);
      return tile(m ? between(m, t) : home);
    });
  let last: string[] = [];
  for (let t = from; t <= to; t += stepMs) {
    const now = at(t);
    for (let i = 0; i < now.length; i++) {
      for (let j = i + 1; j < now.length; j++) {
        if (now[i] === now[j]) found.vertexCollisions++;
        if (last.length && now[i] !== last[i] && now[i] === last[j] && now[j] === last[i]) found.edgeSwaps++;
      }
    }
    last = now;
  }
  return found;
}
