// Walks on the floor (plan P3.7): `AgentWalkTriggered` becomes a person who gets up, walks to a
// colleague with a packet, hands it over in a 400 ms burst, pauses and walks home. Trips are planned
// one per frame and in the order the walks came in, each around all the ones before it. Whoever has
// to stop (dismissed, moved, paused, stuck, a new snapshot, a desk in the way) fades home and gives
// the rest of their tiles back. All times are ms on the office's clock, the one events are stamped with.

import type { WalkInfo } from '../../data/state';
import type { FloorLayout, FloorPoint } from '../../protocol';
import { holdTrip, planTrip, planVisit, type Trip, type TripRequest } from './astar';
import { dockAt, walkGrid, type Dock, type WalkGrid } from './grid';
import { ReservationTable } from './reservations';

/** `--walk-ms-per-tile`, unless the caller read another value from the tokens. */
export const WALK_MS_PER_TILE = 280;
/** The handoff burst (DS-Floor-Kit), and the pause after it (the daemon's `handoff_pause_ms`). */
export const BURST_MS = 400;
export const PAUSE_MS = 400;
/** Reduced motion: fading over to the colleague and back (`--motion-instant`). */
export const VISIT_FADE_MS = 80;
/** Stopping a walk: fading home (`--motion-fast`). */
export const STOP_FADE_MS = 140;
/** A walk that could not start for this long is old news. */
export const STALE_MS = 30_000;

export type WalkPhase = 'waiting' | 'out' | 'burst' | 'pause' | 'home' | 'stopped';

/** Somebody on their way, as they are to be drawn now. */
export interface Walker {
  readonly walk: WalkInfo;
  readonly trip: Trip;
  phase: WalkPhase;
  /** How long the phase has lasted, in ms. */
  since: number;
  /** Where on the floor, in tiles. */
  x: number;
  y: number;
  /** How much of them is there, 0 … 1. The rest is at their own place: people fade, not only walk. */
  away: number;
  /** Stops behind them plus the share of the step they are on. */
  walked: number;
  /** A visit without walking: with reduced motion, or for somebody who is walled in. */
  readonly fade: boolean;
  /** Until when they look just as they do now. That is now while they move. */
  due: number;
}

interface Active extends Walker {
  /** The target colleague's seat when this walk began, or null for escalations / raw coordinates. */
  readonly target: FloorPoint | null;
  /** Highest timestamp seen by this walker so backwards clock ticks never desync phase and position. */
  lastNow: number;
  /** Set when the walk had to stop: since when, how much of them was away, and clamped fade length. */
  stop: { at: number; away: number; duration: number } | null;
}

const BUG_REPORTS: readonly (string | null)[] = ['QA_REJECT', 'REWORK_REQUESTED'];

/** The packet's colour: a bug report is red, an escalation violet (`--decision`), the rest blue (`--action`). */
export function packetColour(walk: Pick<WalkInfo, 'handoffType' | 'escalation'>): string {
  if (walk.escalation) return '#7445D6';
  return BUG_REPORTS.includes(walk.handoffType) ? '#E5484D' : '#2F55D4';
}

export class WalkController {
  private layout: FloorLayout | null = null;
  private grid: WalkGrid | null = null;
  private docks = new Map<string, Dock>();
  private readonly table = new ReservationTable();
  private queue: WalkInfo[] = [];
  private readonly active = new Map<string, Active>();
  private reduced = false;

  constructor(private readonly stepMs = WALK_MS_PER_TILE) {
    if (!Number.isFinite(stepMs) || stepMs <= 0) {
      throw new RangeError(`stepMs must be a positive finite number, got ${stepMs}`);
    }
  }

  /** Everyone who is not simply at their own place, first come first. */
  get walkers(): Iterable<Walker> {
    return this.active.values();
  }

  walker(agentId: string): Walker | undefined {
    return this.active.get(agentId);
  }

  /** Tile holds on the books: none once everybody is home. */
  get holds(): number {
    return this.table.size;
  }

