// Walks on the floor (plan P3.7): `AgentWalkTriggered` becomes a person who gets up, walks to a
// colleague with a packet, hands it over in a 400 ms burst, pauses and walks home. Trips are
// planned one per frame and in the order the walks came in, each around all the ones before it.
// Whoever has to stop (moved, paused, stuck, a new snapshot, a desk in the way) fades home and gives
// the rest of their tiles back. So does whoever was dismissed, but there is nobody at home. All times
// are ms on the office's clock, the one events are stamped with.

import { WALK_MS_PER_TILE, type WalkInfo } from '../../data/state';
import type { FloorLayout, FloorPoint } from '../../protocol';
import { holdTrip, planTrip, planVisit, type Trip, type TripRequest } from './astar';
import { dockAt, walkGrid, type Dock, type WalkGrid } from './grid';
import { ReservationTable } from './reservations';

/** The handoff burst (DS-Floor-Kit), and the pause after it (the daemon's `handoff_pause_ms`). */
export const BURST_MS = 400;
export const PAUSE_MS = 400;
/** Reduced motion: fading over to the colleague and back (`--motion-instant`). */
export const VISIT_FADE_MS = 80;
/** Stopping a walk: fading home (`--motion-fast`). */
export const STOP_FADE_MS = 140;
/** A walk that could not start for this long is old news. */
export const STALE_MS = 30_000;
/**
 * Whoever should have set out this long ago is where they would be by now: the window was hidden or
 * showed something else, or many left at once on a slow computer. After less they start from their
 * place, because news takes a moment.
 */
export const LATE_MS = 1000;
/**
 * Of many who leave together somebody sets out every so many ms: one in each frame, or several where
 * frames keep taking longer, as without a graphics card. No more than this in one frame, because
 * planning takes time. A single frame that is late does not count: the next would be late as well.
 */
const TURN_MS = 1000 / 60;
const TURNS = 4;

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
  /** Set when the walk had to stop: since when, and how much of them was away then. */
  stop: { at: number; away: number } | null;
}

/** A walk that is still to be made. */
interface Errand {
  readonly walk: WalkInfo;
  /** Since when it could be made: the office said so, and the walker was back from the last one. */
  since: number;
}

const BUG_REPORTS: readonly (string | null)[] = ['QA_REJECT', 'REWORK_REQUESTED'];

/** What is in a packet, by the names of its colours: bad news, something to decide, or work. */
export type PacketTone = 'error' | 'decision' | 'action';
type Packet = Pick<WalkInfo, 'handoffType' | 'escalation'>;
const PACKETS: Readonly<Record<PacketTone, string>> = { error: '#E5484D', decision: '#7445D6', action: '#2F55D4' };

/** A bug report is red, an escalation violet, the rest blue. */
export function packetTone({ handoffType, escalation }: Packet): PacketTone {
  if (escalation) return 'decision';
  return BUG_REPORTS.includes(handoffType) ? 'error' : 'action';
}
export const packetColour = (packet: Packet): string => PACKETS[packetTone(packet)];

export class WalkController {
  private layout: FloorLayout | null = null;
  private grid: WalkGrid | null = null;
  private docks = new Map<string, Dock>();
  private readonly table = new ReservationTable();
  private queue: Errand[] = [];
  private readonly active = new Map<string, Active>();
  private reduced = false;
  /** When the last frame was, if somebody has to wait for the next one to set out. */
  private waiting: number | null = null;
  /** How many ms that one came after the one before, if somebody had to wait in both. */
  private took = 0;

  /** `stepMs` is how long a step takes, from tile to tile. */
  constructor(private readonly stepMs = WALK_MS_PER_TILE) {}

  /** Everyone who is not simply at their own place, first come first. */
  get walkers(): Iterable<Walker> {
    return this.active.values();
  }

  walker(agentId: string): Walker | undefined {
    return this.active.get(agentId);
  }

  /** Tile holds on the books: none once everybody is home and nobody waits to set out. */
  get holds(): number {
    return this.table.size;
  }

