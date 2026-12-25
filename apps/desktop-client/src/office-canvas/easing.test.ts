// @vitest-environment node
// Motion the canvas draws itself must feel like the CSS motion around it (plan §1.2).

import { describe, expect, it } from 'vitest';
import { bezierTime, cubicBezier, EASE_EXIT, EASE_STANDARD, EASE_ZOOM, STANDARD_TIME } from './easing';
import { repoFile } from './testing';

/** The first four numbers of the `cubic-bezier()` that follows `before` in a file. */
function curve(path: string, before: string): (t: number) => number {
  const args = new RegExp(`${before}[^;]*?cubic-bezier\\(([^)]*)\\)`).exec(repoFile(path))?.[1];
  if (!args) throw new Error(`${path} has no curve after ${before}`);
  const [x1, y1, x2, y2] = args.split(',').map(Number);
  return cubicBezier(x1, y1, x2, y2);
}

describe('cubicBezier', () => {
  it('matches the browser’s own curves', () => {
    // `ease`, sampled from the CSS specification's cubic-bezier(0.25, 0.1, 0.25, 1).
    const ease = cubicBezier(0.25, 0.1, 0.25, 1);
    expect(ease(0.25)).toBeCloseTo(0.4085, 4);
    expect(ease(0.5)).toBeCloseTo(0.8024, 4);
    expect(ease(0.75)).toBeCloseTo(0.9605, 4);
    const linear = cubicBezier(0, 0, 1, 1);
    for (let t = 0; t <= 1; t += 0.05) expect(linear(t)).toBeCloseTo(t, 8);
  });

  it('starts at 0, ends at 1, never turns back and holds outside that time', () => {
    for (const ease of [EASE_STANDARD, EASE_EXIT, EASE_ZOOM]) {
      expect([ease(0), ease(1), ease(-1), ease(7)]).toEqual([0, 1, 0, 1]);
      let last = 0;
      for (let t = 0; t <= 1; t += 0.001) {
        const v = ease(t);
        expect(v).toBeGreaterThanOrEqual(last);
        last = v;
      }
    }
  });

  it('can be asked the other way round: when is it so far on its way?', () => {
    const inOut = [0.42, 0, 0.58, 1] as const;
    for (const [ease, timeOf] of [
      [EASE_STANDARD, STANDARD_TIME],
      [cubicBezier(...inOut), bezierTime(...inOut)],
    ]) {
      for (let way = 0; way <= 1; way += 0.01) expect(ease(timeOf(way))).toBeCloseTo(way, 6);
      expect([timeOf(0), timeOf(1)]).toEqual([0, 1]);
    }
  });

  it('uses the curves of the motion tokens and of Main’s zoom', () => {
    const tokens = 'apps/desktop-client/src/design/tokens.css';
    const standard = curve(tokens, '--ease-standard:');
    const exit = curve(tokens, '--ease-exit:');
    const zoom = curve('design/Main.dc.html', 'transition: ?transform 240ms');
    for (let t = 0; t <= 1; t += 0.1) {
      expect(EASE_STANDARD(t)).toBe(standard(t));
      expect(EASE_EXIT(t)).toBe(exit(t));
      expect(EASE_ZOOM(t)).toBe(zoom(t));
    }
  });
});
