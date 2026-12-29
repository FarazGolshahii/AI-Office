// @vitest-environment node
// Who gets the next frame (TC-UI-01). The tests are the browser: they run what was asked for.

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { claimFrame, frameClaimed } from './frames';

const FRAME = 1000 / 60;
let waiting: FrameRequestCallback[] = [];
let now = 0;

/** Runs a frame. Somebody asks at each turn whether it is claimed: before, between and after the others. */
function frame(): boolean[] {
  now += FRAME;
  const answers = [frameClaimed(now)];
  for (const callback of waiting.splice(0)) {
    callback(now);
    answers.push(frameClaimed(now));
  }
  return answers;
}

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => waiting.push(callback));
});
afterEach(() => {
  waiting = [];
  vi.unstubAllGlobals();
});

it('nobody has claimed a frame until somebody does', () => {
  expect(frame()).toEqual([false]);
});

it('a claim is for the next frame, at every moment of it, and for no other', () => {
  claimFrame();
  expect(frame()).toEqual([true, true]);
  expect(frame()).toEqual([false]);
  claimFrame();
  expect(frame()).toEqual([true, true]);
  // The code view needs one frame after the other when a file comes faster than it can be shown.
  claimFrame();
  expect(frame()).toEqual([true, true]);
  expect(frame()).toEqual([false]);
});

it('several claims before a frame are one', () => {
  for (let i = 0; i < 5; i++) claimFrame();
  expect(waiting).toHaveLength(1);
  expect(frame()).toEqual([true, true]);
  expect(frame()).toEqual([false]);
});

it('a claim made while a frame is worked on is for the one after it', () => {
  waiting.push(() => claimFrame());
  frame();
  expect(frame()).toEqual([true, true]);
  expect(frame()).toEqual([false]);
});

it('knows the frame of somebody who adds up the time', () => {
  claimFrame();
  frame();
  // PixiJS gives the time as the last one and what has passed since.
  expect(frameClaimed(now - 0.1 + 0.1 + 1e-9)).toBe(true);
  // On the fastest screens there is a frame every 4 ms.
  expect(frameClaimed(now + 1000 / 240)).toBe(false);
});