  /** The floor and where each person's own place on it is. A layout that changed is a new object. */
  setFloor(layout: FloorLayout, places: ReadonlyMap<string, FloorPoint>, now: number): void {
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
      if (renumbered || !dock || dock.x !== own.x || dock.y !== own.y || !clear) this.stop(id, now);
    }
    if (renumbered) this.table.clear();
  }

  /** Reduced motion turned on or off. Whoever is walking when it goes on fades home. */
  setReducedMotion(reduced: boolean, now: number): void {
    if (reduced === this.reduced) return;
    this.reduced = reduced;
    if (reduced) for (const id of [...this.active.keys()]) this.stop(id, now);
  }

  /**
   * A walk to make. Several for one person are made one after the other. If the floor does not know
   * the walker or their colleague yet, it waits until it does.
   */
  add(walk: WalkInfo): void {
    // A hidden window plans nothing, perhaps for days.
    this.forget(walk.startedAt);
    this.queue.push({ walk, since: walk.startedAt });
  }

  /** Somebody has to stop: they were paused or got stuck. Their other walks are off, too. */
  interrupt(agentId: string, now: number): void {
    this.queue = this.queue.filter(({ walk }) => walk.agentId !== agentId);
    this.stop(agentId, now);
  }

  /** A fresh snapshot: nobody is walking. */
  reset(now: number): void {
    this.queue = [];
    for (const id of [...this.active.keys()]) this.stop(id, now);
  }

  /**
   * Moves everyone to where they are at `now` and lets whoever is next start, unless they are to
   * `wait`. Gives when somebody looks different next: `now` while anyone moves or may set out,
   * `Infinity` once nobody is on their way.
   */
  update(now: number, wait = false): number {
    for (const w of this.active.values()) if (!advance(w, now)) this.comeHome(w, now);
    this.forget(now);
    const took = this.waiting === null ? 0 : now - this.waiting;
    const turns = Math.min(TURNS, Math.max(1, Math.round(Math.min(took, this.took) / TURN_MS)));
    this.took = took;
    for (let i = 0; i < turns && !wait; i++) this.startNext(now);
    if (!this.active.size && !this.queue.length) this.table.clear();
    // Whoever could set out as well has their turn in the next frame.
    this.waiting = !wait && this.next() ? now : null;
    if (this.waiting !== null) return now;
    let due = Infinity;
    for (const w of this.active.values()) due = Math.min(due, w.due);
    return due;
  }

  /** Drops the walks that are old news at `now`. */
  private forget(now: number): void {
    this.queue = this.queue.filter(({ walk }) => now - walk.startedAt <= STALE_MS);
  }

  /** Since when somebody could have been on one of the walks that are still to be made. */
  private earliest(now: number): number {
    let time = now;
    for (const { walk, since } of this.queue) if (!this.active.has(walk.agentId)) time = Math.min(time, since);
    return time;
  }

  /** The first walk in the queue that can be made: the walker is free, and both places are known. */
  private next(): { errand: Errand; from: Dock; to: Dock } | undefined {
    for (const errand of this.queue) {
      const { walk } = errand;
      const [from, to] = [this.docks.get(walk.agentId), this.goalOf(walk)];
      if (from && to && !this.active.has(walk.agentId)) return { errand, from, to };
    }
    return undefined;
  }

  /** Plans that walk, unless it leads nowhere. */
  private startNext(now: number): void {
    const { grid, layout } = this;
    const next = this.next();
    if (!grid || !layout || !next) return;
    const { errand, from, to } = next;
    const { walk, since } = errand;
    // Whoever is late sets out in the past, around those who were on their way then.
    this.table.prune(this.earliest(now));
    this.queue.splice(this.queue.indexOf(errand), 1);
    if (from.x === to.x && from.y === to.y) return;

    const request: TripRequest = {
      grid,
      open: this.openFor(walk.agentId, grid, layout),
      table: this.table,
      from,
      to,
      at: Math.ceil(now - since > LATE_MS ? since : now),
      dwell: BURST_MS + PAUSE_MS,
      stepMs: this.stepMs,
    };
    const walked = this.reduced ? null : planTrip(request);
    const trip = walked ?? planVisit({ ...request, stepMs: VISIT_FADE_MS });
    if (!trip) return;
    const w: Active = { walk, trip, phase: 'waiting', since: 0, x: from.x, y: from.y, away: 0, walked: 0, fade: !walked, due: now, stop: null };
    if (!advance(w, now)) {
      this.comeHome(w, now);
      return;
    }
    holdTrip(this.table, trip, walk.agentId);
    this.active.set(walk.agentId, w);
  }

  /** Somebody is home at `now`, perhaps for a while already. Their next walk could begin then. */
  private comeHome({ walk: { agentId }, trip: { stops }, stop }: Active, now: number): void {
    this.active.delete(agentId);
    const at = Math.min(now, stop ? stop.at + STOP_FADE_MS : stops[stops.length - 1].arrive);
    for (const errand of this.queue) if (errand.walk.agentId === agentId) errand.since = Math.max(errand.since, at);
  }

  /**
   * Escalations go to the CEO's desk, handoffs to the colleague's place. Nobody visits someone who
   * left.
   */
  private goalOf({ escalation, to, toAgentId }: WalkInfo): Dock | undefined {
    const { grid, layout } = this;
    if (!grid || !layout) return undefined;
    if (escalation) return dockAt(grid, layout.ceo_desk);
    return toAgentId === null ? dockAt(grid, to) : this.docks.get(toAgentId);
  }

  /**
   * The tiles somebody may walk on: everything but furniture, other people's places and the CEO's
   * chair.
   */
  private openFor(agentId: string, grid: WalkGrid, layout: FloorLayout): Uint8Array {
    const open = grid.open.slice();
    for (const t of dockAt(grid, layout.ceo_desk).tiles) open[t] = 0;
    for (const [id, dock] of this.docks) if (id !== agentId) for (const t of dock.tiles) open[t] = 0;
    return open;
  }

  /** Ends a walk where it is. The tile under the walker stays theirs until they have faded away. */
  private stop(agentId: string, now: number): void {
    const w = this.active.get(agentId);
    // Whoever is fading goes on, unless the clock was set back since: they would wait until it is
    // there again.
    if (!w || (w.stop && w.stop.at <= now)) return;
    const away = advance(w, now) && w.away > 0;
    // Whoever is fading home already is there sooner than a stop would take them.
    if (away && w.fade && w.phase === 'home') return;
    if (away) {
      w.stop = { at: now, away: w.away };
      w.phase = 'stopped';
      w.since = 0;
      this.table.release(agentId, Math.ceil(now) + STOP_FADE_MS);
    } else {
      this.comeHome(w, now);
      this.table.release(agentId);
    }
  }
}

