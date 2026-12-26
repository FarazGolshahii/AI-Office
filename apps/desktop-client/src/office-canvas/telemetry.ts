// What the floor costs and how well its people keep apart, counted while it runs (plan P3.10). The
// TC-UI-02 check (scripts/tc-ui-02.mjs) reads it over the DevTools protocol. Counting makes next to
// no garbage: that would show up in what is counted.

import type { Trip } from './pathfinding/astar';
import type { Walker } from './pathfinding/walker';
import { TH, TW } from './projection';

/** The floor draws 60 frames a second, on a faster screen as well. */
const PERIOD = 1000 / 60;
/** Closer than this, in tiles, two people walk through each other: a body is 0.43 wide. */
const TOUCH = 0.5;
/** Times are counted in tenths of a ms. All that took half a second or more count as one. */
const PER_MS = 10;
const LONGEST = 500 * PER_MS;
/** So many walks are remembered, more than any scene of TC-UI-02 has. */
const WALKS_KEPT = 64;

export interface Spread {
  count: number;
  /** Half, 95 % and 99 % of the times are no longer than this, in ms. */
  p50: number;
  p95: number;
  p99: number;
  max: number;
  /** How many times took up to so many ms, but more than a tenth of a ms less. */
  histogram: [ms: number, count: number][];
}

export interface FloorReport {
  /** From one frame to the next while something moves. */
  frames: Spread;
  fps: number;
  /** Frames there was no time for. */
  dropped: number;
  /** How long a frame keeps the page busy. */
  scripts: Spread;
  /** People on their way: now, and the most at a time. */
  walking: number;
  mostWalking: number;
  /** Walks that got to where they were going, and walks that had to stop before. */
  arrived: number;
  stopped: number;
  /** How often two people were drawn on top of each other, and the closest they were, in tiles. */
  collisions: number;
  closest: number | null;
  /** Bytes the baked pictures take up on the graphics card. */
  textures: number;
}

/** A walk as it was made: who walks through whom does not depend on the frames it is drawn in. */
export interface FloorWalk {
  id: string;
  trip: Trip;
  /** They did not walk but faded over: with reduced motion, or because there is no way. */
  fade: boolean;
  /** When they had to stop, on the office's clock, in ms. */
  stoppedAt: number | null;
}

/** Everybody as they are drawn. */
export interface Crowd {
  /** Goes through the places people are at, in world px. Whoever fades is at two of them. */
  locate(see: (id: string, at: { readonly x: number; readonly y: number }) => void): void;
}

class Times {
  total = 0;
  private count = 0;
  private max = 0;
  private readonly buckets = new Uint32Array(LONGEST + 1);

  add(ms: number): void {
    // What a subtraction leaves over does not make 16.7 ms any longer.
    this.buckets[Math.min(LONGEST, Math.max(0, Math.ceil(ms * PER_MS - 1e-6)))]++;
    this.count++;
    this.total += ms;
    this.max = Math.max(this.max, ms);
  }

  clear(): void {
    this.total = this.count = this.max = 0;
    this.buckets.fill(0);
  }

  spread(): Spread {
    const { count, max } = this;
    const histogram = Array.from(this.buckets, (n, i): [number, number] => [i / PER_MS, n]).filter(([, n]) => n > 0);
    const within = (share: number) => {
      let more = Math.ceil(share * count);
      const bucket = histogram.find(([, n]) => (more -= n) <= 0);
      return Math.min(bucket ? bucket[0] : 0, max);
    };
    return { count, p50: within(0.5), p95: within(0.95), p99: within(0.99), max, histogram };
  }
}

