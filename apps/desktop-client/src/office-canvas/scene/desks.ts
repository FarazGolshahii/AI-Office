// Desks and chairs (plan P3.4), drawn with Office-Iso's numbers. Each state of a desk is a picture:
// an idle one has a mug, a paused one is dim and dark, an open one is no more than a dashed outline.
// `x` and `y` are a desk's far corner, `sx` and `sy` the middle of the seat.

import { Container, type Graphics, type Sprite } from 'pixi.js';
import { VISIBLE_STATES, type VisibleState } from '../../design/status';
import { PAPERS_MAX, type DeskModel } from '../floorModel';
import { DESK_TOP, MONITOR_TOP } from '../hitTest';
import { getFloorPalette, getStateColors, STATE_COLORS, type FloorMode, type FloorPalette } from '../palette';
import { depthKey, ORIGIN, project, rectOutline, type Pt } from '../projection';
import type { Picture } from './bake';
import type { Standing } from './depthLayer';
import { blur, ellipse, softSprite, type SoftShape } from './glows';
import { dashes, fill, isoBox, isoDisc, lines, oval, part, pill, wallAlongX } from './isoBox';
import type { Prints } from './prints';

type Palette = Readonly<FloorPalette>;

/** From a desk to the middle of its chair. */
export const SEAT = { x: 1, y: 1.55 };
/** A paused desk is this much of itself. */
const DIM = 0.72;
/** How far a glow spreads: the standard deviation of its blur. */
const GLOW = 9;
const BEACON = STATE_COLORS.error.scr;
const COFFEE = '#6B4A32';

let deskGlowShape: SoftShape | null = null;
let beaconGlowShape: SoftShape | null = null;

function shifted(shape: SoftShape, [dx, dy]: Pt): SoftShape {
  return { ...shape, bounds: { ...shape.bounds, x: shape.bounds.x + dx, y: shape.bounds.y + dy } };
}

function clampPapers(value: number): number {
  if (value === Infinity) return PAPERS_MAX;
  if (!Number.isFinite(value)) return 0;
  return Math.min(PAPERS_MAX, Math.max(0, Math.floor(value)));
}

/** Legs and top. */
export function deskTable(g: Graphics, x: number, y: number, C: Palette, on = true): void {
  const opacity = on ? 1 : DIM;
  isoBox(g, { x, y, w: 0.08, d: 1, h: 30 }, C.deskL, C.deskL, C.deskR, opacity);
  isoBox(g, { x: x + 1.92, y, w: 0.08, d: 1, h: 30 }, C.deskL, C.deskL, C.deskR, opacity);
  isoBox(g, { x, y, w: 2, d: 1, h: 4, z: 30 }, C.deskTop, C.deskL, C.deskR, opacity);
}

/** Monitor and keyboard. There are four lines of code on the screen while it is on. */
export function deskGear(g: Graphics, x: number, y: number, C: Palette, screen: string, on = true): void {
  const opacity = on ? 1 : DIM;
  const front = y + 0.274;
  isoBox(g, { x: x + 0.94, y: y + 0.24, w: 0.12, d: 0.08, h: 7, z: DESK_TOP }, C.monS, C.monS, C.mon, opacity);
  isoBox(g, { x: x + 0.5, y: y + 0.2, w: 1, d: 0.07, h: 34, z: 41 }, C.monS, C.mon, C.monS, opacity);
  fill(g, [wallAlongX(x + 0.55, front, 0.9, 44, 72)], screen, opacity);
  if (on) fill(g, [0.62, 0.42, 0.7, 0.5].map((length, i) => wallAlongX(x + 0.62, front, length, 65 - i * 6, 67.2 - i * 6)), 'rgba(0,0,0,0.3)');
  isoBox(g, { x: x + 0.6, y: y + 0.52, w: 0.8, d: 0.2, h: 1.6, z: DESK_TOP }, C.keyT, C.keyS, C.keyS, opacity);
}

/** The light a screen throws on the desk. */
export function deskGlow(x: number, y: number, css: string, C: Palette): Sprite {
  deskGlowShape ??= blur(ellipse([0, 0], [50, 20]), GLOW);
  return softSprite(shifted(deskGlowShape, project(x + 1, y + 0.62, DESK_TOP)), css, C.glow);
}

function deskMug(g: Graphics, x: number, y: number, C: Palette): void {
  const [px, py] = project(x + 0.28, y + 0.62, DESK_TOP);
  pill(g, px - 4, py - 9, 8, 9, 2, C.mug);
  oval(g, [px, py - 9], [4, 1.8], COFFEE);
}

/** The dashed outline of a desk nobody works at. */
function deskOpen(g: Graphics, x: number, y: number, C: Palette): void {
  const closed = (z: number): Pt[] => {
    const outline = rectOutline(x, y, 2, 1, z);
    return [...outline, outline[0]];
  };
  const legs = [project(x, y + 1), project(x + 2, y + 1), project(x + 2, y)].map(([px, py]): Pt[] => [[px, py], [px, py - DESK_TOP]]);
  lines(g, dashes(closed(0), 3, 5), C.dash, 1, 0.7);
  lines(g, legs.flatMap((leg) => dashes(leg, 5, 5)), C.dash, 1.5);
  fill(g, [rectOutline(x, y, 2, 1, DESK_TOP)], C.ghost);
  lines(g, dashes(closed(DESK_TOP), 5, 5), C.dash, 1.5);
}