/** Puts a walker where they are at `now`. False once they are home. */
function advance(w: Active, now: number): boolean {
  w.due = now;
  if (w.stop) {
    w.since = Math.max(0, now - w.stop.at);
    w.away = w.stop.away * Math.max(0, 1 - w.since / STOP_FADE_MS);
    return w.away > 0;
  }
  const { stops, goal } = w.trip;
  if (now >= stops[stops.length - 1].arrive) return false;

  let i = Math.floor(w.walked);
  while (now >= stops[i + 1].arrive) i++;
  const [a, b] = [stops[i], stops[i + 1]];
  const step = now <= a.leave ? 0 : (now - a.leave) / (b.arrive - a.leave);
  w.walked = i + step;
  if (w.fade) {
    ({ x: w.x, y: w.y } = stops[goal]);
    w.away = i < goal ? step : 1 - step;
  } else {
    w.x = a.x + (b.x - a.x) * step;
    w.y = a.y + (b.y - a.y) * step;
    w.away = now > stops[0].leave ? 1 : 0;
  }

  const at = stops[goal];
  const [phase, began]: [WalkPhase, number] =
    now <= stops[0].leave ? ['waiting', stops[0].arrive] : now < at.arrive ? ['out', stops[0].leave] : now < at.arrive + BURST_MS ? ['burst', at.arrive] : now <= at.leave ? ['pause', at.arrive + BURST_MS] : ['home', at.leave];
  w.phase = phase;
  w.since = Math.max(0, now - began);
  // They stand still until they leave the place they are at, but the burst has specks that fly.
  if (now < a.leave && (phase !== 'burst' || w.fade)) w.due = a.leave;
  return true;
}
