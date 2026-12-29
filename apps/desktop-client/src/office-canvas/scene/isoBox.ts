// Drawing helpers of the scene (plan P3.3): Office-Iso's own `box`, `iso`, `rr` and `seg`, on a
// PixiJS `Graphics`. Places are tiles, heights and radii world px, colours the palette's CSS strings.

import { Graphics } from 'pixi.js';
import { parseColor } from '../palette';
import { project, rectOutline, TH, TW, type Outline, type Pt } from '../projection';

/**
 * An empty drawing. Everything on the floor goes through PixiJS's batch, so the canvas needs a
 * single graphics program: compiling a second one would block the page once more.
 */
export function drawing(): Graphics {
  const g = new Graphics();
  g.context.batchMode = 'batch';
  return g;
}

/** One part of a picture: a drawing of its own, made when the bake asks for it. */
export const part = (draw: (g: Graphics) => void) => (): Graphics => {
  const g = drawing();
  draw(g);
  return g;
};

/** What `fill` and `stroke` take for a colour of the palette. */
function paint(css: string, opacity = 1): { color: number; alpha: number } {
  const { hex, alpha } = parseColor(css);
  return { color: hex, alpha: alpha * opacity };
}

/** Fills outlines of one colour. They must not overlap if the colour is translucent. */
export function fill(g: Graphics, outlines: readonly Outline[], css: string, opacity = 1): void {
  // Without a path of its own a fill takes that of the stroke before it.
  if (!outlines.length) return;
  for (const outline of outlines) g.poly(outline.flat());
  g.fill(paint(css, opacity));
}

/** Draws lines of one colour and width, straight ones or with corners. */
export function lines(g: Graphics, all: readonly (readonly Pt[])[], css: string, width: number, opacity = 1): void {
  if (!all.length) return;
  for (const [from, ...on] of all) {
    g.moveTo(...from);
    for (const to of on) g.lineTo(...to);
  }
  g.stroke({ width, ...paint(css, opacity), cap: 'round', join: 'round' });
}

/** Draws an outline without filling it. */
export function outlined(g: Graphics, outline: Outline, css: string, width: number, opacity = 1): void {
  g.poly(outline.flat()).stroke({ width, ...paint(css, opacity), cap: 'round', join: 'round' });
}

/**
 * Cuts a path into dashes the way SVG's `stroke-dasharray` does: `on` px of line, `off` px of
 * nothing, and so on from its first point, around its corners.
 */
export function dashes(path: readonly Pt[], on: number, off: number): Pt[][] {
  const found: Pt[][] = [];
  let dash: Pt[] | null = [path[0]];
  let left = on;
  for (let i = 1; i < path.length; i++) {
    let [x, y] = path[i - 1];
    const [toX, toY] = path[i];
    let length = Math.hypot(toX - x, toY - y);
    while (length > left) {
      x += ((toX - x) * left) / length;
      y += ((toY - y) * left) / length;
      length -= left;
      if (dash) found.push([...dash, [x, y]]);
      dash = dash ? null : [[x, y]];
      left = dash ? on : off;
    }
    left -= length;
    if (length > 0) dash?.push([toX, toY]);
  }
  if (dash && dash.length > 1) found.push(dash);
  return found;
}

/** Everything an iso box is: where it stands, how high it is, and the height it stands on. */
export interface Box {
  x: number;
  y: number;
  w: number;
  d: number;
  h: number;
  z?: number;
}

/** A box: its left and right faces and its top. */
export function isoBox(g: Graphics, { x, y, w, d, h, z = 0 }: Box, top: string, left: string, right: string, opacity = 1): void {
  fill(g, [wallAlongX(x, y + d, w, z, z + h)], left, opacity);
  fill(g, [wallAlongY(x + w, y, d, z, z + h)], right, opacity);
  fill(g, [rectOutline(x, y, w, d, z + h)], top, opacity);
}

/** An upright rectangle in the direction of the x axis, from height `z0` to `z1`. */
export function wallAlongX(x: number, y: number, w: number, z0: number, z1: number): Pt[] {
  return [project(x, y, z0), project(x + w, y, z0), project(x + w, y, z1), project(x, y, z1)];
}

/** An upright rectangle in the direction of the y axis, from height `z0` to `z1`. */
export function wallAlongY(x: number, y: number, d: number, z0: number, z1: number): Pt[] {
  return [project(x, y, z0), project(x, y + d, z0), project(x, y + d, z1), project(x, y, z1)];
}

/** The half axes of a circle on the floor with a radius of `r` tiles. */
export const disc = (r: number): Pt => [r * TW * 1.414, r * TH * 1.414];

/** A circle on the floor, or on a table at height `z`. */
export function isoDisc(g: Graphics, x: number, y: number, r: number, css: string, z = 0): void {
  oval(g, project(x, y, z), disc(r), css);
}

/** An ellipse that faces the viewer. */
export function oval(g: Graphics, [x, y]: Pt, [rx, ry]: Pt, css: string, opacity = 1): void {
  g.ellipse(x, y, rx, ry).fill(paint(css, opacity));
}

/** Round dots of one colour. Drawn one by one they would take several times as long. */
export function dots(g: Graphics, all: readonly Pt[], r: number, css: string): void {
  if (!all.length) return;
  for (const [x, y] of all) g.ellipse(x, y, r, r);
  g.fill(paint(css));
}

/** An upright rectangle with round corners that faces the viewer. */
export function pill(g: Graphics, x: number, y: number, w: number, h: number, r: number, css: string): void {
  g.roundRect(x, y, w, h, r).fill(paint(css));
}
