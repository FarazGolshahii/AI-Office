// @vitest-environment node
// Motion the canvas draws itself must feel like the CSS motion around it (plan §1.2).

import { describe, expect, it } from 'vitest';
import { cubicBezier, EASE_EXIT, EASE_STANDARD, EASE_ZOOM, MOTION_BASE, MOTION_FAST, MOTION_INSTANT, MOTION_SLOW } from './easing';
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
      expect([ease(0), ease(1), ease(-1), ease(7), ease(NaN)]).toEqual([0, 1, 0, 1, 0]);
      let last = 0;
      for (let t = 0; t <= 1; t += 0.001) {
        const v = ease(t);
        expect(v).toBeGreaterThanOrEqual(last);
        last = v;
      }
    }
  });

  it('exports the motion duration tokens from tokens.css', () => {
    const tokens = repoFile('apps/desktop-client/src/design/tokens.css');
    const ms = (name: string) => {
      const m = new RegExp(`${name}:\\s*(\\d+)ms`).exec(tokens);
      if (!m) throw new Error(`tokens.css has no ${name}`);
      return Number(m[1]);
    };
    expect([MOTION_INSTANT, MOTION_FAST, MOTION_BASE, MOTION_SLOW]).toEqual([
      ms('--motion-instant'),
      ms('--motion-fast'),
      ms('--motion-base'),
      ms('--motion-slow'),
    ]);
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