  /** The floor and where each person's own place on it is. A layout that changed is a new object. */
  setFloor(layout: FloorLayout, places: ReadonlyMap<string, FloorPoint>, now: number): void {
    if (!Number.isFinite(now)) return;
    const before = this.grid;
    if (layout !== this.layout || !this.grid) this.grid = walkGrid(layout);
    const grid = this.grid;
    this.layout = layout;
    this.docks = new Map(Array.from(places, ([id, at]) => [id, dockAt(grid, at)]));
    // Tiles are numbered by the room's depth. It never changes in one office, but another may differ.
    const renumbered = before !== null && before.h !== grid.h;
    for (const [id, w] of this.active) {
      const dock = this.docks.get(id);
      const own = w.trip.stops[0];
      const open = this.openFor(id, grid, layout);
      const clear = w.trip.stops.every((s, i) => i < Math.floor(w.walked) || s.tile < 0 || open[s.tile] === 1);
      const targetDock = w.walk.toAgentId !== null && !w.walk.escalation ? this.docks.get(w.walk.toAgentId) : undefined;
      const targetGone = w.target !== null && (!targetDock || targetDock.x !== w.target.x || targetDock.y !== w.target.y);
      if (renumbered || !dock || dock.x !== own.x || dock.y !== own.y || targetGone || !clear) this.stop(id, now);
    }
    if (renumbered) this.table.clear();
  }

  /** Reduced motion turned on or off. Whoever is walking when it goes on fades home. */
  setReducedMotion(reduced: boolean, now: number): void {
    if (!Number.isFinite(now) || reduced === this.reduced) return;
    this.reduced = reduced;
    if (reduced) for (const id of [...this.active.keys()]) this.stop(id, now);
  }

  /** A walk to make. Several for one person are made one after the other. */
  add(walk: WalkInfo): void {
    this.queue.push(walk);
  }

  /** Somebody has to stop: they were paused or got stuck. Their other walks are off, too. */
  interrupt(agentId: string, now: number): void {
    if (!Number.isFinite(now)) return;
    this.queue = this.queue.filter((w) => w.agentId !== agentId);
    this.stop(agentId, now);
  }

  /** A fresh snapshot: nobody is walking. */
  reset(now: number): void {
    if (!Number.isFinite(now)) return;
    this.queue = [];
    for (const id of [...this.active.keys()]) this.stop(id, now, true);
  }

  /** Moves everyone to where they are at `now` and lets the next person start. Gives when somebody looks different next: `now` while anyone moves, `Infinity` once nobody is on their way. */
  update(now: number, startNew = true): number {
    if (!Number.isFinite(now)) {
      let due = Infinity;
      for (const w of this.active.values()) due = Math.min(due, w.due);
      return due;
    }
    for (const [id, w] of this.active) {
      if (!advance(w, now)) {
        this.active.delete(id);
        this.table.release(id);
      }
    }
    if (!this.active.size) this.table.clear();
    if (startNew) this.startNext(now);
    // One trip is planned at a time. Whoever could set out as well has their turn in the next frame.
    if (startNew && this.grid && this.queue.some((w) => !this.active.has(w.agentId))) return now;
    let due = Infinity;
    for (const w of this.active.values()) due = Math.min(due, w.due);
    return due;
  }

  /** Plans the first valid walk in the queue whose walker is free, discarding stale/unresolvable ones. */
  private startNext(now: number): void {
    const { grid, layout } = this;
    if (!grid || !layout) return;
    while (true) {
      const next = this.queue.findIndex((w) => !this.active.has(w.agentId));
      if (next < 0) return;
      const [walk] = this.queue.splice(next, 1);
      const from = this.docks.get(walk.agentId);
      const to = this.goalOf(walk, grid, layout);
      if (!from || !to || (from.x === to.x && from.y === to.y) || now - walk.startedAt > STALE_MS) continue;

      this.table.prune(now);
      const request: TripRequest = {
        grid,
        open: this.openFor(walk.agentId, grid, layout),
        table: this.table,
        from,
        to,
        at: Math.ceil(now),
        dwell: BURST_MS + PAUSE_MS,
        stepMs: this.stepMs,
      };
      const walked = this.reduced ? null : planTrip(request);
      const trip = walked ?? planVisit({ ...request, stepMs: VISIT_FADE_MS });
      if (!trip) continue;
      holdTrip(this.table, trip, walk.agentId);
      const target = !walk.escalation && walk.toAgentId !== null ? { x: to.x, y: to.y } : null;
      const w: Active = {
        walk,
        trip,
        phase: 'waiting',
        since: 0,
        x: from.x,
        y: from.y,
        away: 0,
        walked: 0,
        fade: !walked,
        due: now,
        target,
        lastNow: -Infinity,
        stop: null,
      };
      this.active.set(walk.agentId, w);
      advance(w, now);
      return;
    }
  }

