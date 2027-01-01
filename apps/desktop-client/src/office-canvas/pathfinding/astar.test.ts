// @vitest-environment node
// One walk there and back (plan P3.7): the shortest, the same every time, and around everyone else.

import { describe, expect, it } from 'vitest';
import { random } from '../testing';
import { holdTrip, planTrip, planVisit, type Trip, type TripRequest } from './astar';
import { dockAt, walkGrid, type Dock, type WalkGrid } from './grid';
import { ReservationTable } from './reservations';
import { audit, drawn, office, randomFloor, type TestFloor } from './testing';

const STEP = 280;

/** What one person sees of a floor: everybody else's place is closed. */
function request(floor: TestFloor, from: string, to: string, over: Partial<TripRequest> = {}): TripRequest {
  const grid = walkGrid(floor.layout);
  const open = grid.open.slice();
  const dock = (id: string) => dockAt(grid, floor.places.get(id) ?? { x: -5, y: -5 });
  for (const id of floor.places.keys()) if (id !== from) for (const t of dock(id).tiles) open[t] = 0;
  return { grid, open, table: new ReservationTable(), from: dock(from), to: dock(to), at: 0, dwell: 800, stepMs: STEP, ...over };
}

const route = (trip: Trip | null) => trip?.stops.slice(1, -1).map((s) => `${Math.floor(s.x)},${Math.floor(s.y)}`).join(' ') ?? 'none';

