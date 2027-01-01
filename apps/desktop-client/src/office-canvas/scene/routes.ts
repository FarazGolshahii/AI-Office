// The way of somebody who brings a packet to a colleague (plan P3.7): dots on the floor, 2.5 px wide
// and as far apart as Office-Iso has them, and a chevron where it ends.

import { Container, type Sprite } from 'pixi.js';
import type { FloorPoint } from '../../protocol';
import { getFloorPalette, type FloorMode } from '../palette';
import { project, type Pt } from '../projection';
import type { Trip } from '../pathfinding/astar';
import type { Picture } from './bake';
import { dashes, drawing, lines, oval, part } from './isoBox';
import type { Prints } from './prints';

const DOT = 2.5;
/** SVG's "0.1 9" with round ends: a dot every 9.1 px. */
const [ON, OFF] = [0.1, 9];
const OPACITY = 0.9;
/** The chevron's arms, in tiles: how far they reach back, and to each side. */
const [BACK, SIDE] = [0.3, 0.19];

/** The picture a route is made of. */
export function routePictures(mode: FloorMode): Picture[] {
  const { path } = getFloorPalette(mode);
  return [{ id: 'dot', parts: [part((g) => oval(g, [0, 0], [DOT / 2, DOT / 2], path, OPACITY))] }];
}

/** The two arms and the tip of a chevron that points from one place to another and ends there. */
function chevron(from: FloorPoint, to: FloorPoint): Pt[] | null {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (!Number.isFinite(length) || length < 1e-6) return null;
  const [dx, dy] = [(to.x - from.x) / length, (to.y - from.y) / length];
  const arm = (side: number) => project(to.x - BACK * dx - side * dy, to.y - BACK * dy + side * dx);
  return [arm(SIDE), project(to.x, to.y), arm(-SIDE)];
}

export class Route {
  readonly node = new Container();
  /** Its dots. Those a shorter way leaves over wait for a longer one. */
  private readonly dots: Sprite[] = [];
  private readonly end = this.node.addChild(drawing());
  private trip: Trip | null = null;
  private mode: FloorMode = 'day';

  constructor(private readonly prints: Prints) {
    this.node.visible = false;
  }

  /** Shows the way to the colleague, or nothing. Returns true if anything changed. */
  show(trip: Trip | null, mode: FloorMode): boolean {
    if (trip === this.trip && mode === this.mode) return false;
    this.trip = trip;
    this.mode = mode;
    if (!trip || trip.goal < 1 || trip.stops.length < 2) {
      this.end.clear();
      this.node.visible = false;
      return true;
    }
    const way = trip.stops.slice(0, trip.goal + 1);
    if (way.length < 2) {
      this.end.clear();
      this.node.visible = false;
      return true;
    }
    this.node.visible = true;
    const at = dashes(way.map((s) => project(s.x, s.y)), ON, OFF).map(([start]) => start);
    while (this.dots.length < at.length) this.dots.push(this.node.addChild(this.prints.sprite('dot')));
    this.dots.forEach((dot, i) => {
      dot.visible = i < at.length;
      if (dot.visible) dot.position.set(...at[i]);
    });
    const tip = chevron(way[way.length - 2], way[way.length - 1]);
    this.end.clear();
    if (tip) lines(this.end, [tip], getFloorPalette(mode).path, 2.2, OPACITY);
    return true;
  }
}
