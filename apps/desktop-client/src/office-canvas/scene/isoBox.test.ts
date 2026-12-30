// @vitest-environment node
// The drawing helpers of plan P3.3. That they draw Office-Iso's shapes is in room.test.ts.

import { describe, expect, it } from 'vitest';
import { boxOutline, contains, type Pt } from '../projection';
import { random } from '../testing';
import { drawing, fill, isoBox, lines, outlined, wallAlongX, wallAlongY } from './isoBox';
import { drawnBy } from './testing';

const square = (x: number): Pt[] => [
  [x, 0],
  [x + 4, 0],
  [x + 4, 4],
  [x, 4],
];

describe('the drawing helpers', () => {
  it('keep to one graphics program: everything goes through the batch', () => {
    expect(drawing().context.batchMode).toBe('batch');
  });

  it('fill many outlines of a colour in one go, as opaque as colour and opacity say', () => {
    const g = drawing();
    fill(g, [square(0), square(10)], 'rgba(255,0,0,0.5)', 0.5);
    expect(g.context.instructions).toHaveLength(1);
    expect(drawnBy(g)).toEqual([0, 10].map((x) => ({ kind: 'polygon', at: square(x).flat(), colour: 0xff0000, opacity: 0.25, width: 0 })));
  });

  it('draw lines with round ends and corners, as the artboard’s SVG does', () => {
    const g = drawing();
    lines(g, [[[0, 0], [5, 5]], [[9, 9], [9, 0]]], '#00FF00', 3);
    outlined(g, square(0), '#0000FF', 1.4, 0.5);
    expect(drawnBy(g).map((s) => [s.kind, s.width, s.opacity])).toEqual([
      ['line', 3, 1],
      ['line', 3, 1],
      ['polygon', 1.4, 0.5],
    ]);
    for (const { action, data } of g.context.instructions) expect([action, data.style]).toMatchObject(['stroke', { cap: 'round', join: 'round' }]);
  });

  it('build a box out of the three faces one can see: left, right, and the top over both', () => {
    const g = drawing();
    isoBox(g, { x: 2, y: 3, w: 1.5, d: 0.5, h: 20, z: 4 }, '#111111', '#222222', '#333333');
    const faces = drawnBy(g);
    expect(faces.map((f) => f.colour)).toEqual([0x222222, 0x333333, 0x111111]);
    const outlines = faces.map((f) => [0, 2, 4, 6].map((i): Pt => [f.at[i], f.at[i + 1]]));
    const silhouette = boxOutline(2, 3, 1.5, 0.5, 20, 4);
    const rnd = random(3);
    const wrong: Pt[] = [];
    for (let i = 0; i < 5000; i++) {
      const at: Pt = [420 + rnd() * 120, 220 + rnd() * 80];
      if (contains(silhouette, ...at) !== outlines.some((o) => contains(o, ...at))) wrong.push(at);
    }
    expect(wrong).toEqual([]);
  });

  it('stand walls on the floor along either axis', () => {
    expect(wallAlongX(0, 0, 1, 0, 10)).toEqual([[510, 168], [546, 186], [546, 176], [510, 158]]);
    expect(wallAlongY(0, 0, 1, 0, 10)).toEqual([[510, 168], [474, 186], [474, 176], [510, 158]]);
  });
});
