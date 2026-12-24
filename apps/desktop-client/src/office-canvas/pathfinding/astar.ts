// One walk, there and back (plan P3.7): A* over tiles and the spans of time in which they are free.
// A state is a tile, one of its free spans and the leg, out or home. Waiting needs no states of its
// own: whoever finds the next tile taken stays where they are until it is free. The round trip is
// found in one search, because a walker who books only the way out can find the way home shut.
//
// What a trip still needs is estimated by the way it would take on an empty floor, around the desks:
// never too much, and exact while nobody is in the way, so the search only spreads out where people
// meet. There are at most two states for each free span of a tile. Holds end and never change, and a
// person can wait at their own place, so there is a trip whenever they can get up at all. The order
// of the search is total and times are whole numbers: the same floor and the same requests give the
// same routes.

import type { FloorPoint } from '../../protocol';
import { beside, tileCentre, type Dock, type WalkGrid } from './grid';
import type { ReservationTable } from './reservations';

export interface TripRequest {
  grid: WalkGrid;
  /** 1 on every tile this walker may use: not under furniture, not at somebody else's place. */
  open: Uint8Array;
  table: ReservationTable;
  from: Dock;
  to: Dock;
  /** The walk starts at this time or later, in whole ms. */
  at: number;
  /** How long to stay beside the colleague. */
  dwell: number;
  /** How long a step to the next tile takes; for a visit without walking, how long the fade takes. */
  stepMs: number;
}

export interface Stop {
  /** Tile number, or -1 at the walker's own place. */
  readonly tile: number;
  readonly x: number;
  readonly y: number;
  readonly arrive: number;
  readonly leave: number;
}

export interface Trip {
  /** From the walker's own place to the colleague and back to it. */
  readonly stops: readonly Stop[];
  /** Which stop is the one beside the colleague. */
  readonly goal: number;
}

/** A state worth looking at, with the values it had when it was found. */
interface Candidate {
  /** Earliest time the whole trip can be over. */
  total: number;
  time: number;
  tile: number;
  state: number;
}

/** Shortest trip first, then whoever is further along, then x, then y: tiles are numbered that way. */
function before(a: Candidate, b: Candidate): boolean {
  if (a.total !== b.total) return a.total < b.total;
  if (a.time !== b.time) return a.time > b.time;
  if (a.tile !== b.tile) return a.tile < b.tile;
  return a.state < b.state;
}

/** Adds to a binary heap. */
function push(heap: Candidate[], c: Candidate): void {
  let i = heap.length;
  for (let up = (i - 1) >> 1; i > 0 && before(c, heap[up]); up = (i - 1) >> 1) {
    heap[i] = heap[up];
    i = up;
  }
  heap[i] = c;
}

/** Takes the first one out of the heap. */
function pop(heap: Candidate[]): Candidate | undefined {
  const top = heap[0];
  const last = heap.pop();
  if (!last || !heap.length) return top;
  let i = 0;
  for (let down = 1; down < heap.length; down = 2 * i + 1) {
    if (down + 1 < heap.length && before(heap[down + 1], heap[down])) down++;
    if (!before(heap[down], last)) break;
    heap[i] = heap[down];
    i = down;
  }
  heap[i] = last;
  return top;
}

/** The tile nearest to the colleague; of several, the one on the visitor's own side, then the first one. */
function closest({ grid, from, to }: TripRequest, tiles: Iterable<number>): number[] {
  const far = (tile: number, place: FloorPoint) => {
    const c = tileCentre(grid, tile);
    return Math.hypot(c.x - place.x, c.y - place.y);
  };
  let best = -1;
  for (const t of tiles) {
    if (best < 0 || (far(t, to) - far(best, to) || far(t, from) - far(best, from) || t - best) < 0) best = t;
  }
  return best < 0 ? [] : [best];
}

/** Hard cap on A* state expansions so extreme doorway contention stays well inside a 16 ms frame. */
const MAX_EXPANSIONS = 12_000;

