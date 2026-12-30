// @vitest-environment node
// The lights of the sandbox racks (plan P3.3: "LED column state from sandbox runners_busy").

import type { Graphics } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { parseColor } from '../palette';
import { LED_BUSY, LED_COLUMNS, LED_IDLE, LED_ROWS, ledBusy, RackLeds } from './racks';
import { drawnBy } from './testing';

const lights = (rack: RackLeds) => {
  const drawn = drawnBy(rack.node);
  return { amber: drawn.filter((s) => s.colour === parseColor(LED_BUSY).hex).length, green: drawn.filter((s) => s.colour === parseColor(LED_IDLE).hex).length };
};

describe('the lights of the racks', () => {
  it('turn every other one amber on as many racks as builds are running', () => {
    const pattern = (rack: number, runners: number) =>
      Array.from({ length: LED_ROWS }, (_, row) => Array.from({ length: LED_COLUMNS }, (_, column) => (ledBusy(rack, row, column, runners) ? 'A' : 'g')).join(''));
    const [idle, busy] = [Array(6).fill('gg'), ['Ag', 'gA', 'Ag', 'gA', 'Ag', 'gA']];
    expect([pattern(0, 0), pattern(1, 0)]).toEqual([idle, idle]);
    expect([pattern(0, 1), pattern(1, 1)]).toEqual([busy, idle]);
    expect([pattern(0, 2), pattern(1, 2)]).toEqual([busy, busy]);
    // More builds than racks: every rack is busy.
    expect([pattern(0, 5), pattern(1, 5)]).toEqual([busy, busy]);
  });

  it('are six rows of two: all green when idle, half of them amber in a busy rack', () => {
    const [first, second] = [new RackLeds(0, 0.3, 0.3), new RackLeds(1, 1.2, 0.3)];
    for (const rack of [first, second]) rack.setRunners(0);
    expect([lights(first), lights(second)]).toEqual([{ amber: 0, green: 12 }, { amber: 0, green: 12 }]);
    for (const rack of [first, second]) rack.setRunners(1);
    expect([lights(first), lights(second)]).toEqual([{ amber: 6, green: 6 }, { amber: 0, green: 12 }]);
    expect([first.blinks, second.blinks]).toEqual([true, false]);
    for (const rack of [first, second]) rack.setRunners(2);
    expect([first.blinks, second.blinks]).toEqual([true, true]);
    first.setRunners(0);
    expect(lights(first)).toEqual({ amber: 0, green: 12 });
    expect(first.blinks).toBe(false);
  });

  it('dim only the amber ones when they blink', () => {
    const rack = new RackLeds(0, 0.3, 0.3);
    rack.setRunners(1);
    rack.setBrightness(0.3);
    const by = rack.node.children.map((child) => [child.alpha, [...new Set(drawnBy(child).map((s) => s.colour))]]);
    expect(by).toEqual([[1, [parseColor(LED_IDLE).hex]], [0.3, [parseColor(LED_BUSY).hex]]]);
  });

  it('are drawn again only when their rack starts or stops working', () => {
    const rack = new RackLeds(0, 0.3, 0.3);
    expect(rack.setRunners(1)).toBe(true);
    const drawn = () => (rack.node.children as Graphics[]).map((g) => g.context.instructions[0]);
    const before = drawn();
    expect(rack.setRunners(2)).toBe(false);
    drawn().forEach((instruction, i) => expect(instruction).toBe(before[i]));
  });

  it('normalizes hostile runner counts and clamps brightness to [0, 1]', () => {
    const rack = new RackLeds(0, 0.3, 0.3);
    for (const idle of [0, -5, Number.NaN, Number.NEGATIVE_INFINITY, 0.5]) {
      rack.setRunners(idle);
      expect(rack.blinks, String(idle)).toBe(false);
    }
    for (const busy of [1, 1.9, 99999, Number.POSITIVE_INFINITY]) {
      rack.setRunners(busy);
      expect(rack.blinks, String(busy)).toBe(true);
    }
    rack.setBrightness(-5);
    expect(rack.node.children[1].alpha).toBe(0);
    rack.setBrightness(5);
    expect(rack.node.children[1].alpha).toBe(1);
    rack.setBrightness(Number.NaN);
    expect(rack.node.children[1].alpha).toBe(1);
  });
});
