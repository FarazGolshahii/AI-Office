// Soft pictures made on the CPU (plan P3.4 "pre-baked radial textures, never per-frame blur
// filters"): the shadow under the slab and the glow of screens and lamp. A PixiJS blur filter, even
// used once, would bring graphics programs of its own, and compiling them blocks the page.

import { BufferImageSource, Sprite, Texture } from 'pixi.js';
import { parseColor } from '../palette';
import { reach, type Bounds, type Outline, type Pt } from '../projection';

/** How strongly a blurred outline covers each point of `bounds`, row by row, 0–255. */
export interface SoftShape {
  bounds: Bounds;
  width: number;
  height: number;
  cover: Uint8Array;
}

/** Points per standard deviation. The curve between two of them is off by less than 1 %. */
const DENSITY = 2;
/** A blur is cut off this many standard deviations away: 0.3 % is left there. */
const REACH = 3;
/** Each row is measured at this many heights. */
const ROWS = 4;
/** So many points to either side get a part of each point, and these are the parts. */
const WIDE = REACH * DENSITY;
const BELL = Array.from({ length: 2 * WIDE + 1 }, (_, i) => Math.exp(-((i - WIDE) ** 2) / (2 * DENSITY ** 2)));
const WEIGHTS = BELL.map((v) => v / BELL.reduce((a, b) => a + b));

/** Blurs along the rows of a grid (`stride` 1) or along its columns. What is zero costs nothing. */
function spread(source: Float64Array, stride: number): Float64Array {
  const target = new Float64Array(source.length);
  for (let i = 0; i < source.length; i++) {
    if (source[i] === 0) continue;
    for (let k = -WIDE; k <= WIDE; k++) target[i + k * stride] += source[i] * WEIGHTS[k + WIDE];
  }
  return target;
}

/**
 * A convex outline after a Gaussian blur: SVG's `feGaussianBlur` with `stdDeviation` = `sigma`.
 *
 * In a row of a convex outline every point is covered like the one to its left, but for the two ends.
 * So we blur the differences and add them up afterwards: the work grows with the length of the
 * outline, not with what it encloses. To blur every point took 40 ms for the slab of three wings when
 * the browser had not compiled the loops yet, and 9 ms when it had.
 */
export function blur(outline: Outline, sigma: number): SoftShape {
  const step = sigma / DENSITY;
  const xs = outline.map((p) => p[0]);
  const ys = outline.map((p) => p[1]);
  const x = Math.min(...xs) - REACH * sigma;
  const y = Math.min(...ys) - REACH * sigma;
  const width = Math.ceil((Math.max(...xs) + REACH * sigma - x) / step);
  const height = Math.ceil((Math.max(...ys) + REACH * sigma - y) / step);

  // With one more column: the blur of the right end reaches one point further than the picture.
  const columns = width + 1;
  const gains = new Float64Array(columns * height);
  // An end lies somewhere between two points, and both get their part of it.
  const gain = (row: number, along: number, share: number) => {
    const i = Math.floor(along);
    gains[row * columns + i] += (i + 1 - along) * share;
    gains[row * columns + i + 1] += (along - i) * share;
  };
  for (let i = 0; i < height * ROWS; i++) {
    const at = y + ((i + 0.5) / ROWS) * step;
    const [from, to] = reach(outline, 1, at, at);
    if (from > to) continue;
    const row = Math.floor(i / ROWS);
    gain(row, (from - x) / step, 1 / ROWS);
    gain(row, (to - x) / step, -1 / ROWS);
  }

  const soft = spread(spread(gains, 1), columns);
  const cover = new Uint8Array(width * height);
  for (let row = 0; row < height; row++) {
    let v = 0;
    for (let i = 0; i < width; i++) {
      v += soft[row * columns + i];
      cover[row * width + i] = Math.round(v * 255);
    }
  }
  return { bounds: { x, y, w: width * step, h: height * step }, width, height, cover };
}

/** An ellipse as an outline. */
export function ellipse([x, y]: Pt, [rx, ry]: Pt): Pt[] {
  return Array.from({ length: 48 }, (_, i) => [x + rx * Math.cos((i * Math.PI) / 24), y + ry * Math.sin((i * Math.PI) / 24)]);
}

/** A soft shape in a colour, in its place. The texture goes when the sprite is destroyed. */
export function softSprite(shape: SoftShape, css: string, opacity = 1): Sprite {
  // White, with how much of it there is worked in: the same number in all four bytes of a point.
  const rgba = new Uint32Array(shape.cover.length);
  for (let i = 0; i < rgba.length; i++) rgba[i] = shape.cover[i] * 0x01010101;
  const source = new BufferImageSource({ resource: new Uint8Array(rgba.buffer), width: shape.width, height: shape.height, format: 'rgba8unorm', alphaMode: 'premultiplied-alpha' });
  const texture = new Texture({ source });
  const sprite = new Sprite(texture);
  sprite.once('destroyed', () => texture.destroy(true));
  const { x, y, w, h } = shape.bounds;
  sprite.position.set(x, y);
  sprite.setSize(w, h);
  const { hex, alpha } = parseColor(css);
  sprite.tint = hex;
  sprite.alpha = alpha * opacity;
  return sprite;
}

/** A vertical run from one opaque colour to another, for `fill` with `textureSpace: 'local'`. */
export function gradient(top: string, bottom: string): Texture {
  const steps = 128;
  const [a, b] = [parseColor(top).hex, parseColor(bottom).hex];
  const rgba = new Uint8Array(steps * 4).fill(255);
  for (let i = 0; i < steps; i++) {
    for (let c = 0; c < 3; c++) {
      const shift = 16 - 8 * c;
      rgba[i * 4 + c] = Math.round(((a >> shift) & 255) + ((((b >> shift) & 255) - ((a >> shift) & 255)) * (i + 0.5)) / steps);
    }
  }
  // Mirrored at its ends. PixiJS turns the default, "clamp", into "repeat" for fills, and then the
  // top edge of the sky picks up the colour of the bottom.
  return new Texture({ source: new BufferImageSource({ resource: rgba, width: 1, height: steps, format: 'rgba8unorm', addressMode: 'mirror-repeat' }) });
}