/** How long it takes from each tile to the end, by the best of several tiles to end at, if nobody were in the way. */
function timesToEnd(grid: WalkGrid, open: Uint8Array, ends: Iterable<[tile: number, ms: number]>, stepMs: number): Float64Array {
  const times = new Float64Array(open.length).fill(Infinity);
  if (!Number.isFinite(stepMs) || stepMs <= 0) return times;
  const queue: number[] = [];
  for (const [tile, ms] of ends) {
    if (!Number.isFinite(ms)) continue;
    times[tile] = ms;
    queue.push(tile);
  }
  // The queue grows while it is walked through. A tile comes back only when another end is better for it.
  for (const t of queue) {
    const time = times[t] + stepMs;
    for (const n of grid.next[t]) {
      if (!open[n] || time >= times[n]) continue;
      times[n] = time;
      queue.push(n);
    }
  }
  return times;
}

/**
 * The trip that is over first: from the walker's place to a tile beside the colleague, `dwell` ms
 * there, and home, without ever being on a tile somebody holds. Null when they cannot get up: every
 * tile around them is closed.
 */
export function planTrip(request: TripRequest): Trip | null {
  const { grid, open, table, from, to, at, dwell, stepMs } = request;
  if (!Number.isFinite(at) || !Number.isFinite(stepMs) || stepMs <= 0 || !Number.isFinite(dwell) || dwell < 0) return null;
  // Between their own place and a tile beside it people walk no faster than anywhere else.
  const exits = new Map<number, number>();
  for (const t of beside(grid, from, open)) {
    const c = tileCentre(grid, t);
    exits.set(t, Math.max(1, Math.ceil(Math.hypot(c.x - from.x, c.y - from.y) * stepMs)));
  }
  const homeRest = timesToEnd(grid, open, exits, stepMs);
  const inReach = (tile: number) => homeRest[tile] < Infinity;

  // Where to walk to: beside the colleague, or as close to them as one can get (never own dock).
  const own = new Set(from.tiles);
  let goals = beside(grid, to, open).filter(inReach);
  if (!goals.length) goals = closest(request, Array.from(homeRest.keys()).filter((t) => inReach(t) && !own.has(t)));
  if (!goals.length) return null;
  const outRest = timesToEnd(grid, open, goals.map((t) => [t, dwell + homeRest[t]]), stepMs);

  // The free spans of every tile in reach from `at` onward; skip past holds and zero-width gaps.
  const spans: { tile: number; from: number; to: number }[] = [];
  const first = new Int32Array(open.length + 1);
  for (let tile = 0; tile < open.length; tile++) {
    if (inReach(tile)) {
      let since = at;
      for (const h of table.holds(tile)) {
        if (h.to <= since) continue;
        if (h.from > since) spans.push({ tile, from: since, to: h.from });
        since = h.to;
      }
      spans.push({ tile, from: since, to: Infinity });
    }
    first[tile + 1] = spans.length;
  }

  // State 2s is span s on the way out, 2s + 1 on the way home; the last one is being home again.
  const HOME = 2 * spans.length;
  const reached = new Float64Array(HOME + 1).fill(Infinity);
  // Exact departure time from the previous state, avoiding floating-point subtraction drift.
  const departed = new Float64Array(HOME + 1).fill(Infinity);
  const previous = new Int32Array(HOME + 1).fill(-1);
  const settled = new Uint8Array(HOME + 1);
  const heap: Candidate[] = [];
  const offer = (state: number, tile: number, time: number, depart: number, rest: number, via: number) => {
    if (settled[state] || time >= reached[state]) return;
    reached[state] = time;
    departed[state] = depart;
    previous[state] = via;
    push(heap, { total: time + rest, time, tile, state });
  };

  for (const [tile, ms] of exits) {
    for (let s = first[tile]; s < first[tile + 1]; s++) {
      const depart = Math.max(at, spans[s].from);
      const time = depart + ms;
      if (time > depart && time <= spans[s].to) offer(2 * s, tile, time, depart, outRest[tile], -1);
    }
  }
  let expansions = 0;
  for (let c = pop(heap); c; c = pop(heap)) {
    const { state, tile, time } = c;
    if (settled[state]) continue;
    settled[state] = 1;
    if (state === HOME) break;
    if (++expansions > MAX_EXPANSIONS) return null;
    const { to: until } = spans[state >> 1];
    const homeward = state & 1;
    if (!homeward && goals.includes(tile) && time + dwell <= until) offer(state + 1, tile, time + dwell, time, homeRest[tile], state);
    const exit = exits.get(tile);
    if (homeward && exit !== undefined && time + exit > time && time + exit <= until) offer(HOME, -1, time + exit, time, 0, state);
    for (const n of grid.next[tile]) {
      for (let s = first[n]; s < first[n + 1]; s++) {
        // The next tile is held from the start of the step, this one until its end.
        const depart = Math.max(time, spans[s].from);
        const arrive = depart + stepMs;
        if (arrive > until) break;
        if (arrive > depart && arrive <= spans[s].to) offer(2 * s + homeward, n, arrive, depart, homeward ? homeRest[n] : outRest[n], state);
      }
    }
  }
  if (!settled[HOME]) return null;

  const visits: { tile: number; arrive: number; leave: number }[] = [];
  let goal = 0;
  let nextLeave = departed[HOME];
  for (let state = previous[HOME]; state !== -1; state = previous[state]) {
    const { tile } = spans[state >> 1];
    // The turn-round is two states on one tile: the stop starts with the first of them.
    if (visits.length && visits[0].tile === tile) {
      visits[0].arrive = reached[state];
      goal = visits.length;
    } else {
      visits.unshift({ tile, arrive: reached[state], leave: nextLeave });
    }
    nextLeave = departed[state];
  }
  const stops: Stop[] = visits.map(({ tile, arrive, leave }) => ({
    tile,
    ...tileCentre(grid, tile),
    arrive,
    leave,
  }));
  const home = { tile: -1, x: from.x, y: from.y };
  // `goal` was counted from the end; `nextLeave` is the exact departure from home.
  return { stops: [{ ...home, arrive: at, leave: nextLeave }, ...stops, { ...home, arrive: reached[HOME], leave: reached[HOME] }], goal: stops.length + 1 - goal };
}

