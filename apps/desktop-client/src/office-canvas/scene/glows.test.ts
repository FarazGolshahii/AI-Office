// @vitest-environment node
// Soft pictures without a blur filter (plan P3.3, P3.4): the same blur as the artboard's SVG filter.

import { describe, expect, it } from 'vitest';
import { rectOutline, type Pt } from '../projection';
import { blur, ellipse, gradient, softSprite, type SoftShape } from './glows';

/** Share of a normal distribution below `z` (Abramowitz and Stegun 26.2.17). */
function below(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const tail = (Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI)) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z > 0 ? 1 - tail : tail;
}

/**
 * Calls back with the middle of every point of a soft shape and how strongly it is covered, 0 … 1.
 */
function each({ bounds, width, height, cover }: SoftShape, fn: (x: number, y: number, v: number) => void): void {
  for (let row = 0; row < height; row++) {
    for (let i = 0; i < width; i++) fn(bounds.x + ((i + 0.5) / width) * bounds.w, bounds.y + ((row + 0.5) / height) * bounds.h, cover[row * width + i] / 255);
  }
}

describe('blur', () => {
  it('is a Gaussian blur: within 1.5 % of the exact one, everywhere', () => {
    const [x0, y0, x1, y1] = [10, 20, 130, 64];
    const rectangle: Pt[] = [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ];
    for (const sigma of [9, 16]) {
      let worst = 0;
      each(blur(rectangle, sigma), (x, y, v) => {
        const exact = (below((x1 - x) / sigma) - below((x0 - x) / sigma)) * (below((y1 - y) / sigma) - below((y0 - y) / sigma));
        worst = Math.max(worst, Math.abs(v - exact));
      });
      expect(worst).toBeLessThan(0.015);
    }
  });

  it('is as exact along slanting edges, and even inside them: the slab under an office of three wings', () => {
    const sigma = 16;
    const slab = rectOutline(0.3, 0.8, 54.2, 12.8, -34);
    const centre = [0, 1].map((axis) => slab.reduce((sum, p) => sum + p[axis], 0) / slab.length);
    // How far inside each edge a point lies, in standard deviations.
    const inside = (x: number, y: number) =>
      slab.map((a, i) => {
        const b = slab[(i + 1) % slab.length];
        const from = (px: number, py: number) => ((b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0])) / Math.hypot(b[0] - a[0], b[1] - a[1]);
        return (from(x, y) * Math.sign(from(centre[0], centre[1]))) / sigma;
      });
    let worst = 0;
    let compared = 0;
    each(blur(slab, sigma), (x, y, v) => {
      const [nearest, next] = inside(x, y).sort((a, b) => a - b);
      // Near a corner two edges count, and there is no short formula for that.
      if (nearest > -4 && next < 4) return;
      worst = Math.max(worst, Math.abs(v - below(nearest)));
      compared++;
    });
    expect(worst).toBeLessThan(0.015);
    expect(compared).toBeGreaterThan(40_000);
  });

  it('leaves nothing of a row in the one below, wherever its right end lies', () => {
    for (let right = 100; right < 104.5; right += 0.25) {
      // It ends in all rows at the same place, but begins in few of them at the left.
      const triangle: Pt[] = [
        [0, 60],
        [right, 0],
        [right, 120],
      ];
      const { cover, width } = blur(triangle, 9);
      expect(Math.max(...cover.filter((_, i) => i % width === 0 || i % width === width - 1))).toBeLessThanOrEqual(1);
    }
  });

  it('keeps all of the light, spreads it evenly and fades out before the edge', () => {
    // The glow of a screen on a desk.
    const glow = blur(ellipse([100, 50], [50, 20]), 9);
    const point = (glow.bounds.w / glow.width) * (glow.bounds.h / glow.height);
    let [light, left, up, edge] = [0, 0, 0, 0];
    each(glow, (x, y, v) => {
      light += v * point;
      left += v * (x - 100);
      up += v * (y - 50);
      const [near, far] = [Math.min(x - glow.bounds.x, y - glow.bounds.y), Math.min(glow.bounds.x + glow.bounds.w - x, glow.bounds.y + glow.bounds.h - y)];
      if (Math.min(near, far) < 5) edge = Math.max(edge, v);
    });
    expect(light / (Math.PI * 50 * 20)).toBeCloseTo(1, 1.5);
    expect(Math.abs(left)).toBeLessThan(10);
    expect(Math.abs(up)).toBeLessThan(10);
    expect(edge).toBeLessThan(0.02);
  });
});

describe('softSprite', () => {
  it('shows the shape in its place and colour, and takes its texture along when it goes', () => {
    const shape = blur(ellipse([30, 40], [22, 14]), 9);
    const sprite = softSprite(shape, 'rgba(255, 128, 0, 0.5)', 0.4);
    expect([sprite.x, sprite.y, sprite.width, sprite.height]).toEqual([shape.bounds.x, shape.bounds.y, expect.closeTo(shape.bounds.w, 6), expect.closeTo(shape.bounds.h, 6)]);
    expect([sprite.tint, sprite.alpha]).toEqual([0xff8000, expect.closeTo(0.2, 6)]);

    const { source } = sprite.texture;
    // White with its transparency worked in, as PixiJS blends it.
    const middle = 4 * (Math.floor(shape.height / 2) * shape.width + Math.floor(shape.width / 2));
    const rgba = source.resource as Uint8Array;
    expect(rgba[middle + 3]).toBeGreaterThan(100);
    expect([rgba[middle], rgba[middle + 1], rgba[middle + 2]]).toEqual(Array(3).fill(rgba[middle + 3]));
    sprite.destroy();
    expect(source.destroyed).toBe(true);
  });
});

describe('gradient', () => {
  it('runs evenly from the upper colour to the lower one, and never back at its ends', () => {
    const texture = gradient('#000000', '#FF8000');
    const rgba = texture.source.resource as Uint8Array;
    const rows = Array.from({ length: texture.height }, (_, i) => [...rgba.slice(i * 4, i * 4 + 4)]);
    // The first and the last row are half a row away from the ends.
    expect(rows[0]).toEqual([1, 1, 0, 255]);
    expect(rows[rows.length - 1]).toEqual([254, 128, 0, 255]);
    rows.slice(1).forEach((row, i) => {
      expect(row[0] - rows[i][0]).toBeGreaterThanOrEqual(1);
      expect(row[0] - rows[i][0]).toBeLessThanOrEqual(3);
    });
    expect(texture.source.addressMode).toBe('mirror-repeat');
  });
});