describe('planTrip', () => {
  it('walks straight there, stays, and comes back the same way', () => {
    const floor = drawn(['a....b', '......']);
    const trip = planTrip(request(floor, 'a', 'b'));
    expect(route(trip)).toBe('1,0 2,0 3,0 4,0 3,0 2,0 1,0');
    const stops = trip?.stops ?? [];
    expect(trip?.goal).toBe(4);
    expect(stops[0]).toEqual({ tile: -1, x: 0.5, y: 0.5, arrive: 0, leave: 0 });
    // One tile every 280 ms, 800 ms beside the colleague.
    expect(stops.map((s) => s.arrive)).toEqual([0, 280, 560, 840, 1120, 2200, 2480, 2760, 3040]);
    expect(stops[4].leave - stops[4].arrive).toBe(800);
    expect(stops[stops.length - 1]).toEqual({ tile: -1, x: 0.5, y: 0.5, arrive: 3040, leave: 3040 });
  });

  it('turns once rather than in a zigzag', () => {
    const corners = (trip: Trip | null) => {
      const s = trip?.stops.slice(0, trip.goal + 1) ?? [];
      return s.slice(2).filter((c, i) => Math.sign(c.x - s[i + 1].x) !== Math.sign(s[i + 1].x - s[i].x)).length;
    };
    const rows = Array.from({ length: 9 }, () => '.........');
    for (const [a, b] of [
      [[0, 0], [8, 8]],
      [[8, 8], [0, 0]],
      [[0, 8], [8, 0]],
      [[8, 0], [0, 8]],
    ]) {
      const floor = drawn(rows.map((r, y) => [...r].map((c, x) => (x === a[0] && y === a[1] ? 'a' : x === b[0] && y === b[1] ? 'b' : c)).join('')));
      expect(corners(planTrip(request(floor, 'a', 'b')))).toBeLessThanOrEqual(1);
    }
  });

  it('walks around desks and other people', () => {
    const around = planTrip(request(drawn(['a.#.b', '..#..', '.....']), 'a', 'b'));
    expect(route(around)).toContain('1,2 2,2 3,2');
    expect(around?.goal).toBe(7);
    // The place of `c` is closed although `c` is a person, not furniture.
    const past = route(planTrip(request(drawn(['a.c.b', '.....']), 'a', 'b')));
    expect(past).toContain('1,1 2,1 3,1');
    expect(past).not.toContain('2,0');
  });

  it('gives the same trip for the same floor, whatever order it was described in', () => {
    const rnd = random(3);
    for (let i = 0; i < 60; i++) {
      const floor = randomFloor(rnd);
      const [from, to] = [...floor.places.keys()];
      if (!to) continue;
      const shuffled = { ...floor, places: new Map([...floor.places].reverse()) };
      expect(planTrip(request(floor, from, to))).toEqual(planTrip(request(shuffled, from, to)));
    }
  });

  it('stops at the closest tile it can reach when the way is blocked', () => {
    const floor = drawn(['a...#.b', '....#..', '....#..']);
    const trip = planTrip(request(floor, 'a', 'b'));
    const goal = trip?.stops[trip.goal];
    expect([goal?.x, goal?.y]).toEqual([3.5, 0.5]);
    // A colleague with furniture on every side is as good as blocked.
    const walled = planTrip(request(drawn(['a...#..', '...#b#.', '....#..']), 'a', 'b'));
    const near = walled?.stops[walled.goal];
    expect([near?.x, near?.y]).toEqual([3.5, 0.5]);
  });

  it('never picks the walker’s own dock tile as an unreachable-goal fallback', () => {
    const floor = drawn(['.a#b']);
    const r = request(floor, 'a', 'b');
    const trip = planTrip(r);
    expect(trip).not.toBeNull();
    const goal = trip?.stops[trip.goal];
    expect(goal?.tile).not.toBe(r.from.tiles[0]);
    expect([goal?.x, goal?.y]).toEqual([0.5, 0.5]);
  });

  it('never cuts across a corner obstacle when stepping out of a multi-tile dock', () => {
    const walkable = new Array<number>(16).fill(1);
    walkable[1 * 4 + 2] = 0; // block (2, 1)
    const floor: TestFloor = {
      layout: { ...office(0).layout, tiles_w: 4, tiles_h: 4, walkable, furniture: [], desk_slots: [], ceo_desk: { x: -5, y: -5 } },
      places: new Map([
        ['a', { x: 2.34, y: 2.16 }],
        ['b', { x: 0.5, y: 0.5 }],
      ]),
    };
    const trip = planTrip(request(floor, 'a', 'b'));
    expect(trip).not.toBeNull();
    expect(audit(floor, [{ id: 'a', trip: trip! }])).toMatchObject({ problems: [], vertexCollisions: 0, edgeSwaps: 0 });
  });

  it('rejects hostile numeric inputs without hanging or throwing', () => {
    const floor = drawn(['a....b', '......']);
    for (const bad of [
      { at: NaN },
      { at: Infinity },
      { at: -Infinity },
      { stepMs: 0 },
      { stepMs: -10 },
      { stepMs: NaN },
      { stepMs: Infinity },
      { dwell: -1 },
      { dwell: NaN },
      { dwell: Infinity },
    ]) {
      expect(planTrip(request(floor, 'a', 'b', bad))).toBeNull();
      expect(planVisit(request(floor, 'a', 'b', bad))).toBeNull();
    }
  });

  it('books trips cleanly under fractional stepMs and fractional timestamps without float drift', () => {
    const floor = drawn(['a....b', '......']);
    for (const stepMs of [1000 / 3, 280.1, 280.3333333333333]) {
      const table = new ReservationTable();
      const t1 = planTrip(request(floor, 'a', 'b', { table, at: 16.666666666666668, stepMs }));
      expect(t1).not.toBeNull();
      expect(() => holdTrip(table, t1!, 'a')).not.toThrow();
      const t2 = planTrip(request(floor, 'b', 'a', { table, at: 16.666666666666668, stepMs }));
      expect(t2).not.toBeNull();
      expect(() => holdTrip(table, t2!, 'b')).not.toThrow();
    }
  });

  it('prunes past and touching holds from search spans and stays fast under stacked doorway contention', () => {
    const floor = office(16);
    const grid = walkGrid(floor.layout);
    const table = new ReservationTable();
    // Populate many past holds and touching future holds on the 1-tile CEO doorway (13, 3).
    const door = 13 * grid.h + 3;
    for (let k = 0; k < 200; k++) table.hold(door, k * 280, (k + 1) * 280, `old-${k}`);
    const at = 200 * 280;
    for (let k = 0; k < 30; k++) table.hold(door, at + k * 280, at + (k + 1) * 280, `busy-${k}`);
    const open = grid.open.slice();
    for (const t of dockAt(grid, floor.layout.ceo_desk).tiles) open[t] = 0;
    for (const [id, p] of floor.places) if (id !== 'A1') for (const t of dockAt(grid, p).tiles) open[t] = 0;
    const trip = planTrip({
      grid,
      open,
      table,
      from: dockAt(grid, floor.places.get('A1')!),
      to: dockAt(grid, floor.layout.ceo_desk),
      at,
      dwell: 800,
      stepMs: STEP,
    });
    expect(trip).not.toBeNull();
    expect(() => holdTrip(table, trip!, 'A1')).not.toThrow();
  });

  it('starts from a blocked tile, but not from between four walls', () => {
    const floor = drawn(['....b', '.#...', '.....']);
    floor.places.set('a', { x: 1.5, y: 1.5 });
    expect(planTrip(request(floor, 'a', 'b'))).not.toBeNull();
    expect(planTrip(request(drawn(['a#..b', '##...']), 'a', 'b'))).toBeNull();
  });

  it('waits in place while somebody holds the next tile', () => {
    const floor = drawn(['a....b']);
    const table = new ReservationTable();
    table.hold(3, 0, 5000, 'c');
    const trip = planTrip(request(floor, 'a', 'b', { table }));
    expect(route(trip)).toBe('1,0 2,0 3,0 4,0 3,0 2,0 1,0');
    // It goes as far as it can, stands on tile 2 until 5000 and moves on in the same moment.
    expect(trip?.stops[2]).toMatchObject({ tile: 2, arrive: 560, leave: 5000 });
    expect(trip?.stops[3].arrive).toBe(5280);
  });

  it('never swaps places in a one-tile aisle: somebody stays home until it is free', () => {
    const floor = drawn(['a......b']);
    const table = new ReservationTable();
    const one = planTrip(request(floor, 'a', 'b', { table }));
    if (!one) throw new Error('no trip');
    holdTrip(table, one, 'a');
    const two = planTrip(request(floor, 'b', 'a', { table }));
    if (!two) throw new Error('no trip');
    const found = audit(floor, [
      { id: 'a', trip: one },
      { id: 'b', trip: two },
    ]);
    expect(found).toMatchObject({ problems: [], vertexCollisions: 0, edgeSwaps: 0 });
    expect(two.stops[1].arrive).toBeGreaterThan(one.stops[one.goal].leave);
  });

  it('lets two people pass each other where the aisle has a niche', () => {
    // `a` visits `d` while `b` visits `c`, along the one aisle in the middle.
    const [withNiche, without] = ['#####.###', '#########'].map((row) => {
      const floor = drawn(['a.c###d.b', '.........', row]);
      const table = new ReservationTable();
      const one = planTrip(request(floor, 'a', 'd', { table }));
      if (!one) throw new Error('no trip');
      holdTrip(table, one, 'a');
      const two = planTrip(request(floor, 'b', 'c', { table }));
      if (!two) throw new Error('no trip');
      expect(audit(floor, [{ id: 'a', trip: one }, { id: 'b', trip: two }])).toMatchObject({ problems: [], vertexCollisions: 0, edgeSwaps: 0 });
      return { route: route(two), end: two.stops[two.stops.length - 1].arrive };
    });
    expect(withNiche.route).toContain('5,1 5,2 5,1');
    expect(withNiche.end).toBeLessThan(without.end);
  });

  it('is over as early as possible: compared with a search that tries everything', () => {
    const rnd = random(29);
    let compared = 0;
    let delayed = 0;
    for (let i = 0; i < 400; i++) {
      const [w, h] = [3 + Math.floor(rnd() * 4), 2 + Math.floor(rnd() * 4)];
      const rows = Array.from({ length: h }, () => Array.from({ length: w }, (): string => (rnd() < 0.18 ? '#' : '.')));
      rows[Math.floor(rnd() * h)][0] = 'a';
      rows[Math.floor(rnd() * h)][w - 1] = 'b';
      const floor = drawn(rows.map((r) => r.join('')));
      const table = new ReservationTable();
      const busy: boolean[][] = Array.from({ length: w * h }, () => Array(200).fill(false));
      for (let n = 0; n < 14; n++) {
        const [tile, from, ticks] = [Math.floor(rnd() * w * h), Math.floor(rnd() * 24), 1 + Math.floor(rnd() * 6)];
        if (busy[tile].slice(from, from + ticks).some(Boolean)) continue;
        busy[tile].fill(true, from, from + ticks);
        table.hold(tile, from * STEP, (from + ticks) * STEP, 'x');
      }
      const r = request(floor, 'a', 'b', { table, dwell: 3 * STEP });
      const trip = planTrip(r);
      if (!trip || route(planTrip({ ...r, to: r.from })) === 'none') continue;
      const goal = trip.stops[trip.goal].tile;
      const ends = trip.stops[trip.stops.length - 1].arrive / STEP;
      const goals = r.to.tiles.flatMap((t) => r.grid.next[t]).filter((t) => r.open[t]);
      // Only colleagues who can be reached: the closest tile is another question.
      if (!goals.includes(goal)) continue;
      expect(ends).toBe(exhaustive(r.grid, r.open, r.from, goals, busy, 3));
      compared++;
      if (ends > trip.stops.length + 1) delayed++;
    }
    expect(compared).toBeGreaterThan(250);
    expect(delayed).toBeGreaterThan(100);
  });

  /** Tick by tick over every tile somebody could be on, going out or coming home. */
  function exhaustive(grid: WalkGrid, open: Uint8Array, from: Dock, goals: readonly number[], busy: readonly boolean[][], dwell: number): number {
    const exits = from.tiles.flatMap((t) => grid.next[t]).filter((t) => open[t]);
    const free = (t: number, tick: number) => open[t] === 1 && !busy[t][tick];
    let out = new Set<number>();
    const home: Set<number>[] = Array.from({ length: 200 }, () => new Set<number>());
    for (let tick = 0; tick < 190; tick++) {
      const next = new Set<number>();
      for (const t of exits) if (free(t, tick)) next.add(t);
      for (const t of out) {
        if (goals.includes(t) && Array.from({ length: dwell }, (_, k) => free(t, tick + k)).every(Boolean)) home[tick + dwell].add(t);
        if (free(t, tick)) for (const n of [t, ...grid.next[t]]) if (free(n, tick)) next.add(n);
      }
      for (const t of home[tick]) {
        if (exits.includes(t) && free(t, tick)) return tick + 1;
        if (free(t, tick)) for (const n of [t, ...grid.next[t]]) if (free(n, tick)) home[tick + 1].add(n);
      }
      out = next;
    }
    return Infinity;
  }
});

