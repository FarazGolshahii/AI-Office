// @vitest-environment node
// The shared outline of the pulses (plan P3.9). What the rings look like is in `avatars.test.ts`.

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
  });

  // Shapes with more corners get a draw call each: one for everybody who works.
  it('is simple enough for PixiJS to draw its rings along with everything else', () => {
    expect(new PulseOutline([30, 15]).ring().batched).toBe(true);
  });
});
