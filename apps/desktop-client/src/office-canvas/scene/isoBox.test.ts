// @vitest-environment node
// The drawing helpers of plan P3.3. That they draw Office-Iso's shapes is in room.test.ts.

import { describe, expect, it } from 'vitest';
import { boxOutline, contains, type Pt } from '../projection';
import { random } from '../testing';
import { dashes, drawing, fill, isoBox, isoDisc, lines, oval, outlined, part, pill, wallAlongX, wallAlongY } from './isoBox';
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

  it('draw nothing where there is nothing to draw, whatever came before', () => {
    const g = drawing();
    outlined(g, square(0), '#0000FF', 2);
    const { length } = g.context.instructions;
    fill(g, [], '#FF0000');
    lines(g, [], '#FF0000', 3);
    expect(g.context.instructions).toHaveLength(length);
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

  it('fade a whole box, an oval and an outline as asked, on top of what their colour lets through', () => {
    const g = drawing();
    isoBox(g, { x: 0, y: 0, w: 1, d: 1, h: 5 }, '#111111', '#222222', 'rgba(9,9,9,0.5)', 0.72);
    oval(g, [0, 0], [3, 2], '#FFFFFF', 0.14);
    expect(drawnBy(g).map((s) => +s.opacity.toFixed(6))).toEqual([0.72, 0.36, 0.72, 0.14]);
  });

  it('make each part of a picture anew: a bake takes it apart', () => {
    const draw = part((g) => pill(g, 1, 2, 3, 4, 1, '#ABCDEF'));
    expect(draw()).not.toBe(draw());
    expect(drawnBy(draw())).toEqual([{ kind: 'pill', at: [1, 2, 3, 4, 1], colour: 0xabcdef, opacity: 1, width: 0 }]);
  });

  it('lay a disc on the floor as an ellipse twice as wide as it is high', () => {
    const g = drawing();
    isoDisc(g, 2, 1, 0.5, '#FFFFFF', 10);
    expect(drawnBy(g)[0].at).toEqual([546, 212, 0.5 * 36 * 1.414, 0.5 * 18 * 1.414]);
  });

  it('stand walls on the floor along either axis', () => {
    expect(wallAlongX(0, 0, 1, 0, 10)).toEqual([[510, 168], [546, 186], [546, 176], [510, 158]]);
    expect(wallAlongY(0, 0, 1, 0, 10)).toEqual([[510, 168], [474, 186], [474, 176], [510, 158]]);
  });
});

describe('dashes', () => {
  it('begin with a dash, end where the line ends, and go around corners', () => {
    expect(dashes([[0, 0], [10, 0]], 3, 2)).toEqual([[[0, 0], [3, 0]], [[5, 0], [8, 0]]]);
    expect(dashes([[0, 0], [11, 0]], 3, 2)).toEqual([[[0, 0], [3, 0]], [[5, 0], [8, 0]], [[10, 0], [11, 0]]]);
    expect(dashes([[0, 0], [6, 0], [6, 6]], 4, 1)).toEqual([[[0, 0], [4, 0]], [[5, 0], [6, 0], [6, 3]], [[6, 4], [6, 6]]]);
    expect(dashes([[0, 0], [2, 0]], 5, 5)).toEqual([[[0, 0], [2, 0]]]);
  });

  // SVG's rule: a point `s` px along the line is painted if `s mod (on + off)` is less than `on`.
  it('cover what `stroke-dasharray` covers on 400 random lines', () => {
    const next = random(12);
    const wrong: string[] = [];
    for (let run = 0; run < 400; run++) {
      const path = Array.from({ length: 2 + Math.floor(next() * 6) }, (): Pt => [next() * 100, next() * 100]);
      const [on, off] = [0.1 + next() * 12, 0.1 + next() * 12];
      const found = dashes(path, on, off);
      const at: number[] = [0];
      path.slice(1).forEach(([x, y], i) => at.push(at[i] + Math.hypot(x - path[i][0], y - path[i][1])));
      const total = at[at.length - 1];
      const lengths = found.map((dash) => dash.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - dash[i][0], y - dash[i][1]), 0));
      const starts = found.map(([[x, y]]) => {
        // Which leg it lies on, and how far along.
        const leg = path.slice(1).findIndex(([toX, toY], i) => Math.abs(Math.hypot(x - path[i][0], y - path[i][1]) + Math.hypot(toX - x, toY - y) - (at[i + 1] - at[i])) < 1e-7);
        return leg < 0 ? NaN : at[leg] + Math.hypot(x - path[leg][0], y - path[leg][1]);
      });
      const wanted = Array.from({ length: Math.ceil(total / (on + off)) }, (_, k) => k * (on + off));
      if (starts.length !== wanted.length || starts.some((s, k) => !(Math.abs(s - wanted[k]) < 1e-6))) wrong.push(`${run}: ${starts} instead of ${wanted}`);
      if (lengths.some((l, k) => Math.abs(l - Math.min(on, total - wanted[k])) > 1e-6)) wrong.push(`${run}: dashes of ${lengths}`);
    }
    expect(wrong).toEqual([]);
  });
});
