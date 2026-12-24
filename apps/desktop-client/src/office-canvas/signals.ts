// What pulses and blinks on the floor, and when it sleeps (plan P3.9): a ring around whoever is
// working, the beacon of whoever is stuck, the rack lights of running builds and the specks of a
// packet that lands. How they look follows from the office's clock alone, and so does the next
// moment one of them looks different. Until then no frame is drawn; in an idle office that is for
// good. All times are in ms.

import { cubicBezier, EASE_EXIT, EASE_STANDARD } from './easing';
import type { FloorModel } from './floorModel';

/**
 * Whoever is working sends out a ring this often. It has faded after 70 % of the time (DS-Layout).
 */
export const PULSE_MS = 1600;
const PULSE_SEEN_MS = 0.7 * PULSE_MS;
/**
 * A beacon blinks three times when somebody gets stuck, then stays on: never more than 3 flashes a
 * second (WCAG 2.3.1).
 */
export const BLINKS = 3;
export const BLINK_MS = 1000;
const BEACON_LOW = 0.35;
/** The amber lights of a busy rack (Office-Iso). */
export const LED_MS = 1400;
const LED_LOW = 0.3;

/** A ring around a halo. */
export interface Ring {
  /** How far it reaches beyond the halo, in px. */
  readonly width: number;
  readonly opacity: number;
}

/** What the ring of a pulse grows to, and what it fades from. */
const PULSE: Ring = { width: 10, opacity: 0.45 };
/**
 * With reduced motion a pulse is a ring that stands still, as strong as the design's steady beacon.
 */
const STILL: Ring = { width: 5, opacity: 0.18 };
const NO_RING: Ring = { width: 0, opacity: 0 };

/** `ease-in-out` */
const EASE_IN_OUT = cubicBezier(0.42, 0, 0.58, 1);

/** How bright a light is when `share` of a blink is over: down to `low` in the middle, and back. */
const blink = (share: number, low: number) => 1 - (1 - low) * EASE_IN_OUT(1 - Math.abs(2 * share - 1));

/**
 * The specks of a landing packet when `share` of the burst is over: how far they are on their way,
 * and how much is left of them.
 */
export const burstAt = (share: number) => ({ reach: EASE_STANDARD(share), opacity: 1 - EASE_EXIT(share) });

/** Every signal on the floor. Call `update` once a frame, then look at the rest. */
export class Signals {
  /** Around everybody who is working. They all pulse together. */
  ring: Ring = NO_RING;
  /** How bright the amber lights of the racks are, 0 … 1. */
  leds = 1;
  private now = 0;
  private still = false;
  private working = false;
  private building = false;
  /**
   * Whoever is stuck, and when their beacon began or will begin to blink. Long ago once it is
   * steady.
   */
  private stuck = new Map<string, number>();
  /** The last beginning of a blink. All beacons keep to this beat. */
  private beat = -Infinity;

  /** What the office is like from `now` on. */
  show({ people, runnersBusy, reducedMotion }: Pick<FloorModel, 'people' | 'runnersBusy' | 'reducedMotion'>, now: number): void {
    this.still = reducedMotion;
    this.working = people.some((p) => p.state === 'working');
    this.building = runnersBusy > 0;
    const stuck = people.filter((p) => p.state === 'error');
    this.stuck = new Map(stuck.map(({ id }) => [id, reducedMotion ? -Infinity : (this.stuck.get(id) ?? this.nextBeat(now))]));
  }

  /**
   * Works out how everything looks at `now`. Gives when something looks different next: `now` while
   * anything moves, `Infinity` if nothing will.
   */
  update(now: number): number {
    this.now = now;
    this.leds = 1;
    this.ring = this.working ? STILL : NO_RING;
    if (this.still) return Infinity;

    let due = Infinity;
    if (this.building) {
      this.leds = blink((now % LED_MS) / LED_MS, LED_LOW);
      due = now;
    }
    if (this.working) {
      const since = now % PULSE_MS;
      const share = EASE_STANDARD(since / PULSE_SEEN_MS);
      this.ring = { width: PULSE.width * share, opacity: PULSE.opacity * (1 - share) };
      due = Math.min(due, since < PULSE_SEEN_MS ? now : now - since + PULSE_MS);
    }
    for (const [id, start] of this.stuck) {
      // Done, or the clock was set back: then nobody waits until it is there again.
      if (now >= start + BLINKS * BLINK_MS || now < start - BLINK_MS) this.stuck.set(id, -Infinity);
      else due = Math.min(due, Math.max(now, start));
    }
    return due;
  }

  /** How bright somebody's beacon is, 0 … 1. */
  beacon(id: string): number {
    const since = this.now - (this.stuck.get(id) ?? -Infinity);
    return since < 0 || since >= BLINKS * BLINK_MS ? 1 : blink((since % BLINK_MS) / BLINK_MS, BEACON_LOW);
  }

  /**
   * When a beacon that is lit now begins to blink: together with the others, so that the floor as a
   * whole flashes no more than once a second.
   */
  private nextBeat(now: number): number {
    const over = (now - this.beat) % BLINK_MS;
    this.beat = now < this.beat + BLINKS * BLINK_MS ? now + ((BLINK_MS - over) % BLINK_MS) : now;
    return this.beat;
  }
}

/**
 * Wakes the floor for its next frame. There is a frame to come, or one timer, or in an idle office
 * neither.
 */
export class SignalTicker {
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly requestFrame: () => void) {}

  /**
   * The next frame is due in `ms`: 0 is as soon as there can be one, `Infinity` never. This
   * replaces what was said before.
   */
  next(ms: number): void {
    clearTimeout(this.timer);
    if (ms <= 0) this.requestFrame();
    else if (ms < Infinity) this.timer = setTimeout(this.requestFrame, ms);
  }
}