/** Shade, pole and seat: whatever of a chair is behind the person in it. */
export function chairSeat(g: Graphics, sx: number, sy: number, C: Palette): void {
  const [ax, ay] = project(sx, sy);
  isoDisc(g, sx, sy, 0.3, C.shade);
  pill(g, ax - 1.5, ay - 19, 3, 19, 1, C.chair);
  isoBox(g, { x: sx - 0.28, y: sy - 0.28, w: 0.56, d: 0.56, h: 5, z: 18 }, C.chairT, C.chair, C.chairR);
}

/** The back, in front of the person. */
export function chairBack(g: Graphics, sx: number, sy: number, C: Palette): void {
  isoBox(g, { x: sx - 0.27, y: sy + 0.2, w: 0.54, d: 0.07, h: 26, z: 24 }, C.chairT, C.chairB, C.chairR);
}

/** The pictures of workplaces, drawn with their far corner, or the middle of the seat, at world (0, 0). */
export function deskPictures(mode: FloorMode): Picture[] {
  const C = getFloorPalette(mode);
  const screens = getStateColors(mode);
  const [x, y] = ORIGIN;

  const desk = (state: VisibleState): Picture => {
    const screen = screens[state].scr;
    const on = state !== 'paused';
    const table = part((g) => deskTable(g, x, y, C, on));
    const gear = part((g) => {
      deskGear(g, x, y, C, screen, on);
      if (state === 'idle') deskMug(g, x, y, C);
    });
    return { id: `desk-${state}`, parts: on ? [table, () => deskGlow(x, y, screen, C), gear] : [table, gear] };
  };

  const papers = Array.from({ length: PAPERS_MAX }, (_, i): Picture => {
    const pile = part((g) => {
      for (let n = 0; n <= i; n++) isoBox(g, { x: x + 1.56, y: y + 0.46, w: 0.3, d: 0.26, h: 2.6, z: DESK_TOP + n * 2.8 }, C.paper, C.paperS, C.paperS);
    });
    return { id: `papers-${i + 1}`, parts: [pile] };
  });

  const [bx, by] = project(x + 1, y + 0.235, MONITOR_TOP);
  return [
    ...VISIBLE_STATES.map(desk),
    { id: 'desk-open', parts: [part((g) => deskOpen(g, x, y, C))] },
    ...papers,
    {
      id: 'beacon-glow',
      parts: [
        () => {
          beaconGlowShape ??= blur(ellipse([0, 0], [22, 14]), GLOW);
          return softSprite(shifted(beaconGlowShape, [bx, by - 3]), BEACON, 0.5);
        },
      ],
    },
    { id: 'beacon', parts: [part((g) => oval(g, [bx, by - 3], [5.5, 4.5], BEACON))] },
    { id: 'beacon-shine', parts: [part((g) => oval(g, [bx - 1.5, by - 5], [1.6, 1.1], '#FFFFFF', 0.85))] },
    { id: 'chair-seat', parts: [part((g) => chairSeat(g, x, y, C))] },
    { id: 'chair-back', parts: [part((g) => chairBack(g, x, y, C))] },
  ];
}

/** A desk and its chair on the floor. */
export class Workplace {
  readonly desk: Standing = { node: new Container(), k: 0 };
  readonly chair: Standing = { node: new Container(), k: 0 };
  /** Whoever works here sits between the seat of the chair and its back. */
  readonly seat = new Container();
  private readonly table: Sprite;
  private readonly papers: Sprite;
  /** Over a desk that needs you. */
  private readonly beacon = new Container();
  /** What blinks of it: everything but its shine. */
  private readonly light = this.beacon.addChild(new Container());

  constructor(private readonly prints: Prints) {
    this.table = prints.sprite('desk-open');
    this.papers = prints.sprite('papers-1');
    this.light.addChild(prints.sprite('beacon-glow'), prints.sprite('beacon'));
    this.beacon.addChild(prints.sprite('beacon-shine'));
    this.desk.node.addChild(this.table, this.papers, this.beacon);
    this.chair.node.addChild(prints.sprite('chair-seat'), this.seat, prints.sprite('chair-back'));
  }

  show({ x, y, seat, state, papers }: DeskModel): void {
    const safeState: VisibleState | null = state === null ? null : state in STATE_COLORS ? state : 'idle';
    const clampedPapers = clampPapers(papers);
    this.desk.node.position.set(...project(x, y));
    this.desk.k = depthKey(x + 1, y + 0.5);
    this.chair.node.position.set(...project(seat.x, seat.y));
    this.chair.k = depthKey(seat.x, seat.y);
    this.prints.show(this.table, `desk-${safeState ?? 'open'}`);
    if (clampedPapers > 0) this.prints.show(this.papers, `papers-${clampedPapers}`);
    this.papers.visible = clampedPapers > 0;
    this.beacon.visible = safeState === 'error';
    this.chair.node.visible = safeState !== null;
  }

  /** How bright the beacon is right now, 0 … 1. */
  setBeacon(level: number): void {
    this.light.alpha = level;
  }
}