export class Telemetry {
  private readonly frames = new Times();
  private readonly scripts = new Times();
  private dropped = 0;
  /** When the frame before this one began, if it was right before. */
  private before: number | null = null;
  /** Everybody in this frame. */
  private readonly ids: string[] = [];
  private readonly xs: number[] = [];
  private readonly ys: number[] = [];
  /** Pairs that are walking through each other. */
  private readonly touching = new Set<string>();
  /** The last walks that began, and those of all that have arrived or stopped. */
  private walks: Walker[] = [];
  private readonly over = new WeakSet<Walker>();
  private readonly stops = new WeakMap<Walker, number>();
  private walking = 0;
  private mostWalking = 0;
  private arrived = 0;
  private stopped = 0;
  private collisions = 0;
  private closest = Infinity;

  /** `textures` tells how many bytes the baked pictures take up. */
  constructor(private readonly textures: () => number) {}

  /** A frame that began at `now` kept the page busy for `ms`. After the last one the floor rests. */
  frame(now: number, ms: number, last: boolean): void {
    if (this.before !== null) {
      this.frames.add(now - this.before);
      this.dropped += Math.max(0, Math.round((now - this.before) / PERIOD) - 1);
    }
    this.scripts.add(ms);
    this.before = last ? null : now;
  }

  /** Follows whoever is on their way at `now`, on the office's clock. */
  follow(walkers: Iterable<Walker>, now: number): void {
    this.walking = 0;
    for (const walker of walkers) {
      if (walker.away > 0) this.walking++;
      if (!this.walks.includes(walker)) {
        this.walks.push(walker);
        if (this.walks.length > WALKS_KEPT) this.walks.shift();
      }
      if (walker.phase === 'stopped' && !this.stops.has(walker)) this.stops.set(walker, now - walker.since);
      if (walker.phase === 'waiting' || walker.phase === 'out' || this.over.has(walker)) continue;
      this.over.add(walker);
      if (walker.phase === 'stopped') this.stopped++;
      else this.arrived++;
    }
    this.mostWalking = Math.max(this.mostWalking, this.walking);
  }

  /** Looks at where everybody is drawn in this frame. */
  look(people: Crowd): void {
    this.ids.length = this.xs.length = this.ys.length = 0;
    people.locate(this.see);
    this.compare();
  }

  report(): FloorReport {
    const { dropped, walking, mostWalking, arrived, stopped, collisions, closest } = this;
    const frames = this.frames.spread();
    return {
      frames,
      fps: frames.count ? (1000 * frames.count) / this.frames.total : 0,
      dropped,
      scripts: this.scripts.spread(),
      walking,
      mostWalking,
      arrived,
      stopped,
      collisions,
      closest: closest === Infinity ? null : closest,
      textures: this.textures(),
    };
  }

  /** The last walks, in the order they began. */
  made(): FloorWalk[] {
    return this.walks.map((w) => ({ id: w.walk.agentId, trip: w.trip, fade: w.fade, stoppedAt: this.stops.get(w) ?? null }));
  }

  /** Counts from here on. */
  reset(): void {
    this.frames.clear();
    this.scripts.clear();
    this.before = null;
    this.mostWalking = this.walking;
    this.dropped = this.arrived = this.stopped = this.collisions = 0;
    this.closest = Infinity;
    this.walks = [];
  }

  private readonly see = (id: string, at: { readonly x: number; readonly y: number }): void => {
    this.ids.push(id);
    this.xs.push(at.x);
    this.ys.push(at.y);
  };

  /** Holds everybody against everybody else. */
  private compare(): void {
    const { ids, xs, ys, touching } = this;
    for (let i = 1; i < ids.length; i++) {
      for (let j = 0; j < i; j++) {
        if (ids[i] === ids[j]) continue;
        const [across, down] = [(xs[i] - xs[j]) / TW, (ys[i] - ys[j]) / TH];
        const apart = Math.sqrt((across * across + down * down) / 2);
        this.closest = Math.min(this.closest, apart);
        if (apart >= TOUCH && !touching.size) continue;
        const pair = `${ids[j]} ${ids[i]}`;
        if (apart >= TOUCH) touching.delete(pair);
        else if (!touching.has(pair)) {
          touching.add(pair);
          this.collisions++;
        }
      }
    }
  }
}
