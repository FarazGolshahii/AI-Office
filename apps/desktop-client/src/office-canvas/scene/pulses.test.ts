// @vitest-environment node
// The shared outline of the pulses (plan P3.9). What the rings look like is in `avatars.test.ts`.

import type { MeshGeometry } from 'pixi.js';
import { describe, expect, it, vi } from 'vitest';
import { PulseOutline } from './pulses';

describe('PulseOutline', () => {
  it('is worked out once for all rings, when its width has changed and not again', () => {
    const outline = new PulseOutline([30, 15]);
    const [first, second] = [outline.ring(), outline.ring()];
    expect(first.geometry).toBe(second.geometry);
    // PixiJS sends the ring to the graphics card again when it hears this.
    const heard = vi.fn();
    first.geometry.on('update', heard);
    outline.grow(0);
    expect(heard).not.toHaveBeenCalled();
    outline.grow(4);
    outline.grow(4);
    expect(heard).toHaveBeenCalledOnce();
    outline.grow(0);
    expect(heard).toHaveBeenCalledTimes(2);
    outline.destroy();
  });

  // Shapes with more corners get a draw call each: one for everybody who works.
  it('is simple enough for PixiJS to draw its rings along with everything else', () => {
    const outline = new PulseOutline([30, 15]);
    expect(outline.ring().batched).toBe(true);
    outline.destroy();
  });

  it('clamps non-finite or negative widths to zero and destroys its geometry buffers', () => {
    const outline = new PulseOutline([30, 15]);
    const ring = outline.ring();
    const geom = ring.geometry as MeshGeometry;
    const buffers = [...geom.buffers];
    const heard = vi.fn();
    geom.on('update', heard);
    for (const bad of [NaN, -5, Infinity, -Infinity]) {
      outline.grow(bad);
      expect(Array.from(geom.positions).some(Number.isNaN)).toBe(false);
    }
    expect(heard).not.toHaveBeenCalled();
    outline.destroy();
    expect(() => outline.destroy()).not.toThrow();
    expect(geom.buffers).toBeNull();
    expect(buffers.every((b) => b.destroyed)).toBe(true);
  });
});
