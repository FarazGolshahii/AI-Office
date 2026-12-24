// @vitest-environment node
// What stands on the floor is painted from far to near (plan P3.4), and PixiJS only hears of changes.

import { Container } from 'pixi.js';
import { describe, expect, it, vi } from 'vitest';
import { random } from '../testing';
import { DepthLayer, type Standing } from './depthLayer';

const thing = (k: number): Standing => ({ node: new Container(), k });

describe('the depth layer', () => {
  it('paints things from far to near, in whatever order they came', () => {
    const layer = new DepthLayer();
    const [far, near, middle] = [thing(1), thing(9), thing(4)];
    for (const t of [far, near, middle]) layer.add(t);
    layer.sort();
    expect(layer.node.children).toEqual([far.node, middle.node, near.node]);
    far.k = 5;
    layer.sort();
    expect(layer.node.children).toEqual([middle.node, far.node, near.node]);
  });

  it('keeps its children in order through any changes', () => {
    const next = random(9);
    const layer = new DepthLayer();
    const things: Standing[] = [];
    const wrong: number[] = [];
    for (let step = 0; step < 3000; step++) {
      for (const t of things) if (next() < 0.1) t.k += next() - 0.5;
      if (next() < 0.1) {
        things.push(thing(next() * 40));
        layer.add(things[things.length - 1]);
      }
      if (next() < 0.08 && things.length) {
        const [gone] = things.splice(Math.floor(next() * things.length), 1);
        // Some are destroyed first, as the furniture of an old room is.
        if (next() < 0.5) gone.node.destroy();
        layer.remove(gone);
      }
      layer.sort();
      const keys = layer.node.children.map((node) => things.find((t) => t.node === node)?.k ?? NaN);
      if (keys.length !== things.length || keys.some((k, i) => !(i === 0 || k >= keys[i - 1]))) wrong.push(step);
    }
    expect(wrong).toEqual([]);
    expect(things.length).toBeGreaterThan(20);
  });

  it('leaves PixiJS alone while the order stays, and moves no more than it has to', () => {
    const layer = new DepthLayer();
    const things = [1, 2, 3, 4, 5, 6].map(thing);
    for (const t of things) layer.add(t);
    const moves = vi.spyOn(layer.node, 'setChildIndex');
    layer.sort();
    things[2].k = 3.4;
    layer.sort();
    expect(moves).not.toHaveBeenCalled();
    // Two neighbours change places: that is one move.
    things[2].k = 4.5;
    layer.sort();
    expect(moves).toHaveBeenCalledTimes(1);
  });

  it('knows nothing of things that were never on it', () => {
    const layer = new DepthLayer();
    const [near, far] = [thing(9), thing(1)];
    layer.add(near);
    layer.add(far);
    layer.remove(thing(1));
    layer.sort();
    expect(layer.node.children).toEqual([far.node, near.node]);
  });
});