describe('planVisit', () => {
  it('appears beside the colleague, nearest first, and holds that tile only', () => {
    const floor = office(8);
    const r = request(floor, 'A1', 'B4', { stepMs: 80 });
    const visit = planVisit(r);
    if (!visit) throw new Error('no visit');
    const [, there] = visit.stops;
    const seat = floor.places.get('B4') ?? { x: 0, y: 0 };
    expect(Math.hypot(there.x - seat.x, there.y - seat.y)).toBeLessThan(1.5);
    expect([there.arrive, there.leave, visit.stops[2].arrive]).toEqual([80, 880, 960]);
    holdTrip(r.table, visit, 'A1');
    expect(r.table.size).toBe(1);
    // The next visitor takes another tile rather than waiting for this one.
    const second = planVisit({ ...r, from: r.to });
    expect(second?.stops[1].tile).not.toBe(there.tile);
    expect(second?.stops[1].arrive).toBe(80);
  });

  it('stands on the side the visitor comes from, where a walk ends, too', () => {
    const floor = office(8);
    const x = floor.places.get('B2')?.x ?? 0;
    for (const [from, side] of [
      ['B1', -1.5],
      ['B3', 1.5],
    ] as const) {
      const r = request(floor, from, 'B2');
      const [walk, visit] = [planTrip(r), planVisit({ ...r, stepMs: 80 })];
      expect([from, (visit?.stops[1].x ?? 0) - x]).toEqual([from, side]);
      expect(visit?.stops[1].tile).toBe(walk?.stops[walk.goal].tile);
    }
  });

  it('waits for a tile when all of them are taken', () => {
    const floor = drawn(['#a#', '...', '#b#', '#.#']);
    const r = request(floor, 'a', 'b', { stepMs: 80 });
    r.table.hold(1 * 4 + 1, 0, 3000, 'x');
    r.table.hold(1 * 4 + 3, 0, 2000, 'y');
    expect(planVisit(r)?.stops[1]).toMatchObject({ tile: 7, arrive: 2080 });
  });

  it('stands as near as it can when there is no room beside the colleague, and gives up without any floor', () => {
    const visit = planVisit(request(drawn(['a#...', '##...', '...#.', '..#b#', '...#.']), 'a', 'b', { stepMs: 80 }));
    expect([visit?.stops[1].x, visit?.stops[1].y]).toEqual([2.5, 2.5]);
    expect(planVisit(request(drawn(['a#b']), 'a', 'b'))).not.toBeNull();
    const shut = request(drawn(['a#b']), 'a', 'b');
    shut.open.fill(0);
    expect(planVisit(shut)).toBeNull();
  });
});