/**
 * A visit without walking, for reduced motion and for whoever cannot get up: fade out here, stand
 * beside the colleague, fade back. The tile there is held for the whole time. Null on a floor
 * without an open tile.
 */
export function planVisit(request: TripRequest): Trip | null {
  const { grid, open, table, from, to, at, dwell, stepMs } = request;
  if (!Number.isFinite(at) || !Number.isFinite(stepMs) || stepMs <= 0 || !Number.isFinite(dwell) || dwell < 0) return null;
  let goals = beside(grid, to, open);
  if (!goals.length) goals = closest(request, Array.from(open.keys()).filter((t) => open[t]));
  if (!goals.length) return null;
  const free = goals.map((tile) => ({ tile, at: table.firstFree(tile, at, dwell + 2 * stepMs) }));
  const start = Math.min(...free.map((f) => f.at));
  if (!Number.isFinite(start)) return null;
  const [tile] = closest(request, free.filter((f) => f.at === start).map((f) => f.tile));
  const home = { tile: -1, x: from.x, y: from.y };
  const end = start + dwell + 2 * stepMs;
  if (!(end > start)) return null;
  return {
    stops: [
      { ...home, arrive: at, leave: start },
      { tile, ...tileCentre(grid, tile), arrive: start + stepMs, leave: end - stepMs },
      { ...home, arrive: end, leave: end },
    ],
    goal: 1,
  };
}

/** Books a trip: every tile from the start of the step onto it to the end of the step off it. */
export function holdTrip(table: ReservationTable, { stops }: Trip, owner: string): void {
  stops.forEach(({ tile }, i) => {
    if (tile >= 0) table.hold(tile, stops[i - 1].leave, stops[i + 1].arrive, owner);
  });
}
