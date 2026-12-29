// @vitest-environment node
// The 60 FPS cap of plan P3.1 on every kind of screen.

import { describe, expect, it } from 'vitest';
import { FrameGate } from './frameGate';
import { random } from './testing';

/**
 * Offers a minute of frames of a screen; gives the share that was drawn and the longest gap in ms.
 */
function minute(hz: number, jitter = 0): { fps: number; dropped: number; longest: number } {
  const gate = new FrameGate();
  const rnd = random(hz);
  const count = Math.round(hz * 60);
  let drawn = 0;
  let last = 0;
  let longest = 0;
  for (let i = 0; i < count; i++) {
    const now = 5000 + (i * 1000) / hz + (rnd() - 0.5) * 2 * jitter;
    if (!gate.open(now)) continue;
    gate.pass(now);
    if (drawn) longest = Math.max(longest, now - last);
    last = now;
    drawn++;
  }
  return { fps: drawn / 60, dropped: count - drawn, longest };
}

describe('FrameGate', () => {
  it.each([24, 30, 50, 59.94, 60, 60.05, 61])('draws every frame of a %d Hz screen', (hz) => {
    expect(minute(hz).dropped).toBe(0);
    expect(minute(hz, 0.9).dropped).toBe(0);
  });

  it.each([72, 75, 90, 100, 120, 144, 165, 240])('keeps a %d Hz screen at about 60 frames a second, evenly', (hz) => {
    const { fps, longest } = minute(hz);
    expect(fps).toBeGreaterThan(59.5);
    expect(fps).toBeLessThan(62.5);
    // Never more than one screen refresh late.
    expect(longest).toBeLessThan(1000 / 60 + 1000 / hz + 1e-6);
  });

  /** Whether each of these frames is drawn. */
  const drawn = (gate: FrameGate, ...frames: number[]) =>
    frames.map((now) => {
      const open = gate.open(now);
      if (open) gate.pass(now);
      return open;
    });

  it('draws at once after a rest, and starts its beat there', () => {
    const gate = new FrameGate();
    expect(drawn(gate, 0, 8.3, 16.7)).toEqual([true, false, true]);
    expect(drawn(gate, 10_000, 10_008.3, 10_016.7)).toEqual([true, false, true]);
  });

  it('keeps open while nothing is drawn, and then to the beat it had', () => {
    const gate = new FrameGate();
    gate.pass(0);
    // Its time has come, but the frame is left to others. The next one is there after 4 ms.
    expect([gate.open(16.7), gate.open(16.7)]).toEqual([true, true]);
    expect(drawn(gate, 20.7, 24.7, 33.3)).toEqual([true, false, true]);
  });
});
