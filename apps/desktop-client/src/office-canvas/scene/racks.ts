// The lights of the sandbox racks (plan P3.3). Every running build keeps one rack busy: half of its
// lights turn amber and blink, the others stay green. They are drawn on top of the baked rack, so a
// build that starts or ends touches nothing else.

import { Container, type Graphics } from 'pixi.js';
import { STATE_COLORS } from '../palette';
import type { Outline } from '../projection';
import { drawing, fill, wallAlongX } from './isoBox';

export const LED_ROWS = 6;
export const LED_COLUMNS = 2;
export const LED_IDLE = STATE_COLORS.idle.scr;
export const LED_BUSY = STATE_COLORS.working.scr;
/** Far corner and size of a rack as Office-Iso draws it, seen from its place in the layout. */
export const RACK = { dy: -0.05, w: 0.75, d: 0.7, h: 96 };

/** Whether a light is amber while `runnersBusy` builds run. */
export function ledBusy(rack: number, row: number, column: number, runnersBusy: number): boolean {
  return rack < runnersBusy && (row + column) % 2 === 0;
}

export class RackLeds {
  readonly node = new Container();
  private readonly steady: Graphics = this.node.addChild(drawing());
  private readonly blinking: Graphics = this.node.addChild(drawing());
  private busy: boolean | null = null;

  /** The lights of the rack number `index`, which stands at (x, y) in the layout. */
  constructor(
    private readonly index: number,
    private readonly x: number,
    private readonly y: number,
  ) {}

  /** Whether some of its lights blink. */
  get blinks(): boolean {
    return this.busy === true;
  }

  setRunners(runnersBusy: number): boolean {
    const busy = this.index < runnersBusy;
    if (busy === this.busy) return false;
    this.busy = busy;
    const [green, amber]: Outline[][] = [[], []];
    for (let row = 0; row < LED_ROWS; row++) {
      for (let column = 0; column < LED_COLUMNS; column++) {
        const z = 18 + row * 12;
        const light = wallAlongX(this.x + 0.14 + column * 0.22, this.y + RACK.dy + RACK.d + 0.005, 0.1, z, z + 3);
        (ledBusy(this.index, row, column, runnersBusy) ? amber : green).push(light);
      }
    }
    fill(this.steady.clear(), green, LED_IDLE);
    this.blinking.clear();
    if (amber.length) fill(this.blinking, amber, LED_BUSY);
    return true;
  }

  /** How bright the blinking lights are right now, 0 … 1. */
  setBrightness(level: number): void {
    this.blinking.alpha = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 1;
  }
}
