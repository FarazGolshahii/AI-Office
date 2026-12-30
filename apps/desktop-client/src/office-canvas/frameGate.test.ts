// @vitest-environment node
// The 60 FPS cap of plan P3.1 on every kind of screen.

import { describe, expect, it } from 'vitest';
import { FrameGate } from './frameGate';
import { random } from './testing';

/** Offers a minute of frames of a screen; gives the share that was drawn and the longest gap in ms. */
function minute(hz: number, jitter = 0): { fps: number; dropped: number; longest: number } {
  const gate = new FrameGate();
  const rnd = random(hz);
  const count = Math.round(hz * 60);
  let drawn = 0;
  let last = 0;
  let longest = 0;
  for (let i = 0; i < count; i++) {
    const now = 5000 + (i * 1000) / hz + (rnd() - 0.5) * 2 * jitter;
    if (!gate.pass(now)) continue;
    if (drawn) longest = Math.max(longest, now - last);
    last = now;
    drawn++;
  }
  return { fps: drawn / 60, dropped: count - drawn, longest };
}

describe('FrameGate', () => {
  it.each([24, 30, 50, 59.94, 60])('draws every frame of a %d Hz screen', (hz) => {
    expect(minute(hz).dropped).toBe(0);
    expect(minute(hz, 0.9).dropped).toBe(0);
  });

  it('draws every frame of a 60 Hz screen with realistic [15.8, 17.5] ms vsync jitter', () => {
    const gate = new FrameGate();
    const rnd = random(42);
    let drawn = 0;
    for (let i = 0; i < 1000; i++) {
      // Real vsync timestamps jitter around each 16.6667 ms tick (mean 60.00 Hz, bounded spread).
      const t = 5000 + (i * 1000) / 60 + (rnd() - 0.5) * 1.7;
      if (gate.pass(t)) drawn++;
    }
    expect(drawn).toBe(1000);
  });

  it.each([60.05, 61, 65, 68, 72, 75, 90, 100, 120, 144, 165, 240])('keeps a %d Hz screen at <= 60.00 frames a second, evenly', (hz) => {
    const { fps, longest } = minute(hz);
    expect(fps).toBeGreaterThan(59.5);
    expect(fps).toBeLessThanOrEqual(60.02);
    // Never more than one screen refresh late.
    expect(longest).toBeLessThan(1000 / 60 + 1000 / hz + 1e-6);
  });

  it('draws at once after a rest or sleep jump, and starts its beat there', () => {
    const gate = new FrameGate();
    expect([gate.pass(0), gate.pass(8.3), gate.pass(16.7)]).toEqual([true, false, true]);
    expect([gate.pass(60_000), gate.pass(60_008.3), gate.pass(60_016.7)]).toEqual([true, false, true]);
  });

  it('handles hostile clocks without locking or poisoning the gate', () => {
    const gNaN = new FrameGate();
    expect([gNaN.pass(1000), gNaN.pass(Number.NaN), gNaN.pass(1001), gNaN.pass(1017)]).toEqual([true, false, false, true]);

    const gPosInf = new FrameGate();
    expect([gPosInf.pass(1000), gPosInf.pass(Number.POSITIVE_INFINITY), gPosInf.pass(1017)]).toEqual([true, false, true]);

    const gNegInf = new FrameGate();
    expect([gNegInf.pass(1000), gNegInf.pass(Number.NEGATIVE_INFINITY), gNegInf.pass(1017)]).toEqual([true, false, true]);

    const gNeg = new FrameGate();
    expect([gNeg.pass(-100), gNeg.pass(-92), gNeg.pass(-83.3)]).toEqual([true, false, true]);

    const gBack = new FrameGate();
    expect([gBack.pass(10_000), gBack.pass(100), gBack.pass(108), gBack.pass(117)]).toEqual([true, true, false, true]);

    const gSame = new FrameGate();
    expect([gSame.pass(1000), gSame.pass(1000), gSame.pass(1000)]).toEqual([true, false, false]);
  });

  it('does not drift after an 8-hour session', () => {
    const gate = new FrameGate();
    const dt = 1000 / 144;
    const base = 28_800_000;
    let drawn = 0;
    for (let i = 0; i < 1440; i++) {
      if (gate.pass(base + i * dt)) drawn++;
    }
    const fps = drawn / ((1440 * dt) / 1000);
    expect(fps).toBeGreaterThan(59.5);
    expect(fps).toBeLessThanOrEqual(60.02);
  });
});
