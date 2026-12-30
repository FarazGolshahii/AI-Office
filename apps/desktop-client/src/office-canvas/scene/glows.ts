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

/** A convex outline after a Gaussian blur: SVG's `feGaussianBlur` with `stdDeviation` = `sigma`. */
export function blur(outline: Outline, sigma: number): SoftShape {
  const step = sigma / DENSITY;
  const xs = outline.map((p) => p[0]);
  const ys = outline.map((p) => p[1]);
  const x = Math.min(...xs) - REACH * sigma;
  const y = Math.min(...ys) - REACH * sigma;
  const width = Math.ceil((Math.max(...xs) + REACH * sigma - x) / step);
  const height = Math.ceil((Math.max(...ys) + REACH * sigma - y) / step);

  const sharp = new Float32Array(width * height);
  for (let row = 0; row < height * ROWS; row++) {
    const at = y + ((row + 0.5) / ROWS) * step;
    const [from, to] = reach(outline, 1, at, at);
    const first = Math.floor(row / ROWS) * width;
    for (let i = Math.max(0, Math.floor((from - x) / step)); i < Math.min(width, (to - x) / step); i++) {
      sharp[first + i] += Math.max(0, Math.min(to, x + (i + 1) * step) - Math.max(from, x + i * step)) / step / ROWS;
    }
  }

  const wide = REACH * DENSITY;
  const weights = Array.from({ length: 2 * wide + 1 }, (_, i) => Math.exp(-((i - wide) ** 2) / (2 * DENSITY ** 2)));
  const sum = weights.reduce((a, b) => a + b);
  const across = new Float32Array(sharp.length);
  const cover = new Uint8Array(sharp.length);
  for (const [source, target, stride, scale] of [
    [sharp, across, 1, 1 / sum],
    [across, cover, width, 255 / sum],
  ] as const) {
    for (let i = 0; i < source.length; i++) {
      // Which row, or which column, this point lies in, and how far along.
      const along = stride === 1 ? i % width : Math.floor(i / width);
      const length = stride === 1 ? width : height;
      let v = 0;
      for (let k = Math.max(-wide, -along); k <= Math.min(wide, length - 1 - along); k++) v += source[i + k * stride] * weights[k + wide];
      target[i] = target === cover ? Math.round(v * scale) : v * scale;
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
  const rgba = new Uint8Array(shape.cover.length * 4);
  shape.cover.forEach((v, i) => rgba.fill(v, i * 4, i * 4 + 4));
  const source = new BufferImageSource({ resource: rgba, width: shape.width, height: shape.height, format: 'rgba8unorm', alphaMode: 'premultiplied-alpha' });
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