  /** Escalations go to the CEO's desk, handoffs to the colleague's place. Nobody visits someone who left. */
  private goalOf(walk: WalkInfo, grid: WalkGrid, layout: FloorLayout): Dock | undefined {
    if (walk.escalation) return dockAt(grid, layout.ceo_desk);
    return walk.toAgentId === null ? dockAt(grid, walk.to) : this.docks.get(walk.toAgentId);
  }

  /** The tiles somebody may walk on: everything but furniture, other people's places and the CEO's chair. */
  private openFor(agentId: string, grid: WalkGrid, layout: FloorLayout): Uint8Array {
    const open = grid.open.slice();
    for (const t of dockAt(grid, layout.ceo_desk).tiles) open[t] = 0;
    for (const [id, dock] of this.docks) if (id !== agentId) for (const t of dock.tiles) open[t] = 0;
    return open;
  }

  /** Ends a walk where it is. The fade never outlives the reservation on the tile under the walker. */
  private stop(agentId: string, now: number, rebaseClock = false): void {
    const w = this.active.get(agentId);
    if (!w || (w.stop && (!rebaseClock || w.stop.at <= now))) return;
    const clockBack = rebaseClock && now < w.lastNow;
    const away = advance(w, clockBack ? w.lastNow : now) && w.away > 0;
    // Whoever is fading home already is there sooner than a stop would take them.
    if (!clockBack && away && w.fade && w.phase === 'home') return;
    if (clockBack) {
      // System clock jumped backwards: evaluate progress above, then rebase onto `now` and drop stale future holds.
      w.lastNow = now;
      this.table.release(agentId);
      if (away) {
        w.stop = { at: now, away: w.away, duration: STOP_FADE_MS };
        w.phase = 'stopped';
        w.since = 0;
      } else {
        this.active.delete(agentId);
      }
      return;
    }
    const t = w.lastNow;
    const heldUntil = away ? occupiedHoldEnd(w) : t;
    const duration = Math.min(STOP_FADE_MS, Math.max(0, heldUntil - t));
    if (away && duration > 0) {
      w.stop = { at: t, away: w.away, duration };
      w.phase = 'stopped';
      w.since = 0;
      this.table.release(agentId, Math.min(heldUntil, Math.ceil(t + duration)));
    } else {
      this.active.delete(agentId);
      this.table.release(agentId);
    }
  }
}

/** When the walker's reservation on the tile they currently occupy expires. */
function occupiedHoldEnd(w: Active): number {
  const { stops, goal } = w.trip;
  if (w.fade) return stops[goal + 1].arrive;
  const i = Math.floor(w.walked);
  const step = w.walked - i;
  if (i === 0) return stops[Math.min(2, stops.length - 1)].arrive;
  if (i + 1 === stops.length - 1 || step <= 0.5) return stops[i + 1].arrive;
  return stops[Math.min(i + 2, stops.length - 1)].arrive;
}

/** Puts a walker where they are at `now`. False once they are home. */
function advance(w: Active, now: number): boolean {
  const t = Math.max(w.lastNow, now);
  w.lastNow = t;
  w.due = t;
  if (w.stop) {
    w.since = Math.max(0, t - w.stop.at);
    w.away = w.stop.away * Math.max(0, 1 - w.since / w.stop.duration);
    return w.away > 0;
  }
  const { stops, goal } = w.trip;
  if (t >= stops[stops.length - 1].arrive) return false;

  let i = Math.floor(w.walked);
  while (t >= stops[i + 1].arrive) i++;
  const [a, b] = [stops[i], stops[i + 1]];
  const step = t <= a.leave ? 0 : (t - a.leave) / (b.arrive - a.leave);
  w.walked = i + step;
  if (w.fade) {
    ({ x: w.x, y: w.y } = stops[goal]);
    w.away = i < goal ? step : 1 - step;
  } else {
    w.x = a.x + (b.x - a.x) * step;
    w.y = a.y + (b.y - a.y) * step;
    w.away = t > stops[0].leave ? 1 : 0;
  }

  const at = stops[goal];
  const [phase, began]: [WalkPhase, number] =
    t <= stops[0].leave ? ['waiting', stops[0].arrive] : t < at.arrive ? ['out', stops[0].leave] : t < at.arrive + BURST_MS ? ['burst', at.arrive] : t <= at.leave ? ['pause', at.arrive + BURST_MS] : ['home', at.leave];
  w.phase = phase;
  w.since = Math.max(0, t - began);
  // They stand still until they leave the place they are at, but the burst has specks that fly.
  if (t < a.leave && (phase !== 'burst' || w.fade)) w.due = a.leave;
  return true;
}
