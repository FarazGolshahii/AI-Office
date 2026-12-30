// Who is on which tile when (plan P3.7, TC-UI-02). Times are whole milliseconds and a hold is the
// half-open span [from, to). A step holds the tile it leaves and the tile it enters for as long as it
// lasts, so two walkers can neither share a tile nor swap places, at a tick or between two.

export interface Hold {
  readonly from: number;
  readonly to: number;
  readonly owner: string;
}

const NONE: readonly Hold[] = [];

export class ReservationTable {
  private readonly tiles = new Map<number, Hold[]>();

  /** Everything held on a tile, in order of time. */
  holds(tile: number): readonly Hold[] {
    return this.tiles.get(tile) ?? NONE;
  }

  /** How many holds there are. */
  get size(): number {
    let n = 0;
    for (const list of this.tiles.values()) n += list.length;
    return n;
  }

  /** Holds a tile. Throws when the span is invalid or somebody already has it in that time. */
  hold(tile: number, from: number, to: number, owner: string): void {
    if (!Number.isFinite(from) || !Number.isFinite(to) || !(from < to)) {
      throw new RangeError(`invalid hold span [${from}, ${to}) on tile ${tile}`);
    }
    const list = this.tiles.get(tile) ?? [];
    let i = list.length;
    while (i > 0 && list[i - 1].from >= to) i--;
    if (i > 0 && list[i - 1].to > from) throw new Error(`tile ${tile} is already held by ${list[i - 1].owner} from ${list[i - 1].from} to ${list[i - 1].to}`);
    list.splice(i, 0, { from, to, owner });
    this.tiles.set(tile, list);
  }

  /** The first time from `at` on when nobody holds the tile for `ms`. */
  firstFree(tile: number, at: number, ms: number): number {
    if (!Number.isFinite(at) || !Number.isFinite(ms) || ms < 0) return Infinity;
    let time = at;
    for (const h of this.holds(tile)) {
      if (h.from >= time + ms) break;
      time = Math.max(time, h.to);
    }
    return time;
  }

  /** Gives back everything `owner` holds after `time`. */
  release(owner: string, time = -Infinity): void {
    if (Number.isNaN(time)) return;
    this.replace((h) => (h.owner !== owner || h.to <= time ? h : h.from < time ? { ...h, to: time } : null));
  }

  /** Forgets what is over. */
  prune(now: number): void {
    if (Number.isNaN(now)) return;
    this.replace((h) => (h.to > now ? h : null));
  }

  clear(): void {
    this.tiles.clear();
  }

  private replace(change: (h: Hold) => Hold | null): void {
    for (const [tile, list] of this.tiles) {
      const kept = list.map(change).filter((h): h is Hold => h !== null);
      if (kept.length) this.tiles.set(tile, kept);
      else this.tiles.delete(tile);
    }
  }
}
