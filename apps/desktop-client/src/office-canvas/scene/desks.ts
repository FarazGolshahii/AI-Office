// The parts of a desk and its chair (plan P3.4), drawn with Office-Iso's numbers. `x` and `y` are
// the desk's far corner, `sx` and `sy` the middle of the seat.

import type { Graphics } from 'pixi.js';
import { DESK_TOP } from '../hitTest';
import type { FloorPalette } from '../palette';
import { project, type Pt } from '../projection';
import { fill, isoBox, isoDisc, pill, wallAlongX } from './isoBox';

type Palette = Readonly<FloorPalette>;

/** From a desk to the middle of its chair. */
export const SEAT = { x: 1, y: 1.55 };

/** Legs and top. */
export function deskTable(g: Graphics, x: number, y: number, C: Palette): void {
  isoBox(g, { x, y, w: 0.08, d: 1, h: 30 }, C.deskL, C.deskL, C.deskR);
  isoBox(g, { x: x + 1.92, y, w: 0.08, d: 1, h: 30 }, C.deskL, C.deskL, C.deskR);
  isoBox(g, { x, y, w: 2, d: 1, h: 4, z: 30 }, C.deskTop, C.deskL, C.deskR);
}

/** Monitor and keyboard. The screen is dark until `deskScreen` lights it. */
export function deskGear(g: Graphics, x: number, y: number, C: Palette): void {
  isoBox(g, { x: x + 0.94, y: y + 0.24, w: 0.12, d: 0.08, h: 7, z: DESK_TOP }, C.monS, C.monS, C.mon);
  isoBox(g, { x: x + 0.5, y: y + 0.2, w: 1, d: 0.07, h: 34, z: 41 }, C.monS, C.mon, C.monS);
  isoBox(g, { x: x + 0.6, y: y + 0.52, w: 0.8, d: 0.2, h: 1.6, z: DESK_TOP }, C.keyT, C.keyS, C.keyS);
}

/** The lit part of the monitor. */
export function deskScreen(g: Graphics, x: number, y: number, css: string): void {
  fill(g, [wallAlongX(x + 0.55, y + 0.274, 0.9, 44, 72)], css);
}

/** Four lines of code on the screen. */
export function deskLines(g: Graphics, x: number, y: number): void {
  fill(
    g,
    [0.62, 0.42, 0.7, 0.5].map((length, i) => wallAlongX(x + 0.62, y + 0.274, length, 65 - i * 6, 67.2 - i * 6)),
    'rgba(0,0,0,0.3)',
  );
}

/** Where a screen's light falls on the desk: the middle of an ellipse, and its half axes. */
export const deskGlow = (x: number, y: number): [Pt, Pt] => [project(x + 1, y + 0.62, DESK_TOP), [50, 20]];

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
